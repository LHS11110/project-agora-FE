function trimTrailingSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

function parseSseBlock(block) {
  let event = 'message';
  const dataLines = [];
  for (const rawLine of block.split(/\r?\n/)) {
    if (!rawLine || rawLine.startsWith(':')) continue;
    const colon = rawLine.indexOf(':');
    const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
    const value = colon === -1 ? '' : rawLine.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (!dataLines.length) return null;
  return { event, data: dataLines.join('\n') };
}

/**
 * Generate copyable MCP client configuration snippets for CLI/IDE MCP clients.
 * Never embeds user JWTs; uses environment variable placeholders for direct API mode.
 */
export function buildMcpClientConfig({
  canvasId,
  serverOrigin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost:8443',
  bridgeUrl = typeof window !== 'undefined' ? `${window.location.origin}/__agora_mcp` : 'http://127.0.0.1:3845',
  bridgeToken = '',
} = {}) {
  const normalizedBridge = trimTrailingSlash(bridgeUrl);
  const httpConfig = {
    mcpServers: {
      'agora-canvas': {
        url: `${normalizedBridge}/mcp`,
        ...(bridgeToken ? { headers: { 'X-Agora-Bridge-Token': bridgeToken } } : {}),
      },
    },
  };
  const stdioBridgeConfig = {
    mcpServers: {
      'agora-canvas': {
        command: 'node',
        args: ['mcp/canvas-mcp-server.mjs', '--bridge-url', normalizedBridge],
        env: {
          ...(bridgeToken ? { AGORA_MCP_BRIDGE_TOKEN: bridgeToken } : {}),
        },
      },
    },
  };
  const stdioDirectConfig = {
    mcpServers: {
      'agora-canvas': {
        command: 'node',
        args: ['mcp/canvas-mcp-server.mjs'],
        env: {
          AGORA_API_BASE_URL: serverOrigin,
          AGORA_CANVAS_ID: String(canvasId || ''),
          AGORA_TOKEN: '${AGORA_TOKEN}',
        },
      },
    },
  };
  return { httpConfig, stdioBridgeConfig, stdioDirectConfig };
}

/**
 * Create a live browser-to-MCP-bridge client using fetch streaming (SSE) + POST reply.
 */
export function createCanvasMcpBridge({ engine, canvasId }) {
  let state = {
    status: 'disconnected', // 'disconnected' | 'connecting' | 'connected' | 'error'
    url: '',
    token: '',
    isDevBridge: false,
    error: '',
    invocations: 0,
    lastTool: '',
    lastUpdatedAt: 0,
  };
  let controller = null;
  let disposed = false;
  const listeners = new Set();

  const emit = (patch) => {
    state = { ...state, ...patch, lastUpdatedAt: Date.now() };
    for (const listener of listeners) listener(state);
  };

  const disconnect = () => {
    if (controller) {
      controller.abort();
      controller = null;
    }
    if (!disposed) {
      emit({ status: 'disconnected', error: '' });
    }
  };

  const reply = async (baseUrl, token, invocationId, response) => {
    await fetch(`${baseUrl}/bridge/reply`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { 'X-Agora-Bridge-Token': token } : {}),
      },
      body: JSON.stringify({ invocationId, response }),
    });
  };

  const connect = async ({ url, token = '', isDevBridge = false } = {}) => {
    const baseUrl = trimTrailingSlash(url);
    if (!baseUrl) {
      emit({ status: 'error', error: 'MCP 브리지 URL이 필요합니다.' });
      return false;
    }
    disconnect();
    const abortController = new AbortController();
    controller = abortController;
    emit({ status: 'connecting', url: baseUrl, token, isDevBridge, error: '' });

    const runLoop = async () => {
      try {
        const res = await fetch(`${baseUrl}/bridge/stream`, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'X-Agora-Canvas-Id': String(canvasId || ''),
            ...(token ? { 'X-Agora-Bridge-Token': token } : {}),
          },
          signal: abortController.signal,
        });
        if (!res.ok || !res.body) {
          throw new Error(`브리지 연결 실패 (HTTP ${res.status})`);
        }
        emit({ status: 'connected', error: '' });
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!abortController.signal.aborted && !disposed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const rawBlock = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            const parsed = parseSseBlock(rawBlock);
            if (parsed?.event === 'rpc') {
              let envelope;
              try { envelope = JSON.parse(parsed.data); } catch { envelope = null; }
              if (envelope?.invocationId && envelope?.request) {
                const toolName = envelope.request?.params?.name || envelope.request?.method || '';
                emit({ invocations: state.invocations + 1, lastTool: toolName });
                let rpcResponse;
                try {
                  rpcResponse = await engine.handleJsonRpc(envelope.request);
                } catch (err) {
                  rpcResponse = {
                    jsonrpc: '2.0',
                    id: envelope.request?.id ?? null,
                    error: { code: -32603, message: err?.message || 'Bridge execution error' },
                  };
                }
                await reply(baseUrl, token, envelope.invocationId, rpcResponse).catch(() => {});
              }
            }
            boundary = buffer.indexOf('\n\n');
          }
        }
        if (!abortController.signal.aborted && !disposed) {
          emit({ status: 'disconnected', error: '' });
        }
      } catch (err) {
        if (abortController.signal.aborted || disposed) return;
        emit({ status: 'error', error: err?.message || '브리지 연결 오류가 발생했습니다.' });
      }
    };

    void runLoop();
    return true;
  };

  const autoConnectDevBridge = async () => {
    if (typeof window === 'undefined' || disposed) return false;
    try {
      const res = await fetch('/__agora_mcp/session', { method: 'GET', credentials: 'same-origin' });
      if (!res.ok) return false;
      const info = await res.json().catch(() => null);
      if (!info?.enabled || !info?.token || disposed) return false;
      return connect({ url: `${window.location.origin}/__agora_mcp`, token: info.token, isDevBridge: true });
    } catch {
      return false;
    }
  };

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    connect,
    disconnect,
    autoConnectDevBridge,
    dispose() {
      disposed = true;
      disconnect();
      listeners.clear();
    },
  };
}
