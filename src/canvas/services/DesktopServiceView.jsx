import { useCallback, useEffect, useId, useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import Icon from '../../components/Icon.jsx';
import ServicePanel, { useServiceWidth } from './ServicePanel.jsx';
import DesktopViewport from '../desktop/DesktopViewport.jsx';
import {
  DESKTOP_DEFAULT_RESOLUTION,
  DESKTOP_PRESET_ROOMS,
  DESKTOP_QUALITY_PRESETS,
  DESKTOP_SCALE_MODES,
  normalizeDesktopSessionId,
  readDesktopPreferences,
  saveDesktopPreferences,
} from '../desktop/desktopModel.js';
import { desktopControl } from '../desktop/desktopApi.js';
import '../desktop/desktop.css';

/**
 * Dedicated full-screen Remote Desktop workspace tab (/canvases/:id/desktop).
 * Defaults to a per-user independent session, with optional shared collaborative
 * rooms and live multi-user cursor tracking.
 */
export default function DesktopServiceView({
  canvasId,
  token,
  user,
  canWrite = false,
  canExecute = false,
  onPlaceDesktopOnCanvas,
  onOpenRuntimeSettings,
}) {
  useUiLocale();
  const fieldId = useId();
  const [layoutRef, width] = useServiceWidth();
  const compact = width < 820;
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { setDrawerOpen(false); }, [compact]);

  const panelOpen = compact ? drawerOpen : !collapsed;
  const [mode, setMode] = useState('private'); // private (default) | shared
  const [sessionId, setSessionId] = useState('main');
  const [customRoom, setCustomRoom] = useState('');
  const [resolution, setResolution] = useState(DESKTOP_DEFAULT_RESOLUTION);
  const [viewOnly, setViewOnly] = useState(false);
  const [prefs, setPrefs] = useState(() => readDesktopPreferences());
  const [desktopEnv, setDesktopEnv] = useState({
    profile: 'openbox',
    xfceInstalled: false,
    xfceInstalling: false,
    xfceError: '',
    apps: {},
  });
  const [installingDesktop, setInstallingDesktop] = useState(false);
  const [desktopMsg, setDesktopMsg] = useState('');
  const [connState, setConnState] = useState('disconnected');
  const [peers, setPeers] = useState([]);
  const [selfId, setSelfId] = useState('');
  const [browserStatus, setBrowserStatus] = useState({
    installed: false,
    installing: false,
    desktopInstalled: true,
    error: '',
  });
  const [actionMsg, setActionMsg] = useState('');
  const [installingBrowser, setInstallingBrowser] = useState(false);

  const objectId = `desktop-service-${canvasId}`;

  const handlePeersChange = useCallback((list, myId) => {
    setPeers(Array.isArray(list) ? list : []);
    if (myId) setSelfId(myId);
  }, []);

  const handlePrefsChange = useCallback(next => {
    setPrefs(saveDesktopPreferences(next));
  }, []);

  const handleInstallDesktop = useCallback(async () => {
    if (!canExecute || installingDesktop) return;
    setInstallingDesktop(true);
    setDesktopMsg('');
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: { operation: 'install_desktop' },
      });
      if (res?.ok === false || res?.error) {
        setDesktopMsg(res.message || ui('XFCE4 데스크톱 설치를 시작하지 못했습니다.'));
      } else if (res?.xfceInstalled) {
        setDesktopEnv(prev => ({ ...prev, xfceInstalled: true, xfceInstalling: false }));
        setDesktopMsg(ui('XFCE4 데스크톱이 이미 설치되어 있습니다. 세션을 재시작해 적용하세요.'));
      } else {
        setDesktopEnv(prev => ({ ...prev, xfceInstalling: true }));
        setDesktopMsg(ui('XFCE4 데스크톱 설치를 시작했습니다. 완료되면 세션을 재시작해 전환하세요.'));
      }
    } catch (err) {
      setDesktopMsg(err?.message || ui('XFCE4 데스크톱 설치 요청에 실패했습니다.'));
    } finally {
      setInstallingDesktop(false);
    }
  }, [canExecute, installingDesktop, canvasId, token, user, objectId]);

  const handleInstallBrowser = useCallback(async () => {
    if (!canExecute || installingBrowser) return;
    setInstallingBrowser(true);
    setActionMsg('');
    try {
      const res = await desktopControl({
        canvasId,
        token,
        user,
        objectId,
        request: { operation: 'install_browser' },
      });
      if (res?.ok === false || res?.error) {
        setActionMsg(res.message || ui('Chromium 설치를 시작하지 못했습니다.'));
      } else if (res?.browserInstalled) {
        setBrowserStatus(prev => ({ ...prev, installed: true, installing: false }));
        setActionMsg(ui('Chromium이 이미 설치되어 있습니다.'));
      } else {
        setBrowserStatus(prev => ({ ...prev, installing: true }));
        setActionMsg(ui('Chromium 설치를 요청했습니다. 데스크톱 연결 시 상태를 확인할 수 있습니다.'));
      }
    } catch (err) {
      setActionMsg(err?.message || ui('Chromium 설치 요청에 실패했습니다.'));
    } finally {
      setInstallingBrowser(false);
    }
  }, [canExecute, installingBrowser, canvasId, token, user, objectId]);

  const applyCustomRoom = event => {
    event.preventDefault();
    const cleaned = normalizeDesktopSessionId(customRoom);
    setSessionId(cleaned);
    setCustomRoom(cleaned);
    setMode('shared');
  };

  return (
    <div ref={layoutRef} className="desktop-service-layout" data-testid="desktop-service-view">
      <ServicePanel
        compact={compact}
        open={panelOpen}
        onDismiss={() => setDrawerOpen(false)}
        className="desktop-service-sidebar"
        label={ui('원격 데스크톱 설정')}
      >
        <section className="desktop-service-card">
          <h3><Icon name="monitor" size={14} />{ui('세션 모드')}</h3>
          <button
            type="button"
            className={`desktop-room-btn${mode === 'private' ? ' is-active' : ''}`}
            disabled={connState === 'connected' || connState === 'connecting'}
            onClick={() => setMode('private')}
          >
            <span>{ui('내 독립 세션')}</span>
            <small>{ui('기본')}</small>
          </button>
          <p>{ui('각 사용자가 자신만의 X11 화면과 터미널을 독립적으로 사용합니다.')}</p>
        </section>

        <section className="desktop-service-card">
          <h3><Icon name="user" size={14} />{ui('공유 협업 세션')}</h3>
          <div className="desktop-room-list">
            {DESKTOP_PRESET_ROOMS.map(room => {
              const active = mode === 'shared' && sessionId === room.id;
              return (
                <button
                  key={room.id}
                  type="button"
                  className={`desktop-room-btn${active ? ' is-active' : ''}`}
                  disabled={connState === 'connected' || connState === 'connecting'}
                  onClick={() => {
                    setMode('shared');
                    setSessionId(room.id);
                  }}
                >
                  <span>{ui(room.label)}</span>
                  <small>#{room.id}</small>
                </button>
              );
            })}
          </div>
          <form onSubmit={applyCustomRoom} style={{ display: 'flex', gap: 6 }}>
            <input
              id={`${fieldId}-custom-room`}
              type="text"
              className="desktop-room-input"
              style={{ flex: 1, width: 'auto' }}
              placeholder={ui('세션 ID')}
              disabled={connState === 'connected' || connState === 'connecting'}
              value={customRoom}
              onChange={e => setCustomRoom(e.target.value)}
            />
            <button
              type="submit"
              className="desktop-btn"
              disabled={connState === 'connected' || connState === 'connecting' || !customRoom.trim()}
            >
              {ui('선택')}
            </button>
          </form>
          <div className="desktop-note-box">
            {ui('공유 모드에서는 참여자 수와 실제 커서 위치가 오버레이로 동시에 공유됩니다. 단, X11 OS 입력 포커스는 단일 포인터로 공유됩니다.')}
          </div>
        </section>

        {mode === 'shared' && (
          <section className="desktop-service-card" data-testid="desktop-collaborators-card">
            <h3>{ui('협업 참여자')} ({peers.length})</h3>
            {peers.length === 0 ? (
              <p>{ui(connState === 'connected' ? '다른 참여자가 접속하면 커서가 여기에 표시됩니다.' : '공유 세션에 연결하면 참여자 목록이 표시됩니다.')}</p>
            ) : (
              <div className="desktop-peer-list">
                {peers.map(peer => (
                  <div key={peer.id} className="desktop-peer-item">
                    <span className="desktop-peer-dot" style={{ background: peer.color || '#7c3aed' }} />
                    <span>{peer.nickname || ui('참여자')}{peer.id === selfId ? ` (${ui('나')})` : ''}</span>
                    <span className="is-meta">{peer.viewOnly ? ui('보기 전용') : ui('조작 가능')}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="desktop-service-card">
          <h3><Icon name="settings" size={14} />{ui('화질 및 디스플레이')}</h3>
          <div className="desktop-preset-grid" role="group" aria-label={ui('화질 프리셋')}>
            {DESKTOP_QUALITY_PRESETS.map(preset => (
              <button
                key={preset.id}
                type="button"
                className={`desktop-preset-btn${prefs.qualityPreset === preset.id ? ' is-active' : ''}`}
                title={ui(preset.summary)}
                onClick={() => handlePrefsChange({ ...prefs, qualityLevel: preset.qualityLevel, compressionLevel: preset.compressionLevel })}
              >
                {ui(preset.label)}
              </button>
            ))}
          </div>
          <label className="desktop-slider-row">
            <div><span>{ui('JPEG 화질')}</span><strong>{prefs.qualityLevel}/9</strong></div>
            <input
              id={`${fieldId}-quality`}
              type="range"
              min={0}
              max={9}
              step={1}
              value={prefs.qualityLevel}
              onChange={e => handlePrefsChange({ ...prefs, qualityLevel: Number(e.target.value) })}
            />
          </label>
          <label className="desktop-slider-row">
            <div><span>{ui('압축 레벨')}</span><strong>{prefs.compressionLevel}/9</strong></div>
            <input
              id={`${fieldId}-compression`}
              type="range"
              min={0}
              max={9}
              step={1}
              value={prefs.compressionLevel}
              onChange={e => handlePrefsChange({ ...prefs, compressionLevel: Number(e.target.value) })}
            />
          </label>
          <label className="desktop-slider-row">
            <div><span>{ui('화면 스케일')}</span></div>
            <select
              id={`${fieldId}-scale`}
              className="desktop-select"
              value={prefs.scaleMode}
              onChange={e => handlePrefsChange({ ...prefs, scaleMode: e.target.value })}
            >
              {DESKTOP_SCALE_MODES.map(opt => (
                <option key={opt.id} value={opt.id}>{ui(opt.label)}</option>
              ))}
            </select>
          </label>
          <div className="desktop-browser-status">{ui('이 브라우저에만 저장되며 협업 참여자의 화질에는 영향을 주지 않습니다.')}</div>
        </section>

        <section className="desktop-service-card">
          <h3><Icon name="layers" size={14} />{ui('데스크톱 환경')}</h3>
          <p>{ui('실제 운영체제 수준의 패널·앱 메뉴·파일 관리자(Thunar)·편집기(Mousepad)·작업 관리자를 제공합니다.')}</p>
          <div className="desktop-browser-status">
            {desktopEnv.xfceInstalling
              ? ui('XFCE4 설치 진행 중…')
              : desktopEnv.xfceInstalled
              ? (desktopEnv.profile === 'xfce4' ? ui('XFCE4 실행 중') : ui('XFCE4 설치됨 (재시작 시 적용)'))
              : ui('현재 Openbox 경량 모드')}
          </div>
          {desktopMsg && <div className="desktop-browser-status">{desktopMsg}</div>}
          <button
            type="button"
            className="desktop-btn"
            disabled={!canExecute || installingDesktop || desktopEnv.xfceInstalling || desktopEnv.xfceInstalled}
            onClick={() => void handleInstallDesktop()}
          >
            {desktopEnv.xfceInstalled ? ui('XFCE4 설치 완료') : ui('XFCE4 데스크톱 설치')}
          </button>
        </section>

        <section className="desktop-service-card">
          <h3><Icon name="arrow" size={14} />{ui('옵션 웹 브라우저')}</h3>
          <p>{ui('초경량 기본 이미지에는 Chromium을 포함하지 않습니다. 필요할 때만 설치해 실행할 수 있습니다.')}</p>
          <div className="desktop-browser-status">
            {browserStatus.installing
              ? ui('설치 진행 중…')
              : browserStatus.installed
              ? ui('Chromium 설치됨')
              : ui('미설치 (선택 항목)')}
          </div>
          {actionMsg && <div className="desktop-browser-status">{actionMsg}</div>}
          <button
            type="button"
            className="desktop-btn"
            disabled={!canExecute || installingBrowser || browserStatus.installing || browserStatus.installed}
            onClick={() => void handleInstallBrowser()}
          >
            {browserStatus.installed ? ui('설치 완료') : ui('Chromium 설치 (옵션)')}
          </button>
        </section>

        {onPlaceDesktopOnCanvas && canWrite && (
          <button
            type="button"
            className="desktop-btn is-primary"
            onClick={() => onPlaceDesktopOnCanvas({ mode, sessionId, resolution })}
          >
            <Icon name="grid" size={13} />
            <span>{ui('캔버스 객체로 배치')}</span>
          </button>
        )}
      </ServicePanel>

      <main className="desktop-service-main">
        <DesktopViewport
          canvasId={canvasId}
          token={token}
          user={user}
          objectId={objectId}
          title={ui('원격 데스크톱')}
          mode={mode}
          sessionId={sessionId}
          resolution={resolution}
          viewOnly={viewOnly}
          prefs={prefs}
          canExecute={canExecute}
          fullPage
          selected
          onModeChange={setMode}
          onSessionChange={setSessionId}
          onResolutionChange={setResolution}
          onViewOnlyChange={setViewOnly}
          onPrefsChange={handlePrefsChange}
          onStateChange={setConnState}
          onPeersChange={handlePeersChange}
          onBrowserStatusChange={setBrowserStatus}
          onDesktopEnvChange={setDesktopEnv}
          onOpenRuntimeSettings={onOpenRuntimeSettings}
        />
        <button
          type="button"
          className="desktop-btn desktop-sidebar-toggle"
          aria-expanded={panelOpen}
          onClick={() => (compact ? setDrawerOpen(v => !v) : setCollapsed(v => !v))}
        >
          <Icon name={panelOpen ? 'dockLeft' : 'settings'} size={13} />
          <span>{ui(panelOpen ? '패널 접기' : '세션 패널')}</span>
        </button>
      </main>
    </div>
  );
}
