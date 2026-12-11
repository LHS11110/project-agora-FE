import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { buildMcpClientConfig } from '../mcp/canvasMcpBridge.js';
import { attachMcpTerminalShell } from '../mcp/mcpTerminalShell.js';
import {
  clampDockSize,
  clampFloatingRect,
  computeDockStyle,
  readTerminalDockLayout,
  saveTerminalDockLayout,
} from './terminalDockLayout.js';
import './management-terminal.css';

const XTERM_THEME = {
  background: '#11141e',
  foreground: '#e3e7f1',
  cursor: '#9b87f5',
  selectionBackground: '#394162',
};

const DOCK_OPTIONS = [
  { id: 'bottom', label: '하단 도킹', icon: 'dockBottom' },
  { id: 'left', label: '좌측 도킹', icon: 'dockLeft' },
  { id: 'right', label: '우측 도킹', icon: 'dockRight' },
  { id: 'top', label: '상단 도킹', icon: 'dockTop' },
  { id: 'floating', label: '플로팅', icon: 'dockFloat' },
];

function McpConsolePane({ active, engine, bridge, canvasId }) {
  const hostRef = useRef(null);
  const fitRef = useRef(null);
  const termRef = useRef(null);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return undefined;
    const term = new Terminal({
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      scrollback: 4000,
      convertEol: false,
      theme: XTERM_THEME,
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(container);
    fit.fit();
    fitRef.current = fit;
    termRef.current = term;

    const detachShell = attachMcpTerminalShell({ term, engine, bridge, canvasId });
    const observer = new ResizeObserver(() => {
      try { fit.fit(); } catch {}
    });
    observer.observe(container);

    return () => {
      observer.disconnect();
      detachShell();
      term.dispose();
      fitRef.current = null;
      termRef.current = null;
    };
  }, [engine, bridge, canvasId]);

  useEffect(() => {
    if (!active) return;
    const id = requestAnimationFrame(() => {
      try { fitRef.current?.fit(); } catch {}
      termRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [active]);

  return (
    <div
      className="canvas-mgmt-terminal-pane"
      hidden={!active}
      ref={hostRef}
      onPointerDown={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      onKeyDown={e => e.stopPropagation()}
    />
  );
}

function VmShellPane({
  active,
  tabId,
  canExecute,
  connectTerminal,
  getTerminalAccount,
  openTerminalAccountModal,
  terminalAccount,
  onTerminalAccountChange,
  onStatusChange,
  onRegisterSender,
}) {
  const hostRef = useRef(null);
  const sessionRef = useRef(null);
  const mountedRef = useRef(true);
  const latestRef = useRef({
    canExecute,
    connectTerminal,
    getTerminalAccount,
    openTerminalAccountModal,
    onTerminalAccountChange,
    onStatusChange,
  });
  latestRef.current = {
    canExecute,
    connectTerminal,
    getTerminalAccount,
    openTerminalAccountModal,
    onTerminalAccountChange,
    onStatusChange,
  };

  const [state, setState] = useState('disconnected');
  const [error, setError] = useState('');

  const updateState = useCallback(next => {
    setState(next);
    latestRef.current.onStatusChange?.(tabId, next);
  }, [tabId]);

  const disconnect = useCallback(async (closeRemote = true) => {
    const s = sessionRef.current;
    if (!s) return;
    sessionRef.current = null;
    s.closed = true;
    clearTimeout(s.timer);
    s.observer.disconnect();
    s.input.dispose();
    s.resize.dispose();
    if (s.socket?.readyState === WebSocket.OPEN && closeRemote) {
      s.socket.send(JSON.stringify({
        operation: 'close',
        data: '',
        cols: Math.min(300, Math.max(2, s.term.cols)),
        rows: Math.min(150, Math.max(2, s.term.rows)),
      }));
      setTimeout(() => s.socket?.close(), 1200);
    } else {
      s.socket?.close();
    }
    s.term.dispose();
    if (mountedRef.current) updateState('disconnected');
  }, [updateState]);

  const openAccountSettings = useCallback(async () => {
    if (!latestRef.current.canExecute || !latestRef.current.getTerminalAccount || !latestRef.current.openTerminalAccountModal) return;
    setError('');
    try {
      const info = await latestRef.current.getTerminalAccount();
      if (!mountedRef.current) return;
      if (info?.exists) latestRef.current.onTerminalAccountChange?.(info);
      const saved = await latestRef.current.openTerminalAccountModal({
        mode: info?.exists ? 'edit' : 'create',
        accountInfo: info,
        isConnected: state === 'connected',
      });
      if (saved && mountedRef.current) {
        latestRef.current.onTerminalAccountChange?.(saved);
      }
    } catch (err) {
      if (mountedRef.current) setError(err?.message || ui('터미널 계정 정보를 불러오지 못했습니다.'));
    }
  }, [state]);

  const connect = useCallback(async () => {
    if (sessionRef.current || !latestRef.current.canExecute || !latestRef.current.connectTerminal) return;
    updateState('connecting');
    setError('');
    if (latestRef.current.getTerminalAccount && latestRef.current.openTerminalAccountModal) {
      try {
        const info = await latestRef.current.getTerminalAccount();
        if (!mountedRef.current) return;
        if (info?.exists) {
          latestRef.current.onTerminalAccountChange?.(info);
        } else {
          const created = await latestRef.current.openTerminalAccountModal({
            mode: 'create',
            accountInfo: info,
            isConnected: false,
          });
          if (!mountedRef.current) return;
          if (!created) {
            updateState('disconnected');
            return;
          }
          latestRef.current.onTerminalAccountChange?.(created);
        }
      } catch (err) {
        if (mountedRef.current) {
          setError(err?.message || ui('터미널 계정을 확인하지 못했습니다.'));
          updateState('error');
        }
        return;
      }
    }
    const term = new Terminal({
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      scrollback: 4000,
      convertEol: false,
      disableStdin: false,
      theme: XTERM_THEME,
      allowProposedApi: false,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current);
    fit.fit();
    const s = { fit, term, offset: 0, closed: false, ready: false, retries: 0, retryable: true, socket: null };
    sessionRef.current = s;

    const dimensions = () => ({
      cols: Math.min(300, Math.max(2, term.cols)),
      rows: Math.min(150, Math.max(2, term.rows)),
    });
    const send = (operation, data = '') => {
      if (s.closed || !s.ready || s.socket?.readyState !== WebSocket.OPEN) return;
      if (s.socket.bufferedAmount > 32768) {
        setError(ui('입력이 너무 많습니다. 잠시 후 다시 입력해주세요.'));
        return;
      }
      s.socket.send(JSON.stringify({ operation, data, ...dimensions() }));
    };
    s.sendInput = text => send('input', text);
    s.input = term.onData(data => {
      if (!s.ready || !latestRef.current.canExecute) return;
      while (data) {
        let len = Math.min(1024, data.length);
        if (/[\uD800-\uDBFF]/.test(data[len - 1])) len--;
        if (!len) break;
        send('input', data.slice(0, len));
        data = data.slice(len);
      }
    });
    s.resize = term.onResize(() => send('resize'));
    s.observer = new ResizeObserver(() => {
      if (!s.closed) try { fit.fit(); } catch {}
    });
    s.observer.observe(hostRef.current);

    const attach = async () => {
      if (s.closed) return;
      updateState('connecting');
      term.options.disableStdin = true;
      try {
        const socket = await latestRef.current.connectTerminal(`mgmt-terminal-${tabId}`, {
          ...dimensions(),
          offset: s.offset,
          onFrame: result => {
            if (result.type === 'closed') { s.socket?.close(); return; }
            if (s.closed) return;
            if (result.type === 'error') {
              s.retryable = result.retryable !== false;
              setError(result.message || '');
              s.socket?.close();
              return;
            }
            if (result.expired) throw new Error(ui('터미널 세션이 만료되었습니다. 다시 연결해주세요.'));
            if (result.truncated) term.writeln(`\r\n${ui('이전 출력 일부가 생략되었습니다.')}`);
            if (result.data) term.write(Uint8Array.from(atob(result.data), c => c.charCodeAt(0)));
            if (Number.isSafeInteger(result.offset)) s.offset = result.offset;
            if (result.type === 'ready') {
              s.ready = true;
              s.retries = 0;
              setError('');
              if (result.account) latestRef.current.onTerminalAccountChange?.({ exists: true, ...result.account });
              updateState('connected');
              term.options.disableStdin = false;
              send('resize');
              term.focus();
            }
            if (result.exited) {
              s.ready = false;
              s.retryable = false;
              updateState('exited');
              term.options.disableStdin = true;
              s.socket?.close();
            }
          },
          onClose: event => {
            if (s.closed) return;
            s.ready = false;
            term.options.disableStdin = true;
            if (event.code !== 1008 && s.retryable && s.retries < 3) {
              s.retries++;
              s.timer = setTimeout(attach, 200 * 2 ** (s.retries - 1));
            } else if (s.retryable || event.code === 1008) {
              updateState('error');
              setError(ui('터미널 연결이 종료되었습니다. 다시 연결해주세요.'));
            }
          },
        });
        s.socket = socket;
        if (s.closed) socket.close();
      } catch (err) {
        if (!s.closed) {
          s.ready = false;
          setError(err?.message || ui('터미널 연결이 종료되었습니다. 다시 연결해주세요.'));
          updateState('error');
        }
      }
    };

    void attach();
  }, [tabId, updateState]);

  useEffect(() => {
    mountedRef.current = true;
    onRegisterSender?.(tabId, text => {
      sessionRef.current?.sendInput?.(text);
    });
    return () => {
      mountedRef.current = false;
      onRegisterSender?.(tabId, null);
      void disconnect(false);
    };
  }, [tabId, disconnect, onRegisterSender]);

  useEffect(() => {
    if (!canExecute) void disconnect(false);
  }, [canExecute, disconnect]);

  useEffect(() => {
    if (!active) return;
    const id = requestAnimationFrame(() => {
      try { sessionRef.current?.fit?.fit(); } catch {}
      if (sessionRef.current?.ready) sessionRef.current.term.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [active]);

  return (
    <div className="canvas-mgmt-vm-wrap" hidden={!active} data-vm-state={state}>
      <div className="canvas-mgmt-vm-toolbar">
        <span className="canvas-mgmt-vm-status">
          <i aria-hidden="true" />
          {ui(state === 'connected' ? '연결됨' : state === 'connecting' ? '연결 중' : state === 'exited' ? '종료됨' : state === 'error' ? '연결 오류' : '연결 해제')}
        </span>
        {terminalAccount?.exists && (
          <span className="canvas-mgmt-vm-account" data-admin={terminalAccount.isAdmin ? 'true' : 'false'}>
            <code>{terminalAccount.username}</code>
            <span>{ui(terminalAccount.isAdmin ? '관리자' : '일반')}</span>
          </span>
        )}
        {error && <span className="canvas-mgmt-vm-error" role="alert">{error}</span>}
        <div className="canvas-mgmt-vm-actions">
          {getTerminalAccount && openTerminalAccountModal && (
            <button type="button" disabled={!canExecute || state === 'connecting'} onClick={() => void openAccountSettings()}>
              {ui('계정 설정')}
            </button>
          )}
          {['disconnected', 'error', 'exited'].includes(state)
            ? <button type="button" disabled={!canExecute || !connectTerminal} onClick={() => { void disconnect(false).then(connect); }}>{ui('연결')}</button>
            : <button type="button" onClick={() => void disconnect()}>{ui('연결 종료')}</button>}
        </div>
      </div>
      <div
        className="canvas-mgmt-terminal-pane"
        ref={hostRef}
        onPointerDown={e => e.stopPropagation()}
        onWheel={e => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
      />
      {state === 'disconnected' && (
        <div className="canvas-mgmt-vm-empty">
          {ui(canExecute ? '연결하면 캔버스 관리용 실제 VM 셸이 열립니다.' : 'VM 관리 셸을 사용하려면 실행 권한이 필요합니다.')}
        </div>
      )}
    </div>
  );
}

function McpBridgeSettingsDrawer({ canvasId, bridge, bridgeState, activeVmTabId, onInjectVmEnv, onClose }) {
  const fieldId = useId();
  const defaultOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost:8443';
  const [bridgeUrl, setBridgeUrl] = useState(() => bridgeState.url || 'http://127.0.0.1:3845');
  const [bridgeToken, setBridgeToken] = useState(() => bridgeState.token || '');
  const [configMode, setConfigMode] = useState('http');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (bridgeState.url && !bridgeUrl) setBridgeUrl(bridgeState.url);
  }, [bridgeState.url, bridgeUrl]);

  const effectiveBridgeUrl = bridgeState.status === 'connected' && bridgeState.url ? bridgeState.url : bridgeUrl;
  const effectiveToken = bridgeState.status === 'connected' ? bridgeState.token : bridgeToken;

  const configs = useMemo(() => buildMcpClientConfig({
    canvasId,
    serverOrigin: defaultOrigin,
    bridgeUrl: effectiveBridgeUrl,
    bridgeToken: effectiveToken,
  }), [canvasId, defaultOrigin, effectiveBridgeUrl, effectiveToken]);

  const activeSnippet = JSON.stringify(
    configMode === 'http'
      ? configs.httpConfig
      : configMode === 'stdio-bridge'
        ? configs.stdioBridgeConfig
        : configs.stdioDirectConfig,
    null,
    2,
  );

  const copyConfig = async () => {
    try {
      await navigator.clipboard.writeText(activeSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS or headless test environments.
    }
  };

  return (
    <section className="canvas-mgmt-mcp-drawer" aria-label={ui('MCP 서버 설정')}>
      <div className="canvas-mgmt-mcp-drawer-head">
        <div>
          <strong>{ui('캔버스 MCP 서버 · 브리지')}</strong>
          <small>
            {bridgeState.status === 'connected'
              ? `${ui('연결됨')} (${bridgeState.url}) · ${ui('호출 {count}회', { count: bridgeState.invocations || 0 })}`
              : bridgeState.error || ui('로컬 MCP 콘솔 활성 · 외부 CLI 연결 시 브리지에 연결하세요.')}
          </small>
        </div>
        <button type="button" onClick={onClose} aria-label={ui('닫기')}><Icon name="close" size={14} /></button>
      </div>

      <form
        className="canvas-mgmt-mcp-bridge-form"
        onSubmit={e => {
          e.preventDefault();
          void bridge?.connect?.({ url: bridgeUrl.trim(), token: bridgeToken.trim() });
        }}
      >
        <label htmlFor={`${fieldId}-bridge-url`}>
          <span>{ui('브리지 주소')}</span>
          <input
            id={`${fieldId}-bridge-url`}
            name="mcp-bridge-url"
            type="url"
            value={bridgeUrl}
            onChange={e => setBridgeUrl(e.target.value)}
            placeholder="http://127.0.0.1:3845"
          />
        </label>
        <label htmlFor={`${fieldId}-bridge-token`}>
          <span>{ui('브리지 토큰')}</span>
          <input
            id={`${fieldId}-bridge-token`}
            name="mcp-bridge-token"
            type="password"
            value={bridgeToken}
            onChange={e => setBridgeToken(e.target.value)}
            placeholder="X-Agora-Bridge-Token"
          />
        </label>
        <div className="canvas-mgmt-mcp-bridge-actions">
          <button type="submit">{ui('브리지 연결')}</button>
          {bridgeState.status === 'connected' && (
            <button type="button" onClick={() => bridge?.disconnect?.()}>{ui('연결 해제')}</button>
          )}
        </div>
      </form>

      <div className="canvas-mgmt-mcp-config-head">
        <div className="canvas-mgmt-mcp-mode-tabs" role="tablist" aria-label={ui('MCP 클라이언트 설정 형식')}>
          <button type="button" role="tab" aria-selected={configMode === 'http'} className={configMode === 'http' ? 'is-active' : ''} onClick={() => setConfigMode('http')}>
            Streamable HTTP
          </button>
          <button type="button" role="tab" aria-selected={configMode === 'stdio-bridge'} className={configMode === 'stdio-bridge' ? 'is-active' : ''} onClick={() => setConfigMode('stdio-bridge')}>
            Stdio (Bridge)
          </button>
          <button type="button" role="tab" aria-selected={configMode === 'stdio-api'} className={configMode === 'stdio-api' ? 'is-active' : ''} onClick={() => setConfigMode('stdio-api')}>
            Stdio (Direct API)
          </button>
        </div>
        <div className="canvas-mgmt-mcp-config-actions">
          {activeVmTabId && (
            <button type="button" onClick={() => onInjectVmEnv(effectiveBridgeUrl, effectiveToken)}>
              {ui('VM 셸에 환경 입력')}
            </button>
          )}
          <button type="button" onClick={copyConfig}>
            <Icon name="copy" size={13} />
            {ui(copied ? '복사됨' : '설정 복사')}
          </button>
        </div>
      </div>

      <pre className="canvas-mgmt-mcp-code"><code>{activeSnippet}</code></pre>
    </section>
  );
}

export default function CanvasManagementTerminal({
  open,
  onClose,
  canvasId,
  engine,
  bridge,
  bridgeState,
  canExecute,
  connectTerminal,
  getTerminalAccount,
  openTerminalAccountModal,
  terminalAccount,
  onTerminalAccountChange,
  onVmStatusChange,
}) {
  useUiLocale();
  const panelRef = useRef(null);
  const vmSendersRef = useRef(new Map());
  const dragRef = useRef(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const [layout, setLayout] = useState(() => readTerminalDockLayout(undefined, {
    width: typeof window !== 'undefined' ? window.innerWidth : 1440,
    height: typeof window !== 'undefined' ? window.innerHeight : 900,
  }));
  const [showMcpDrawer, setShowMcpDrawer] = useState(false);
  const [tabs, setTabs] = useState(() => [{ id: 'mcp-1', kind: 'mcp', seq: 1 }]);
  const [activeTabId, setActiveTabId] = useState('mcp-1');
  const [vmStates, setVmStates] = useState({});
  const tabSeqRef = useRef(2);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  useEffect(() => {
    const updateViewport = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, []);

  const updateLayout = useCallback((updater, persist = true) => {
    setLayout(prev => {
      const next = typeof updater === 'function' ? updater(prev) : { ...prev, ...updater };
      if (persist) saveTerminalDockLayout(next);
      return next;
    });
  }, []);

  const handleRegisterSender = useCallback((tabId, fn) => {
    if (fn) vmSendersRef.current.set(tabId, fn);
    else vmSendersRef.current.delete(tabId);
  }, []);

  const handleVmStatusChange = useCallback((tabId, status) => {
    setVmStates(prev => {
      const next = { ...prev, [tabId]: status };
      onVmStatusChange?.(Object.values(next).includes('connected'));
      return next;
    });
  }, [onVmStatusChange]);

  const addTab = (kind) => {
    if (tabs.length >= 6) return;
    const seq = tabSeqRef.current++;
    const id = `${kind}-${seq}`;
    setTabs(prev => [...prev, { id, kind, seq }]);
    setActiveTabId(id);
  };

  const closeTab = (id) => {
    setTabs(prev => {
      if (prev.length <= 1) return prev;
      const next = prev.filter(tab => tab.id !== id);
      if (activeTabId === id) setActiveTabId(next[next.length - 1].id);
      return next;
    });
    setVmStates(prev => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      onVmStatusChange?.(Object.values(next).includes('connected'));
      return next;
    });
  };

  const activeTab = tabs.find(t => t.id === activeTabId) || tabs[0];
  const activeVmTab = tabs.find(t => t.id === activeTabId && t.kind === 'vm')
    || tabs.find(t => t.kind === 'vm' && vmStates[t.id] === 'connected')
    || null;

  const injectVmEnv = (url, token) => {
    if (!activeVmTab) return;
    const sender = vmSendersRef.current.get(activeVmTab.id);
    if (!sender) return;
    const safeUrl = String(url || '').replace(/'/g, "'\\''");
    const safeToken = String(token || '').replace(/'/g, "'\\''");
    const lines = [
      `export AGORA_CANVAS_ID='${String(canvasId || '').replace(/'/g, '')}'`,
      ...(safeUrl ? [`export AGORA_MCP_BRIDGE_URL='${safeUrl}'`] : []),
      ...(safeToken ? [`export AGORA_MCP_BRIDGE_TOKEN='${safeToken}'`] : []),
    ];
    sender(`${lines.join(' && ')}\r`);
    setActiveTabId(activeVmTab.id);
  };

  const beginFloatingMove = (event) => {
    if (event.button !== 0 || layout.dock !== 'floating' || layout.maximized) return;
    if (event.target.closest('button, input, select')) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      type: 'move',
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      origin: { ...layoutRef.current.floating },
    };
  };

  const beginResize = (edge, event) => {
    if (event.button !== 0 || layout.maximized) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = {
      type: 'resize',
      edge,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      snapshot: structuredClone(layoutRef.current),
    };
  };

  const handleDragMove = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (drag.type === 'move') {
      const nextFloating = clampFloatingRect({
        ...drag.origin,
        x: drag.origin.x + dx,
        y: drag.origin.y + dy,
      }, viewport);
      updateLayout(prev => ({ ...prev, floating: nextFloating }), false);
      return;
    }
    const base = drag.snapshot;
    if (drag.edge === 'top') {
      updateLayout(prev => ({ ...prev, bottomHeight: clampDockSize('bottom', base.bottomHeight - dy, viewport) }), false);
    } else if (drag.edge === 'bottom') {
      updateLayout(prev => ({ ...prev, topHeight: clampDockSize('top', base.topHeight + dy, viewport) }), false);
    } else if (drag.edge === 'right') {
      updateLayout(prev => ({ ...prev, leftWidth: clampDockSize('left', base.leftWidth + dx, viewport) }), false);
    } else if (drag.edge === 'left') {
      updateLayout(prev => ({ ...prev, rightWidth: clampDockSize('right', base.rightWidth - dx, viewport) }), false);
    } else if (drag.edge === 'corner') {
      updateLayout(prev => ({
        ...prev,
        floating: clampFloatingRect({
          ...base.floating,
          width: base.floating.width + dx,
          height: base.floating.height + dy,
        }, viewport),
      }), false);
    }
  };

  const endDrag = (event) => {
    const drag = dragRef.current;
    if (!drag || (event.pointerId != null && drag.pointerId !== event.pointerId)) return;
    dragRef.current = null;
    saveTerminalDockLayout(layoutRef.current);
  };

  if (!open) return null;

  const dockStyle = computeDockStyle(layout, viewport);
  const resizeEdge = layout.maximized
    ? null
    : layout.dock === 'bottom'
      ? 'top'
      : layout.dock === 'top'
        ? 'bottom'
        : layout.dock === 'left'
          ? 'right'
          : layout.dock === 'right'
            ? 'left'
            : 'corner';

  return (
    <section
      id="canvas-management-terminal"
      ref={panelRef}
      className="canvas-mgmt-terminal"
      data-dock={layout.dock}
      data-maximized={layout.maximized ? 'true' : 'false'}
      style={dockStyle}
      aria-label={ui('관리 터미널')}
      onPointerDown={e => e.stopPropagation()}
      onPointerMove={handleDragMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {resizeEdge && (
        <div
          className={`canvas-mgmt-terminal-resize is-${resizeEdge}`}
          role="separator"
          aria-label={ui('터미널 크기 조절')}
          onPointerDown={e => beginResize(resizeEdge, e)}
        />
      )}

      <header className="canvas-mgmt-terminal-header" onPointerDown={beginFloatingMove}>
        <div className="canvas-mgmt-terminal-title">
          <Icon name="terminal" size={16} />
          <strong>{ui('관리 터미널')}</strong>
          <span className={`canvas-mgmt-mcp-pill is-${bridgeState.status}`}>
            <i aria-hidden="true" />
            {bridgeState.status === 'connected' ? ui('MCP 브리지 연결됨') : ui('로컬 MCP 활성')}
          </span>
        </div>

        <div className="canvas-mgmt-terminal-controls">
          <div className="canvas-mgmt-dock-switcher" role="group" aria-label={ui('터미널 배치 영역')}>
            {DOCK_OPTIONS.map(option => (
              <button
                key={option.id}
                type="button"
                className={layout.dock === option.id && !layout.maximized ? 'is-active' : ''}
                aria-pressed={layout.dock === option.id && !layout.maximized}
                title={ui(option.label)}
                aria-label={ui(option.label)}
                data-dock-target={option.id}
                onClick={() => updateLayout(prev => ({ ...prev, dock: option.id, maximized: false }))}
              >
                <Icon name={option.icon} size={14} />
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`canvas-mgmt-terminal-mcp-btn${showMcpDrawer ? ' is-active' : ''}`}
            aria-expanded={showMcpDrawer}
            onClick={() => setShowMcpDrawer(v => !v)}
          >
            <Icon name="mcp" size={14} />
            <span>{ui('MCP 설정')}</span>
          </button>

          <button
            type="button"
            className="canvas-mgmt-icon-btn"
            aria-pressed={layout.maximized}
            title={ui(layout.maximized ? '기본 크기로 복원' : '최대화')}
            aria-label={ui(layout.maximized ? '기본 크기로 복원' : '최대화')}
            onClick={() => updateLayout(prev => ({ ...prev, maximized: !prev.maximized }))}
          >
            <Icon name={layout.maximized ? 'minus' : 'plus'} size={14} />
          </button>

          <button
            type="button"
            className="canvas-mgmt-icon-btn"
            data-terminal-close="true"
            title={ui('닫기')}
            aria-label={ui('닫기')}
            onClick={onClose}
          >
            <Icon name="close" size={14} />
          </button>
        </div>
      </header>

      <div className="canvas-mgmt-terminal-tabs" role="tablist" aria-label={ui('터미널 세션 탭')}>
        <div className="canvas-mgmt-tab-list">
          {tabs.map(tab => (
            <div key={tab.id} className={`canvas-mgmt-tab${activeTab?.id === tab.id ? ' is-active' : ''}`}>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab?.id === tab.id}
                onClick={() => setActiveTabId(tab.id)}
              >
                <Icon name={tab.kind === 'mcp' ? 'mcp' : 'terminal'} size={12} />
                <span>{tab.id === 'mcp-1' ? ui('MCP 관리 콘솔') : `${ui(tab.kind === 'mcp' ? 'MCP 콘솔' : 'VM 관리 셸')} ${tab.seq}`}</span>
              </button>
              {tabs.length > 1 && (
                <button
                  type="button"
                  className="canvas-mgmt-tab-close"
                  aria-label={ui('탭 닫기')}
                  onClick={() => closeTab(tab.id)}
                >
                  <Icon name="close" size={11} />
                </button>
              )}
            </div>
          ))}
        </div>
        <div className="canvas-mgmt-tab-add">
          <button type="button" disabled={tabs.length >= 6} onClick={() => addTab('mcp')}>+ {ui('MCP 콘솔')}</button>
          <button type="button" disabled={tabs.length >= 6 || !canExecute} onClick={() => addTab('vm')}>+ {ui('VM 관리 셸')}</button>
        </div>
      </div>

      {showMcpDrawer && (
        <McpBridgeSettingsDrawer
          canvasId={canvasId}
          bridge={bridge}
          bridgeState={bridgeState}
          activeVmTabId={activeVmTab?.id || null}
          onInjectVmEnv={injectVmEnv}
          onClose={() => setShowMcpDrawer(false)}
        />
      )}

      <div className="canvas-mgmt-terminal-stage">
        {tabs.map(tab => tab.kind === 'mcp' ? (
          <McpConsolePane
            key={tab.id}
            active={activeTab?.id === tab.id}
            engine={engine}
            bridge={bridge}
            canvasId={canvasId}
          />
        ) : (
          <VmShellPane
            key={tab.id}
            tabId={tab.id}
            active={activeTab?.id === tab.id}
            canExecute={canExecute}
            connectTerminal={connectTerminal}
            getTerminalAccount={getTerminalAccount}
            openTerminalAccountModal={openTerminalAccountModal}
            terminalAccount={terminalAccount}
            onTerminalAccountChange={onTerminalAccountChange}
            onStatusChange={handleVmStatusChange}
            onRegisterSender={handleRegisterSender}
          />
        ))}
      </div>
    </section>
  );
}
