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
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === '--http') args.http = true;
    else if (flag === '--host' && argv[i + 1]) args.host = argv[++i];
    else if (flag === '--port' && argv[i + 1]) args.port = Number(argv[++i]);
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
    allowedOrigins: (process.env.AGORA_MCP_ALLOWED_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean),
  });

  if (args.http) {
    const { server, address } = await startHttpServer({ host: args.host, port: args.port, handler });
    const baseUrl = `http://${address.address}:${address.port}`;
    process.stderr.write(`[agora-canvas-mcp] Streamable HTTP MCP listening at ${baseUrl}/mcp\n`);
    const shutdown = () => {
      handler.close();
      server.close(() => process.exit(0));
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch (err) {
      process.stdout.write(`${JSON.stringify(jsonRpcError(null, -32700, `Invalid JSON: ${err.message}`))}\n`);
      continue;
    }
    try {
      const response = await handler.dispatchMcpRequest(message);
      if (response) process.stdout.write(`${JSON.stringify(response)}\n`);
    } catch (err) {
      process.stdout.write(`${JSON.stringify(jsonRpcError(message?.id ?? null, -32603, err?.message || 'Internal error'))}\n`);
    }
  }

}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    process.stderr.write(`[agora-canvas-mcp] Fatal error: ${err?.stack || err}\n`);
    process.exit(1);
  });
}
