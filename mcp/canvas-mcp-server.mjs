#!/usr/bin/env node
import http from 'node:http';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { jsonRpcError } from '../src/canvas/mcp/mcpProtocol.js';
import { createMcpHttpHandler } from './mcpHttpHandler.mjs';

export { createMcpHttpHandler };

function parseCliArgs(argv) {
  const args = {
    http: false,
    host: process.env.AGORA_MCP_HOST || '127.0.0.1',
    port: Number(process.env.AGORA_MCP_PORT || 3845),
    bridgePort: process.env.AGORA_MCP_BRIDGE_PORT ? Number(process.env.AGORA_MCP_BRIDGE_PORT) : null,
    bridgeUrl: process.env.AGORA_MCP_BRIDGE_URL || '',
    bridgeToken: process.env.AGORA_MCP_BRIDGE_TOKEN || '',
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--http') args.http = true;
    else if (flag === '--host' && argv[i + 1]) args.host = argv[++i];
    else if (flag === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
    else if (flag === '--bridge-port' && argv[i + 1]) args.bridgePort = Number(argv[++i]);
    else if (flag === '--bridge-url' && argv[i + 1]) args.bridgeUrl = argv[++i];
    else if (flag === '--bridge-token' && argv[i + 1]) args.bridgeToken = argv[++i];
  }
  if (process.env.AGORA_MCP_TRANSPORT === 'http') args.http = true;
  return args;
}

async function startHttpServer({ host, port, handler }) {
  const server = http.createServer(async (req, res) => {
    const handled = await handler.handleHttpRequest(req, res, '');
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  return { server, address: server.address() };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const handler = createMcpHttpHandler({
    bridgeToken: args.bridgeToken,
    allowedOrigins: (process.env.AGORA_MCP_ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean),
    forwardUrl: args.bridgeUrl,
    forwardToken: args.bridgeToken,
  });

  if (args.http) {
    const { server, address } = await startHttpServer({ host: args.host, port: args.port, handler });
    const baseUrl = `http://${address.address}:${address.port}`;
    process.stderr.write(`[agora-canvas-mcp] Streamable HTTP MCP listening at ${baseUrl}/mcp\n`);
    process.stderr.write(`[agora-canvas-mcp] Browser bridge stream: ${baseUrl}/bridge/stream\n`);
    process.stderr.write(`[agora-canvas-mcp] X-Agora-Bridge-Token: ${handler.token}\n`);
    const shutdown = () => {
      handler.close();
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  let bridgeServer = null;
  if (args.bridgePort !== null && Number.isFinite(args.bridgePort)) {
    const started = await startHttpServer({ host: args.host, port: args.bridgePort, handler });
    bridgeServer = started.server;
    const baseUrl = `http://${started.address.address}:${started.address.port}`;
    process.stderr.write(`[agora-canvas-mcp] Embedded browser bridge at ${baseUrl} (token: ${handler.token})\n`);
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch (err) {
      process.stdout.write(`${JSON.stringify(jsonRpcError(null, -32700, `Invalid JSON: ${err.message}`))}\n`);
      return;
    }
    try {
      const response = await handler.dispatchMcpRequest(message);
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    } catch (err) {
      process.stdout.write(`${JSON.stringify(jsonRpcError(message?.id ?? null, -32603, err?.message || 'Internal error'))}\n`);
    }
  });
  rl.on('close', () => {
    handler.close();
    bridgeServer?.close();
    process.exit(0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    process.stderr.write(`[agora-canvas-mcp] Fatal error: ${err?.stack || err}\n`);
    process.exit(1);
  });
}
