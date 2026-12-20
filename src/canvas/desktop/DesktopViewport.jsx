import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import DesktopCursorOverlay from './DesktopCursorOverlay.jsx';
import {
  DESKTOP_DEFAULT_RESOLUTION,
  DESKTOP_DEFAULT_SESSION,
  DESKTOP_RESOLUTIONS,
  normalizeCursorPoint,
  normalizeDesktopMode,
  normalizeDesktopSessionId,
  parseDesktopResolution,
} from './desktopModel.js';
import { desktopControl, issueDesktopTicket, openDesktopSocket } from './desktopApi.js';
import './desktop.css';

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
  canExecute = false,
  fullPage = false,
  selected = true,
  autoConnect = false,
  onModeChange,
  onSessionChange,
  onResolutionChange,
  onViewOnlyChange,
  onStateChange,
  onPeersChange,
  onBrowserStatusChange,
  onDisconnected,
  onOpenRuntimeSettings,
}) {
  useUiLocale();
  const fieldId = useId();
  const rootRef = useRef(null);
  const stageRef = useRef(null);
  const rfbHostRef = useRef(null);
  const rfbRef = useRef(null);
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
  const onDisconnectedRef = useRef(onDisconnected);
  onDisconnectedRef.current = onDisconnected;

  const normalizedMode = normalizeDesktopMode(mode);
  const normalizedSession = normalizeDesktopSessionId(sessionId);
  const resInfo = parseDesktopResolution(resolution);

  const [state, setState] = useState('disconnected'); // disconnected | connecting | connected | error
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState('');
  const [notice, setNotice] = useState('');
  const [gpuAccelerated, setGpuAccelerated] = useState(false);
  const [selfId, setSelfId] = useState('');
  const [peers, setPeers] = useState([]);
  const [canvasRect, setCanvasRect] = useState(null);
  const [roomDraft, setRoomDraft] = useState(normalizedSession);
  const [browserState, setBrowserState] = useState({ installed: false, installing: false, error: '' });
  const [busyAction, setBusyAction] = useState('');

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
    setCanvasRect({
      left: cRect.left - sRect.left,
      top: cRect.top - sRect.top,
      width: cRect.width,
      height: cRect.height,
    });
  }, []);

  const cleanupSession = useCallback((notify = false) => {
    stopBrowserPoll();
    const rfb = rfbRef.current;
    rfbRef.current = null;
    if (rfb) {
      try { rfb.disconnect(); } catch { /* ignore */ }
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

  // Keep RFB viewOnly in sync when toggled during a session.
  useEffect(() => {
    if (rfbRef.current) {
      try { rfbRef.current.viewOnly = Boolean(viewOnly); } catch { /* ignore */ }
    }
  }, [viewOnly]);

  // Observe remote canvas bounds so peer cursors align with the exact scaled framebuffer rect.
  useEffect(() => {
    if (state !== 'connected' || !stageRef.current || !rfbHostRef.current) return undefined;
    measureCanvasRect();
    const ro = new ResizeObserver(measureCanvasRect);
    ro.observe(stageRef.current);
    const mo = new MutationObserver(() => {
      const canvas = rfbHostRef.current?.querySelector('canvas');
      if (canvas) ro.observe(canvas);
      measureCanvasRect();
    });
    mo.observe(rfbHostRef.current, { childList: true, subtree: true, attributes: true });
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
      // Bounded poll (max 90 x 4s = 6 min) strictly while an apt install job is active.
      if (scheduleIfInstalling && next.installing && pollCountRef.current < 90) {
        pollCountRef.current += 1;
        pollTimerRef.current = setTimeout(() => {
          void refreshStatus({ scheduleIfInstalling: true });
        }, 4000);
      } else if (!next.installing) {
        stopBrowserPoll();
      }
      return next;
    } catch {
      stopBrowserPoll();
      return null;
    }
  }, [canExecute, canvasId, token, user, objectId, stopBrowserPoll]);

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
      const issued = await issueDesktopTicket({
        canvasId,
        token,
        user,
        objectId,
        mode: normalizedMode,
        sessionId: activeSession,
        viewOnly,
      });
      if (!mountedRef.current) return;

      const conn = openDesktopSocket({
        issued,
        width: resInfo.width,
        height: resInfo.height,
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

      // Lazy-load @novnc/novnc only when a desktop session actually connects.
      const { default: RFB } = await import('@novnc/novnc');
      if (!mountedRef.current || socketRef.current !== conn || !rfbHostRef.current) {
        conn.close();
        return;
      }
      rfbHostRef.current.innerHTML = '';
      const rfb = new RFB(rfbHostRef.current, conn.channel, { shared: true });
      rfb.scaleViewport = true;
      rfb.clipViewport = false;
      rfb.resizeSession = false;
      rfb.viewOnly = Boolean(viewOnly);
      rfb.focusOnClick = true;
      rfb.background = '#0f1119';
      rfb.qualityLevel = 6;
      rfb.compressionLevel = 2;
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
        setNotice(ui(app === 'chromium' ? 'Chromium 브라우저를 실행했습니다.' : '터미널(xterm)을 열었습니다.'));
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
        {!fullPage && (
          <div className="desktop-toolbar-title" title={label}>
            <Icon name="monitor" size={14} />
            <span>{label}</span>
          </div>
        )}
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

        {isLive && (
          <>
            <button
              type="button"
              className="desktop-btn"
              disabled={!canExecute || busyAction === 'xterm'}
              title={ui('가벼운 터미널(xterm) 실행')}
              onPointerDown={e => e.stopPropagation()}
              onClick={() => void handleLaunchApp('xterm')}
            >
              <Icon name="terminal" size={13} />
              <span>xterm</span>
            </button>
            <button
              type="button"
              className="desktop-btn"
              disabled={!canExecute || Boolean(busyAction) || browserState.installing}
              title={ui(browserState.installed ? '선택형 웹 브라우저(Chromium) 열기' : 'Chromium 설치 (옵션 · 약 800MB 필요)')}
              onPointerDown={e => e.stopPropagation()}
              onClick={() => void (browserState.installed ? handleLaunchApp('chromium') : handleInstallBrowser())}
            >
              <Icon name="arrow" size={13} />
              <span>
                {browserState.installing
                  ? ui('설치 중…')
                  : browserState.installed
                  ? ui('브라우저')
                  : ui('브라우저 설치')}
              </span>
            </button>
            <button
              type="button"
              className="desktop-btn"
              title="Ctrl+Alt+Del"
              onPointerDown={e => e.stopPropagation()}
              onClick={() => rfbRef.current?.sendCtrlAltDel?.()}
            >
              CAD
            </button>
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
        {isLive && normalizedMode === 'shared' && (
          <DesktopCursorOverlay users={peers} selfId={selfId} rect={canvasRect} />
        )}
        {!isLive && (
          <div className="desktop-stage-placeholder">
            <div className="desktop-stage-icon">
              <Icon name="monitor" size={26} />
            </div>
            <strong>
              {normalizedMode === 'shared'
                ? ui('공유 협업 데스크톱 ({room})', { room: normalizedSession })
                : ui('내 독립 원격 데스크톱')}
            </strong>
            <div className="desktop-stage-meta">
              <span className="desktop-meta-chip">Openbox + xterm</span>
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
        <span>{resInfo.id}</span>
      </footer>
    </div>
  );
}
