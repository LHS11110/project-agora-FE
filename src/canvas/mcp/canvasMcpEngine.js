import { CANVAS_SPACE } from '../canvasSpace.js';
import { MAX_WAYPOINTS, encodeWaypoints } from '../connectors/waypoints.js';
import { isBlueprintCode } from '../runtime/blueprintGraph.js';
import { canUseCanvas, canUseItem, EXECUTE_DENIED, WRITE_DENIED } from '../permissions/access.js';
import { isObjectLocked, OBJECT_LOCK_MESSAGE } from '../locks/objectLock.js';
import {
  CANVAS_MCP_RESOURCES,
  CANVAS_MCP_TOOLS,
  createMcpRpcDispatcher,
} from './mcpProtocol.js';

const DEFAULT_CREATE_FIELDS = Object.freeze({
  shape: { shapeType: 'rectangle', x: 240, y: 180, width: 220, height: 120 },
  text: { text: 'New text', x: 240, y: 180, width: 280, height: 120 },
  note: { text: 'New note', x: 240, y: 180, width: 220, height: 180 },
  code: { code: '// code\n', language: 'javascript', filename: 'script.js', x: 240, y: 180, width: 380, height: 240 },
  math: { formula: 'E = mc^2', x: 240, y: 180, width: 240, height: 100 },
  frame: { title: 'Frame', x: 160, y: 120, width: 640, height: 420 },
  table: { columns: ['Column 1', 'Column 2'], rows: [['', '']], x: 240, y: 180, width: 420, height: 220 },
  chart: { chartType: 'bar', title: 'Chart', columns: ['Label', 'Value'], rows: [['A', '10'], ['B', '20']], x: 240, y: 180, width: 420, height: 280 },
  value: { valueType: 'real', valueNumber: 0, valueMin: 0, valueMax: 100, valueStep: 1, x: 240, y: 180, width: 240, height: 120 },
  terminal: { kind: 'shape', shapeType: 'rectangle', runtimeRole: 'terminal', x: 240, y: 180, width: 672, height: 400 },
});

function summarizeObject(id, item, exported) {
  const source = exported || item || {};
  return {
    id,
    kind: item?.kind || source.kind,
    ...(item?.runtimeRole ? { runtimeRole: item.runtimeRole } : {}),
    ...(item?.shapeType ? { shapeType: item.shapeType } : {}),
    ...(item?.title ? { title: item.title } : {}),
    ...(item?.label ? { label: item.label } : {}),
    ...(item?.text ? { textPreview: String(item.text).slice(0, 120) } : {}),
    ...(item?.code ? { codePreview: String(item.code).slice(0, 120) } : {}),
    ...(item?.filename ? { filename: item.filename } : {}),
    ...(item?.language ? { language: item.language } : {}),
    ...(item?.kind === 'connector' ? { from: item.from, to: item.to } : {}),
    x: source.x ?? Math.round((Number(item?.x) || 0) * CANVAS_SPACE.width),
    y: source.y ?? Math.round((Number(item?.y) || 0) * CANVAS_SPACE.height),
    width: source.width ?? Math.round((Number(item?.width) || 0) * CANVAS_SPACE.width),
    height: source.height ?? Math.round((Number(item?.height) || 0) * CANVAS_SPACE.height),
    locked: Boolean(item?.locked),
  };
}

function readableTextOf(id, item) {
  return [
    id,
    item?.kind,
    item?.runtimeRole,
    item?.title,
    item?.label,
    item?.text,
    item?.code,
    item?.formula,
    item?.filename,
    item?.url,
    item?.groupTitle,
    item?.questionPrompt,
  ]
    .filter(value => value != null && value !== '')
    .join(' ')
    .toLowerCase();
}

function assertWritableCanvas(ctx) {
  if (ctx.watching) throw new Error('관전 모드에서는 캔버스를 수정할 수 없습니다.');
  if (ctx.editable === false) throw new Error('캔버스 연결이 준비된 뒤 수정할 수 있습니다.');
  if (ctx.canWriteCanvas === false || !canUseCanvas(ctx.capabilities, 'write')) {
    throw new Error(WRITE_DENIED);
  }
}

function assertReadableObject(ctx, id) {
  const key = String(id || '');
  const items = ctx.getItems() || {};
  const item = items[key];
  if (!item || item.type === 'chat_room' || item.kind === 'channel') {
    throw new Error(`객체를 찾을 수 없습니다: ${key}`);
  }
  if (!canUseItem(item, ctx.capabilities, 'read')) {
    throw new Error(`객체에 대한 읽기 권한이 없습니다: ${key}`);
  }
  return { key, item };
}

function assertWritableObject(ctx, id, { allowLocked = false } = {}) {
  assertWritableCanvas(ctx);
  const { key, item } = assertReadableObject(ctx, id);
  if (ctx.canWriteItem ? !ctx.canWriteItem(item) : !canUseItem(item, ctx.capabilities, 'write')) {
    throw new Error(WRITE_DENIED);
  }
  if (!allowLocked && isObjectLocked(item)) {
    throw new Error(OBJECT_LOCK_MESSAGE);
  }
  return { key, item };
}

function normalizeIdList(ids) {
  if (!Array.isArray(ids)) throw new Error('ids 배열이 필요합니다.');
  return [...new Set(ids.map(value => String(value || '')).filter(Boolean))];
}

function makeObjectId(ctx) {
  if (typeof ctx.createId === 'function') return String(ctx.createId());
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `mcp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Create an in-browser MCP server engine bound to the active CanvasPage state.
 */
export function createCanvasMcpEngine(contextProvider) {
  const getContext = () => {
    const ctx = typeof contextProvider === 'function' ? contextProvider() : contextProvider;
    if (!ctx) throw new Error('활성 캔버스 컨텍스트가 없습니다.');
    return ctx;
  };

  const readableEntries = (ctx) => {
    const items = ctx.getItems() || {};
    return Object.entries(items).filter(([, item]) =>
      item && item.type !== 'chat_room' && item.kind !== 'channel' && canUseItem(item, ctx.capabilities, 'read'),
    );
  };

  async function callTool(name, args = {}) {
    const ctx = getContext();
    const manifest = ctx.canvasCodeApi?.read ? ctx.canvasCodeApi.read() : { version: 1, mode: 'merge', items: {}, remove: [] };

    if (name === 'canvas_get_summary') {
      const entries = readableEntries(ctx);
      const countsByKind = {};
      for (const [, item] of entries) {
        const key = item.runtimeRole ? `${item.kind}:${item.runtimeRole}` : item.kind;
        countsByKind[key] = (countsByKind[key] || 0) + 1;
      }
      return {
        canvasId: ctx.canvasId != null ? String(ctx.canvasId) : null,
        canvasName: ctx.canvasName || ctx.settings?.canvas_name || '',
        connection: ctx.connection || 'unknown',
        editable: Boolean(ctx.editable && !ctx.watching),
        watching: Boolean(ctx.watching),
        canWrite: Boolean(ctx.canWriteCanvas && canUseCanvas(ctx.capabilities, 'write')),
        canExecute: canUseCanvas(ctx.capabilities, 'execute'),
        canManage: Boolean(ctx.settings?.can_manage),
        objectCount: entries.length,
        countsByKind,
        selectedIds: [...(ctx.getSelectedIds?.() || [])],
        onlineParticipantCount: (ctx.onlineParticipants || []).length,
      };
    }

    if (name === 'canvas_list_objects') {
      const limit = Math.max(1, Math.min(500, Number(args.limit) || 100));
      const kind = args.kind ? String(args.kind) : null;
      const runtimeRole = args.runtimeRole ? String(args.runtimeRole) : null;
      const query = args.query ? String(args.query).toLowerCase() : '';
      const filtered = [];
      for (const [id, item] of readableEntries(ctx)) {
        if (kind && item.kind !== kind) continue;
        if (runtimeRole && item.runtimeRole !== runtimeRole) continue;
        if (query && !readableTextOf(id, item).includes(query)) continue;
        filtered.push(summarizeObject(id, item, manifest.items?.[id]));
        if (filtered.length >= limit) break;
      }
      return { total: filtered.length, objects: filtered };
    }

    if (name === 'canvas_get_object') {
      const { key, item } = assertReadableObject(ctx, args.id);
      return { id: key, item: manifest.items?.[key] || item };
    }

    if (name === 'canvas_search_objects') {
      const query = String(args.query || '').trim().toLowerCase();
      if (!query) throw new Error('query 문자열이 필요합니다.');
      const kind = args.kind ? String(args.kind) : null;
      const limit = Math.max(1, Math.min(200, Number(args.limit) || 50));
      const matches = [];
      for (const [id, item] of readableEntries(ctx)) {
        if (kind && item.kind !== kind) continue;
        if (!readableTextOf(id, item).includes(query)) continue;
        matches.push(summarizeObject(id, item, manifest.items?.[id]));
        if (matches.length >= limit) break;
      }
      return { query, count: matches.length, matches };
    }

    if (name === 'canvas_export_manifest') {
      const visibleItems = Object.fromEntries(
        Object.entries(manifest.items || {}).filter(([id]) => {
          const item = ctx.getItems()?.[id];
          return item && canUseItem(item, ctx.capabilities, 'read');
        }),
      );
      return { ...manifest, items: visibleItems };
    }

    if (name === 'canvas_plan_manifest') {
      if (!args.manifest || typeof args.manifest !== 'object') throw new Error('manifest 객체가 필요합니다.');
      const preview = ctx.canvasCodeApi.plan(args.manifest);
      return {
        creates: preview.creates.map(entry => entry.id),
        updates: preview.updates.map(entry => entry.id),
        deletes: [...preview.deletes],
      };
    }

    if (name === 'canvas_apply_manifest') {
      assertWritableCanvas(ctx);
      if (!args.manifest || typeof args.manifest !== 'object') throw new Error('manifest 객체가 필요합니다.');
      const preview = ctx.canvasCodeApi.plan(args.manifest);
      return ctx.canvasCodeApi.apply(preview);
    }

    if (name === 'canvas_create_object') {
      assertWritableCanvas(ctx);
      const kind = String(args.kind || '').trim();
      if (!kind) throw new Error('kind가 필요합니다.');
      const fields = args.fields && typeof args.fields === 'object' ? args.fields : {};
      const defaults = DEFAULT_CREATE_FIELDS[kind] || { x: 240, y: 180, width: 240, height: 140 };
      const id = args.id ? String(args.id) : makeObjectId(ctx);
      const base = kind === 'terminal' ? { ...defaults, ...fields, kind: 'shape', runtimeRole: 'terminal' } : { kind, ...defaults, ...fields };
      const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: { [id]: base }, remove: [] });
      const applied = ctx.canvasCodeApi.apply(preview);
      return { id, ...applied };
    }

    if (name === 'canvas_update_object') {
      const { key } = assertWritableObject(ctx, args.id);
      const fields = args.fields && typeof args.fields === 'object' ? args.fields : null;
      if (!fields || Array.isArray(fields) || !Object.keys(fields).length) {
        throw new Error('수정할 fields 객체가 필요합니다.');
      }
      const existing = manifest.items?.[key];
      if (!existing) throw new Error(`manifest에서 객체를 찾을 수 없습니다: ${key}`);
      const preview = ctx.canvasCodeApi.plan({
        version: 1,
        mode: 'merge',
        items: { [key]: { ...existing, ...fields } },
        remove: [],
      });
      const applied = ctx.canvasCodeApi.apply(preview);
      return { id: key, ...applied };
    }

    if (name === 'canvas_move_objects') {
      const ids = normalizeIdList(args.ids);
      if (!ids.length) throw new Error('이동할 객체 ID 목록이 필요합니다.');
      const dx = Number(args.dx), dy = Number(args.dy);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('dx와 dy는 유한한 숫자여야 합니다.');
      const updates = {};
      for (const id of ids) {
        const { key } = assertWritableObject(ctx, id);
        const existing = manifest.items?.[key];
        if (!existing) throw new Error(`이동할 수 없는 객체입니다: ${key}`);
        if (Array.isArray(existing.points)) {
          updates[key] = {
            ...existing,
            points: existing.points.map(point => ({ ...point, x: point.x + dx, y: point.y + dy })),
          };
        } else {
          updates[key] = {
            ...existing,
            x: (Number(existing.x) || 0) + dx,
            y: (Number(existing.y) || 0) + dy,
          };
        }
      }
      const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: updates, remove: [] });
      return { ids, dx, dy, ...ctx.canvasCodeApi.apply(preview) };
    }

    if (name === 'canvas_delete_objects') {
      const ids = normalizeIdList(args.ids);
      if (!ids.length) throw new Error('삭제할 객체 ID 목록이 필요합니다.');
      for (const id of ids) assertWritableObject(ctx, id);
      const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: {}, remove: ids });
      return { ids, ...ctx.canvasCodeApi.apply(preview) };
    }

    if (name === 'canvas_connect_objects') {
      assertWritableCanvas(ctx);
      const from = assertReadableObject(ctx, args.from).key;
      const to = assertReadableObject(ctx, args.to).key;
      const id = args.id ? String(args.id) : makeObjectId(ctx);
      let waypoints = null;
      if (args.waypoints != null) {
        if (!Array.isArray(args.waypoints) || args.waypoints.length > MAX_WAYPOINTS || args.waypoints.some(point => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) {
          throw new Error(`waypoints는 {x, y} 픽셀 좌표 ${MAX_WAYPOINTS}개 이하의 배열이어야 합니다.`);
        }
        const items = ctx.getItems() || {};
        if (args.waypoints.length) waypoints = encodeWaypoints(items[from], items[to], args.waypoints.map(point => ({ x: point.x / CANVAS_SPACE.width, y: point.y / CANVAS_SPACE.height })));
      }
      const connector = {
        kind: 'connector',
        from,
        to,
        ...(waypoints ? { waypoints } : {}),
        ...(args.label != null ? { label: String(args.label) } : {}),
        ...(args.color != null ? { color: String(args.color) } : {}),
        ...(args.startHead != null ? { startHead: String(args.startHead) } : {}),
        ...(args.endHead != null ? { endHead: String(args.endHead) } : {}),
      };
      const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: { [id]: connector }, remove: [] });
      return { id, from, to, ...ctx.canvasCodeApi.apply(preview) };
    }

    if (name === 'canvas_set_lock') {
      const ids = normalizeIdList(args.ids);
      if (!ids.length) throw new Error('ids 배열이 필요합니다.');
      if (typeof args.locked !== 'boolean') throw new Error('locked 불리언이 필요합니다.');
      for (const id of ids) assertWritableObject(ctx, id, { allowLocked: true });
      if (typeof ctx.updateItemLocked !== 'function') throw new Error('잠금 변경 기능이 연결되지 않았습니다.');
      ctx.updateItemLocked(ids, args.locked);
      return { ids, locked: args.locked };
    }

    if (name === 'canvas_set_visibility') {
      const ids = normalizeIdList(args.ids);
      if (!ids.length) throw new Error('ids 배열이 필요합니다.');
      if (typeof args.hidden !== 'boolean') throw new Error('hidden 불리언이 필요합니다.');
      for (const id of ids) assertWritableObject(ctx, id);
      if (typeof ctx.updateItemHidden !== 'function') throw new Error('숨김 변경 기능이 연결되지 않았습니다.');
      ctx.updateItemHidden(ids, args.hidden);
      return { ids, hidden: args.hidden };
    }

    if (name === 'canvas_select_objects') {
      const ids = normalizeIdList(args.ids || []);
      for (const id of ids) assertReadableObject(ctx, id);
      ctx.selectItems?.(ids);
      return { selectedIds: ids };
    }

    if (name === 'canvas_focus_object') {
      const { key } = assertReadableObject(ctx, args.id);
      const select = args.select !== false;
      ctx.focusCanvasObject?.(key, { select });
      return { id: key, focused: true, selected: select };
    }

    if (name === 'canvas_highlight_object') {
      const { key } = assertReadableObject(ctx, args.id);
      const mode = args.mode === 'toggle' ? 'toggle' : 'pulse';
      ctx.highlightObject?.(key, mode);
      return { id: key, mode, highlighted: true };
    }

    if (name === 'canvas_get_settings') {
      const settings = ctx.settings || {};
      return {
        canvas_id: ctx.canvasId != null ? String(ctx.canvasId) : null,
        canvas_name: settings.canvas_name || ctx.canvasName || '',
        description: settings.description || '',
        visibility: settings.visibility || 'private',
        initial_group: settings.initial_group || 'default',
        can_manage: Boolean(settings.can_manage),
        settings_revision: settings.settings_revision ?? 0,
        group_permissions: settings.group_permissions || {},
        participants: settings.participants || [],
      };
    }

    if (name === 'canvas_update_settings') {
      if (!ctx.settings?.can_manage) throw new Error('캔버스 설정은 관리자만 변경할 수 있습니다.');
      if (ctx.watching) throw new Error('관전 모드에서는 설정을 변경할 수 없습니다.');
      const field = String(args.field || '');
      if (!['canvas_name', 'description', 'visibility', 'initial_group'].includes(field)) {
        throw new Error(`지원하지 않는 설정 필드입니다: ${field}`);
      }
      if (typeof args.value !== 'string') throw new Error('value 문자열이 필요합니다.');
      if (typeof ctx.sendSettings !== 'function') throw new Error('설정 변경 채널이 연결되지 않았습니다.');
      await ctx.sendSettings(field, args.value);
      return { field, value: args.value, updated: true };
    }

    if (name === 'canvas_execute_code') {
      const { key, item } = assertReadableObject(ctx, args.id);
      if (ctx.watching) throw new Error('관전 모드에서는 코드를 실행할 수 없습니다.');
      if (ctx.canExecuteItem ? !ctx.canExecuteItem(item) : !canUseItem(item, ctx.capabilities, 'execute')) {
        throw new Error(EXECUTE_DENIED);
      }
      if (!ctx.runtimeStore) throw new Error('런타임 실행 스토어가 연결되지 않았습니다.');
      const isExecutor = item.kind === 'shape' && item.runtimeRole === 'executor';
      if (!isExecutor && !isBlueprintCode(item)) {
        throw new Error('실행 객체(executor) 또는 코드 객체만 실행할 수 있습니다.');
      }
      if (isExecutor) await ctx.runtimeStore.run(key);
      else await ctx.runtimeStore.runCode(key);
      return { id: key, executed: true, state: ctx.runtimeStore.get(key) };
    }

    throw new Error(`Unknown MCP tool: ${name}`);
  }

  async function readResource(uri) {
    const ctx = getContext();
    if (uri === 'canvas://summary') return callTool('canvas_get_summary', {});
    if (uri === 'canvas://manifest') return callTool('canvas_export_manifest', {});
    if (uri === 'canvas://settings') return callTool('canvas_get_settings', {});
    if (uri === 'canvas://selection') {
      const selectedIds = ctx.getSelectedIds?.() || [];
      const manifest = ctx.canvasCodeApi?.read ? ctx.canvasCodeApi.read() : { items: {} };
      return {
        selectedIds,
        objects: selectedIds
          .map(id => {
            const item = ctx.getItems()?.[id];
            if (!item || !canUseItem(item, ctx.capabilities, 'read')) return null;
            return { id, item: manifest.items?.[id] || item };
          })
          .filter(Boolean),
      };
    }
    if (uri === 'canvas://participants') {
      return {
        participants: ctx.participants || ctx.settings?.participants || [],
        online: ctx.onlineParticipants || [],
      };
    }
    throw new Error(`Unknown MCP resource: ${uri}`);
  }

  const handleJsonRpc = createMcpRpcDispatcher({
    callTool,
    readResource,
  });

  return {
    listTools: () => CANVAS_MCP_TOOLS,
    listResources: () => CANVAS_MCP_RESOURCES,
    callTool,
    readResource,
    handleJsonRpc,
  };
}
