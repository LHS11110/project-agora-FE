import { api, apiUrl } from '../../api/client.js';
import { canvasPasswordGrantKey, readCanvasPasswordGrant } from '../canvasAccess.js';

function passwordGrant(canvasId, user) {
  return readCanvasPasswordGrant(canvasPasswordGrantKey(canvasId, user));
}

export async function desktopControl({ canvasId, token, user, objectId, request }) {
  const grant = passwordGrant(canvasId, user);
  return api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/desktop`, {
    method: 'POST',
    token,
    direct: true,
    body: {
      objectId: objectId || `desktop-service-${canvasId}`,
      passwordGrant: grant,
      request,
    },
  });
}

export async function issueDesktopTicket({ canvasId, token, user, objectId, mode, sessionId, viewOnly }) {
  const grant = passwordGrant(canvasId, user);
  const issued = await api(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/desktop/ticket`, {
    method: 'POST',
    token,
    direct: true,
    body: {
      objectId: objectId || `desktop-service-${canvasId}`,
      mode: mode === 'shared' ? 'shared' : 'private',
      sessionId: sessionId || 'main',
      viewOnly: Boolean(viewOnly),
      passwordGrant: grant,
    },
  });
  if (issued?.path !== '/api/desktop/ws' || typeof issued?.ticket !== 'string') {
    throw new Error('Invalid desktop ticket');
  }
  return issued;
}

export function desktopWebSocketUrl(path = '/api/desktop/ws') {
  const target = new URL(apiUrl(path), typeof window !== 'undefined' ? window.location.href : 'http://localhost');
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
  return target.href;
}

/**
 * Create a @novnc/novnc compatible rawChannel over the shared /api/desktop/ws socket.
 * Text JSON frames carry handshake/ready/error/cursor messages while binary frames carry raw RFB bytes.
 */
export function openDesktopSocket({
  issued,
  width,
  height,
  webCodecs = false,
  transport = 'auto',
  bitrateKbps = 5000,
  fps = 60,
  onControl,
  onClosed,
}) {
  const url = desktopWebSocketUrl(issued.path);
  const ws = new WebSocket(url);
  ws.binaryType = 'arraybuffer';

  let closed = false;
  let readySettled = false;
  let resolveReady;
  let rejectReady;
  const ready = new Promise((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });

  const pendingBinary = [];
  let messageHandler = null;
  let openHandler = () => {};
  let closeHandler = () => {};
  let errorHandler = () => {};

  const flushPending = () => {
    if (!messageHandler || !pendingBinary.length) return;
    const chunks = pendingBinary.splice(0, pendingBinary.length);
    for (const data of chunks) {
      messageHandler({ data });
    }
  };

  const channel = {
    protocol: '',
    binaryType: 'arraybuffer',
    get readyState() {
      return ws.readyState;
    },
    get onopen() {
      return openHandler;
    },
    set onopen(fn) {
      openHandler = typeof fn === 'function' ? fn : () => {};
    },
    get onmessage() {
      return messageHandler;
    },
    set onmessage(fn) {
      messageHandler = typeof fn === 'function' ? fn : null;
      if (messageHandler) queueMicrotask(flushPending);
    },
    get onclose() {
      return closeHandler;
    },
    set onclose(fn) {
      closeHandler = typeof fn === 'function' ? fn : () => {};
    },
    get onerror() {
      return errorHandler;
    },
    set onerror(fn) {
      errorHandler = typeof fn === 'function' ? fn : () => {};
    },
    send(data) {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    },
    close() {
      if (closed) return;
      closed = true;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'close' }));
        }
      } catch { /* ignore */ }
      try { ws.close(); } catch { /* ignore */ }
    },
  };

  const connectTimeout = setTimeout(() => {
    if (!readySettled) {
      readySettled = true;
      channel.close();
      rejectReady(new Error('원격 데스크톱 연결 시간이 초과되었습니다.'));
    }
  }, 15000);

  ws.onopen = () => {
    ws.send(JSON.stringify({
      ticket: issued.ticket,
      width,
      height,
      webCodecs: Boolean(webCodecs),
      transport: transport === 'rfb' ? 'rfb' : 'auto',
      bitrateKbps,
      fps,
    }));
  };

  ws.onmessage = event => {
    if (typeof event.data === 'string') {
      let msg = null;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg?.type === 'ready' && !readySettled) {
        readySettled = true;
        clearTimeout(connectTimeout);
        onControl?.(msg);
        resolveReady(msg);
        return;
      }
      if (msg?.type === 'error' && !readySettled) {
        readySettled = true;
        clearTimeout(connectTimeout);
        const err = new Error(msg.message || '원격 데스크톱 연결에 실패했습니다.');
        err.code = msg.code || 'DESKTOP_UNAVAILABLE';
        onControl?.(msg);
        rejectReady(err);
        return;
      }
      onControl?.(msg);
      return;
    }

    if (event.data instanceof ArrayBuffer) {
      if (messageHandler) messageHandler({ data: event.data });
      else pendingBinary.push(event.data);
    }
  };

  ws.onerror = event => {
    if (!readySettled) {
      readySettled = true;
      clearTimeout(connectTimeout);
      rejectReady(new Error('원격 데스크톱 WebSocket 연결에 실패했습니다.'));
    }
    errorHandler(event);
  };

  ws.onclose = event => {
    closed = true;
    clearTimeout(connectTimeout);
    if (!readySettled) {
      readySettled = true;
      rejectReady(new Error('원격 데스크톱 연결이 종료되었습니다.'));
    }
    closeHandler(event);
    onClosed?.(event);
  };

  return {
    ready,
    channel,
    sendCursor(x, y, clicking = false) {
      if (closed || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({ type: 'cursor', x, y, clicking: Boolean(clicking) }));
    },
    sendControl(payload) {
      if (closed || ws.readyState !== WebSocket.OPEN || !payload) return;
      ws.send(JSON.stringify(payload));
    },
    close() {
      channel.close();
    },
  };
}
