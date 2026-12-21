/**
 * Hardware-accelerated WebCodecs H.264 desktop player with low-latency input channel.
 *
 * Frame wire layout (single complete Annex-B access unit per binary WebSocket frame):
 *   [u8 flags (bit0=keyframe)][u32be width][u32be height][u32be tsMs][Annex-B H.264 bytes]
 */
const HEADER_SIZE = 13;
const DEFAULT_CODEC = 'avc1.42e01f';
const WHEEL_THRESHOLD_PX = 18;
const WHEEL_LINE_PX = 19;

let cachedSupport = null;

export async function supportsWebCodecsH264() {
  if (cachedSupport !== null) return cachedSupport;
  if (typeof globalThis.VideoDecoder !== 'function' || typeof globalThis.EncodedVideoChunk !== 'function') {
    cachedSupport = false;
    return false;
  }
  try {
    const res = await globalThis.VideoDecoder.isConfigSupported({
      codec: DEFAULT_CODEC,
      hardwareAcceleration: 'prefer-hardware',
      optimizeForLatency: true,
    });
    cachedSupport = Boolean(res?.supported);
  } catch {
    cachedSupport = false;
  }
  return cachedSupport;
}

export function parseH264Frame(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength <= HEADER_SIZE) return null;
  const view = new DataView(buffer);
  const flags = view.getUint8(0);
  const width = view.getUint32(1, false);
  const height = view.getUint32(5, false);
  const timestampMs = view.getUint32(9, false);
  if (!width || !height || width > 3840 || height > 2160) return null;
  return {
    isKeyframe: (flags & 1) !== 0,
    width,
    height,
    timestampMs,
    data: new Uint8Array(buffer, HEADER_SIZE),
  };
}

const KEY_TO_KEYSYM = {
  Backspace: 0xff08,
  Tab: 0xff09,
  Enter: 0xff0d,
  Escape: 0xff1b,
  Delete: 0xffff,
  Insert: 0xff63,
  Home: 0xff50,
  End: 0xff57,
  PageUp: 0xff55,
  PageDown: 0xff56,
  ArrowLeft: 0xff51,
  ArrowUp: 0xff52,
  ArrowRight: 0xff53,
  ArrowDown: 0xff54,
  Shift: 0xffe1,
  Control: 0xffe3,
  Alt: 0xffe9,
  Meta: 0xffeb,
  CapsLock: 0xffe5,
  F1: 0xffbe,
  F2: 0xffbf,
  F3: 0xffc0,
  F4: 0xffc1,
  F5: 0xffc2,
  F6: 0xffc3,
  F7: 0xffc4,
  F8: 0xffc5,
  F9: 0xffc6,
  F10: 0xffc7,
  F11: 0xffc8,
  F12: 0xffc9,
};

export function keysymFromKeyboardEvent(event) {
  const key = event?.key;
  if (!key) return 0;
  if (key in KEY_TO_KEYSYM) return KEY_TO_KEYSYM[key];
  if (key.length === 1) {
    const code = key.codePointAt(0);
    if (code >= 0x20 && code <= 0x7e) return code;
    if (code > 0x7f) return 0x01000000 | code;
  }
  return 0;
}

function mouseButtonsToRfb(buttons) {
  let mask = 0;
  if (buttons & 1) mask |= 1; // left
  if (buttons & 4) mask |= 2; // middle
  if (buttons & 2) mask |= 4; // right
  return mask;
}

export function createH264Player({
  canvas,
  width = 1280,
  height = 720,
  codec = DEFAULT_CODEC,
  viewOnly = false,
  onSendControl,
  onResize,
  onError,
}) {
  const ctx = canvas.getContext('2d', { alpha: false });
  let closed = false;
  let waitingKey = true;
  let currentWidth = width;
  let currentHeight = height;
  let isViewOnly = Boolean(viewOnly);
  let wheelAccX = 0;
  let wheelAccY = 0;
  let lastPtrSent = 0;

  canvas.width = width;
  canvas.height = height;
  canvas.tabIndex = 0;

  const decoder = new globalThis.VideoDecoder({
    output(frame) {
      if (closed) {
        frame.close();
        return;
      }
      if (frame.displayWidth && frame.displayHeight && (canvas.width !== frame.displayWidth || canvas.height !== frame.displayHeight)) {
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
        currentWidth = frame.displayWidth;
        currentHeight = frame.displayHeight;
        onResize?.(currentWidth, currentHeight);
      }
      try {
        ctx.drawImage(frame, 0, 0);
      } finally {
        frame.close();
      }
    },
    error(err) {
      waitingKey = true;
      onSendControl?.({ type: 'keyframe' });
      onError?.(err);
    },
  });

  const configure = () => {
    decoder.configure({
      codec,
      hardwareAcceleration: 'prefer-hardware',
      optimizeForLatency: true,
    });
  };
  configure();

  const toFbCoords = event => {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    const x = Math.max(0, Math.min(currentWidth - 1, Math.round(((event.clientX - rect.left) / rect.width) * currentWidth)));
    const y = Math.max(0, Math.min(currentHeight - 1, Math.round(((event.clientY - rect.top) / rect.height) * currentHeight)));
    return { x, y };
  };

  const handlePointer = event => {
    if (closed || isViewOnly) return;
    if (event.type === 'pointermove') {
      const now = performance.now();
      if (now - lastPtrSent < 8) return;
      lastPtrSent = now;
    }
    if (event.type === 'pointerdown') canvas.focus({ preventScroll: true });
    const { x, y } = toFbCoords(event);
    onSendControl?.({ type: 'ptr', x, y, buttons: mouseButtonsToRfb(event.buttons) });
  };

  const handleWheel = event => {
    if (closed || isViewOnly) return;
    event.preventDefault();
    event.stopPropagation();
    let dx = event.deltaX;
    let dy = event.deltaY;
    if (event.deltaMode !== 0) {
      dx *= WHEEL_LINE_PX;
      dy *= WHEEL_LINE_PX;
    }
    wheelAccX += dx;
    wheelAccY += dy;
    const { x, y } = toFbCoords(event);
    if (Math.abs(wheelAccY) >= WHEEL_THRESHOLD_PX) {
      const steps = Math.max(1, Math.min(6, Math.round(Math.abs(wheelAccY) / WHEEL_THRESHOLD_PX)));
      onSendControl?.({ type: 'wheel', x, y, dx: 0, dy: wheelAccY > 0 ? 1 : -1, steps });
      wheelAccY = 0;
    }
    if (Math.abs(wheelAccX) >= WHEEL_THRESHOLD_PX) {
      const steps = Math.max(1, Math.min(6, Math.round(Math.abs(wheelAccX) / WHEEL_THRESHOLD_PX)));
      onSendControl?.({ type: 'wheel', x, y, dx: wheelAccX > 0 ? 1 : -1, dy: 0, steps });
      wheelAccX = 0;
    }
  };

  const handleKey = event => {
    if (closed || isViewOnly) return;
    const keysym = keysymFromKeyboardEvent(event);
    if (!keysym) return;
    event.preventDefault();
    event.stopPropagation();
    onSendControl?.({ type: 'key', keysym, down: event.type === 'keydown' });
  };

  const handleContextMenu = event => {
    if (!isViewOnly) event.preventDefault();
  };

  const handleVisibility = () => {
    if (!closed && document.visibilityState === 'visible') {
      waitingKey = true;
      onSendControl?.({ type: 'keyframe' });
    }
  };

  canvas.addEventListener('pointermove', handlePointer);
  canvas.addEventListener('pointerdown', handlePointer);
  canvas.addEventListener('pointerup', handlePointer);
  canvas.addEventListener('wheel', handleWheel, { passive: false });
  canvas.addEventListener('keydown', handleKey);
  canvas.addEventListener('keyup', handleKey);
  canvas.addEventListener('contextmenu', handleContextMenu);
  document.addEventListener('visibilitychange', handleVisibility);

  return {
    pushFrame(buffer) {
      if (closed || decoder.state !== 'configured') return;
      const frame = parseH264Frame(buffer);
      if (!frame) return;
      if (waitingKey && !frame.isKeyframe) return;
      if (frame.isKeyframe) waitingKey = false;
      try {
        decoder.decode(new globalThis.EncodedVideoChunk({
          type: frame.isKeyframe ? 'key' : 'delta',
          timestamp: frame.timestampMs * 1000,
          data: frame.data,
        }));
      } catch (err) {
        waitingKey = true;
        onSendControl?.({ type: 'keyframe' });
        onError?.(err);
      }
    },
    setViewOnly(next) {
      isViewOnly = Boolean(next);
    },
    sendKey(keysym, down) {
      if (!closed && !isViewOnly) onSendControl?.({ type: 'key', keysym, down: Boolean(down) });
    },
    sendCtrlAltDel() {
      if (closed || isViewOnly) return;
      this.sendKey(0xffe3, true);
      this.sendKey(0xffe9, true);
      this.sendKey(0xffff, true);
      this.sendKey(0xffff, false);
      this.sendKey(0xffe9, false);
      this.sendKey(0xffe3, false);
    },
    setBitrate(bitrateKbps) {
      if (!closed) onSendControl?.({ type: 'bitrate', bitrateKbps });
    },
    destroy() {
      if (closed) return;
      closed = true;
      canvas.removeEventListener('pointermove', handlePointer);
      canvas.removeEventListener('pointerdown', handlePointer);
      canvas.removeEventListener('pointerup', handlePointer);
      canvas.removeEventListener('wheel', handleWheel);
      canvas.removeEventListener('keydown', handleKey);
      canvas.removeEventListener('keyup', handleKey);
      canvas.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('visibilitychange', handleVisibility);
      try {
        if (decoder.state !== 'closed') decoder.close();
      } catch { /* ignore */ }
    },
  };
}
