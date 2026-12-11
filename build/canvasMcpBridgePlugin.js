import { createMcpHttpHandler } from '../mcp/mcpHttpHandler.mjs';

/**
 * Vite dev-server plugin exposing the Canvas MCP HTTP + Browser Bridge under /__agora_mcp.
 * Disabled in production builds (`apply: 'serve'`).
 */
export function canvasMcpBridgePlugin() {
  let mcpHandler = null;
  return {
    name: 'agora-canvas-mcp-bridge',
    apply: 'serve',
    configureServer(server) {
      mcpHandler = createMcpHttpHandler({
        exposeSessionEndpoint: true,
      });
      server.httpServer?.once('close', () => {
        mcpHandler?.close();
        mcpHandler = null;
      });
      server.middlewares.use(async (req, res, next) => {
        if (!req.url?.startsWith('/__agora_mcp')) return next();
        try {
          const handled = await mcpHandler.handleHttpRequest(req, res, '/__agora_mcp');
          if (!handled) return next();
        } catch (err) {
          next(err);
        }
      });
    },
  };
}
