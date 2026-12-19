import { applyItemDelta, operationForWire } from './itemDelta.js';
import { OBJECT_LOCK_MESSAGE } from '../locks/objectLock.js';
import { itemSnapshot, changeItems } from '../itemSnapshots.js';
import { operationIds, translateItem, splitTranslation, TRANSLATE_MAX_IDS } from '../host/hostOperations.js';
import { createId } from '../canvasIds.js';

const textEncoder = new TextEncoder();
// A move is committed as translate operations of at most this many ids, so that each
// stays far below the server's 8 MiB operation limit (an id is ~40 bytes on the wire).
export const TRANSLATE_CHUNK_IDS = TRANSLATE_MAX_IDS;
// The point base is an immutable snapshot of committed points; cloning it for
// every in-flight request would copy the whole stroke again.
const cloneForFlight = operation => {
  if (!operation.pointsBase) return structuredClone(operation);
  const { pointsBase, ...rest } = operation;
  return { ...structuredClone(rest), pointsBase };
};
// Queue accounting re-measures the tail operation on every merge; a long stroke
// would otherwise be serialised once more per 30 Hz save just to recount it.
const wireSizes = new WeakMap();
const opWireBytes = (operation, deltaEdits, pointDeltas = false) => {
  const cached = wireSizes.get(operation);
  if (cached && cached.deltaEdits === deltaEdits && cached.pointDeltas === pointDeltas) return cached.bytes;
  const bytes = textEncoder.encode(JSON.stringify(operationForWire(operation, deltaEdits, pointDeltas))).length;
  wireSizes.set(operation, { deltaEdits, pointDeltas, bytes });
  return bytes;
};

// One ordered, retryable mutation in flight. The durable server receipt and
// snapshot counter distinguish a lost acknowledgement from an unsaved edit.
export class ServerCanvasSession {
  constructor(options) {
    Object.assign(this, options);
    this.clientId = createId(); this.items = itemSnapshot({}); this.revision = 0;
    this.count = 0; this.queue = []; this.flight = null; this.ready = false;
    this.seeded = false; this.syncAt = 0; this.sentAt = 0; this.nextAt = 0;
    this.queuedBytes = 0;
  }
  // Shown, never submitted: queued edits, this user's drag, and other people's live drags.
  get viewOperations() {
    const live = this.live?.operations() || [];
    return this.movePreview || live.length ? [...this.pendingOperations, ...(this.movePreview ? [this.movePreview] : []), ...live] : this.pendingOperations;
  }
  beginMove(ids,start={x:0,y:0}) { this.movePreview={action:'translate',ids:[...ids],dx:0,dy:0,start:{...start},end:{...start}}; }
  previewMove(dx,dy,publish=true) { if(!this.movePreview)return false;this.movePreview={...this.movePreview,dx,dy,end:{x:this.movePreview.start.x+dx,y:this.movePreview.start.y+dy}};if(publish)this.publish(this.items,[],null);return true; }
  finishMove(cancel=false) {
    const operation=this.movePreview;this.movePreview=null;if(!operation)return true;
    const parts=splitTranslation(operation);
    const accepted=cancel||(!operation.dx&&!operation.dy)||this.submit(parts);this.redraw();if(!cancel&&accepted)this.flushMoves();return accepted;
  }
  get editable() { return this.seeded && !this.blocked; }
  get pendingOperations() { return [...(this.flight?.operations || []), ...this.queue]; }
  notify() {
    this.status({ ready: this.ready, editable: this.editable, queued: (this.flight?.operations.length || 0) + this.queue.length,
      blocked: Boolean(this.blocked), message: this.blocked || '서버에서 최신 캔버스를 불러오고 있습니다.' });
  }
  redraw(touched = [], motion = null) { this.publish(this.items, touched, motion); this.notify(); }
  seed(items, data = {}) {
    if (data.sync_protocol !== 2) { this.blocked = '서버와 클라이언트의 동기화 버전이 다릅니다. 배포 상태를 확인해주세요.'; this.notify(); return; }
    if (data.client_id && data.client_id !== this.clientId) return;
    const revision = data.revision;
    const accepted = data.accepted_count;
    if (!items || typeof items !== 'object' || Array.isArray(items)
      || !Number.isSafeInteger(revision) || revision < 0
      || !Number.isSafeInteger(accepted) || accepted < 0) {
      this.ready = false; this.needsSync = true; this.notify(); return;
    }
    if (this.seeded && (revision < this.revision || accepted < this.count)) return;
    this.userId = data.sync_user_id;this.deltaEdits=data.edit_protocol===2;this.pointDeltas=this.deltaEdits&&data.points_protocol===1;
    if (this.flight && accepted >= this.flight.request_count) this.accept();
    this.count = accepted;
    if(this.rebaseFlight&&this.flight&&this.rebaseOperations){
      const operations=this.rebaseOperations(items,this.flight.operations);
      this.flight={...this.flight,request_id:createId(),operations};this.rebaseFlight=false;
    }
    const previousIds = Object.keys(this.items);
    this.items = itemSnapshot(Object.fromEntries(Object.entries(items).filter(([, item]) => item?.kind !== 'host-tombstone')));
    this.needsSync = false; this.revision = revision; this.ready = true; this.seeded = true; this.syncAt = 0;
    this.redraw([...new Set([...previousIds, ...Object.keys(this.items)])]);
    // An unconfirmed request retains its exact count, ID and payload.
    if (this.flight) this.sentAt = 0;
  }
  submit(operations) {
    if (!this.editable) return false;
    if ((this.flight?.operations.length || 0) + this.queue.length + operations.length > 200000) {
      this.reject('저장 대기 중인 변경이 많습니다. 서버 연결을 확인해주세요.'); return false;
    }
    const bytes = operation => opWireBytes(operation, this.deltaEdits, this.pointDeltas);
    // Plan merges first and measure only the resulting queue entries. A merged
    // entry contains the incoming change, so a repeated stroke save is
    // serialised once instead of once as incoming and again as the merged tail.
    const queue = this.queue, removed = new Set(), added = [];
    let tail = queue.at(-1), tailIndex = queue.length - 1, tailIsNew = false;
    for (const operation of operations) {
      const last = tail;
      let merged = null;
      if (operation.action === 'translate' && last?.action === 'translate' && !operation.start && !last.start
        && operation.ids.length === last.ids.length && operation.ids.every((id, i) => id === last.ids[i])) {
        merged = { ...last, dx: last.dx + operation.dx, dy: last.dy + operation.dy };
      } else if (operation.action === 'patch' && last?.action === 'patch' && operation.id === last.id
        && !Object.hasOwn(last.patch || {}, 'locked') && !Object.hasOwn(operation.patch || {}, 'locked')) {
        const patch = { ...last.patch, ...operation.patch };
        const unset = new Set([...(last.unset || []), ...(operation.unset || [])]);
        for (const key of operation.unset || []) delete patch[key];
        for (const key of Object.keys(operation.patch)) unset.delete(key);
        merged = { ...last, ...operation, ...(last.notebookBase?{notebookBase:last.notebookBase}:{}),...(last.notebookResultBase?{notebookResultBase:last.notebookResultBase}:{}),textBase:{...operation.textBase,...last.textBase},knownChanges:last.knownChanges,snapshotKnown:last.snapshotKnown, patch, unset: [...unset] };
        // The server only holds the points from before `last`; keep that base.
        if (Object.hasOwn(last, 'pointsBase')) merged.pointsBase = last.pointsBase;
        else if (Object.hasOwn(last.patch || {}, 'points') || (last.unset || []).includes('points')) delete merged.pointsBase;
      }
      if (merged) {
        if (tailIsNew) added[added.length - 1] = merged; else removed.add(tailIndex), added.push(merged), tailIsNew = true;
        tail = merged;
      } else { added.push(operation); tail = operation; tailIsNew = true; }
    }
    const sizes = added.map(bytes);
    if (sizes.some(size => size > 8 * 1024 * 1024)) {
      this.reject('객체 데이터가 서버 전송 한도(8MiB)를 초과했습니다.'); return false;
    }
    let nextBytes = this.queuedBytes;
    for (const index of removed) nextBytes -= bytes(queue[index]);
    for (const size of sizes) nextBytes += size;
    if (nextBytes > 16 * 1024 * 1024) {
      this.reject('저장 대기 데이터가 많습니다. 서버 저장이 끝난 뒤 다시 시도해주세요.'); return false;
    }
    if (removed.size) queue.length = tailIndex;
    queue.push(...added);
    this.queuedBytes = nextBytes;
    this.notify(); return true;
  }
  pause() { this.ready = false; this.syncAt = 0; this.notify(); }
  flushMoves() { this.nextAt = 0; this.tick(); }
  retryRejected() { this.blocked = ''; this.ready = false; this.syncAt = 0; this.tick(); }
  requestSync(now) {
    if (this.syncAt && now - this.syncAt < 2000) return;
    if (this.send({ type: 'canvas_sync', delta_commits:true, client_id: this.clientId, request_id: createId() })) this.syncAt = now;
  }
  accept() {
    const operations = this.flight?.operations || [];
    this.receipt?.({ status: 'accepted', summary: { created: operations.filter(o => o.action === 'create').length,
      updated: operations.filter(o => ['patch','translate'].includes(o.action)).length, deleted: operations.filter(o => o.action === 'delete').length } });
    this.flight = null;this.rebaseFlight=false;
  }
  receive(_peer, message) { if (message) this.receiveServer(message); }
  receiveServer(data) {
    if (data.type === 'canvas_snapshot') { this.seed(data.items || {}, data); return true; }
    if (data.type === 'canvas_watermark') {
      if (this.seeded && (data.force_sync === true || data.revision > this.revision)) { this.ready = false; this.requestSync(Date.now()); this.notify(); }
      return true;
    }
    if (data.type === 'canvas_commit') {
      if (!this.seeded) return true;
      if (data.revision <= this.revision) return true;
      if (data.revision !== this.revision + 1 || !this.ready) { this.ready = false; this.requestSync(Date.now()); this.notify(); return true; }
      const changes = new Map(Object.entries(data.items || {}));
      try {for(const [id,delta] of Object.entries(data.patches||{}))changes.set(id,applyItemDelta(this.items[id],delta));}
      catch {this.ready=false;this.requestSync(Date.now());this.notify();return true;}
      for (const move of data.translations || []) for (const id of move.ids) {
        const item = changes.has(id) ? changes.get(id) : this.items[id];
        if (item) changes.set(id, translateItem(item, move.dx, move.dy));
      }
      const before=this.items;
      this.items = changeItems(this.items, changes); this.revision = data.revision;
      if (data.client_id === this.clientId && data.author_id === this.userId && this.flight?.request_count === data.request_count) {
        this.count = data.request_count; this.accept();
      }
      // Objects someone's live drag already shows moving land without a second animation from where they started.
      const shown=this.live?.movingIds();
      const fresh=id=>!shown?.has(id)&&changes.has(id);
      this.redraw([...changes.keys()],data.client_id===this.clientId?null:{before,ids:shown?.size?[...changes.keys()].filter(id=>!shown.has(id)):[...changes.keys()],
        // Pure moves, which a GPU can ease in as a group (moveGroups.js).
        translations:(data.translations||[]).map(move=>({ids:shown?.size?move.ids.filter(fresh):move.ids,dx:move.dx,dy:move.dy})).filter(move=>move.ids.length&&!data.patches?.[move.ids[0]]&&!data.items?.[move.ids[0]])}); return true;
    }
    if (data.type === 'canvas_result' || (data.type === 'error' && this.flight && typeof data.request_id === 'string' && data.request_id === this.flight.request_id)) {
      if (!this.flight || data.request_id !== this.flight.request_id) return true;
      if (data.ok) {
        // ACK alone never removes the local draft: wait for its commit/snapshot.
        if (data.duplicate || data.server_revision > this.revision + 1) { this.ready = false; this.requestSync(Date.now()); }
      } else if (['BROKER_BUSY','BROKER_QUEUE_FULL','RATE_LIMITED','BROKER_BACKEND_UNAVAILABLE','QUERY_OUTCOME_UNKNOWN','QUERY_UNAVAILABLE','STORAGE_UNAVAILABLE','CANVAS_WRITE_CONFLICT'].includes(data.code)) {
        this.sentAt = Date.now();
      } else if(data.code==='CANVAS_TEXT_CONFLICT'){
        this.rebaseFlight=true;this.ready=false;this.requestSync(Date.now());
      } else if (data.code === 'CLIENT_SEQUENCE_CONFLICT') {
        this.ready = false; this.requestSync(Date.now());
      } else {
        const rejectedFlight = this.flight;
        const touched = rejectedFlight.operations.flatMap(operationIds);
        this.receipt?.({ status: 'rejected', message: data.code });
        this.reject(data.code==='QUESTION_GRADING_STALE'?'답안이 변경되어 채점을 저장하지 않았습니다. 최신 답안을 확인하고 다시 채점하세요.':data.code === 'ITEM_LOCKED' ? OBJECT_LOCK_MESSAGE : `변경을 저장하지 못했습니다: ${data.code || '오류'}`);
        this.flight = null;
        this.onRejected?.(rejectedFlight);
        this.redraw(touched);
      }
      this.notify(); return true;
    }
    return false;
  }
  tick() {
    if (!this.available()) { if (this.ready) this.pause(); return; }
    const now = Date.now();
    if (!this.ready) { if (this.seeded || this.needsSync) this.requestSync(now); return; }
    if (!this.flight && this.queue.length && now >= this.nextAt) {
      const operations = []; let bytes = 0; let take = 0;
      while (take < this.queue.length && operations.length < 512) {
        const operation = this.queue[take];
        const size = opWireBytes(operation, this.deltaEdits, this.pointDeltas);
        if (bytes && bytes + size > 1024 * 1024) break;
        operations.push(operation); bytes += size; take++;
      }
      if (take) {
        this.queue = this.queue.slice(take);
        this.queuedBytes = this.queue.length ? Math.max(0, this.queuedBytes - bytes) : 0;
      }
      this.flight = { wireBytes: bytes, type: 'canvas_ops', client_id: this.clientId, request_count: this.count + 1, request_id: createId(), operations: operations.map(cloneForFlight) };
      this.sentAt = 0; this.nextAt = now + (operations.every(o => o.action === 'translate') ? 100 : 33);
    }
    if (this.flight && now - this.sentAt >= 1000 && this.send(this.flight)) this.sentAt = now;
  }
}
