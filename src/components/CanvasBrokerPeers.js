// Canvas collaboration uses the authenticated room broker. WebRTC signaling is
// reserved for call media and never carries document or presence data.
export default class CanvasBrokerPeers {
  constructor({ sendSignal, onData, onCursor, onLaser, onMove, onPeersChanged }) {
    Object.assign(this, { sendSignal, onData, onCursor, onLaser, onMove, onPeersChanged });
    this.selfPeerId = '';
    this.peers = new Map();
    this.closed = false;
  }

  setInitialPeers(selfPeerId, peers = []) {
    this.selfPeerId = selfPeerId || '';
    this.peers.clear();
    for (const peer of peers) {
      if (peer?.peer_id && peer.peer_id !== this.selfPeerId) this.peers.set(peer.peer_id, { ...peer });
    }
    this.emitPeersChanged();
  }

  addPeer(peer) {
    if (this.closed || !peer?.peer_id || peer.peer_id === this.selfPeerId) return;
    this.peers.set(peer.peer_id, { ...this.peers.get(peer.peer_id), ...peer });
    this.emitPeersChanged();
  }

  removePeer(peerId) {
    this.peers.delete(peerId);
    this.emitPeersChanged();
  }

  handleRelay(message) {
    const peer = this.peers.get(message.peer?.peer_id);
    const payload = message.payload;
    if (this.closed || !peer || !payload || typeof payload.type !== 'string') return;
    if (payload.type === 'cursor') {
      // A live drag preview rides on the cursor (sync/liveMove.js).
      if (payload.m) this.onMove?.(peer, payload.m);
      if (payload.x != null || payload.visible === false || !payload.m) this.onCursor?.(peer, payload);
    }
    else if (payload.type === 'laser') this.onLaser?.(peer, payload);
    else this.onData?.(peer, payload, 'broker');
  }

  relay(payload, peerIds) {
    if (this.closed) return false;
    if (!peerIds.length) return true;
    return this.sendSignal({ type: 'canvas_relay', peer_ids: peerIds, payload }) === true;
  }

  sendData(payload, canSend = () => true) {
    // ServerCanvasSession persists edits and receives ordered server commits.
    if (payload.type !== 'editor_presence') return true;
    return this.relay(payload, [...this.peers.values()].filter(canSend).map(peer => peer.peer_id));
  }

  sendRealtimeData(payload, canSend = () => true) {
    if (!['cursor', 'laser'].includes(payload.type)) return true;
    return this.relay(payload, [...this.peers.values()].filter(canSend).map(peer => peer.peer_id));
  }

  sendToPeer(peerId, payload) {
    if (!['editor_presence', 'cursor', 'laser'].includes(payload.type)) return true;
    return this.peers.has(peerId) && this.relay(payload, [peerId]);
  }

  sendHostData(peerId, payload) {
    return this.peers.has(peerId) && this.relay(payload, [peerId]);
  }

  /** `canSeeMove(peer)`: whether a peer may see the drag in `payload.m`; others get the cursor alone. */
  sendCursor(payload, canSeeMove = null) {
    if (!payload?.m || !canSeeMove) return this.sendRealtimeData(payload);
    if (this.closed) return false;
    const peers = [...this.peers.values()], allowed = peers.filter(canSeeMove);
    if (allowed.length === peers.length) return this.relay(payload, peers.map(peer => peer.peer_id));
    const { m, ...cursor } = payload;
    const shown = this.relay(payload, allowed.map(peer => peer.peer_id));
    return shown && (cursor.x == null || this.relay(cursor, peers.filter(peer => !allowed.includes(peer)).map(peer => peer.peer_id)));
  }
  sendLaser(payload) { return this.sendRealtimeData(payload); }
  getOpenPeerCount() { return this.closed ? 0 : this.peers.size; }
  isPeerConnected(peerId) { return !this.closed && this.peers.has(peerId); }
  emitPeersChanged() {
    this.onPeersChanged?.([...this.peers.values()].map(peer => ({ ...peer, connected: !this.closed })));
  }
  close() {
    this.closed = true;
    this.peers.clear();
    this.emitPeersChanged();
  }
}
