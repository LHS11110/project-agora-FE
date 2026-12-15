// Keep credentials out of browser state and exported configuration.
export function buildMcpClientConfig({ canvasId, serverOrigin, bridgeUrl = 'http://127.0.0.1:3845' }) {
  const id = String(canvasId);
  const token = '${AGORA_AGENT_TOKEN}';
  return {
    httpConfig: { mcpServers: { 'agora-canvas': {
      url: bridgeUrl.replace(/\/+$/, '') + '/mcp',
      headers: { Authorization: 'Bearer ' + token, 'X-Agora-Canvas-Id': id, 'X-Agora-User-Token': '${AGORA_USER_TOKEN}' },
    } } },
    stdioDirectConfig: { mcpServers: { 'agora-canvas': {
      command: 'node', args: ['mcp/canvas-mcp-server.mjs'],
      env: { AGORA_API_BASE_URL: serverOrigin, AGORA_CANVAS_ID: id, AGORA_AGENT_TOKEN: token, AGORA_USER_TOKEN: '${AGORA_USER_TOKEN}' },
    } } },
  };
}
