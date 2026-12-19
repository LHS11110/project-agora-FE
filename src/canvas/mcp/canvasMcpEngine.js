import { isFlow, newFlow } from '../flow/model.js';
import { CANVAS_SPACE } from '../canvasSpace.js';
import { MAX_WAYPOINTS, encodeWaypoints } from '../connectors/waypoints.js';
import { isBlueprintCode } from '../runtime/blueprintGraph.js';
import { canUseCanvas, canUseItem, EXECUTE_DENIED, WRITE_DENIED } from '../permissions/access.js';
import { isObjectLocked, OBJECT_LOCK_MESSAGE } from '../locks/objectLock.js';
import {
  formatJsonRule,
  ruleFileFormat,
  serializeMarkdownMatrix,
  serializeYamlRule,
} from '../agentRules/agentRulesFormats.js';
import {
  DEFAULT_AGENT_RULES_ROOT,
  buildAgentRulesPatch,
  createRuleFolder,
  deleteRuleEntry,
  describeRuleEntry,
  findRuleEntry,
  isAgentRulesObject,
  joinRulePath,
  newAgentRulesObject,
  normalizeRulePath,
  readAgentRulesData,
  renameRuleEntry,
  searchRuleFiles,
  upsertRuleFile,
} from '../agentRules/agentRulesModel.js';
import { buildCodeVizPatch, isCodeVizObject, newCodeVizObject, readCodeVizData } from '../codeViz/codeVizModel.js';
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
  'agent-flow': { ...newFlow(), x: 220, y: 160, width: 896, height: 540 },
  'agent-rules': { kind: 'shape', shapeType: 'rectangle', ...newAgentRulesObject(), x: 220, y: 160, width: 928, height: 440 },
  'code-viz': { kind: 'shape', shapeType: 'rectangle', ...newCodeVizObject(), x: 200, y: 150, width: 992, height: 480 },
});

function effectiveRoleOf(item) {
  if (item?.runtimeRole) return item.runtimeRole;
  if (isFlow(item)) return 'agent-flow';
  if (isAgentRulesObject(item)) return 'agent-rules';
  if (isCodeVizObject(item)) return 'code-viz';
  return '';
}

function summarizeObject(id, item, exported) {
  const source = exported || item || {};
  const role = effectiveRoleOf(item);
  const rulesMeta = isAgentRulesObject(item) ? readAgentRulesData(item) : null;
  const vizMeta = isCodeVizObject(item) ? readCodeVizData(item) : null;
  return {
    id,
    kind: item?.kind || source.kind,
    ...(role ? { runtimeRole: role } : {}),
    ...(item?.shapeType ? { shapeType: item.shapeType } : {}),
    ...(item?.title ? { title: item.title } : {}),
    ...(rulesMeta ? { title: rulesMeta.title, agentRulesRoot: rulesMeta.root || DEFAULT_AGENT_RULES_ROOT, ruleFileCount: rulesMeta.files.filter(e => e.kind === 'file').length } : {}),
    ...(vizMeta ? { title: vizMeta.title || 'Code & Proof Visualizer', vizLanguage: vizMeta.language, vizPreset: vizMeta.preset || '' } : {}),
    ...(item?.label ? { label: item.label } : {}),
    ...(item?.text && !rulesMeta && !vizMeta ? { textPreview: String(item.text).slice(0, 120) } : {}),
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
  const rulesMeta = isAgentRulesObject(item) ? readAgentRulesData(item) : null;
  const vizMeta = isCodeVizObject(item) ? readCodeVizData(item) : null;
  return [
    id,
    item?.kind,
    effectiveRoleOf(item),
    item?.title,
    item?.label,
    item?.text,
    item?.code,
    item?.formula,
    item?.filename,
    item?.url,
    item?.groupTitle,
    item?.questionPrompt,
    rulesMeta?.title,
    rulesMeta?.root,
    ...(rulesMeta ? rulesMeta.files.flatMap(e => [e.path, e.content]) : []),
    vizMeta?.title,
    vizMeta?.language,
    vizMeta?.code,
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
        const role = effectiveRoleOf(item);
        const key = role ? `${item.kind}:${role}` : item.kind;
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
        if (runtimeRole && effectiveRoleOf(item) !== runtimeRole) continue;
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
      let base;
      if (kind === 'terminal') {
        base = { ...defaults, ...fields, kind: 'shape', runtimeRole: 'terminal' };
      } else if (kind === 'agent-rules') {
        const { agentRulesTitle, agentRulesRoot, agentRulesDefaultMode, agentRulesActivePath, agentRulesFiles, runtimeRole: _rr, ...restFields } = fields;
        base = {
          ...defaults,
          ...restFields,
          kind: 'shape',
          shapeType: 'rectangle',
          ...newAgentRulesObject({
            title: agentRulesTitle ?? fields.title,
            root: agentRulesRoot,
            defaultMode: agentRulesDefaultMode,
            activePath: agentRulesActivePath,
            files: agentRulesFiles,
          }),
        };
      } else if (kind === 'code-viz') {
        const { vizTitle, vizLanguage, vizPreset, vizCode, vizTab, vizStep, runtimeRole: _rr, ...restFields } = fields;
        base = {
          ...defaults,
          ...restFields,
          kind: 'shape',
          shapeType: 'rectangle',
          ...newCodeVizObject({
            title: vizTitle ?? fields.title,
            language: vizLanguage ?? fields.language,
            preset: vizPreset,
            code: vizCode ?? fields.code,
            tab: vizTab,
            step: vizStep,
          }),
        };
      } else {
        base = { kind, ...defaults, ...fields };
      }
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
      let nextItem;
      if (isAgentRulesObject(existing)) {
        const {
          agentRulesTitle, agentRulesRoot, agentRulesDefaultMode, agentRulesActivePath, agentRulesFiles,
          runtimeRole: _rr, ...restFields
        } = fields;
        const hasRulesField = agentRulesTitle !== undefined || agentRulesRoot !== undefined
          || agentRulesDefaultMode !== undefined || agentRulesActivePath !== undefined
          || agentRulesFiles !== undefined || restFields.title !== undefined;
        const encoded = hasRulesField ? buildAgentRulesPatch(existing, {
          ...(agentRulesTitle !== undefined ? { agentRulesTitle } : restFields.title !== undefined ? { title: restFields.title } : {}),
          ...(agentRulesRoot !== undefined ? { agentRulesRoot } : {}),
          ...(agentRulesDefaultMode !== undefined ? { agentRulesDefaultMode } : {}),
          ...(agentRulesActivePath !== undefined ? { agentRulesActivePath } : {}),
          ...(agentRulesFiles !== undefined ? { agentRulesFiles } : {}),
        }) : {};
        nextItem = { ...existing, ...restFields, ...encoded };
        delete nextItem.runtimeRole;
        delete nextItem.agentRulesTitle;
        delete nextItem.agentRulesRoot;
        delete nextItem.agentRulesDefaultMode;
        delete nextItem.agentRulesActivePath;
        delete nextItem.agentRulesFiles;
      } else if (isCodeVizObject(existing)) {
        const {
          vizTitle, vizLanguage, vizPreset, vizCode, vizTab, vizStep,
          runtimeRole: _rr, ...restFields
        } = fields;
        const hasVizField = vizTitle !== undefined || vizLanguage !== undefined || vizPreset !== undefined
          || vizCode !== undefined || vizTab !== undefined || vizStep !== undefined
          || restFields.title !== undefined || restFields.language !== undefined || restFields.code !== undefined;
        const encoded = hasVizField ? buildCodeVizPatch(existing, {
          ...(vizTitle !== undefined ? { vizTitle } : restFields.title !== undefined ? { title: restFields.title } : {}),
          ...(vizLanguage !== undefined ? { vizLanguage } : restFields.language !== undefined ? { language: restFields.language } : {}),
          ...(vizPreset !== undefined ? { vizPreset } : {}),
          ...(vizCode !== undefined ? { vizCode } : restFields.code !== undefined ? { code: restFields.code } : {}),
          ...(vizTab !== undefined ? { vizTab } : {}),
          ...(vizStep !== undefined ? { vizStep } : {}),
        }) : {};
        nextItem = { ...existing, ...restFields, ...encoded };
        delete nextItem.runtimeRole;
        delete nextItem.vizTitle;
        delete nextItem.vizLanguage;
        delete nextItem.vizPreset;
        delete nextItem.vizCode;
        delete nextItem.vizTab;
        delete nextItem.vizStep;
      } else {
        nextItem = { ...existing, ...fields };
      }
      const preview = ctx.canvasCodeApi.plan({
        version: 1,
        mode: 'merge',
        items: { [key]: nextItem },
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

    if (name === 'canvas_agent_rules') {
      const op = String(args.operation || '');
      const readableRuleSets = () => readableEntries(ctx).filter(([, item]) => isAgentRulesObject(item));
      const resolveRuleSet = (idArg, { writable = false } = {}) => {
        if (idArg != null && String(idArg).trim()) {
          const found = writable ? assertWritableObject(ctx, idArg) : assertReadableObject(ctx, idArg);
          if (!isAgentRulesObject(found.item)) throw new Error(`에이전트 규칙 객체가 아닙니다: ${found.key}`);
          return found;
        }
        const sets = readableRuleSets();
        if (sets.length === 1) {
          const [onlyId] = sets[0];
          return writable ? assertWritableObject(ctx, onlyId) : assertReadableObject(ctx, onlyId);
        }
        if (!sets.length) throw new Error('캔버스에 에이전트 규칙 객체가 없습니다.');
        throw new Error('여러 개의 에이전트 규칙 객체가 있습니다. id를 지정해주세요.');
      };

      if (op === 'list_sets') {
        const sets = readableRuleSets().map(([id, item]) => {
          const data = readAgentRulesData(item);
          return {
            id,
            title: data.title || 'Agent Rules',
            root: data.root || DEFAULT_AGENT_RULES_ROOT,
            defaultMode: data.defaultMode || 'matrix',
            activePath: data.activePath || '',
            folderCount: data.files.filter(e => e.kind === 'folder').length,
            fileCount: data.files.filter(e => e.kind === 'file').length,
            paths: data.files.map(e => e.path),
          };
        });
        return { count: sets.length, ruleSets: sets };
      }

      if (op === 'list_files') {
        const targets = args.id ? [resolveRuleSet(args.id)] : readableRuleSets().map(([key, item]) => ({ key, item }));
        const prefix = args.prefix ? normalizeRulePath(args.prefix) : '';
        const fmt = args.format ? String(args.format) : '';
        const ruleSets = targets.map(({ key, item }) => {
          const data = readAgentRulesData(item);
          const entries = data.files
            .filter(entry => {
              if (prefix && prefix !== '/' && entry.path !== prefix && !entry.path.startsWith(`${prefix}/`)) return false;
              if (fmt && (entry.kind !== 'file' || ruleFileFormat(entry.path) !== fmt)) return false;
              return true;
            })
            .map(entry => describeRuleEntry(entry, { includeContent: false, includeParsed: false }));
          return {
            id: key,
            title: data.title || 'Agent Rules',
            root: data.root || DEFAULT_AGENT_RULES_ROOT,
            entries,
          };
        });
        return { count: ruleSets.length, ruleSets };
      }

      if (op === 'get_file') {
        if (!args.path) throw new Error('path 문자열이 필요합니다.');
        const cleanPath = normalizeRulePath(args.path);
        const candidates = args.id ? [resolveRuleSet(args.id)] : readableRuleSets().map(([key, item]) => ({ key, item }));
        for (const { key, item } of candidates) {
          const data = readAgentRulesData(item);
          const entry = findRuleEntry(data.files, cleanPath);
          if (entry && entry.kind === 'file') {
            return {
              id: key,
              title: data.title || 'Agent Rules',
              root: data.root || DEFAULT_AGENT_RULES_ROOT,
              workspacePath: joinRulePath(data.root || DEFAULT_AGENT_RULES_ROOT, entry.path),
              file: describeRuleEntry(entry, { includeContent: true, includeParsed: true }),
            };
          }
        }
        throw new Error(`규칙 파일을 찾을 수 없습니다: ${cleanPath}`);
      }

      if (op === 'search') {
        const query = String(args.query || '');
        const targets = args.id ? [resolveRuleSet(args.id)] : readableRuleSets().map(([key, item]) => ({ key, item }));
        const matches = targets.flatMap(({ key, item }) => {
          const data = readAgentRulesData(item);
          return searchRuleFiles(data.files, query).map(file => ({
            id: key,
            title: data.title || 'Agent Rules',
            root: data.root || DEFAULT_AGENT_RULES_ROOT,
            ...file,
          }));
        });
        return { query, count: matches.length, matches };
      }

      if (op === 'export_bundle') {
        const targets = args.id ? [resolveRuleSet(args.id)] : readableRuleSets().map(([key, item]) => ({ key, item }));
        const filesMap = {};
        const summaryBlocks = [];
        const ruleSets = targets.map(({ key, item }) => {
          const data = readAgentRulesData(item);
          const root = data.root || DEFAULT_AGENT_RULES_ROOT;
          const entries = data.files;
          const files = entries
            .filter(e => e.kind === 'file')
            .map(entry => {
              const fullPath = joinRulePath(root, entry.path);
              filesMap[fullPath] = entry.content || '';
              summaryBlocks.push(`<!-- ${fullPath} -->\n${entry.content || ''}`);
              return {
                workspacePath: fullPath,
                ...describeRuleEntry(entry, { includeContent: true, includeParsed: true }),
              };
            });
          return {
            id: key,
            title: data.title || 'Agent Rules',
            root,
            defaultMode: data.defaultMode || 'matrix',
            activePath: data.activePath || '',
            folders: entries.filter(e => e.kind === 'folder').map(e => e.path),
            files,
          };
        });
        return {
          count: ruleSets.length,
          ruleSets,
          filesByWorkspacePath: filesMap,
          combinedText: summaryBlocks.join('\n\n'),
        };
      }

      if (op === 'create_set') {
        assertWritableCanvas(ctx);
        if (!ctx.canvasCodeApi?.plan || !ctx.canvasCodeApi?.apply) throw new Error('매니페스트 적용 기능이 연결되지 않았습니다.');
        const id = args.id ? String(args.id) : makeObjectId(ctx);
        const definition = {
          kind: 'shape',
          shapeType: 'rectangle',
          ...newAgentRulesObject({
            title: args.title,
            root: args.root,
            defaultMode: args.defaultMode,
          }),
          x: Number.isFinite(args.x) ? args.x : 220,
          y: Number.isFinite(args.y) ? args.y : 160,
          width: Number.isFinite(args.width) ? args.width : 928,
          height: Number.isFinite(args.height) ? args.height : 440,
          ...(ctx.permission != null ? { permission: ctx.permission } : {}),
        };
        const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: { [id]: definition }, remove: [] });
        return { id, ...ctx.canvasCodeApi.apply(preview) };
      }

      if (op === 'upsert_file') {
        if (!args.path) throw new Error('path 문자열이 필요합니다.');
        if (!ctx.canvasCodeApi?.plan || !ctx.canvasCodeApi?.apply) throw new Error('매니페스트 적용 기능이 연결되지 않았습니다.');
        const { key, item } = resolveRuleSet(args.id, { writable: true });
        const data = readAgentRulesData(item);
        const cleanPath = normalizeRulePath(args.path);
        const fmt = ruleFileFormat(cleanPath);
        let content;
        let mode = args.mode;
        if (args.matrix && typeof args.matrix === 'object') {
          content = serializeMarkdownMatrix(args.matrix);
          mode = mode || 'matrix';
        } else if (args.data !== undefined && (fmt === 'json' || fmt === 'yaml')) {
          content = fmt === 'json' ? formatJsonRule(args.data) : serializeYamlRule(args.data);
        } else if (typeof args.content === 'string') {
          content = args.content;
        } else {
          throw new Error('content, matrix 또는 data 중 하나가 필요합니다.');
        }
        const nextFiles = upsertRuleFile(data.files, cleanPath, content, mode);
        const encoded = buildAgentRulesPatch(item, { agentRulesFiles: nextFiles, agentRulesActivePath: cleanPath });
        const preview = ctx.canvasCodeApi.plan({
          version: 1,
          mode: 'merge',
          items: { [key]: encoded },
          remove: [],
        });
        const applied = ctx.canvasCodeApi.apply(preview);
        const savedEntry = findRuleEntry(nextFiles, cleanPath);
        return { id: key, path: cleanPath, file: describeRuleEntry(savedEntry, { includeContent: false, includeParsed: true }), ...applied };
      }

      if (op === 'create_folder') {
        if (!args.path) throw new Error('path 문자열이 필요합니다.');
        if (!ctx.canvasCodeApi?.plan || !ctx.canvasCodeApi?.apply) throw new Error('매니페스트 적용 기능이 연결되지 않았습니다.');
        const { key, item } = resolveRuleSet(args.id, { writable: true });
        const data = readAgentRulesData(item);
        const cleanPath = normalizeRulePath(args.path);
        const nextFiles = createRuleFolder(data.files, cleanPath);
        const encoded = buildAgentRulesPatch(item, { agentRulesFiles: nextFiles });
        const preview = ctx.canvasCodeApi.plan({ version: 1, mode: 'merge', items: { [key]: encoded }, remove: [] });
        return { id: key, path: cleanPath, ...ctx.canvasCodeApi.apply(preview) };
      }

      if (op === 'rename_entry') {
        if (!args.path || !args.newPath) throw new Error('path와 newPath가 필요합니다.');
        if (!ctx.canvasCodeApi?.plan || !ctx.canvasCodeApi?.apply) throw new Error('매니페스트 적용 기능이 연결되지 않았습니다.');
        const { key, item } = resolveRuleSet(args.id, { writable: true });
        const data = readAgentRulesData(item);
        const from = normalizeRulePath(args.path);
        const to = normalizeRulePath(args.newPath);
        const nextFiles = renameRuleEntry(data.files, from, to);
        const nextActive = data.activePath === from ? to : (data.activePath || '');
        const encoded = buildAgentRulesPatch(item, { agentRulesFiles: nextFiles, ...(nextActive ? { agentRulesActivePath: nextActive } : {}) });
        const preview = ctx.canvasCodeApi.plan({
          version: 1,
          mode: 'merge',
          items: { [key]: encoded },
          remove: [],
        });
        return { id: key, from, to, ...ctx.canvasCodeApi.apply(preview) };
      }

      if (op === 'delete_entry') {
        if (!args.path) throw new Error('path 문자열이 필요합니다.');
        if (!ctx.canvasCodeApi?.plan || !ctx.canvasCodeApi?.apply) throw new Error('매니페스트 적용 기능이 연결되지 않았습니다.');
        const { key, item } = resolveRuleSet(args.id, { writable: true });
        const data = readAgentRulesData(item);
        const cleanPath = normalizeRulePath(args.path);
        const nextFiles = deleteRuleEntry(data.files, cleanPath);
        const nextActive = nextFiles.some(e => e.kind === 'file' && e.path === data.activePath)
          ? data.activePath
          : (nextFiles.find(e => e.kind === 'file')?.path || '');
        const encoded = buildAgentRulesPatch(item, { agentRulesFiles: nextFiles, agentRulesActivePath: nextActive });
        const preview = ctx.canvasCodeApi.plan({
          version: 1,
          mode: 'merge',
          items: { [key]: encoded },
          remove: [],
        });
        return { id: key, deletedPath: cleanPath, ...ctx.canvasCodeApi.apply(preview) };
      }

      throw new Error(`지원하지 않는 canvas_agent_rules operation입니다: ${op}`);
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
    if (uri === 'canvas://agent-rules') {
      return callTool('canvas_agent_rules', { operation: 'export_bundle' });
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
