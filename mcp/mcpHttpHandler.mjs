import crypto from 'node:crypto';
import {
  CANVAS_MCP_RESOURCES,
  CANVAS_MCP_TOOLS,
  MCP_SERVER_INFO,
  createMcpRpcDispatcher,
  jsonRpcError,
} from '../src/canvas/mcp/mcpProtocol.js';

const BRIDGE_TIMEOUT_MS = 30_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    req.on('data', chunk => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(Object.assign(new Error(`Invalid JSON: ${err.message}`), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function isOriginAllowed(origin, allowedOrigins) {
  if (!origin) return true;
  if (allowedOrigins?.includes('*') || allowedOrigins?.includes(origin)) return true;
  try {
    const parsed = new URL(origin);
    return ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

function writeCors(req, res, allowedOrigins) {
  const origin = req.headers.origin;
  if (origin && isOriginAllowed(origin, allowedOrigins)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id, X-Agora-Bridge-Token, X-Agora-Canvas-Id');
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

export function createDirectAgoraFallback(config = {}) {
  const baseUrl = String(config.apiBaseUrl || process.env.AGORA_API_BASE_URL || '').replace(/\/+$/, '');
  const canvasId = String(config.canvasId || process.env.AGORA_CANVAS_ID || '');
  const token = String(config.token || process.env.AGORA_TOKEN || process.env.AGORA_BOT_TOKEN || '');
  const configured = Boolean(baseUrl && canvasId && token);

  async function requestApi(path, options = {}) {
    if (!configured) {
      throw new Error(
        '실시간 브라우저 캔버스 브리지가 연결되어 있지 않고, AGORA_API_BASE_URL / AGORA_CANVAS_ID / AGORA_TOKEN도 설정되지 않았습니다. '
        + '캔버스의 [관리 터미널] > [MCP 설정]에서 브리지에 연결하거나 환경 변수를 설정하세요.',
      );
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
    const text = await res.text();
    let payload;
    try { payload = text ? JSON.parse(text) : null; } catch { payload = text; }
    if (!res.ok) {
      throw new Error(payload?.message || payload?.error || `Agora API error (HTTP ${res.status})`);
    }
    return payload;
  }

  return {
    configured,
    async callTool(name, args) {
      if (name === 'canvas_get_summary') {
        const [summary, settings] = await Promise.all([
          requestApi(`/api/canvases/${encodeURIComponent(canvasId)}`),
          requestApi(`/api/canvases/${encodeURIComponent(canvasId)}/settings`).catch(() => null),
        ]);
        return {
          mode: 'direct-rest-fallback',
          canvasId,
          canvasName: summary?.canvas_name || settings?.canvas_name || '',
          visibility: settings?.visibility || summary?.visibility || 'private',
          canManage: Boolean(settings?.can_manage),
          bridgeAttached: false,
        };
      }
      if (name === 'canvas_get_settings') {
        return requestApi(`/api/canvases/${encodeURIComponent(canvasId)}/settings`);
      }
      if (name === 'canvas_execute_code') {
        return requestApi(`/api/canvases/${encodeURIComponent(canvasId)}/runtime/execute`, {
          method: 'POST',
          body: { objectId: String(args.id || ''), ...(args.fields || {}) },
        });
      }
      throw new Error(
        `${name} 도구는 열린 캔버스 브라우저 브리지 연결이 필요합니다. 캔버스 상단 [관리 터미널]을 열어 MCP 브리지에 연결해주세요.`,
      );
    },
    async readResource(uri) {
      if (uri === 'canvas://summary') return this.callTool('canvas_get_summary', {});
      if (uri === 'canvas://settings') return this.callTool('canvas_get_settings', {});
      throw new Error(`${uri} 리소스는 열린 캔버스 브라우저 브리지 연결이 필요합니다.`);
    },
  };
}

/**
 * Create an HTTP handler implementing Streamable HTTP / SSE MCP + Browser Canvas Bridge.
 */
export function createMcpHttpHandler({
  bridgeToken = '',
  allowedOrigins = [],
  directApi = null,
  forwardUrl = '',
  forwardToken = '',
  exposeSessionEndpoint = false,
} = {}) {
  const effectiveToken = bridgeToken || crypto.randomBytes(24).toString('hex');
  const fallback = directApi || createDirectAgoraFallback();
  const bridgeClients = new Map();
  const pendingInvocations = new Map();
  const mcpSseClients = new Set();
  const sessions = new Set();
  let lastClientId = null;

  function verifyToken(req) {
    const provided = String(req.headers['x-agora-bridge-token'] || '');
    if (!provided || provided.length !== effectiveToken.length) return false;
    return crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(effectiveToken));
  }

  function sendSse(res, event, data) {
    res.write(`event: ${event}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  }

  function activeBridge() {
    if (lastClientId && bridgeClients.has(lastClientId)) {
      return bridgeClients.get(lastClientId);
    }
    const first = bridgeClients.values().next();
    return first.done ? null : first.value;
  }

  async function forwardToRemoteMcp(request) {
    const target = `${String(forwardUrl).replace(/\/+$/, '')}/mcp`;
    const res = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(forwardToken ? { 'X-Agora-Bridge-Token': forwardToken } : {}),
      },
      body: JSON.stringify(request),
    });
    if (!res.ok) {
      throw new Error(`Remote MCP bridge returned HTTP ${res.status}`);
    }
    return res.json();
  }

  async function forwardToBrowserBridge(request) {
    const client = activeBridge();
    if (!client) return null;
    const invocationId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingInvocations.delete(invocationId);
        reject(new Error('Browser canvas MCP bridge timed out (30s)'));
      }, BRIDGE_TIMEOUT_MS);
      pendingInvocations.set(invocationId, { resolve, reject, timer });
      try {
        sendSse(client.res, 'rpc', { invocationId, request });
      } catch (err) {
        clearTimeout(timer);
        pendingInvocations.delete(invocationId);
        reject(err);
      }
    });
  }

  const localDispatcher = createMcpRpcDispatcher({
    callTool: (name, args) => fallback.callTool(name, args),
    readResource: uri => fallback.readResource(uri),
    tools: CANVAS_MCP_TOOLS,
    resources: CANVAS_MCP_RESOURCES,
    serverInfo: MCP_SERVER_INFO,
  });

  async function dispatchMcpRequest(request) {
    const method = request?.method;
    const requiresLiveBridge = method === 'tools/call' || method === 'resources/read';

    if (forwardUrl && requiresLiveBridge) {
      return forwardToRemoteMcp(request);
    }

    if (requiresLiveBridge && activeBridge()) {
      const bridged = await forwardToBrowserBridge(request);
      if (bridged) return bridged;
    }

    return localDispatcher(request);
  }

  async function handleHttpRequest(req, res, prefix = '') {
    writeCors(req, res, allowedOrigins);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return true;
    }

    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    let pathname = parsedUrl.pathname;
    if (prefix && pathname.startsWith(prefix)) {
      pathname = pathname.slice(prefix.length) || '/';
    }

    if (req.headers.origin && !isOriginAllowed(req.headers.origin, allowedOrigins)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Forbidden origin' }));
      return true;
    }

    if (exposeSessionEndpoint && req.method === 'GET' && pathname === '/session') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        enabled: true,
        token: effectiveToken,
        bridgeAttached: bridgeClients.size > 0,
      }));
      return true;
    }

    if (pathname === '/bridge/status' && req.method === 'GET') {
      if (!verifyToken(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or missing X-Agora-Bridge-Token' }));
        return true;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: true,
        bridgeAttached: bridgeClients.size > 0,
        canvasIds: [...bridgeClients.values()].map(c => c.canvasId),
        sessionCount: sessions.size,
      }));
      return true;
    }

    if (pathname === '/bridge/stream' && req.method === 'GET') {
      if (!verifyToken(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or missing X-Agora-Bridge-Token' }));
        return true;
      }
      const clientId = crypto.randomUUID();
      const canvasId = String(req.headers['x-agora-canvas-id'] || '');
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.flushHeaders?.();
      bridgeClients.set(clientId, { res, canvasId, connectedAt: Date.now() });
      lastClientId = clientId;
      sendSse(res, 'ready', { clientId, canvasId });
      const keepalive = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 15_000);
      req.on('close', () => {
        clearInterval(keepalive);
        bridgeClients.delete(clientId);
        if (lastClientId === clientId) {
          lastClientId = bridgeClients.keys().next().value || null;
        }
      });
      return true;
    }

    if (pathname === '/bridge/reply' && req.method === 'POST') {
      if (!verifyToken(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid or missing X-Agora-Bridge-Token' }));
        return true;
      }
      try {
        const body = await readJsonBody(req);
        const pending = body?.invocationId ? pendingInvocations.get(body.invocationId) : null;
        if (!pending) {
          res.writeHead(404, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invocation not found or expired' }));
          return true;
        }
        clearTimeout(pending.timer);
        pendingInvocations.delete(body.invocationId);
        pending.resolve(body.response);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err?.message || 'Invalid reply payload' }));
      }
      return true;
    }

    if (pathname === '/mcp' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      });
      res.flushHeaders?.();
      mcpSseClients.add(res);
      sendSse(res, 'endpoint', `${prefix || ''}/mcp`);
      const keepalive = setInterval(() => {
        if (!res.writableEnded) res.write(': ping\n\n');
      }, 15_000);
      req.on('close', () => {
        clearInterval(keepalive);
        mcpSseClients.delete(res);
      });
      return true;
    }

    if (pathname === '/mcp' && req.method === 'POST') {
      if (bridgeToken && req.headers['x-agora-bridge-token'] !== undefined && !verifyToken(req)) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Invalid X-Agora-Bridge-Token' }));
        return true;
      }
      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(jsonRpcError(null, -32700, err?.message || 'Parse error')));
        return true;
      }

      let sessionId = req.headers['mcp-session-id'];
      if (!sessionId || !sessions.has(String(sessionId))) {
        sessionId = crypto.randomUUID();
        sessions.add(sessionId);
      }
      res.setHeader('Mcp-Session-Id', String(sessionId));

      try {
        if (Array.isArray(payload)) {
          const responses = (await Promise.all(payload.map(msg => dispatchMcpRequest(msg)))).filter(Boolean);
          if (!responses.length) {
            res.writeHead(202);
            res.end();
            return true;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(responses));
          return true;
        }
        const response = await dispatchMcpRequest(payload);
        if (!response) {
          res.writeHead(202);
          res.end();
          return true;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(response));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(jsonRpcError(payload?.id ?? null, -32603, err?.message || 'Internal error')));
      }
      return true;
    }

    return false;
  }

  return {
    token: effectiveToken,
    dispatchMcpRequest,
    handleHttpRequest,
    hasBridge: () => bridgeClients.size > 0,
    close() {
      for (const { timer, reject } of pendingInvocations.values()) {
        clearTimeout(timer);
        reject(new Error('MCP server closed'));
      }
      pendingInvocations.clear();
      for (const client of bridgeClients.values()) client.res.end();
      bridgeClients.clear();
      for (const res of mcpSseClients) res.end();
      mcpSseClients.clear();
    },
  };
}
