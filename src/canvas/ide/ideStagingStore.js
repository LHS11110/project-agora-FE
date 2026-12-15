import { createId } from '../canvasIds.js';
import {
  DEFAULT_IDE_IDLE_MS,
  isValidWorkspacePath,
  normalizeIdePath,
  parentDir,
} from './ideModel.js';
import { IdeYjsFileSession, base64ToUtf8, utf8ToBase64 } from './ideYjsDoc.js';

const REQUEST_TIMEOUT_MS = 22_000;
const CONTENT_INLINE_LIMIT = 16_384;
const CHECKPOINT_DEBOUNCE_MS = 250;

const IDE_ERROR_MESSAGES = {
  WORKSPACE_ACCESS_DENIED: '워크스페이스 파일 접근 권한이 없습니다.',
  ITEM_WRITE_DENIED: '파일을 수정하거나 저장할 쓰기 권한이 없습니다.',
  WATCH_READ_ONLY: '관전 모드에서는 파일을 수정할 수 없습니다.',
  FILE_NOT_FOUND: 'VM 워크스페이스에서 파일을 찾을 수 없습니다.',
  FILE_EXISTS: '같은 이름의 파일이나 폴더가 이미 존재합니다.',
  FILE_TOO_LARGE: '파일 크기 제한(128KB)을 초과했습니다.',
  FILE_CONFLICT: 'VM 디스크의 파일이 외부(터미널 등)에서 변경되었습니다.',
  FILE_REPLACED: 'VM 디스크의 파일이 새로 교체되었습니다.',
  DIRECTORY_NOT_EMPTY: '비어 있지 않은 디렉터리입니다.',
  IDE_BINARY_UNSUPPORTED: '바이너리 파일은 텍스트 IDE 스테이징 편집을 지원하지 않습니다.',
  IDE_STAGE_LIMIT_REACHED: '동시에 스테이징할 수 있는 파일 수(64개)를 초과했습니다.',
  IDE_STAGE_NOT_FOUND: '스테이징 세션이 종료되었습니다. 파일을 다시 열어주세요.',
  PATH_INVALID: '올바르지 않은 워크스페이스 경로입니다.',
  WORKSPACE_UNAVAILABLE: '캔버스 VM 워크스페이스에 연결할 수 없습니다.',
  WORKSPACE_AGENT_UPGRADE_REQUIRED: 'VM 에이전트 업데이트가 필요합니다.',
};

export function ideErrorMessage(code, fallback = 'IDE 요청을 처리하지 못했습니다.') {
  return IDE_ERROR_MESSAGES[code] || (code ? `${fallback} (${code})` : fallback);
}

/**
 * Shared per-canvas IDE store connecting both the full IDE page and Canvas
 * WebGPU IDE objects to the real VM filesystem (`workspace_files`) and the
 * Broker's mutex-locked collaborative staging area (`ide_stage_*` + Yjs).
 */
export function createIdeStagingStore({ sendRaw, canWrite = () => false, onVisualChange = null }) {
  const listeners = new Set();
  const pending = new Map();
  const pendingOpens = new Map(); // Client-side single-flight deduplication
  const pendingPreviews = new Map();
  const sessions = new Map(); // path -> IdeYjsFileSession
  const openRefs = new Map(); // path -> refCount across Full IDE + Canvas IDE objects
  const checkpointTimers = new Map();

  let state = {
    connected: false,
    idleTimeoutMs: DEFAULT_IDE_IDLE_MS,
    directories: {}, // dirPath -> [{ name, path, type }]
    loadingDirs: {}, // dirPath -> boolean
    stagedSummary: {}, // path -> { path, stage_id, dirty, version, staged_at, last_activity_at, expires_at, editors, saving }
    openFiles: {}, // path -> { path, stageId, fileId, etag, baseContent, text, dirty, version, stagedAt, lastActivityAt, expiresAt, editors, awareness, saving, conflict, error }
    previewCache: {}, // path -> { text, fetchedAt, reason } (read-only disk/evicted preview for idle Canvas IDE objects)
    revision: 0,
  };

  let snapshot = state;
  let notifyScheduled = false;

  const emit = (visual = false) => {
    state = { ...state, revision: state.revision + 1 };
    snapshot = state;
    if (visual) onVisualChange?.();
    if (notifyScheduled) return;
    notifyScheduled = true;
    queueMicrotask(() => {
      notifyScheduled = false;
      for (const fn of listeners) fn();
    });
  };

  const request = (payload, timeoutMs = REQUEST_TIMEOUT_MS) => {
    const requestId = payload.request_id || `ide-${createId()}`;
    const frame = { ...payload, request_id: requestId };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(requestId);
        const err = new Error('요청 시간이 초과되었습니다.');
        err.code = 'REQUEST_TIMEOUT';
        reject(err);
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer, type: payload.type });
      const sent = sendRaw?.(frame);
      if (sent === false) {
        clearTimeout(timer);
        pending.delete(requestId);
        const err = new Error('캔버스 서버에 연결되어 있지 않습니다.');
        err.code = 'SOCKET_DISCONNECTED';
        reject(err);
      }
    });
  };

  const settlePending = (requestId, ok, payload, code) => {
    const entry = pending.get(requestId);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pending.delete(requestId);
    if (ok) {
      entry.resolve(payload);
    } else {
      const err = new Error(ideErrorMessage(code));
      err.code = code || 'IDE_ERROR';
      entry.reject(err);
    }
    return true;
  };

  const clearCheckpointTimer = path => {
    const timer = checkpointTimers.get(path);
    if (timer) {
      clearTimeout(timer);
      checkpointTimers.delete(path);
    }
  };

  const sendCheckpoint = (path, forceSnapshot = false) => {
    clearCheckpointTimer(path);
    const session = sessions.get(path);
    const info = state.openFiles[path];
    if (!session || !info || !canWrite()) return;
    const text = session.getText();
    if (forceSnapshot) {
      sendRaw?.({
        type: 'ide_stage_compact',
        path,
        stage_id: info.stageId,
        snapshot: session.encodeSnapshot(),
        content: text,
        base_version: info.version,
        request_id: `ide-cmp-${createId()}`,
      });
    } else {
      // Send a zero-op empty Yjs update carrying latest plain text for server auto-save consistency.
      sendRaw?.({
        type: 'ide_stage_update',
        path,
        stage_id: info.stageId,
        update: '',
        content: text,
        request_id: `ide-chk-${createId()}`,
      });
    }
  };

  const scheduleCheckpoint = path => {
    clearCheckpointTimer(path);
    const timer = setTimeout(() => sendCheckpoint(path, false), CHECKPOINT_DEBOUNCE_MS);
    checkpointTimers.set(path, timer);
  };

  const workspaceRequest = async (operation, path, extra = {}) => {
    const clean = normalizeIdePath(path);
    if (!isValidWorkspacePath(clean)) {
      const err = new Error(ideErrorMessage('PATH_INVALID'));
      err.code = 'PATH_INVALID';
      throw err;
    }
    const response = await request({
      type: 'workspace_files',
      operation,
      path: clean,
      ...extra,
    });
    return response.result;
  };

  const listDirectory = async (rawPath = '/', { force = false } = {}) => {
    const dirPath = normalizeIdePath(rawPath);
    if (!force && state.directories[dirPath]) return state.directories[dirPath];
    state = { ...state, loadingDirs: { ...state.loadingDirs, [dirPath]: true } };
    emit(false);
    try {
      const entries = [];
      let cursor = 0;
      for (let page = 0; page < 40; page++) {
        const res = await workspaceRequest('list', dirPath, cursor > 0 ? { cursor } : {});
        for (const [name, type] of res?.entries || []) {
          const childPath = dirPath === '/' ? `/${name}` : `${dirPath}/${name}`;
          entries.push({ name, path: childPath, type });
        }
        if (res?.cursor == null) break;
        cursor = res.cursor;
      }
      entries.sort((a, b) => {
        if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      const nextLoading = { ...state.loadingDirs };
      delete nextLoading[dirPath];
      state = {
        ...state,
        loadingDirs: nextLoading,
        directories: { ...state.directories, [dirPath]: entries },
      };
      emit(true);
      return entries;
    } catch (error) {
      const nextLoading = { ...state.loadingDirs };
      delete nextLoading[dirPath];
      state = { ...state, loadingDirs: nextLoading };
      emit(false);
      throw error;
    }
  };

  const refreshLoadedDirectories = async affectedPaths => {
    const targets = new Set();
    for (const p of affectedPaths || []) {
      const parent = parentDir(p);
      if (state.directories[parent]) targets.add(parent);
      if (state.directories[p]) targets.add(p);
    }
    if (!targets.size && state.directories['/']) targets.add('/');
    await Promise.allSettled([...targets].map(dir => listDirectory(dir, { force: true })));
  };

  const readDiskContent = async rawPath => {
    const clean = normalizeIdePath(rawPath);
    const res = await workspaceRequest('read', clean);
    return {
      path: clean,
      fileId: res.fileId,
      etag: res.etag,
      resourceId: res.resourceId,
      mtime: res.mtime,
      size: res.size,
      content: base64ToUtf8(res.content || ''),
      isBinary: res.document == null && /\0/.test(base64ToUtf8(res.content || '')),
    };
  };

  /**
   * Read-only preview fetch from VM disk without promoting the file into the
   * staging area. Used by idle Canvas WebGPU IDE objects so evicted/unstaged
   * files still render cleanly without re-triggering staging.
   */
  const loadPreview = async (rawPath, { force = false } = {}) => {
    const clean = normalizeIdePath(rawPath);
    if (!isValidWorkspacePath(clean) || clean === '/') return null;
    if (!force && state.previewCache[clean]) return state.previewCache[clean];
    if (pendingPreviews.has(clean)) return pendingPreviews.get(clean);
    const promise = (async () => {
      try {
        const disk = await readDiskContent(clean);
        const entry = {
          text: disk.isBinary ? '' : disk.content,
          isBinary: disk.isBinary,
          fetchedAt: Date.now(),
          reason: 'disk',
        };
        state = {
          ...state,
          previewCache: { ...state.previewCache, [clean]: entry },
        };
        emit(true);
        return entry;
      } finally {
        pendingPreviews.delete(clean);
      }
    })();
    pendingPreviews.set(clean, promise);
    return promise;
  };

  const createFile = async (rawPath, initialText = '') => {
    const clean = normalizeIdePath(rawPath);
    const res = await workspaceRequest('write', clean, {
      create: true,
      overwrite: false,
      content: utf8ToBase64(initialText),
    });
    await refreshLoadedDirectories([clean]);
    return res;
  };

  const createFolder = async rawPath => {
    const clean = normalizeIdePath(rawPath);
    const res = await workspaceRequest('mkdir', clean);
    await refreshLoadedDirectories([clean]);
    return res;
  };

  const renamePath = async (rawPath, rawTarget) => {
    const clean = normalizeIdePath(rawPath);
    const target = normalizeIdePath(rawTarget);
    const info = await workspaceRequest('stat', clean);
    const res = await workspaceRequest('rename', clean, {
      target,
      resourceId: info.resourceId,
    });
    await refreshLoadedDirectories([clean, target]);
    return res;
  };

  const deletePath = async (rawPath, { recursive = true } = {}) => {
    const clean = normalizeIdePath(rawPath);
    const info = await workspaceRequest('stat', clean);
    const res = await workspaceRequest('delete', clean, {
      resourceId: info.resourceId,
      recursive,
    });
    await refreshLoadedDirectories([clean]);
    return res;
  };

  const hydrateStagedFile = data => {
    const path = data.path;
    const existing = sessions.get(path);
    if (existing && existing.stageId !== data.stage_id) {
      existing.destroy();
      sessions.delete(path);
    }

    let session = sessions.get(path);
    if (!session) {
      session = new IdeYjsFileSession({
        path,
        stageId: data.stage_id,
        baseContent: data.base_content ?? '',
        yjsSnapshot: data.yjs_snapshot || null,
        yjsUpdates: Array.isArray(data.yjs_updates) ? data.yjs_updates : [],
        onLocalUpdate: (updateB64, latestText) => {
          const current = state.openFiles[path];
          if (!current || current.stageId !== data.stage_id) return;
          const inlineContent = latestText.length <= CONTENT_INLINE_LIMIT ? latestText : undefined;
          const dirty = latestText !== current.baseContent;
          const now = Date.now();
          const expiresAt = now + state.idleTimeoutMs;

          state = {
            ...state,
            openFiles: {
              ...state.openFiles,
              [path]: {
                ...current,
                text: latestText,
                dirty,
                lastActivityAt: now,
                expiresAt,
                conflict: false,
                error: '',
              },
            },
            stagedSummary: {
              ...state.stagedSummary,
              [path]: {
                ...(state.stagedSummary[path] || {}),
                path,
                stage_id: current.stageId,
                dirty,
                last_activity_at: now,
                expires_at: expiresAt,
                editors: current.editors,
              },
            },
          };
          emit(true);

          if (!canWrite()) return;
          const reqId = `ide-upd-${createId()}`;
          sendRaw?.({
            type: 'ide_stage_update',
            path,
            stage_id: current.stageId,
            update: updateB64,
            ...(inlineContent !== undefined ? { content: inlineContent } : {}),
            request_id: reqId,
          });
          if (inlineContent === undefined) {
            scheduleCheckpoint(path);
          } else {
            clearCheckpointTimer(path);
          }
        },
        onTextChange: (latestText, { isRemote }) => {
          if (!isRemote) return;
          const current = state.openFiles[path];
          if (!current) return;
          state = {
            ...state,
            openFiles: {
              ...state.openFiles,
              [path]: {
                ...current,
                text: latestText,
                dirty: latestText !== current.baseContent,
              },
            },
          };
          emit(true);
        },
      });
      sessions.set(path, session);
    }

    const liveText = session.getText();
    const awarenessMap = {};
    for (const item of data.awareness || []) {
      if (item?.connection_id && item.cursor) {
        awarenessMap[item.connection_id] = item;
      }
    }

    const fileRecord = {
      path,
      stageId: data.stage_id,
      fileId: data.file_id,
      etag: data.etag,
      baseContent: data.base_content ?? '',
      text: liveText,
      dirty: Boolean(data.dirty || liveText !== (data.base_content ?? '')),
      version: data.version || 1,
      stagedAt: data.staged_at || Date.now(),
      lastActivityAt: data.last_activity_at || Date.now(),
      expiresAt: data.expires_at || (Date.now() + (data.idle_timeout_ms || state.idleTimeoutMs)),
      editors: Array.isArray(data.editors) ? data.editors : [],
      awareness: awarenessMap,
      saving: false,
      conflict: false,
      error: '',
      loadedFromVm: Boolean(data.loaded_from_vm),
    };

    state = {
      ...state,
      idleTimeoutMs: data.idle_timeout_ms || state.idleTimeoutMs,
      openFiles: { ...state.openFiles, [path]: fileRecord },
      stagedSummary: {
        ...state.stagedSummary,
        [path]: {
          path,
          stage_id: fileRecord.stageId,
          dirty: fileRecord.dirty,
          version: fileRecord.version,
          staged_at: fileRecord.stagedAt,
          last_activity_at: fileRecord.lastActivityAt,
          expires_at: fileRecord.expiresAt,
          editors: fileRecord.editors,
          saving: false,
        },
      },
    };
    emit(true);
    return { session, file: fileRecord };
  };

  /**
   * Opens a file via the server's mutex-locked staging area.
   * Multiple components/users opening the same path share one single VM read
   * and attach to the same live Yjs session.
   */
  const openFile = async rawPath => {
    const path = normalizeIdePath(rawPath);
    if (!isValidWorkspacePath(path) || path === '/') {
      const err = new Error(ideErrorMessage('PATH_INVALID'));
      err.code = 'PATH_INVALID';
      throw err;
    }

    openRefs.set(path, (openRefs.get(path) || 0) + 1);

    if (sessions.has(path) && state.openFiles[path]) {
      sendRaw?.({ type: 'ide_stage_touch', path, stage_id: state.openFiles[path].stageId, request_id: `ide-tch-${createId()}` });
      return { session: sessions.get(path), file: state.openFiles[path] };
    }

    if (pendingOpens.has(path)) {
      return pendingOpens.get(path);
    }

    const promise = (async () => {
      try {
        const res = await request({ type: 'ide_stage_open', path });
        return hydrateStagedFile(res);
      } catch (error) {
        const nextCount = Math.max(0, (openRefs.get(path) || 1) - 1);
        if (nextCount === 0) openRefs.delete(path);
        else openRefs.set(path, nextCount);
        throw error;
      } finally {
        pendingOpens.delete(path);
      }
    })();

    pendingOpens.set(path, promise);
    return promise;
  };

  const releaseFile = rawPath => {
    const path = normalizeIdePath(rawPath);
    const next = Math.max(0, (openRefs.get(path) || 0) - 1);
    if (next > 0) {
      openRefs.set(path, next);
      return;
    }
    openRefs.delete(path);
    clearCheckpointTimer(path);
    if (sessions.has(path)) {
      // Flush latest plain text before closing our view if dirty.
      const info = state.openFiles[path];
      if (info?.dirty && canWrite()) sendCheckpoint(path, false);
      sendRaw?.({ type: 'ide_stage_close', path, request_id: `ide-cls-${createId()}` });
      sessions.get(path).destroy();
      sessions.delete(path);
    }
    if (state.openFiles[path]) {
      const nextOpen = { ...state.openFiles };
      delete nextOpen[path];
      state = { ...state, openFiles: nextOpen };
      emit(true);
    }
  };

  const saveFile = async (rawPath, { unstage = false, force = false } = {}) => {
    const path = normalizeIdePath(rawPath);
    clearCheckpointTimer(path);
    const session = sessions.get(path);
    const current = state.openFiles[path];
    const staged = state.stagedSummary[path];
    const stageId = current?.stageId || staged?.stage_id;
    if (!stageId) {
      const err = new Error(ideErrorMessage('IDE_STAGE_NOT_FOUND'));
      err.code = 'IDE_STAGE_NOT_FOUND';
      throw err;
    }
    const content = session ? session.getText() : undefined;
    if (current) {
      state = {
        ...state,
        openFiles: { ...state.openFiles, [path]: { ...current, saving: true, error: '', conflict: false } },
      };
      emit(false);
    }
    try {
      const res = await request({
        type: 'ide_stage_save',
        path,
        stage_id: stageId,
        ...(content !== undefined ? { content } : {}),
        unstage,
        force,
      });
      const updated = state.openFiles[path];
      if (updated) {
        const nextBase = content !== undefined ? content : updated.baseContent;
        const liveText = sessions.get(path)?.getText() ?? updated.text;
        state = {
          ...state,
          openFiles: {
            ...state.openFiles,
            [path]: {
              ...updated,
              fileId: res.file_id || updated.fileId,
              etag: res.etag || updated.etag,
              baseContent: nextBase,
              dirty: liveText !== nextBase,
              saving: false,
              conflict: false,
              error: '',
            },
          },
        };
        emit(true);
      }
      return res;
    } catch (error) {
      const updated = state.openFiles[path];
      if (updated) {
        state = {
          ...state,
          openFiles: {
            ...state.openFiles,
            [path]: {
              ...updated,
              saving: false,
              conflict: error.code === 'FILE_CONFLICT' || error.code === 'FILE_REPLACED',
              error: error.message,
            },
          },
        };
        emit(false);
      }
      throw error;
    }
  };

  const unstageFile = async (rawPath, { save = false } = {}) => {
    const path = normalizeIdePath(rawPath);
    clearCheckpointTimer(path);
    const current = state.openFiles[path];
    const staged = state.stagedSummary[path];
    const stageId = current?.stageId || staged?.stage_id;
    if (!stageId) return null;
    return request({
      type: 'ide_stage_unstage',
      path,
      stage_id: stageId,
      save,
    });
  };

  const setIdleTimeout = async idleTimeoutMs => {
    const res = await request({
      type: 'ide_stage_config',
      idle_timeout_ms: Math.round(Number(idleTimeoutMs)),
    });
    return res;
  };

  const refreshStagingList = async () => {
    const res = await request({ type: 'ide_stage_list' });
    const nextSummary = {};
    for (const item of res.files || []) {
      nextSummary[item.path] = item;
    }
    state = {
      ...state,
      idleTimeoutMs: res.idle_timeout_ms || state.idleTimeoutMs,
      stagedSummary: nextSummary,
    };
    emit(true);
    return res;
  };

  const sendAwareness = (rawPath, cursor) => {
    const path = normalizeIdePath(rawPath);
    const current = state.openFiles[path];
    if (!current) return;
    sendRaw?.({
      type: 'ide_stage_awareness',
      path,
      stage_id: current.stageId,
      cursor,
      request_id: `ide-awr-${createId()}`,
    });
  };

  const touchFile = rawPath => {
    const path = normalizeIdePath(rawPath);
    const current = state.openFiles[path];
    if (!current) return;
    sendRaw?.({
      type: 'ide_stage_touch',
      path,
      stage_id: current.stageId,
      request_id: `ide-tch-${createId()}`,
    });
  };

  const handleEvicted = data => {
    const path = data.path;
    clearCheckpointTimer(path);
    const nextSummary = { ...state.stagedSummary };
    delete nextSummary[path];

    const session = sessions.get(path);
    const previousText = session?.getText() ?? state.openFiles[path]?.text;
    if (session && (!data.stage_id || session.stageId === data.stage_id)) {
      session.destroy();
      sessions.delete(path);
    }

    const nextOpen = { ...state.openFiles };
    if (nextOpen[path] && (!data.stage_id || nextOpen[path].stageId === data.stage_id)) {
      delete nextOpen[path];
    }

    const nextPreview = { ...state.previewCache };
    if (data.reason === 'deleted') {
      delete nextPreview[path];
    } else if (typeof previousText === 'string' && data.saved !== false) {
      nextPreview[path] = { text: previousText, fetchedAt: Date.now(), reason: data.reason || 'evicted' };
    }

    state = {
      ...state,
      stagedSummary: nextSummary,
      openFiles: nextOpen,
      previewCache: nextPreview,
    };
    emit(true);
  };

  const receiveMessage = data => {
    if (!data || typeof data !== 'object') return false;
    const type = data.type;

    if (type === 'workspace_files_result') {
      return settlePending(data.request_id, data.ok === true, data, data.code);
    }

    if (type === 'workspace_files_changed') {
      const affected = [data.path, data.target].filter(Boolean);
      if (affected.some(p => state.previewCache[p])) {
        const nextPreview = { ...state.previewCache };
        for (const p of affected) delete nextPreview[p];
        state = { ...state, previewCache: nextPreview };
        emit(true);
      }
      void refreshLoadedDirectories(affected);
      return true;
    }

    if (type === 'ide_stage_list_result') {
      return settlePending(data.request_id, data.ok === true, data, data.code);
    }

    if (type === 'ide_stage_open_result') {
      return settlePending(data.request_id, data.ok === true, data, data.code);
    }

    if (type === 'ide_stage_save_result' || type === 'ide_stage_config_result') {
      return settlePending(data.request_id, data.ok === true, data, data.code);
    }

    if (type === 'ide_stage_ack') {
      const current = state.openFiles[data.path];
      if (current && current.stageId === data.stage_id) {
        state = {
          ...state,
          openFiles: {
            ...state.openFiles,
            [data.path]: {
              ...current,
              version: Math.max(current.version, data.version || current.version),
              dirty: data.dirty ?? current.dirty,
              lastActivityAt: data.last_activity_at || current.lastActivityAt,
              expiresAt: data.expires_at || current.expiresAt,
            },
          },
        };
        emit(false);
        if (data.needs_compact) {
          sendCheckpoint(data.path, true);
        }
      }
      settlePending(data.request_id, data.ok === true, data, data.code);
      return true;
    }

    if (type === 'ide_stage_updated') {
      const session = sessions.get(data.path);
      const current = state.openFiles[data.path];
      if (session && current && current.stageId === data.stage_id) {
        if (data.update) session.applyRemoteUpdate(data.update);
        const liveText = session.getText();
        state = {
          ...state,
          openFiles: {
            ...state.openFiles,
            [data.path]: {
              ...current,
              text: liveText,
              version: Math.max(current.version, data.version || current.version),
              dirty: data.dirty ?? (liveText !== current.baseContent),
              lastActivityAt: data.last_activity_at || Date.now(),
              expiresAt: data.expires_at || current.expiresAt,
            },
          },
          stagedSummary: {
            ...state.stagedSummary,
            [data.path]: {
              ...(state.stagedSummary[data.path] || {}),
              path: data.path,
              stage_id: data.stage_id,
              dirty: data.dirty ?? true,
              version: data.version || current.version,
              last_activity_at: data.last_activity_at || Date.now(),
              expires_at: data.expires_at || current.expiresAt,
            },
          },
        };
        emit(true);
      } else {
        state = {
          ...state,
          stagedSummary: {
            ...state.stagedSummary,
            [data.path]: {
              ...(state.stagedSummary[data.path] || {}),
              path: data.path,
              stage_id: data.stage_id,
              dirty: data.dirty ?? true,
              version: data.version || 1,
              last_activity_at: data.last_activity_at || Date.now(),
              expires_at: data.expires_at || (Date.now() + state.idleTimeoutMs),
            },
          },
        };
        emit(true);
      }
      return true;
    }

    if (type === 'ide_stage_status') {
      const summary = {
        path: data.path,
        stage_id: data.stage_id,
        dirty: Boolean(data.dirty),
        version: data.version || 1,
        staged_at: data.staged_at,
        last_activity_at: data.last_activity_at,
        idle_timeout_ms: data.idle_timeout_ms || state.idleTimeoutMs,
        expires_at: data.expires_at,
        editors: Array.isArray(data.editors) ? data.editors : [],
        saving: Boolean(data.saving),
      };
      const nextOpen = { ...state.openFiles };
      if (nextOpen[data.path] && nextOpen[data.path].stageId === data.stage_id) {
        nextOpen[data.path] = {
          ...nextOpen[data.path],
          dirty: summary.dirty,
          lastActivityAt: summary.last_activity_at,
          expiresAt: summary.expires_at,
          editors: summary.editors,
          saving: summary.saving,
        };
      }
      state = {
        ...state,
        stagedSummary: { ...state.stagedSummary, [data.path]: summary },
        openFiles: nextOpen,
      };
      emit(true);
      return true;
    }

    if (type === 'ide_stage_awareness') {
      const current = state.openFiles[data.path];
      if (current && current.stageId === data.stage_id && data.connection_id) {
        const nextAwareness = { ...current.awareness };
        if (data.cursor) {
          nextAwareness[data.connection_id] = {
            connection_id: data.connection_id,
            nickname: data.author?.nickname || '?',
            tag_number: data.author?.tag_number ?? '',
            cursor: data.cursor,
          };
        } else {
          delete nextAwareness[data.connection_id];
        }
        state = {
          ...state,
          openFiles: {
            ...state.openFiles,
            [data.path]: {
              ...current,
              awareness: nextAwareness,
              expiresAt: data.expires_at || current.expiresAt,
            },
          },
        };
        emit(false);
      }
      return true;
    }

    if (type === 'ide_stage_saved') {
      const current = state.openFiles[data.path];
      const nextOpen = { ...state.openFiles };
      if (current && current.stageId === data.stage_id) {
        const liveText = sessions.get(data.path)?.getText() ?? current.text;
        nextOpen[data.path] = {
          ...current,
          etag: data.etag || current.etag,
          fileId: data.file_id || current.fileId,
          baseContent: data.dirty ? current.baseContent : liveText,
          dirty: Boolean(data.dirty),
          saving: false,
          conflict: false,
        };
      }
      const nextSummary = { ...state.stagedSummary };
      if (nextSummary[data.path]) {
        nextSummary[data.path] = {
          ...nextSummary[data.path],
          dirty: Boolean(data.dirty),
          saving: false,
        };
      }
      state = { ...state, openFiles: nextOpen, stagedSummary: nextSummary };
      emit(true);
      return true;
    }

    if (type === 'ide_stage_evicted') {
      handleEvicted(data);
      return true;
    }

    if (type === 'ide_stage_config_changed') {
      const nextSummary = {};
      for (const item of data.files || []) {
        nextSummary[item.path] = item;
      }
      const nextOpen = { ...state.openFiles };
      for (const [path, file] of Object.entries(nextOpen)) {
        const summary = nextSummary[path];
        if (summary) {
          nextOpen[path] = { ...file, expiresAt: summary.expires_at };
        }
      }
      state = {
        ...state,
        idleTimeoutMs: data.idle_timeout_ms || state.idleTimeoutMs,
        stagedSummary: nextSummary,
        openFiles: nextOpen,
      };
      emit(false);
      return true;
    }

    if (type === 'error' && data.request_id && pending.has(data.request_id)) {
      return settlePending(data.request_id, false, data, data.code);
    }

    return false;
  };

  const onConnected = () => {
    state = { ...state, connected: true };
    emit(false);
    void refreshStagingList().catch(() => {});
    // Resync any currently open files after socket reconnection.
    for (const path of [...openRefs.keys()]) {
      if (sessions.has(path)) {
        sessions.get(path).destroy();
        sessions.delete(path);
      }
      request({ type: 'ide_stage_open', path })
        .then(res => hydrateStagedFile(res))
        .catch(() => {});
    }
  };

  const onDisconnected = () => {
    state = { ...state, connected: false };
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer);
      const err = new Error('캔버스 연결이 끊어졌습니다.');
      err.code = 'SOCKET_DISCONNECTED';
      entry.reject(err);
      pending.delete(id);
    }
    emit(false);
  };

  const dispose = () => {
    for (const timer of checkpointTimers.values()) clearTimeout(timer);
    checkpointTimers.clear();
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
    for (const session of sessions.values()) session.destroy();
    sessions.clear();
    openRefs.clear();
    listeners.clear();
  };

  return {
    sendContext: frame => sendRaw?.(frame),
    subscribe: fn => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    getSnapshot: () => snapshot,
    getSession: path => sessions.get(normalizeIdePath(path)) || null,
    listDirectory,
    refreshLoadedDirectories,
    readDiskContent,
    loadPreview,
    createFile,
    createFolder,
    renamePath,
    deletePath,
    openFile,
    releaseFile,
    saveFile,
    unstageFile,
    setIdleTimeout,
    refreshStagingList,
    sendAwareness,
    touchFile,
    receiveMessage,
    onConnected,
    onDisconnected,
    dispose,
  };
}
