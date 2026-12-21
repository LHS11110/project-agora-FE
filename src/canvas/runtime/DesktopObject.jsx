import { useCallback, useEffect, useRef, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import { useLiveContent } from '../content/LiveContentContext.js';
import DesktopViewport from '../desktop/DesktopViewport.jsx';
import { parseDesktopResolution, readDesktopConfig } from '../desktop/desktopModel.js';
import '../desktop/desktop.css';

/**
 * Canvas Remote Desktop object honoring .agents/rules/webgpu-canvas.md:
 * - At rest (disconnected), renders a lightweight static preview card with ZERO
 *   noVNC/WebSocket DOM so it is captured 1:1 to WebGPU with 0 DOM.
 * - Activates live DOM via `useLiveContent` ONLY while connected, and returns
 *   immediately to 0-DOM WebGPU as soon as the user disconnects.
 */
export default function DesktopObject({
  id,
  item,
  store,
  selected,
  readOnly,
  canExecute,
  onChange,
}) {
  useUiLocale();
  const [live, setLive] = useState(false);
  const [viewOnly, setViewOnly] = useState(false);
  const config = readDesktopConfig(item);
  const resInfo = parseDesktopResolution(config.resolution);

  const { activate, deactivate } = useLiveContent(id, `desktop:${id}`);
  const holdingRef = useRef(false);

  useEffect(() => {
    if (!live) {
      if (holdingRef.current) {
        holdingRef.current = false;
        deactivate();
      }
    } else if (!holdingRef.current) {
      holdingRef.current = true;
      activate();
    }
  }, [live, activate, deactivate]);

  useEffect(() => () => {
    if (holdingRef.current) {
      holdingRef.current = false;
      deactivate();
    }
  }, [deactivate]);

  useEffect(() => {
    if (!canExecute && live) setLive(false);
  }, [canExecute, live]);

  const handlePatch = useCallback(patch => {
    if (readOnly || !onChange) return;
    onChange(patch);
  }, [readOnly, onChange]);

  if (live) {
    return (
      <DesktopViewport
        canvasId={store?.canvasId}
        token={store?.token}
        user={store?.user}
        objectId={id}
        title={config.title || ui('원격 데스크톱')}
        mode={config.mode}
        sessionId={config.sessionId}
        resolution={config.resolution}
        viewOnly={viewOnly}
        canExecute={canExecute}
        selected={selected}
        autoConnect
        onModeChange={next => handlePatch({ desktopMode: next })}
        onSessionChange={next => handlePatch({ desktopSession: next })}
        onResolutionChange={next => handlePatch({ desktopResolution: next })}
        onViewOnlyChange={setViewOnly}
        onDisconnected={() => setLive(false)}
        onOpenRuntimeSettings={store?.openRuntimeSettings}
      />
    );
  }

  return (
    <div className="desktop-rest-card" data-desktop-state="disconnected" data-desktop-mode={config.mode}>
      <header className="desktop-rest-header">
        <img className="desktop-brand-logo" src="/favicon.svg" alt="" width="14" height="14" />
        <strong>{config.title || ui('원격 데스크톱')}</strong>
        <span className="desktop-rest-badge">
          {config.mode === 'shared' ? ui('공유 · {room}', { room: config.sessionId }) : ui('개인 세션')}
        </span>
      </header>
      <div className="desktop-rest-body">
        <div className="desktop-stage-icon desktop-brand-icon">
          <img src="/favicon.svg" alt="" width="24" height="24" />
        </div>
        <div className="desktop-stage-meta">
          <span className="desktop-meta-chip">XFCE4 / Openbox</span>
          <span className="desktop-meta-chip">{resInfo.label}</span>
        </div>
        <small>
          {canExecute
            ? ui('연결 버튼을 누르면 실시간 VM 데스크톱이 열립니다.')
            : ui('원격 데스크톱을 사용하려면 실행 권한이 필요합니다.')}
        </small>
        <button
          type="button"
          className="desktop-btn is-primary"
          data-object-action="desktop-connect"
          disabled={!canExecute}
          onPointerDown={e => e.stopPropagation()}
          onClick={e => {
            e.stopPropagation();
            if (canExecute) setLive(true);
          }}
        >
          {ui('연결')}
        </button>
      </div>
      <footer className="desktop-rest-footer">
        <span>{config.mode === 'shared' ? ui('다중 커서 공유 모드') : ui('개인별 독립 세션')}</span>
        <span>{resInfo.id}</span>
      </footer>
    </div>
  );
}
