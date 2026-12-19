import { isFlow, jobs, work } from '../src/canvas/flow/model.js';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { initializeWasm } from '@automerge/automerge/slim';
import { connectedImageIds, isContainer } from '../src/canvas/containers/containerModel.js';
import { deploymentRequest } from '../src/canvas/containers/kubernetes.js';
import { desiredKube, isKubeObject, kubeRequest, kubeSurroundings } from '../src/canvas/containers/kubeModel.js';
import { exportManifest, planManifest } from '../src/canvas/asCode/manifest.js';
import { assemblyProblem, claimOrder, isAssembler, openOrders, submitProduct } from '../src/canvas/assembly/assemblyModel.js';
import { createCanvasMcpEngine } from '../src/canvas/mcp/canvasMcpEngine.js';
import { writeObjectVisibilityPatch } from '../src/canvas/styling/objectStyleModel.js';
import { assertObjectOperations } from '../src/canvas/locks/objectLock.js';
import { canUseItem, assertAccessOperations } from '../src/canvas/permissions/access.js';

export const serviceToken = /^agora_(agent|bot)_([1-9]\d{0,9})\.[\w-]{43}$/;
let wasm;
const clientId = randomUUID();

// A fresh broker connection per call binds the snapshot and commit to one identity.
// Never replay a mutation on disconnect: its durable outcome may be unknown.
export function brokerCall(url, canvasId, userId, clientId, build, Socket = WebSocket) {
  return new Promise((resolve, reject) => {
    const socket = new Socket(url);
    const requestId = randomUUID();
    let pending;
    const finish = (error, data) => {
      clearTimeout(timer);
      socket.onmessage = socket.onclose = socket.onerror = null;
      socket.close();
      if (error) reject(error);
      else resolve(data);
    };
    const timer = setTimeout(() => finish(new Error('Canvas request timed out. Check current state before retrying.')), 30000);
    socket.onclose = socket.onerror = () => finish(new Error('Canvas connection closed'));
    socket.onmessage = async ({ data }) => {
      try {
        const event = JSON.parse(data);
        if (event.type === 'canvas_access_revoked' || event.type === 'error') throw Error(event.code || 'Access denied');
        if (event.type === 'init_items' && !pending) {
          if (String(event.canvas_id) !== canvasId || String(event.sync_user_id) !== userId ||
              event.client_id !== clientId || event.sync_protocol !== 2 || !Number.isSafeInteger(event.accepted_count)) {
            throw Error('Canvas identity mismatch');
          }
          pending = await build(event);
          if (!pending.message) return finish(null, pending.result);
          socket.send(JSON.stringify({ ...pending.message, client_id: clientId, request_id: requestId }));
        } else if (pending && event.request_id === requestId) {
          if (event.ok === false) throw Error(event.code || 'Canvas operation rejected');
          if (event.type === 'chat_history' || (event.type === 'event_ack' && event.event_type === 'chat')) finish(null, event);
          if (['canvas_context_result','ide_context_result'].includes(event.type) && event.ok) finish(null, { views: event.views });
          if (event.type === 'runtime_result' && event.ok) finish(null, event.result);
          if (event.type === 'canvas_settings_result' && event.ok) finish(null, event.settings);
          if (event.type === 'canvas_result' && event.ok) finish(null, pending.result);
        }
      } catch (error) { finish(error); }
    };
  });
}

export async function buildOperation(snapshot, name, args = {}, uri, passwordGrant, actor) {
  const canvas = name === 'canvas_context' || name === 'canvas_capture';
  if (canvas || name === 'canvas_ide_context' || name === 'canvas_ide_capture') {
    const image = name.endsWith('_capture');
    if ((image || args.userId != null) && !/^[1-9]\d{0,9}$/.test(String(args.userId))) throw Error('Invalid userId');
    return { message: { type: canvas ? 'canvas_context_get' : 'ide_context_get', image, userId: args.userId == null ? null : String(args.userId) } };
  }
  const items = Object.fromEntries(Object.entries(snapshot.items).filter(([, item]) => item && item.kind !== 'host-tombstone'));
  if (name === 'canvas_kubernetes') {
    const item = items[args.id];
    let body;
    if (isKubeObject(item)) {
      const op = args.operation, extra = {};
      if (op === 'apply') {
        const { links, view } = kubeSurroundings(items, args.id);
        Object.assign(extra, desiredKube(item, links, view));
        if (item.runtimeRole === 'kube-deployment') extra.replicas = args.replicas ?? item.kubeReplicas;
      } else if (op === 'scale') extra.replicas = args.replicas;
      else if (op === 'logs' || op === 'pod_delete') extra.pod = args.pod;
      else if (op === 'request') extra.path = args.path || '/';
      body = kubeRequest(args.id, op, { version: args.version }, extra);
    } else if (isContainer(item)) {
      const ids = connectedImageIds(items, args.id);
      body = deploymentRequest(args.id, args.operation, {version: args.version}, args.replicas,
        item, ids.length === 1 ? items[ids[0]] : null);
    } else throw Error('Container or Kubernetes object required');
    return { message: { type: 'runtime_execute', action: 'service', service: {
      operation: 'api', method: 'POST', path: '/runtime/kubernetes', body: { ...body, passwordGrant },
    } } };
  }
  if (name === 'canvas_chat_history' || name === 'canvas_send_chat') {
    if (Boolean(args.object_id) === Boolean(args.room_id)) throw Error('Specify exactly one room_id or object_id');
    const target = args.object_id ? { object_id: args.object_id } : { room_id: args.room_id };
    if (name === 'canvas_chat_history') return { message: { type: 'chat_history', ...target, limit: 50 } };
    if (typeof args.text !== 'string' || !args.text.trim()) throw Error('Message text required');
    return { message: { type: 'chat', ...target, text: args.text } };
  }
  if (name === 'canvas_execute_code') {
    const item = items[args.id];
    if (!item || !(item.kind === 'code' || (item.kind === 'text' && item.renderMode === 'code'))) throw Error('Code object required');
    return { message: { type: 'runtime_execute', action: 'execute', object_id: args.id,
      language: item.language, code: item.kind === 'code' ? item.code : item.text } };
  }
  const operations = [];
  const patch = (id, fields) => {
    const previous = items[id];
    const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
      JSON.stringify(previous[key]) !== JSON.stringify(value)));
    const textChanged = ('text' in changes || 'code' in changes) && ['text','note','code'].includes(previous.kind);
    if (Object.keys(changes).length) operations.push({
      action: 'patch', id, patch: changes,
      unset: textChanged ? ['automerge_snapshot', 'automerge_changes'] : [],
      expected_revision: previous.__broker_revision ?? 0,
    });
  };
  if (name === 'canvas_flow') {
    if (!actor) throw Error('Agent identity required');
    if (args.operation === 'list') {
      const tasks = [], invalid = [];
      for (const [id,item] of Object.entries(items)) {
        if (!isFlow(item) || item.locked || !canUseItem(item, snapshot) || (args.id != null && args.id !== id)) continue;
        try { tasks.push(...jobs(item,id,actor)); } catch { invalid.push(id); }
      }
      return { result: { actor, tasks, invalid } };
    }
    const flow = work(items[args.id], args, actor, randomUUID());
    patch(args.id, { text: JSON.stringify(flow) });
    assertAccessOperations(items, operations, snapshot);
    assertObjectOperations(items, operations);
    const { state, claim } = flow.nodes.find(n => n.id === args.node);
    return { result: { state, claim }, message: { type: 'canvas_ops', request_count: snapshot.accepted_count + 1, operations } };
  }
  if (name === 'canvas_assembly') {
    if (args.operation === 'list') {
      const ids = args.id != null ? [String(args.id)] : Object.keys(items);
      return { result: { orders: ids.filter(id => isAssembler(items[id])).flatMap(id => openOrders(items, id)) } };
    }
    if (!isAssembler(items[args.id])) throw Error('Assembler object required');
    const changes = args.operation === 'claim' ? claimOrder(items, String(args.id), args.order, { agent: 'AI 에이전트' })
      : args.operation === 'submit' ? submitProduct(items, String(args.id), args.order, { code: args.code, filename: args.filename, language: args.language }, { productId: randomUUID() })
      : null;
    if (!changes) throw Error('Unknown assembly operation');
    let productId = null;
    for (const [id, item] of Object.entries(changes)) {
      const problem = assemblyProblem(item);
      if (problem) throw Error(problem);
      if (item.assemblyProduct) productId = id;
      if (items[id]) patch(id, item);
      else operations.push({ action: 'create', id, patch: item });
    }
    assertAccessOperations(items, operations, snapshot);
    assertObjectOperations(items, operations);
    const result = args.operation === 'claim' ? { order: args.order, status: 'coding' } : { order: args.order, status: 'review', productId };
    return { result, message: { type: 'canvas_ops', request_count: snapshot.accepted_count + 1, operations } };
  }
  const engine = createCanvasMcpEngine({
    canvasId: snapshot.canvas_id, canvasName: snapshot.canvas_name, capabilities: snapshot,
    editable: true, connection: 'connected', canWriteCanvas: snapshot.is_admin || snapshot.write_groups.length > 0,
    settings: { can_manage: snapshot.is_admin }, getItems: () => items,
    updateItemLocked: (ids, locked) => ids.forEach(id => patch(id, { locked })),
    updateItemHidden: (ids, hidden) => ids.forEach(id => {
      const fields = writeObjectVisibilityPatch(items[id], hidden ? { hidden } : { hidden, revealAfterAnimation: false });
      if (!fields) throw Error('Object does not support visibility changes');
      patch(id, fields);
    }),
    canvasCodeApi: {
      read: () => exportManifest(items),
      plan: source => planManifest(source, items, snapshot.member_groups ?? snapshot.groups),
      apply({ creates, updates, deletes }) {
        for (const { id, item } of creates) operations.push({ action: 'create', id, patch: item });
        for (const { id, item } of updates) patch(id, item);
        for (const id of deletes) operations.push({ action: 'delete', id, expected_revision: items[id].__broker_revision ?? 0 });
        return { created: creates.length, updated: updates.length, deleted: deletes.length };
      },
    },
  });
  const result = uri ? await engine.readResource(uri) : await engine.callTool(name, args);
  if (!operations.length) return { result };
  assertAccessOperations(items, operations, snapshot);
  assertObjectOperations(items, operations);
  return { result, message: { type: 'canvas_ops', request_count: snapshot.accepted_count + 1, operations } };
}

export function createAgentApi({ apiBaseUrl = process.env.AGORA_API_BASE_URL, canvasId = process.env.AGORA_CANVAS_ID,
  userToken = process.env.AGORA_USER_TOKEN, token = process.env.AGORA_AGENT_TOKEN || process.env.AGORA_BOT_TOKEN, password = process.env.AGORA_CANVAS_PASSWORD } = {}) {
  canvasId = String(canvasId || '');
  const identity = serviceToken.exec(token || '');
  async function api(path, body) {
    if (!userToken || !identity || !/^[1-9]\d*$/.test(canvasId) || !apiBaseUrl) throw Error('AGORA_API_BASE_URL, AGORA_CANVAS_ID AGORA_USER_TOKEN and a canvas agent or bot token are required');
    const origin = new URL(apiBaseUrl);
    if (origin.protocol !== 'https:' && !['localhost','127.0.0.1','[::1]'].includes(origin.hostname)) throw Error('HTTPS required');
    const response = await fetch(origin.origin + '/api/canvases/' + canvasId + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'X-Agora-User-Token': userToken, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error('Canvas API HTTP ' + response.status);
    return response.json();
  }
  async function run(name, args = {}, uri) {
    if (name === 'canvas_get_settings' || uri === 'canvas://settings') return api('/settings');
    if (uri === 'canvas://participants') return { participants: (await api('/settings')).participants };

    const access = await api('/access', password ? { password } : {});

    if (!access.canvas_access_token || !/^\d+$/.test(access.ws_port)) throw Error('Missing canvas access grant');
    const url = new URL('/wss/port/' + access.ws_port + '/canvas/' + canvasId, apiBaseUrl);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.search = new URLSearchParams({ token: access.canvas_access_token, client_id: clientId });
    if (name === 'canvas_update_settings') {
      const settings = await api('/settings');
      const field = args.field === 'canvas_name' ? 'name' : args.field === 'initial_group' ? 'group_initial' : args.field;
      const value = args.field === 'initial_group' ? { name: args.value } : args.value;
      const message = { type: 'canvas_settings_update', expected_revision: settings.settings_revision, field, value };
      if (['participant_add','participant_remove'].includes(field)) {
        message.nickname = value.nickname;
        message.tag_number = value.tag_number;
        if (value.group) message.group = value.group;
      }
      return brokerCall(url, canvasId, identity[2], clientId, () => ({ message }));
    }
    wasm ??= readFile(new URL(import.meta.resolve('@automerge/automerge/automerge.wasm'))).then(bytes => initializeWasm(bytes));
    await wasm;
    return brokerCall(url, canvasId, identity[2], clientId, snapshot => buildOperation(snapshot, name, args, uri, access.canvas_password_token, identity[1] + '_' + identity[2]));
  }
  return { callTool: run, readResource: uri => run(null, {}, uri) };
}
