import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import DesktopCursorOverlay from './DesktopCursorOverlay.jsx';
import {
  DESKTOP_DEFAULT_RESOLUTION,
  DESKTOP_DEFAULT_SESSION,
  DESKTOP_QUALITY_PRESETS,
  DESKTOP_RESOLUTIONS,
  DESKTOP_SCALE_MODES,
  DESKTOP_TRANSPORTS,
  clampBitrateKbps,
  clampVncLevel,
  formatBytesCompact,
  formatNetRate,
  getQualityPreset,
  getScaleMode,
  metricTone,
  normalizeCursorPoint,
  normalizeDesktopMode,
  normalizeDesktopSessionId,
  parseDesktopResolution,
  readDesktopPreferences,
  saveDesktopPreferences,
} from './desktopModel.js';
import { createH264Player, supportsWebCodecsH264 } from './H264Player.js';
import { desktopControl, issueDesktopTicket, openDesktopSocket } from './desktopApi.js';
import './desktop.css';

// Reuse a single lazy @novnc/novnc import and prefetch before/during connection to cut startup latency.
let noVncPromise = null;
function loadNoVnc() {
  if (!noVncPromise) {
    noVncPromise = import('@novnc/novnc').then(mod => mod.default).catch(err => {
      noVncPromise = null;
      throw err;
    });
  }
  return noVncPromise;
}

// Standard X11 keysyms for OS hotkey shortcuts
const XK_CONTROL_L = 0xffe3;
const XK_ALT_L = 0xffe9;
const XK_SUPER_L = 0xffeb;
const XK_TAB = 0xff09;
const XK_ESCAPE = 0xff1b;

function friendlyDesktopError(code, fallback) {
  switch (code) {
    case 'DESKTOP_REQUIRES_QEMU':
      return ui('원격 데스크톱은 QEMU + virgl 프로파일 VM에서만 사용할 수 있습니다. 실행 환경에서 VM 백엔드를 QEMU로 전환하세요.');
    case 'QEMU_NOT_INSTALLED':
      return ui('호스트에 qemu-system-x86_64가 설치되어 있지 않습니다. sudo apt install -y qemu-system-x86 후 다시 시도하세요.');
    case 'DESKTOP_NOT_INSTALLED':
      return ui('이 VM 이미지에 원격 데스크톱 패키지(Xtigervnc·openbox)가 없습니다. VM 이미지를 업그레이드하세요.');
    case 'DESKTOP_CAPACITY_FULL':
      return ui('실행 중인 원격 데스크톱 세션 한도에 도달했습니다.');
    case 'DISK_LOW':
      return ui('Chromium 설치에는 최소 800MB의 디스크 여유 공간이 필요합니다.');
    case 'DISK_LOW_DESKTOP':
      return ui('XFCE4 데스크톱 설치에는 최소 1.2GB의 디스크 여유 공간이 필요합니다.');
    case 'BROWSER_NOT_INSTALLED':
      return ui('Chromium이 아직 설치되어 있지 않습니다. 먼저 브라우저를 설치하세요.');
    default:
      return fallback || ui('원격 데스크톱 연결에 실패했습니다.');
  }
}

export default function DesktopViewport({
  canvasId,
  token,
  user,
  objectId,
  title = '',
  mode = 'private',
  sessionId = DESKTOP_DEFAULT_SESSION,
  resolution = DESKTOP_DEFAULT_RESOLUTION,
  viewOnly = false,
  prefs: controlledPrefs = null,
  canExecute = false,
  fullPage = false,
  selected = true,
  autoConnect = false,
  onModeChange,
  onSessionChange,
  onResolutionChange,
  onViewOnlyChange,
  onPrefsChange,
  onStateChange,
  onPeersChange,
  onBrowserStatusChange,
  onDesktopEnvChange,
  onDisconnected,
  onOpenRuntimeSettings,
}) {
  useUiLocale();
  const fieldId = useId();
  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const rfbHostRef = useRef(null);
  const rfbRef = useRef(null);
  const h264Ref = useRef(null);
  const socketRef = useRef(null);
  const mountedRef = useRef(true);
  const selfIdRef = useRef('');
  const lastCursorSentRef = useRef(0);
  const autoConnectStartedRef = useRef(false);
  const pollTimerRef = useRef(null);
  const pollCountRef = useRef(0);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;
  const onPeersChangeRef = useRef(onPeersChange);
  onPeersChangeRef.current = onPeersChange;
  const onBrowserStatusChangeRef = useRef(onBrowserStatusChange);
  onBrowserStatusChangeRef.current = onBrowserStatusChange;
  const onDesktopEnvChangeRef = useRef(onDesktopEnvChange);
  onDesktopEnvChangeRef.current = onDesktopEnvChange;
  const onDisconnectedRef = useRef(onDisconnected);
  onDisconnectedRef.current = onDisconnected;

  const normalizedMode = normalizeDesktopMode(mode);
  const normalizedSession = normalizeDesktopSessionId(sessionId);
  const resInfo = parseDesktopResolution(resolution);

  const [localPrefs, setLocalPrefs] = useState(() => readDesktopPreferences());
  const prefs = controlledPrefs || localPrefs;
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const updatePrefs = useCallback(patch => {
    const next = saveDesktopPreferences({ ...prefsRef.current, ...patch });
    if (!controlledPrefs) setLocalPrefs(next);
    onPrefsChange?.(next);
  }, [controlledPrefs, onPrefsChange]);

  const [state, setState] = useState('disconnected'); // disconnected | connecting | connected | error
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [notice, setNotice] = useState('');
  const [gpuAccelerated, setGpuAccelerated] = useState(false);
  const [activeTransport, setActiveTransport] = useState('');
  const [selfId, setSelfId] = useState('');
  const [peers, setPeers] = useState([]);
  const [canvasRect, setCanvasRect] = useState(null);
  const [roomDraft, setRoomDraft] = useState(normalizedSession);
  const [browserState, setBrowserState] = useState({ installed: false, installing: false, error: '' });
  const [desktopEnv, setDesktopEnv] = useState({
    profile: 'openbox',
    xfceInstalled: false,
    xfceInstalling: false,
    xfceError: '',
    apps: {},
  });
  const [busyAction, setBusyAction] = useState('');
  const [openMenu, setOpenMenu] = useState(''); // '' | 'quality' | 'clipboard' | 'keys'
  const [remoteClip, setRemoteClip] = useState('');
  const [clipDraft, setClipDraft] = useState('');
  const [sysStats, setSysStats] = useState(null);
  const [openWindows, setOpenWindows] = useState([]);
  const telemetryBusyRef = useRef(false);

  // Warm the noVNC chunk as soon as an authorized desktop surface mounts.
  useEffect(() => {
    if (canExecute && (fullPage || selected)) {
      void loadNoVnc().catch(() => {});
    }
  }, [canExecute, fullPage, selected]);

  useEffect(() => {
    setRoomDraft(normalizedSession);
  }, [normalizedSession]);

  const setDesktopState = useCallback(next => {
    if (!mountedRef.current) return;
    setState(next);
    onStateChangeRef.current?.(next);
  }, []);

  const stopBrowserPoll = useCallback(() => {
    if (pollTimerRef.current) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    pollCountRef.current = 0;
  }, []);

  const measureCanvasRect = useCallback(() => {
    const stage = stageRef.current;
    const host = rfbHostRef.current;
    if (!stage || !host) {
      setCanvasRect(null);
      return;
    }
    const canvas = host.querySelector('canvas');
    if (!canvas) {
      setCanvasRect(null);
      return;
    }
    const sRect = stage.getBoundingClientRect();
    const cRect = canvas.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) {
      setCanvasRect(null);
      return;
    }
    const next = {
      left: cRect.left - sRect.left,
      top: cRect.top - sRect.top,
      width: cRect.width,
      height: cRect.height,
    };
    setCanvasRect(prev => (
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next
    ));
  }, []);

  const cleanupSession = useCallback((notify = false) => {
    stopBrowserPoll();
    const rfb = rfbRef.current;
    rfbRef.current = null;
    if (rfb) {
      try { rfb.disconnect(); } catch { /* ignore */ }
    }
    const player = h264Ref.current;
    h264Ref.current = null;
    if (player) {
      try { player.destroy(); } catch { /* ignore */ }
    }
    const sock = socketRef.current;
    socketRef.current = null;
    if (sock) {
      try { sock.close(); } catch { /* ignore */ }
    }
    if (rfbHostRef.current) {
      rfbHostRef.current.innerHTML = '';
    }
    if (mountedRef.current) {
      setSelfId('');
      selfIdRef.current = '';
      setPeers([]);
      setCanvasRect(null);
      setGpuAccelerated(false);
      setActiveTransport('');
      setSysStats(null);
      setOpenWindows([]);
      onPeersChangeRef.current?.([], '');
      setDesktopState('disconnected');
      if (notify) onDisconnectedRef.current?.();
    }
  }, [setDesktopState, stopBrowserPoll]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cleanupSession(false);
    };
  }, [cleanupSession]);

  // Keep RFB/H.264 viewOnly, quality, compression, bitrate, and scaling synced live during a session.
  useEffect(() => {
    if (rfbRef.current) {
      try { rfbRef.current.viewOnly = Boolean(viewOnly); } catch { /* ignore */ }
    }
    if (h264Ref.current) {
      h264Ref.current.setViewOnly(Boolean(viewOnly));
    }
  }, [viewOnly]);

  useEffect(() => {
    if (h264Ref.current) {
      h264Ref.current.setBitrate(clampBitrateKbps(prefs.bitrateKbps, 5000));
    }
    const rfb = rfbRef.current;
    if (!rfb) return;
    const scale = getScaleMode(prefs.scaleMode);
    try {
      rfb.qualityLevel = clampVncLevel(prefs.qualityLevel, 6);
      rfb.compressionLevel = clampVncLevel(prefs.compressionLevel, 1);
      rfb.scaleViewport = scale.scaleViewport;
      rfb.clipViewport = scale.clipViewport;
      rfb.resizeSession = scale.resizeSession;
    } catch { /* ignore */ }
    requestAnimationFrame(measureCanvasRect);
  }, [prefs.qualityLevel, prefs.compressionLevel, prefs.bitrateKbps, prefs.scaleMode, measureCanvasRect]);

  useEffect(() => {
    if (!openMenu) return undefined;
    const handleOutside = event => {
      if (!event.target?.closest?.('.desktop-tool-anchor')) setOpenMenu('');
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [openMenu]);

  // Observe remote canvas bounds so peer cursors align with the exact scaled framebuffer rect.
  useEffect(() => {
    if (state !== 'connected' || !stageRef.current || !rfbHostRef.current) return undefined;
    measureCanvasRect();
    const ro = new ResizeObserver(measureCanvasRect);
    ro.observe(stageRef.current);
    let observedCanvas = rfbHostRef.current.querySelector('canvas');
    if (observedCanvas) ro.observe(observedCanvas);
    const mo = new MutationObserver(() => {
      const canvas = rfbHostRef.current?.querySelector('canvas');
      if (canvas && canvas !== observedCanvas) {
        if (observedCanvas) ro.unobserve(observedCanvas);
        observedCanvas = canvas;
        ro.observe(canvas);
        measureCanvasRect();
      }
    });
    mo.observe(rfbHostRef.current, { childList: true, subtree: true });
    window.addEventListener('resize', measureCanvasRect);
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.removeEventListener('resize', measureCanvasRect);
    };
  }, [state, measureCanvasRect]);

  const refreshStatus = useCallback(async ({ scheduleIfInstalling = false } = {}) => {
    if (!canExecute) return null;
    try {
      const info = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: { operation: 'status' },
      });
      if (!mountedRef.current) return null;
      const next = {
        installed: Boolean(info?.browserInstalled),
        installing: Boolean(info?.browserInstalling),
        error: String(info?.browserError || ''),
        desktopInstalled: info?.installed !== false,
        freeBytes: Number(info?.freeBytes || 0),
        sessions: Array.isArray(info?.sessions) ? info.sessions : [],
      };
      setBrowserState(next);
      onBrowserStatusChangeRef.current?.(next);
      const nextEnv = {
        profile: info?.desktopProfile === 'xfce4' ? 'xfce4' : 'openbox',
        xfceInstalled: Boolean(info?.xfceInstalled),
        xfceInstalling: Boolean(info?.xfceInstalling),
        xfceError: String(info?.xfceError || ''),
        apps: info?.installedApps && typeof info.installedApps === 'object' ? info.installedApps : {},
      };
      setDesktopEnv(nextEnv);
      onDesktopEnvChangeRef.current?.(nextEnv);
      // Bounded poll (max 120 x 4s = 8 min) strictly while an apt install job is active.
      if (scheduleIfInstalling && (next.installing || nextEnv.xfceInstalling) && pollCountRef.current < 120) {
        pollCountRef.current += 1;
        pollTimerRef.current = setTimeout(() => {
          void refreshStatus({ scheduleIfInstalling: true });
        }, 4000);
      } else if (!next.installing && !nextEnv.xfceInstalling) {
        stopBrowserPoll();
      }
      return next;
    } catch {
      stopBrowserPoll();
      return null;
    }
  }, [canExecute, canvasId, token, user, objectId, stopBrowserPoll]);

  // Poll guest CPU / memory / network / disk stats and open foreground windows strictly while connected.
  useEffect(() => {
    if (state !== 'connected' || !canExecute) return undefined;
    let active = true;
    const pollTelemetry = async () => {
      if (!active || telemetryBusyRef.current) return;
      telemetryBusyRef.current = true;
      try {
        const res = await desktopControl({
          canvasId,
          token,
          user,
          objectId,
          request: {
            operation: 'telemetry',
            mode: normalizedMode,
            sessionId: normalizedSession,
          },
        });
        if (!active || !mountedRef.current || !res?.ok) return;
        if (res.stats) setSysStats(res.stats);
        if (Array.isArray(res.windows)) setOpenWindows(res.windows);
        if (typeof res.desktopProfile === 'string') {
          setDesktopEnv(prev => ({
            ...prev,
            profile: res.desktopProfile === 'xfce4' ? 'xfce4' : 'openbox',
            xfceInstalled: Boolean(res.xfceInstalled),
            xfceInstalling: Boolean(res.xfceInstalling),
            xfceError: String(res.xfceError || ''),
            apps: res.installedApps && typeof res.installedApps === 'object' ? res.installedApps : prev.apps,
          }));
        }
        if (typeof res.browserInstalled === 'boolean') {
          setBrowserState(prev => ({
            ...prev,
            installed: res.browserInstalled,
            installing: Boolean(res.browserInstalling),
            error: String(res.browserError || ''),
          }));
        }
      } catch {
        /* ignore transient poll error */
      } finally {
        telemetryBusyRef.current = false;
      }
    };
    void pollTelemetry();
    const timer = setInterval(() => { void pollTelemetry(); }, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [state, canExecute, canvasId, token, user, objectId, normalizedMode, normalizedSession]);

  const handleFocusWindow = useCallback(async windowId => {
    if (!canExecute || !windowId) return;
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: {
          operation: 'focus_window',
          mode: normalizedMode,
          sessionId: normalizedSession,
          windowId,
        },
      });
      if (mountedRef.current && res?.ok) {
        setOpenWindows(prev => prev.map(w => ({ ...w, active: w.id === windowId })));
      } else if (mountedRef.current && res?.message) {
        setNotice(ui(res.message));
      }
    } catch { /* ignore focus failure */ }
  }, [canExecute, canvasId, token, user, objectId, normalizedMode, normalizedSession]);

  const connect = useCallback(async () => {
    if (socketRef.current || rfbRef.current) return;
    if (!canExecute) {
      setError(ui('원격 데스크톱을 사용하려면 실행 권한이 필요합니다.'));
      setDesktopState('error');
      return;
    }
    setError('');
    setErrorCode('');
    setNotice('');
    setDesktopState('connecting');
    try {
      const activeSession = normalizeDesktopSessionId(roomDraft || normalizedSession);
      if (activeSession !== normalizedSession) onSessionChange?.(activeSession);
      // Load @novnc/novnc and check WebCodecs H.264 support in parallel with ticket issuance & WS handshake.
      const rfbModulePromise = loadNoVnc();
      const webCodecsPromise = supportsWebCodecsH264();
      const [issued, hasWebCodecs] = await Promise.all([
        issueDesktopTicket({
          canvasId,
          token,
          user,
          objectId,
          mode: normalizedMode,
          sessionId: activeSession,
          viewOnly,
        }),
        webCodecsPromise,
      ]);
      if (!mountedRef.current) return;

      const activePrefs = prefsRef.current;
      const conn = openDesktopSocket({
        issued,
        width: resInfo.width,
        height: resInfo.height,
        webCodecs: hasWebCodecs && activePrefs.transport !== 'rfb',
        transport: activePrefs.transport || 'auto',
        bitrateKbps: clampBitrateKbps(activePrefs.bitrateKbps, 5000),
        fps: 60,
        onControl: msg => {
          if (!mountedRef.current) return;
          if (msg?.type === 'ready') {
            const id = String(msg.selfId || '');
            selfIdRef.current = id;
            setSelfId(id);
            if (typeof msg.info?.gpuAccelerated === 'boolean') {
              setGpuAccelerated(msg.info.gpuAccelerated);
            }
            if (typeof msg.info?.browserInstalled === 'boolean') {
              const next = {
                installed: msg.info.browserInstalled,
                installing: false,
                error: '',
                desktopInstalled: true,
              };
              setBrowserState(prev => ({ ...prev, ...next }));
              onBrowserStatusChangeRef.current?.(next);
            }
            if (typeof msg.info?.xfceInstalled === 'boolean' || msg.info?.desktopProfile) {
              const nextEnv = {
                profile: msg.info?.desktopProfile === 'xfce4' ? 'xfce4' : 'openbox',
                xfceInstalled: Boolean(msg.info?.xfceInstalled),
                xfceInstalling: false,
                xfceError: '',
                apps: msg.info?.installedApps && typeof msg.info.installedApps === 'object' ? msg.info.installedApps : {},
              };
              setDesktopEnv(nextEnv);
              onDesktopEnvChangeRef.current?.(nextEnv);
            }
          } else if (msg?.type === 'cursors') {
            const list = Array.isArray(msg.users) ? msg.users : [];
            setPeers(list);
            onPeersChangeRef.current?.(list, selfIdRef.current);
          } else if (msg?.type === 'error') {
            setErrorCode(String(msg.code || ''));
            setError(friendlyDesktopError(msg.code, msg.message));
          }
        },
        onClosed: () => {
          if (!mountedRef.current) return;
          const hadActive = Boolean(socketRef.current || rfbRef.current);
          if (hadActive) cleanupSession(true);
        },
      });
      socketRef.current = conn;
      const readyMsg = await conn.ready;
      if (!mountedRef.current || socketRef.current !== conn) {
        conn.close();
        return;
      }
      const myId = String(readyMsg?.selfId || '');
      selfIdRef.current = myId;
      setSelfId(myId);

      const negotiated = readyMsg?.transport === 'h264' ? 'h264' : 'rfb';
      setActiveTransport(negotiated);

      if (negotiated === 'h264' && rfbHostRef.current) {
        rfbHostRef.current.innerHTML = '';
        const canvas = document.createElement('canvas');
        canvas.className = 'desktop-h264-canvas';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.objectFit = activePrefs.scaleMode === 'actual' ? 'none' : 'contain';
        canvas.style.display = 'block';
        canvas.style.outline = 'none';
        rfbHostRef.current.appendChild(canvas);
        const player = createH264Player({
          canvas,
          width: Number(readyMsg?.info?.width || resInfo.width),
          height: Number(readyMsg?.info?.height || resInfo.height),
          codec: readyMsg?.info?.codec || 'avc1.42e01f',
          viewOnly,
          onSendControl: payload => conn.sendControl(payload),
          onResize: () => requestAnimationFrame(measureCanvasRect),
          onError: () => {},
        });
        h264Ref.current = player;
        conn.channel.onmessage = event => {
          if (event?.data instanceof ArrayBuffer) player.pushFrame(event.data);
        };
        setDesktopState('connected');
        requestAnimationFrame(measureCanvasRect);
        void refreshStatus({ scheduleIfInstalling: true });
        return;
      }

      // Already prefetched in parallel with ticket + WS handshake.
      const RFB = await rfbModulePromise;
      if (!mountedRef.current || socketRef.current !== conn || !rfbHostRef.current) {
        conn.close();
        return;
      }
      rfbHostRef.current.innerHTML = '';
      const scale = getScaleMode(activePrefs.scaleMode);
      const rfb = new RFB(rfbHostRef.current, conn.channel, { shared: true });
      rfb.scaleViewport = scale.scaleViewport;
      rfb.clipViewport = scale.clipViewport;
      rfb.resizeSession = scale.resizeSession;
      rfb.viewOnly = Boolean(viewOnly);
      rfb.focusOnClick = true;
      rfb.background = '#0f1119';
      rfb.qualityLevel = clampVncLevel(activePrefs.qualityLevel, 6);
      rfb.compressionLevel = clampVncLevel(activePrefs.compressionLevel, 2);
      rfb.addEventListener('clipboard', event => {
        if (!mountedRef.current) return;
        const text = typeof event?.detail?.text === 'string' ? event.detail.text : '';
        setRemoteClip(text);
        if (text) setClipDraft(text);
      });
      rfb.addEventListener('connect', () => {
        if (!mountedRef.current) return;
        setDesktopState('connected');
        requestAnimationFrame(measureCanvasRect);
        void refreshStatus({ scheduleIfInstalling: true });
      });
      rfb.addEventListener('disconnect', () => {
        if (!mountedRef.current) return;
        cleanupSession(true);
      });
      rfbRef.current = rfb;
      setDesktopState('connected');
      requestAnimationFrame(measureCanvasRect);
      void refreshStatus({ scheduleIfInstalling: true });
    } catch (failure) {
      if (!mountedRef.current) return;
      socketRef.current?.close();
      socketRef.current = null;
      rfbRef.current = null;
      setErrorCode(String(failure?.code || ''));
      setError(friendlyDesktopError(failure?.code, failure?.message));
      setDesktopState('error');
    }
  }, [
    canExecute,
    canvasId,
    token,
    user,
    objectId,
    normalizedMode,
    normalizedSession,
    roomDraft,
    resInfo.width,
    resInfo.height,
    viewOnly,
    cleanupSession,
    measureCanvasRect,
    refreshStatus,
    setDesktopState,
    onSessionChange,
    selfId,
  ]);

  useEffect(() => {
    if (autoConnect && !autoConnectStartedRef.current) {
      autoConnectStartedRef.current = true;
      void connect();
    }
  }, [autoConnect, connect]);

  const sendCursor = useCallback((event, clicking = false) => {
    if (normalizedMode !== 'shared' || state !== 'connected' || !socketRef.current || !rfbHostRef.current) return;
    const now = performance.now();
    if (!clicking && event.type === 'pointermove' && now - lastCursorSentRef.current < 30) return;
    const canvas = rfbHostRef.current.querySelector('canvas');
    if (!canvas) return;
    const point = normalizeCursorPoint(event.clientX, event.clientY, canvas.getBoundingClientRect());
    if (!point) return;
    lastCursorSentRef.current = now;
    socketRef.current.sendCursor(point.x, point.y, clicking);
  }, [normalizedMode, state]);

  const clearCursor = useCallback(() => {
    if (normalizedMode !== 'shared' || state !== 'connected' || !socketRef.current) return;
    socketRef.current.sendCursor(-1, -1, false);
  }, [normalizedMode, state]);

  const handleLaunchApp = useCallback(async app => {
    if (!canExecute || busyAction) return;
    setBusyAction(app);
    setError('');
    setErrorCode('');
    setNotice('');
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: {
          operation: 'launch_app',
          app,
          mode: normalizedMode,
          sessionId: normalizedSession,
          width: resInfo.width,
          height: resInfo.height,
        },
      });
      if (!mountedRef.current) return;
      if (res?.ok === false || res?.error) {
        setError(friendlyDesktopError(res.error, res.message));
      } else {
        const labels = {
          chromium: 'Chromium 브라우저를 실행했습니다.',
          files: '파일 관리자(Thunar)를 열었습니다.',
          editor: '텍스트 편집기(Mousepad)를 열었습니다.',
          monitor: '작업 관리자를 열었습니다.',
          settings: '시스템 설정을 열었습니다.',
          terminal: '터미널을 열었습니다.',
          xterm: '터미널(xterm)을 열었습니다.',
        };
        setNotice(ui(labels[app] || '애플리케이션을 실행했습니다.'));
      }
    } catch (failure) {
      if (mountedRef.current) setError(friendlyDesktopError(failure?.code, failure?.message));
    } finally {
      if (mountedRef.current) setBusyAction('');
    }
  }, [canExecute, busyAction, canvasId, token, user, objectId, normalizedMode, normalizedSession, resInfo.width, resInfo.height]);

  const handleInstallBrowser = useCallback(async () => {
    if (!canExecute || busyAction) return;
    setBusyAction('install-browser');
    setError('');
    setErrorCode('');
    setNotice('');
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: { operation: 'install_browser' },
      });
      if (!mountedRef.current) return;
      if (res?.ok === false || res?.error) {
        setError(friendlyDesktopError(res.error, res.message));
      } else if (res?.browserInstalled) {
        setBrowserState(prev => ({ ...prev, installed: true, installing: false }));
        setNotice(ui('Chromium이 이미 설치되어 있습니다.'));
      } else {
        setBrowserState(prev => ({ ...prev, installing: true }));
        setNotice(ui('Chromium 설치를 시작했습니다. 완료되면 브라우저 열기 버튼이 활성화됩니다.'));
        pollCountRef.current = 0;
        pollTimerRef.current = setTimeout(() => {
          void refreshStatus({ scheduleIfInstalling: true });
        }, 4000);
      }
    } catch (failure) {
      if (mountedRef.current) setError(friendlyDesktopError(failure?.code, failure?.message));
    } finally {
      if (mountedRef.current) setBusyAction('');
    }
  }, [canExecute, busyAction, canvasId, token, user, objectId, refreshStatus]);

  const handleInstallDesktop = useCallback(async () => {
    if (!canExecute || busyAction) return;
    setBusyAction('install-desktop');
    setError('');
    setErrorCode('');
    setNotice('');
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: { operation: 'install_desktop' },
      });
      if (!mountedRef.current) return;
      if (res?.ok === false || res?.error) {
        setError(friendlyDesktopError(res.error, res.message));
      } else if (res?.xfceInstalled) {
        setDesktopEnv(prev => ({ ...prev, xfceInstalled: true, xfceInstalling: false }));
        setNotice(ui('XFCE4 데스크톱이 이미 설치되어 있습니다. 세션을 재시작해 적용하세요.'));
      } else {
        setDesktopEnv(prev => ({ ...prev, xfceInstalling: true }));
        setNotice(ui('XFCE4 데스크톱 환경 설치를 시작했습니다. 완료되면 세션을 재시작해 전환하세요.'));
        pollCountRef.current = 0;
        pollTimerRef.current = setTimeout(() => {
          void refreshStatus({ scheduleIfInstalling: true });
        }, 4000);
      }
    } catch (failure) {
      if (mountedRef.current) setError(friendlyDesktopError(failure?.code, failure?.message));
    } finally {
      if (mountedRef.current) setBusyAction('');
    }
  }, [canExecute, busyAction, canvasId, token, user, objectId, refreshStatus]);

  const handleRestartSession = useCallback(async () => {
    if (!canExecute || busyAction) return;
    setBusyAction('restart');
    setError('');
    setNotice(ui('데스크톱 세션을 재시작하고 있습니다…'));
    try {
      cleanupSession(false);
      await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: {
          operation: 'stop',
          mode: normalizedMode,
          sessionId: normalizedSession,
        },
      });
    } catch { /* ignore stop failure and reconnect */ }
    if (!mountedRef.current) return;
    setBusyAction('');
    void connect();
  }, [canExecute, busyAction, cleanupSession, canvasId, token, user, objectId, normalizedMode, normalizedSession, connect]);

  const sendHotkey = useCallback(combo => {
    const rfb = rfbRef.current;
    const h264 = h264Ref.current;
    if (!rfb && !h264) return;
    setOpenMenu('');
    if (h264) {
      if (combo === 'cad') h264.sendCtrlAltDel();
      else if (combo === 'alt-tab') {
        h264.sendKey(XK_ALT_L, true);
        h264.sendKey(XK_TAB, true);
        h264.sendKey(XK_TAB, false);
        h264.sendKey(XK_ALT_L, false);
      } else if (combo === 'super') {
        h264.sendKey(XK_SUPER_L, true);
        h264.sendKey(XK_SUPER_L, false);
      } else if (combo === 'esc') {
        h264.sendKey(XK_ESCAPE, true);
        h264.sendKey(XK_ESCAPE, false);
      }
      return;
    }
    if (combo === 'cad') {
      rfb.sendCtrlAltDel?.();
    } else if (combo === 'alt-tab') {
      rfb.sendKey(XK_ALT_L, 'AltLeft', true);
      rfb.sendKey(XK_TAB, 'Tab', true);
      rfb.sendKey(XK_TAB, 'Tab', false);
      rfb.sendKey(XK_ALT_L, 'AltLeft', false);
    } else if (combo === 'super') {
      rfb.sendKey(XK_SUPER_L, 'MetaLeft', true);
      rfb.sendKey(XK_SUPER_L, 'MetaLeft', false);
    } else if (combo === 'esc') {
      rfb.sendKey(XK_ESCAPE, 'Escape', true);
      rfb.sendKey(XK_ESCAPE, 'Escape', false);
    }
  }, []);

  const sendClipboard = useCallback(() => {
    const rfb = rfbRef.current;
    if (!rfb) return;
    rfb.clipboardPasteFrom?.(clipDraft);
    setNotice(ui('로컬 텍스트를 원격 클립보드로 전송했습니다. 원격 창에서 Ctrl+V로 붙여넣으세요.'));
    setOpenMenu('');
  }, [clipDraft]);

  const copyRemoteClipboard = useCallback(async () => {
    const text = remoteClip || clipDraft;
    if (!text) return;
    try {
      await navigator.clipboard?.writeText?.(text);
      setNotice(ui('원격 클립보드 내용을 복사했습니다.'));
    } catch {
      setNotice(ui('브라우저 클립보드 복사가 차단되었습니다. 텍스트를 직접 선택해 복사하세요.'));
    }
  }, [remoteClip, clipDraft]);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (document.fullscreenElement === el) {
      void document.exitFullscreen?.();
    } else {
      void el.requestFullscreen?.();
    }
  }, []);

  const isLive = state === 'connected';
  const peerCount = normalizedMode === 'shared' ? Math.max(peers.length, isLive ? 1 : 0) : 0;
  const label = title || ui('원격 데스크톱');
  const activeQualityLabel = prefs.qualityPreset === 'custom'
    ? `Q${prefs.qualityLevel}`
    : ui(getQualityPreset(prefs.qualityPreset).label);
  const canLaunchXfceApps = Boolean(desktopEnv.xfceInstalled || desktopEnv.profile === 'xfce4');
  const needsXfceRestart = desktopEnv.xfceInstalled && desktopEnv.profile !== 'xfce4';

  return (
    <div
      ref={rootRef}
      className={`desktop-viewport${fullPage ? ' is-fullpage' : ''}`}
      data-desktop-state={state}
      data-desktop-mode={normalizedMode}
      onKeyDown={e => {
        if (isLive && (fullPage || selected)) e.stopPropagation();
      }}
    >
      <header className="desktop-toolbar">
        <div className="desktop-toolbar-title" title={label}>
          <img className="desktop-brand-logo" src="/favicon.svg" alt="" width="16" height="16" />
          <span>{fullPage ? 'FreLog OS' : label}</span>
        </div>
        <div className="desktop-mode-pill" role="group" aria-label={ui('데스크톱 세션 모드')}>
          <button
            type="button"
            className={normalizedMode === 'private' ? 'is-active' : ''}
            disabled={isLive || state === 'connecting'}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => onModeChange?.('private')}
          >
            {ui('개인')}
          </button>
          <button
            type="button"
            className={normalizedMode === 'shared' ? 'is-active' : ''}
            disabled={isLive || state === 'connecting'}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => onModeChange?.('shared')}
          >
            {ui('공유')}
          </button>
        </div>

        {normalizedMode === 'shared' && (
          <input
            id={`${fieldId}-room`}
            className="desktop-room-input"
            type="text"
            value={roomDraft}
            disabled={isLive || state === 'connecting'}
            aria-label={ui('공유 세션 ID')}
            placeholder="main"
            onPointerDown={e => e.stopPropagation()}
            onChange={e => setRoomDraft(e.target.value)}
            onBlur={() => {
              const cleaned = normalizeDesktopSessionId(roomDraft);
              setRoomDraft(cleaned);
              onSessionChange?.(cleaned);
            }}
          />
        )}

        <select
          id={`${fieldId}-res`}
          className="desktop-select"
          value={resInfo.id}
          disabled={isLive || state === 'connecting'}
          aria-label={ui('해상도')}
          onPointerDown={e => e.stopPropagation()}
          onChange={e => onResolutionChange?.(e.target.value)}
        >
          {DESKTOP_RESOLUTIONS.map(opt => (
            <option key={opt.id} value={opt.id}>{opt.label}</option>
          ))}
        </select>

        <span className={`desktop-status-badge is-${state}`} role="status">
          <i />
          {state === 'connected'
            ? ui('연결됨')
            : state === 'connecting'
            ? ui('연결 중')
            : state === 'error'
            ? ui('오류')
            : ui('연결 해제')}
        </span>

        {isLive && activeTransport === 'h264' && (
          <span className="desktop-peer-count" title={ui('RTX NVENC 하드웨어 H.264 인코딩 + WebCodecs 디코딩 활성')}>
            H.264 · NVENC
          </span>
        )}
        {isLive && gpuAccelerated && (
          <span className="desktop-peer-count" title={ui('virtio-gpu(virgl) 공유 GPU 가속 활성')}>
            GPU · virgl
          </span>
        )}
        {normalizedMode === 'shared' && isLive && (
          <span className="desktop-peer-count" title={ui('같은 화면에 접속한 참여자 수')}>
            <Icon name="user" size={12} />
            {peerCount}
          </span>
        )}

        <div className="desktop-toolbar-spacer" />

        <div className="desktop-tool-anchor">
          <button
            type="button"
            className={`desktop-btn${openMenu === 'quality' ? ' is-active' : ''}`}
            aria-expanded={openMenu === 'quality'}
            title={ui('화질 · 압축 · 화면 스케일 설정')}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => setOpenMenu(v => (v === 'quality' ? '' : 'quality'))}
          >
            <Icon name="settings" size={13} />
            <span>{activeQualityLabel}</span>
          </button>
          {openMenu === 'quality' && (
            <div className="desktop-popover" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
              <div className="desktop-popover-head">
                <span>{ui('화질 및 디스플레이')}</span>
                <small>Q{prefs.qualityLevel} · Z{prefs.compressionLevel}</small>
              </div>
              <div className="desktop-preset-grid" role="group" aria-label={ui('화질 프리셋')}>
                {DESKTOP_QUALITY_PRESETS.map(preset => (
                  <button
                    key={preset.id}
                    type="button"
                    className={`desktop-preset-btn${prefs.qualityPreset === preset.id ? ' is-active' : ''}`}
                    title={ui(preset.summary)}
                    onClick={() => updatePrefs({ qualityLevel: preset.qualityLevel, compressionLevel: preset.compressionLevel })}
                  >
                    {ui(preset.label)}
                  </button>
                ))}
              </div>
              <label className="desktop-slider-row">
                <div><span>{ui('JPEG 화질')}</span><strong>{prefs.qualityLevel}/9</strong></div>
                <input
                  id={`${fieldId}-q`}
                  type="range"
                  min={0}
                  max={9}
                  step={1}
                  value={prefs.qualityLevel}
                  onChange={e => updatePrefs({ qualityLevel: Number(e.target.value) })}
                />
              </label>
              <label className="desktop-slider-row">
                <div><span>{ui('압축 레벨')}</span><strong>{prefs.compressionLevel}/9</strong></div>
                <input
                  id={`${fieldId}-c`}
                  type="range"
                  min={0}
                  max={9}
                  step={1}
                  value={prefs.compressionLevel}
                  onChange={e => updatePrefs({ compressionLevel: Number(e.target.value) })}
                />
              </label>
              <label className="desktop-slider-row">
                <div><span>{ui('화면 스케일')}</span></div>
                <select
                  id={`${fieldId}-scale`}
                  className="desktop-select"
                  value={prefs.scaleMode}
                  onChange={e => updatePrefs({ scaleMode: e.target.value })}
                >
                  {DESKTOP_SCALE_MODES.map(opt => (
                    <option key={opt.id} value={opt.id}>{ui(opt.label)}</option>
                  ))}
                </select>
              </label>
              <label className="desktop-slider-row">
                <div><span>{ui('전송 모드')}</span></div>
                <select
                  id={`${fieldId}-transport`}
                  className="desktop-select"
                  value={prefs.transport || 'auto'}
                  onChange={e => updatePrefs({ transport: e.target.value })}
                >
                  {DESKTOP_TRANSPORTS.map(opt => (
                    <option key={opt.id} value={opt.id}>{ui(opt.label)}</option>
                  ))}
                </select>
              </label>
              <label className="desktop-slider-row">
                <div><span>{ui('H.264 비트레이트')}</span><strong>{((prefs.bitrateKbps || 5000) / 1000).toFixed(1)} Mbps</strong></div>
                <input
                  id={`${fieldId}-bitrate`}
                  type="range"
                  min={1000}
                  max={16000}
                  step={500}
                  value={prefs.bitrateKbps || 5000}
                  onChange={e => updatePrefs({ bitrateKbps: Number(e.target.value) })}
                />
              </label>
            </div>
          )}
        </div>

        {isLive && (
          <>
            <div className="desktop-tool-anchor">
              <button
                type="button"
                className={`desktop-btn${openMenu === 'clipboard' ? ' is-active' : ''}`}
                aria-expanded={openMenu === 'clipboard'}
                title={ui('클립보드 동기화')}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => setOpenMenu(v => (v === 'clipboard' ? '' : 'clipboard'))}
              >
                <Icon name="copy" size={13} />
                <span>{ui('클립보드')}</span>
              </button>
              {openMenu === 'clipboard' && (
                <div className="desktop-popover" onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                  <div className="desktop-popover-head">
                    <span>{ui('클립보드 동기화')}</span>
                    <button type="button" className="desktop-btn" style={{ height: 22, padding: '0 6px' }} onClick={() => void copyRemoteClipboard()}>
                      {ui('복사')}
                    </button>
                  </div>
                  <textarea
                    id={`${fieldId}-clip`}
                    className="desktop-clip-box"
                    placeholder={ui('원격 VM으로 보낼 텍스트를 입력하세요…')}
                    value={clipDraft}
                    onChange={e => setClipDraft(e.target.value)}
                  />
                  <div className="desktop-clip-actions">
                    <button type="button" className="desktop-btn" onClick={() => setClipDraft('')}>{ui('지우기')}</button>
                    <button type="button" className="desktop-btn is-primary" disabled={!clipDraft} onClick={sendClipboard}>{ui('원격으로 전송')}</button>
                  </div>
                </div>
              )}
            </div>
            <div className="desktop-tool-anchor">
              <button
                type="button"
                className={`desktop-btn${openMenu === 'keys' ? ' is-active' : ''}`}
                aria-expanded={openMenu === 'keys'}
                title={ui('특수 단축키 전송')}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => setOpenMenu(v => (v === 'keys' ? '' : 'keys'))}
              >
                <Icon name="layers" size={13} />
                <span>{ui('키')}</span>
              </button>
              {openMenu === 'keys' && (
                <div className="desktop-popover" style={{ width: 204 }} onPointerDown={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()}>
                  <div className="desktop-popover-head"><span>{ui('단축키 전송')}</span></div>
                  <div className="desktop-hotkey-grid">
                    <button type="button" className="desktop-btn" onClick={() => sendHotkey('cad')}>Ctrl+Alt+Del</button>
                    <button type="button" className="desktop-btn" onClick={() => sendHotkey('alt-tab')}>Alt+Tab</button>
                    <button type="button" className="desktop-btn" onClick={() => sendHotkey('super')}>Super</button>
                    <button type="button" className="desktop-btn" onClick={() => sendHotkey('esc')}>Esc</button>
                  </div>
                </div>
              )}
            </div>
            {needsXfceRestart ? (
              <button
                type="button"
                className="desktop-btn is-primary"
                disabled={!canExecute || Boolean(busyAction)}
                title={ui('설치된 XFCE4 데스크톱으로 세션 재시작')}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => void handleRestartSession()}
              >
                <span>{ui('XFCE4로 재시작')}</span>
              </button>
            ) : !desktopEnv.xfceInstalled && (
              <button
                type="button"
                className="desktop-btn is-accent-outline"
                disabled={!canExecute || Boolean(busyAction) || desktopEnv.xfceInstalling}
                title={ui('실제 Linux 데스크톱 환경(XFCE4 · 파일 관리자 · 편집기 · 작업 관리자) 설치')}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => void handleInstallDesktop()}
              >
                <span>{desktopEnv.xfceInstalling ? ui('XFCE4 설치 중…') : ui('XFCE4 설치')}</span>
              </button>
            )}
            <button
              type="button"
              className={`desktop-btn${viewOnly ? ' is-active' : ''}`}
              aria-pressed={viewOnly}
              onPointerDown={e => e.stopPropagation()}
              onClick={() => onViewOnlyChange?.(!viewOnly)}
            >
              {ui(viewOnly ? '보기 전용' : '조작 가능')}
            </button>
            <button
              type="button"
              className="desktop-btn"
              title={ui('전체 화면')}
              onPointerDown={e => e.stopPropagation()}
              onClick={toggleFullscreen}
            >
              <Icon name="dockFloat" size={13} />
            </button>
          </>
        )}

        {['disconnected', 'error'].includes(state) ? (
          <button
            type="button"
            className="desktop-btn is-primary"
            data-object-action="desktop-connect"
            disabled={!canExecute}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => void connect()}
          >
            {ui('연결')}
          </button>
        ) : (
          <button
            type="button"
            className="desktop-btn"
            data-object-action="desktop-disconnect"
            onPointerDown={e => e.stopPropagation()}
            onClick={() => cleanupSession(true)}
          >
            {ui('연결 종료')}
          </button>
        )}
      </header>

      {isLive && sysStats && (
        <div className="desktop-telemetry-strip" aria-label={ui('시스템 리소스 모니터')}>
          <div className={`desktop-metric is-${metricTone(sysStats.cpuPercent)}`}>
            <span className="desktop-metric-label">CPU</span>
            <span className="desktop-metric-bar"><i style={{ width: `${Math.min(100, Math.max(0, sysStats.cpuPercent || 0))}%` }} /></span>
            <strong>{Math.round(sysStats.cpuPercent || 0)}%</strong>
          </div>
          <div className={`desktop-metric is-${metricTone(sysStats.memory?.percent)}`}>
            <span className="desktop-metric-label">MEM</span>
            <span className="desktop-metric-bar"><i style={{ width: `${Math.min(100, Math.max(0, sysStats.memory?.percent || 0))}%` }} /></span>
            <strong>{formatBytesCompact(sysStats.memory?.usedBytes)}/{formatBytesCompact(sysStats.memory?.totalBytes)} ({Math.round(sysStats.memory?.percent || 0)}%)</strong>
          </div>
          <div className="desktop-metric">
            <span className="desktop-metric-label">NET</span>
            <strong>↓{formatNetRate(sysStats.network?.rxBytesPerSec)} ↑{formatNetRate(sysStats.network?.txBytesPerSec)}</strong>
          </div>
          <div className={`desktop-metric is-${metricTone(sysStats.disk?.percent)}`}>
            <span className="desktop-metric-label">DISK</span>
            <span className="desktop-metric-bar"><i style={{ width: `${Math.min(100, Math.max(0, sysStats.disk?.percent || 0))}%` }} /></span>
            <strong>{formatBytesCompact(sysStats.disk?.usedBytes)}/{formatBytesCompact(sysStats.disk?.totalBytes)}</strong>
          </div>
        </div>
      )}

      <div
        ref={stageRef}
        className="desktop-stage-wrap"
        onPointerMove={e => sendCursor(e, false)}
        onPointerDown={e => {
          if (isLive && (fullPage || selected)) e.stopPropagation();
          sendCursor(e, true);
        }}
        onPointerUp={e => sendCursor(e, false)}
        onPointerLeave={clearCursor}
        onWheel={e => {
          if (isLive && (fullPage || selected)) e.stopPropagation();
        }}
        onDoubleClick={e => {
          if (isLive) e.stopPropagation();
        }}
      >
        <div ref={rfbHostRef} className="desktop-rfb-host" />
        {isLive && (
          <nav className="desktop-os-dock is-taskbar" aria-label={ui('데스크톱 작업 표시줄')} onPointerDown={e => e.stopPropagation()}>
            <div className="desktop-dock-group">
              <button
                type="button"
                className="desktop-dock-brand"
                title={ui('앱 메뉴 (Super)')}
                onClick={() => sendHotkey('super')}
              >
                <img src="/favicon.svg" alt="" width="15" height="15" />
              </button>
              <button
                type="button"
                className="desktop-dock-btn"
                disabled={!canExecute || Boolean(busyAction)}
                title={ui('터미널 실행')}
                onClick={() => void handleLaunchApp(canLaunchXfceApps ? 'terminal' : 'xterm')}
              >
                <Icon name="terminal" size={13} />
                <span>{ui('터미널')}</span>
              </button>
              {canLaunchXfceApps && (
                <>
                  <button
                    type="button"
                    className="desktop-dock-btn"
                    disabled={!canExecute || Boolean(busyAction)}
                    title={ui('파일 관리자(Thunar) 열기')}
                    onClick={() => void handleLaunchApp('files')}
                  >
                    <Icon name="folder" size={13} />
                    <span>{ui('파일')}</span>
                  </button>
                  <button
                    type="button"
                    className="desktop-dock-btn"
                    disabled={!canExecute || Boolean(busyAction)}
                    title={ui('텍스트 편집기(Mousepad) 열기')}
                    onClick={() => void handleLaunchApp('editor')}
                  >
                    <Icon name="code" size={13} />
                    <span>{ui('편집기')}</span>
                  </button>
                  <button
                    type="button"
                    className="desktop-dock-btn"
                    disabled={!canExecute || Boolean(busyAction)}
                    title={ui('작업 관리자 열기')}
                    onClick={() => void handleLaunchApp('monitor')}
                  >
                    <Icon name="grid" size={13} />
                    <span>{ui('모니터')}</span>
                  </button>
                  <button
                    type="button"
                    className="desktop-dock-btn"
                    disabled={!canExecute || Boolean(busyAction)}
                    title={ui('시스템 설정 열기')}
                    onClick={() => void handleLaunchApp('settings')}
                  >
                    <Icon name="settings" size={13} />
                    <span>{ui('설정')}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                className="desktop-dock-btn"
                disabled={!canExecute || Boolean(busyAction) || browserState.installing}
                title={ui(browserState.installed ? '선택형 웹 브라우저(Chromium) 열기' : 'Chromium 설치 (옵션 · 약 800MB 필요)')}
                onClick={() => void (browserState.installed ? handleLaunchApp('chromium') : handleInstallBrowser())}
              >
                <Icon name="arrow" size={13} />
                <span>{browserState.installing ? ui('설치 중…') : browserState.installed ? ui('브라우저') : ui('브라우저 설치')}</span>
              </button>
            </div>
            <span className="desktop-dock-sep" />
            <div className="desktop-taskbar-windows" role="list" aria-label={ui('열린 프로그램')}>
              {openWindows.length === 0 ? (
                <span className="desktop-taskbar-empty">{ui('열린 창 없음')}</span>
              ) : (
                openWindows.map(win => (
                  <button
                    key={win.id}
                    type="button"
                    role="listitem"
                    className={`desktop-window-chip${win.active ? ' is-active' : ''}`}
                    title={win.appClass ? `${win.title} (${win.appClass})` : win.title}
                    onClick={() => void handleFocusWindow(win.id)}
                  >
                    <i />
                    <span>{win.title}</span>
                  </button>
                ))
              )}
            </div>
          </nav>
        )}
        {isLive && normalizedMode === 'shared' && (
          <DesktopCursorOverlay users={peers} selfId={selfId} rect={canvasRect} />
        )}
        {!isLive && (
          <div className="desktop-stage-placeholder">
            <div className="desktop-stage-icon desktop-brand-icon">
              <img src="/favicon.svg" alt="" width="28" height="28" />
            </div>
            <strong>
              {normalizedMode === 'shared'
                ? ui('공유 협업 데스크톱 ({room})', { room: normalizedSession })
                : ui('내 독립 원격 데스크톱')}
            </strong>
            <div className="desktop-stage-meta">
              <span className="desktop-meta-chip">{desktopEnv.xfceInstalled ? 'XFCE4 Desktop' : 'XFCE4 / Openbox'}</span>
              <span className="desktop-meta-chip">{resInfo.label}</span>
              <span className="desktop-meta-chip">{ui(normalizedMode === 'shared' ? '다중 커서 공유' : '개인별 독립 세션')}</span>
            </div>
            <p>
              {canExecute
                ? ui(
                  state === 'connecting'
                    ? 'VM 데스크톱 세션을 준비하고 있습니다…'
                    : '초경량 X11 데스크톱에 연결합니다. 웹 브라우저(Chromium)는 필요할 때 옵션으로 설치·실행할 수 있습니다.',
                )
                : ui('원격 데스크톱을 사용하려면 실행 권한이 필요합니다.')}
            </p>
            {errorCode === 'DESKTOP_REQUIRES_QEMU' && onOpenRuntimeSettings && (
              <button
                type="button"
                className="desktop-btn"
                onPointerDown={e => e.stopPropagation()}
                onClick={() => onOpenRuntimeSettings()}
              >
                {ui('실행 환경 열기')}
              </button>
            )}
            {['disconnected', 'error'].includes(state) && (
              <button
                type="button"
                className="desktop-btn is-primary"
                disabled={!canExecute}
                onPointerDown={e => e.stopPropagation()}
                onClick={() => void connect()}
              >
                {ui('데스크톱 연결')}
              </button>
            )}
          </div>
        )}
      </div>

      <footer className="desktop-footer">
        {error ? (
          <span role="alert">{error}</span>
        ) : notice ? (
          <span>{notice}</span>
        ) : (
          <span>
            {normalizedMode === 'shared'
              ? ui('공유 세션 · 각 참여자의 커서가 실시간으로 표시됩니다 (X11 입력 포커스는 공유됨)')
              : ui('독립 세션 · 다른 참여자와 화면·파일 포커스가 분리됩니다')}
          </span>
        )}
        <span>{activeTransport === 'h264' ? 'H.264 NVENC' : 'RFB'} · {desktopEnv.profile === 'xfce4' ? 'XFCE4' : 'Openbox'} · {resInfo.id} · Q{prefs.qualityLevel}</span>
      </footer>
    </div>
  );
}
