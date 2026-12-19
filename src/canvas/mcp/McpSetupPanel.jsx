import { useId, useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  MCP_CLIENT_PRESETS,
  buildMcpDownloadFilename,
  buildMcpServerStartCommand,
  buildMcpSetupSnippet,
} from './canvasMcpBridge.js';
import './mcp-setup.css';

const REPO_PATH_KEY = 'frelog_mcp_repo_path';

function readSavedRepoPath() {
  try {
    return localStorage.getItem(REPO_PATH_KEY) || '';
  } catch {
    return '';
  }
}

export default function McpSetupPanel({
  canvasId,
  serverOrigin,
  passwordProtected = false,
  oneTimeToken = '',
  compact = false,
  activeVmTabId = null,
  onInjectVmEnv = null,
  onOpenSettings = null,
}) {
  useUiLocale();
  const fieldId = useId();
  const origin = serverOrigin || (typeof window !== 'undefined' ? window.location.origin : 'https://localhost:8443');
  const [client, setClient] = useState('claude-code');
  const [transport, setTransport] = useState('stdio');
  const [repoPath, setRepoPath] = useState(readSavedRepoPath);
  const [bridgeUrl, setBridgeUrl] = useState('http://127.0.0.1:3845');
  const [caCertPath, setCaCertPath] = useState('');
  const [showOptions, setShowOptions] = useState(false);
  const [includeToken, setIncludeToken] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  const preset = MCP_CLIENT_PRESETS.find(item => item.id === client) || MCP_CLIENT_PRESETS[0];
  const isLocalHttps = /^https:\/\/(localhost|127\.0\.0\.1|\[\:\:1\])/i.test(origin);

  const snippet = useMemo(() => buildMcpSetupSnippet({
    client,
    transport,
    canvasId,
    serverOrigin: origin,
    repoPath,
    bridgeUrl,
    caCertPath,
    passwordProtected,
    inlineToken: includeToken && oneTimeToken ? oneTimeToken : '',
  }), [client, transport, canvasId, origin, repoPath, bridgeUrl, caCertPath, passwordProtected, includeToken, oneTimeToken]);

  const startCommand = useMemo(
    () => buildMcpServerStartCommand({ serverOrigin: origin, caCertPath }),
    [origin, caCertPath],
  );

  const updateRepoPath = next => {
    setRepoPath(next);
    try {
      if (next.trim()) localStorage.setItem(REPO_PATH_KEY, next.trim());
      else localStorage.removeItem(REPO_PATH_KEY);
    } catch { /* ignore storage restrictions */ }
  };

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(current => (current === key ? '' : current)), 1800);
    } catch { /* clipboard unavailable */ }
  };

  const downloadConfig = () => {
    const filename = buildMcpDownloadFilename(client, canvasId);
    const mime = preset.ext === 'toml' ? 'text/plain;charset=utf-8' : 'application/json;charset=utf-8';
    const blob = new Blob([snippet], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className={`mcp-setup-panel${compact ? ' is-compact' : ''}`}>
      <div className="mcp-setup-clients" role="tablist" aria-label={ui('MCP 클라이언트 선택')}>
        {MCP_CLIENT_PRESETS.map(item => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={client === item.id}
            className={`mcp-client-pill${client === item.id ? ' is-active' : ''}`}
            onClick={() => setClient(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="mcp-setup-controls">
        <div className="mcp-transport-toggle" role="group" aria-label={ui('전송 방식')}>
          <button
            type="button"
            className={transport === 'stdio' ? 'is-active' : ''}
            aria-pressed={transport === 'stdio'}
            onClick={() => setTransport('stdio')}
          >
            Stdio
          </button>
          <button
            type="button"
            className={transport === 'http' ? 'is-active' : ''}
            aria-pressed={transport === 'http'}
            onClick={() => setTransport('http')}
          >
            HTTP
          </button>
        </div>

        <button
          type="button"
          className={`mcp-opt-toggle${showOptions ? ' is-active' : ''}`}
          aria-expanded={showOptions}
          onClick={() => setShowOptions(v => !v)}
        >
          <Icon name="settings" size={12} />
          <span>{ui('경로 · 옵션')}</span>
        </button>

        {onOpenSettings && (
          <button type="button" className="mcp-opt-toggle" onClick={onOpenSettings}>
            <Icon name="user" size={12} />
            <span>{ui('토큰 발급')}</span>
          </button>
        )}
      </div>

      {showOptions && (
        <div className="mcp-setup-options">
          {transport === 'stdio' ? (
            <label htmlFor={`${fieldId}-repo`}>
              <span>{ui('저장소 절대 경로')}</span>
              <input
                id={`${fieldId}-repo`}
                name="mcp-repo-path"
                type="text"
                value={repoPath}
                placeholder="/home/user/project-agora-FE"
                onChange={e => updateRepoPath(e.target.value)}
              />
            </label>
          ) : (
            <label htmlFor={`${fieldId}-bridge`}>
              <span>{ui('MCP HTTP 주소')}</span>
              <div className="mcp-inline-field">
                <input
                  id={`${fieldId}-bridge`}
                  name="mcp-bridge-url"
                  type="url"
                  value={bridgeUrl}
                  placeholder="http://127.0.0.1:3845"
                  onChange={e => setBridgeUrl(e.target.value)}
                />
                {import.meta.env.DEV && (
                  <button type="button" onClick={() => setBridgeUrl(`${origin}/__agora_mcp`)}>
                    Dev
                  </button>
                )}
              </div>
            </label>
          )}
          <label htmlFor={`${fieldId}-ca`}>
            <span>{ui('사설 CA 인증서 경로 (선택)')}</span>
            <input
              id={`${fieldId}-ca`}
              name="mcp-ca-cert"
              type="text"
              value={caCertPath}
              placeholder={isLocalHttps ? '/path/to/local-ca.pem' : ''}
              onChange={e => setCaCertPath(e.target.value)}
            />
          </label>
        </div>
      )}

      {oneTimeToken && (
        <label className="mcp-inline-token-check" htmlFor={`${fieldId}-inline-token`}>
          <input
            id={`${fieldId}-inline-token`}
            name="mcp-include-token"
            type="checkbox"
            checked={includeToken}
            onChange={e => setIncludeToken(e.target.checked)}
          />
          <span>{ui('방금 발급한 토큰을 명령에 포함 (1회성 · 공유 금지)')}</span>
        </label>
      )}

      <div className="mcp-setup-code-wrap">
        <div className="mcp-setup-code-actions">
          {activeVmTabId && onInjectVmEnv && (
            <button type="button" onClick={onInjectVmEnv}>
              {ui('VM 셸에 환경 입력')}
            </button>
          )}
          {preset.ext !== 'sh' && (
            <button type="button" onClick={downloadConfig}>
              {ui('파일 저장')}
            </button>
          )}
          <button
            type="button"
            className="is-primary"
            onClick={() => copyText(snippet, 'snippet')}
          >
            <Icon name="copy" size={12} />
            <span>{ui(copiedKey === 'snippet' ? '복사됨' : preset.kind === 'cli' ? '명령 복사' : '설정 복사')}</span>
          </button>
        </div>
        <pre className="mcp-setup-code"><code>{snippet}</code></pre>
      </div>

      {transport === 'http' && (
        <div className="mcp-setup-server-row">
          <code>{startCommand}</code>
          <button type="button" onClick={() => copyText(startCommand, 'server')}>
            {ui(copiedKey === 'server' ? '복사됨' : '서버 실행 복사')}
          </button>
        </div>
      )}

      <p className="mcp-setup-hint">
        {ui('AGORA_AGENT_TOKEN(에이전트/봇 토큰)과 AGORA_USER_TOKEN(사용자 액세스 토큰)이 모두 필요합니다.')}
        {client === 'claude-desktop' || client === 'antigravity'
          ? ` ${ui('일부 데스크톱 클라이언트는 ${VAR} 치환을 지원하지 않으므로 실제 값으로 바꾸어 입력하세요.')}`
          : ''}
        {passwordProtected ? ` ${ui('비밀번호가 설정된 캔버스는 Stdio에서 AGORA_CANVAS_PASSWORD를 추가하세요.')}` : ''}
      </p>
    </div>
  );
}
