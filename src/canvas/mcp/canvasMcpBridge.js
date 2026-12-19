// Keep credentials out of browser state and exported configuration.
export const MCP_CLIENT_PRESETS = Object.freeze([
  { id: 'claude-code', label: 'Claude Code', kind: 'cli', ext: 'sh' },
  { id: 'codex', label: 'Codex CLI', kind: 'toml', ext: 'toml' },
  { id: 'cursor', label: 'Cursor', kind: 'json', ext: 'json', filename: 'mcp.json' },
  { id: 'vscode', label: 'VS Code', kind: 'json', ext: 'json', filename: 'mcp.json' },
  { id: 'claude-desktop', label: 'Claude Desktop', kind: 'json', ext: 'json', filename: 'claude_desktop_config.json' },
  { id: 'gemini-cli', label: 'Gemini CLI', kind: 'cli', ext: 'sh' },
  { id: 'antigravity', label: 'Antigravity', kind: 'json', ext: 'json', filename: 'mcp_config.json' },
  { id: 'generic', label: 'JSON', kind: 'json', ext: 'json', filename: 'agora-mcp.json' },
]);

const sq = value => `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
const tomlStr = value => JSON.stringify(String(value ?? ''));
const normOrigin = origin => String(origin || 'https://localhost:8443').replace(/\/+$/, '');
const normBridge = bridgeUrl => String(bridgeUrl || 'http://127.0.0.1:3845').replace(/\/+$/, '');
const normScript = repoPath => {
  const clean = String(repoPath || '').trim().replace(/[\\/]+$/, '');
  return clean ? `${clean}/mcp/canvas-mcp-server.mjs` : 'mcp/canvas-mcp-server.mjs';
};

export function buildMcpClientConfig({ canvasId, serverOrigin, bridgeUrl = 'http://127.0.0.1:3845' }) {
  const id = String(canvasId);
  const token = '${AGORA_AGENT_TOKEN}';
  return {
    httpConfig: {
      mcpServers: {
        'agora-canvas': {
          url: normBridge(bridgeUrl) + '/mcp',
          headers: {
            Authorization: 'Bearer ' + token,
            'X-Agora-Canvas-Id': id,
            'X-Agora-User-Token': '${AGORA_USER_TOKEN}',
          },
        },
      },
    },
    stdioDirectConfig: {
      mcpServers: {
        'agora-canvas': {
          command: 'node',
          args: ['mcp/canvas-mcp-server.mjs'],
          env: {
            AGORA_API_BASE_URL: serverOrigin,
            AGORA_CANVAS_ID: id,
            AGORA_AGENT_TOKEN: token,
            AGORA_USER_TOKEN: '${AGORA_USER_TOKEN}',
          },
        },
      },
    },
  };
}

export function buildMcpServerStartCommand({ serverOrigin, port = 3845, caCertPath = '' }) {
  const parts = [`AGORA_API_BASE_URL=${sq(normOrigin(serverOrigin))}`];
  if (port && Number(port) !== 3845) parts.push(`AGORA_MCP_PORT=${Number(port)}`);
  if (caCertPath?.trim()) parts.push(`NODE_EXTRA_CA_CERTS=${sq(caCertPath.trim())}`);
  parts.push('npm run mcp:http');
  return parts.join(' ');
}

export function buildMcpDownloadFilename(client = 'generic', canvasId = '') {
  const preset = MCP_CLIENT_PRESETS.find(p => p.id === client);
  if (preset?.filename) return preset.filename;
  if (preset?.ext === 'toml') return 'agora-canvas-mcp.toml';
  return canvasId ? `agora-canvas-${canvasId}-mcp.json` : 'agora-mcp.json';
}

export function buildMcpSetupSnippet({
  client = 'claude-code',
  transport = 'stdio',
  canvasId,
  serverOrigin,
  repoPath = '',
  bridgeUrl = 'http://127.0.0.1:3845',
  caCertPath = '',
  passwordProtected = false,
  inlineToken = '',
}) {
  const id = String(canvasId ?? '');
  const origin = normOrigin(serverOrigin);
  const mcpUrl = normBridge(bridgeUrl) + '/mcp';
  const scriptPath = normScript(repoPath);
  const useInline = Boolean(inlineToken && String(inlineToken).trim());
  const agentTokenFor = style => {
    if (useInline) return String(inlineToken).trim();
    if (style === 'cursor') return '${env:AGORA_AGENT_TOKEN}';
    if (style === 'vscode') return '${input:agora-agent-token}';
    return '${AGORA_AGENT_TOKEN}';
  };
  const userTokenFor = style => {
    if (style === 'cursor') return '${env:AGORA_USER_TOKEN}';
    if (style === 'vscode') return '${input:agora-user-token}';
    return '${AGORA_USER_TOKEN}';
  };
  const envEntries = style => {
    const env = {
      AGORA_API_BASE_URL: origin,
      AGORA_CANVAS_ID: id,
      AGORA_AGENT_TOKEN: agentTokenFor(style),
      AGORA_USER_TOKEN: userTokenFor(style),
    };
    if (caCertPath?.trim()) env.NODE_EXTRA_CA_CERTS = caCertPath.trim();
    if (passwordProtected) env.AGORA_CANVAS_PASSWORD = style === 'cursor' ? '${env:AGORA_CANVAS_PASSWORD}' : style === 'vscode' ? '${input:agora-canvas-password}' : '${AGORA_CANVAS_PASSWORD}';
    return env;
  };
  const headerEntries = style => ({
    Authorization: `Bearer ${agentTokenFor(style)}`,
    'X-Agora-Canvas-Id': id,
    'X-Agora-User-Token': userTokenFor(style),
  });

  if (client === 'claude-code') {
    if (transport === 'http') {
      return [
        `claude mcp add --transport http agora-canvas ${sq(mcpUrl)} \\`,
        `  --header ${sq(`Authorization: Bearer ${agentTokenFor('shell')}`)} \\`,
        `  --header ${sq(`X-Agora-Canvas-Id: ${id}`)} \\`,
        `  --header ${sq(`X-Agora-User-Token: ${userTokenFor('shell')}`)}`,
      ].join('\n');
    }
    const envFlags = Object.entries(envEntries('shell')).map(([k, v]) => `  -e ${k}=${sq(v)} \\`);
    return [
      'claude mcp add --transport stdio agora-canvas \\',
      ...envFlags,
      `  -- node ${sq(scriptPath)}`,
    ].join('\n');
  }

  if (client === 'gemini-cli') {
    if (transport === 'http') {
      return [
        `gemini mcp add --transport http agora-canvas ${sq(mcpUrl)} \\`,
        `  -H ${sq(`Authorization: Bearer ${agentTokenFor('shell')}`)} \\`,
        `  -H ${sq(`X-Agora-Canvas-Id: ${id}`)} \\`,
        `  -H ${sq(`X-Agora-User-Token: ${userTokenFor('shell')}`)}`,
      ].join('\n');
    }
    const envFlags = Object.entries(envEntries('shell')).map(([k, v]) => `  -e ${k}=${sq(v)} \\`);
    return [
      'gemini mcp add agora-canvas \\',
      ...envFlags,
      `  node ${sq(scriptPath)}`,
    ].join('\n');
  }

  if (client === 'codex') {
    if (transport === 'http') {
      return [
        '[mcp_servers.agora-canvas]',
        `url = ${tomlStr(mcpUrl)}`,
        'http_headers = {',
        `  Authorization = ${tomlStr(`Bearer ${agentTokenFor('shell')}`)},`,
        `  "X-Agora-Canvas-Id" = ${tomlStr(id)},`,
        `  "X-Agora-User-Token" = ${tomlStr(userTokenFor('shell'))},`,
        '}',
      ].join('\n');
    }
    const envLines = Object.entries(envEntries('shell')).map(([k, v]) => `${k} = ${tomlStr(v)}`);
    return [
      '[mcp_servers.agora-canvas]',
      'command = "node"',
      `args = [${tomlStr(scriptPath)}]`,
      '',
      '[mcp_servers.agora-canvas.env]',
      ...envLines,
    ].join('\n');
  }

  if (client === 'vscode') {
    const inputs = [
      { id: 'agora-agent-token', type: 'promptString', description: 'Agora Canvas agent/bot token', password: true },
      { id: 'agora-user-token', type: 'promptString', description: 'Agora user access token (X-Agora-User-Token)', password: true },
    ];
    if (passwordProtected && transport === 'stdio') {
      inputs.push({ id: 'agora-canvas-password', type: 'promptString', description: 'Agora canvas password', password: true });
    }
    const server = transport === 'http'
      ? { type: 'http', url: mcpUrl, headers: headerEntries('vscode') }
      : { type: 'stdio', command: 'node', args: [scriptPath], env: envEntries('vscode') };
    return JSON.stringify({
      inputs: useInline ? inputs.filter(item => item.id !== 'agora-agent-token') : inputs,
      servers: { 'agora-canvas': server },
    }, null, 2);
  }

  const style = client === 'cursor' ? 'cursor' : 'shell';
  const entry = transport === 'http'
    ? { url: mcpUrl, headers: headerEntries(style) }
    : { command: 'node', args: [scriptPath], env: envEntries(style) };
  return JSON.stringify({ mcpServers: { 'agora-canvas': entry } }, null, 2);
}
