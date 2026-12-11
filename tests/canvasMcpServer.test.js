import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { createMcpHttpHandler } from '../mcp/canvas-mcp-server.mjs';
import { createMcpRpcDispatcher } from '../src/canvas/mcp/mcpProtocol.js';

test('canvas-mcp-server stdio transport handles initialize, tools/list, and resources/list', async () => {
  const child = spawn(process.execPath, ['mcp/canvas-mcp-server.mjs'], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const received = [];
  lines.on('line', line => {
    if (line.trim()) received.push(JSON.parse(line));
  });

  const waitCount = async (count) => {
    const deadline = Date.now() + 5000;
    while (received.length < count) {
      if (Date.now() > deadline) throw new Error(`Timed out waiting for ${count} stdio responses`);
      await new Promise(r => setTimeout(r, 15));
    }
  };

  try {
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/list' })}\n`);

    await waitCount(3);
    assert.equal(received[0].id, 1);
    assert.equal(received[0].result.protocolVersion, '2025-03-26');
    assert.equal(received[1].id, 2);
    assert.ok(received[1].result.tools.some(t => t.name === 'canvas_create_object'));
    assert.equal(received[2].id, 3);
    assert.ok(received[2].result.resources.some(r => r.uri === 'canvas://summary'));
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test('canvas-mcp-server HTTP + browser bridge routes Streamable HTTP MCP calls and rejects bad bridge tokens', async () => {
  const handler = createMcpHttpHandler({ bridgeToken: 'test-bridge-secret' });
  const server = http.createServer(async (req, res) => {
    const handled = await handler.handleHttpRequest(req, res, '');
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  // Mock browser canvas engine connected via SSE bridge
  const mockEngine = createMcpRpcDispatcher({
    callTool: async (name, args) => ({ tool: name, args, ok: true, canvasId: '99' }),
    readResource: async uri => ({ uri, mock: true }),
  });
  const abortController = new AbortController();

  try {
    // 1. Unauthorized bridge request must be rejected with 401
    const unauth = await fetch(`${baseUrl}/bridge/status`);
    assert.equal(unauth.status, 401);

    const badReply = await fetch(`${baseUrl}/bridge/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Agora-Bridge-Token': 'wrong' },
      body: JSON.stringify({ invocationId: 'x', response: {} }),
    });
    assert.equal(badReply.status, 401);

    // 2. Connect mock browser bridge via SSE
    const streamRes = await fetch(`${baseUrl}/bridge/stream`, {
      headers: {
        'X-Agora-Bridge-Token': 'test-bridge-secret',
        'X-Agora-Canvas-Id': '99',
      },
      signal: abortController.signal,
    });
    assert.equal(streamRes.status, 200);

    const reader = streamRes.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const pumpBridge = (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const eventLine = block.split('\n').find(l => l.startsWith('event: '));
            const dataLine = block.split('\n').find(l => l.startsWith('data: '));
            if (eventLine === 'event: rpc' && dataLine) {
              const { invocationId, request } = JSON.parse(dataLine.slice(6));
              const response = await mockEngine(request);
              await fetch(`${baseUrl}/bridge/reply`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'X-Agora-Bridge-Token': 'test-bridge-secret',
                },
                body: JSON.stringify({ invocationId, response }),
              });
            }
            idx = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // Expected on abort
      }
    })();

    // Wait briefly for SSE registration
    await new Promise(r => setTimeout(r, 50));
    const statusRes = await fetch(`${baseUrl}/bridge/status`, {
      headers: { 'X-Agora-Bridge-Token': 'test-bridge-secret' },
    });
    const status = await statusRes.json();
    assert.equal(status.bridgeAttached, true);
    assert.deepEqual(status.canvasIds, ['99']);

    // 3. Call MCP tool over Streamable HTTP POST /mcp
    const mcpRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 77,
        method: 'tools/call',
        params: { name: 'canvas_create_object', arguments: { kind: 'note', fields: { text: 'Hello MCP' } } },
      }),
    });
    assert.equal(mcpRes.status, 200);
    assert.ok(mcpRes.headers.get('mcp-session-id'));
    const rpcPayload = await mcpRes.json();
    assert.equal(rpcPayload.id, 77);
    assert.equal(rpcPayload.result.isError, false);
    assert.equal(rpcPayload.result.structuredContent.tool, 'canvas_create_object');
    assert.equal(rpcPayload.result.structuredContent.args.kind, 'note');

    abortController.abort();
    await pumpBridge;
  } finally {
    abortController.abort();
    handler.close();
    await new Promise(resolve => server.close(resolve));
  }
});
