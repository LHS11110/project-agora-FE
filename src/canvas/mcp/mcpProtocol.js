export const MCP_PROTOCOL_VERSION = '2025-03-26';
export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];
export const MCP_SERVER_INFO = Object.freeze({
  name: 'agora-canvas-mcp',
  version: '1.0.0',
});

export const CANVAS_MCP_TOOLS = Object.freeze([
  {
    name: 'canvas_get_summary',
    description: 'Get live canvas metadata, object counts by kind, current selection, permissions, and connection state.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_list_objects',
    description: 'List canvas objects with optional kind, query, or limit filters (coordinates in 1600x1000 canvas pixels).',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', description: 'Optional object kind filter (e.g. shape, text, note, code, connector).' },
        runtimeRole: { type: 'string', description: 'Optional runtimeRole filter (e.g. terminal, notebook, executor, output, timer, container, container-image, network-switch, network-router, network-lb, network-acl, kube-deployment, kube-service, kube-pod, assembler, conveyor, placer).' },
        query: { type: 'string', description: 'Case-insensitive text/title/id substring filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Maximum objects to return (default 100).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_get_object',
    description: 'Read full exported fields for a single canvas object by ID.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', description: 'Canvas object ID.' } },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_search_objects',
    description: 'Search canvas objects by text, title, formula, filename, url, or ID.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query string.' },
        kind: { type: 'string', description: 'Optional object kind filter.' },
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_export_manifest',
    description: 'Export the full declarative JSON manifest (version: 1, 1600x1000 pixel coordinates) of the canvas.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_plan_manifest',
    description: 'Validate and dry-run a declarative canvas manifest without mutating the canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        manifest: { type: 'object', description: 'Declarative canvas manifest ({ version: 1, mode?, items, remove? }).' },
      },
      required: ['manifest'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_apply_manifest',
    description: 'Validate and atomically apply a declarative canvas manifest ({ version: 1, mode: "merge"|"replace", items, remove }).',
    inputSchema: {
      type: 'object',
      properties: {
        manifest: { type: 'object', description: 'Declarative canvas manifest.' },
      },
      required: ['manifest'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_create_object',
    description: 'Create a new object on the canvas using 1600x1000 canvas pixel coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional custom ID (auto-generated if omitted).' },
        kind: { type: 'string', description: 'Object kind (shape, text, note, code, math, table, chart, frame, value, question, link, user-group, terminal).' },
        fields: { type: 'object', description: 'Additional object fields (x, y, width, height, text, code, language, shapeType, fill, color, title, runtimeRole, etc.).' },
      },
      required: ['kind'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_update_object',
    description: 'Patch fields on an existing canvas object (respects permissions and object locks).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Target object ID.' },
        fields: { type: 'object', description: 'Fields to merge onto the object.' },
      },
      required: ['id', 'fields'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_move_objects',
    description: 'Translate one or more objects by (dx, dy) in 1600x1000 canvas pixel coordinates.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
        dx: { type: 'number', description: 'Horizontal pixel delta.' },
        dy: { type: 'number', description: 'Vertical pixel delta.' },
      },
      required: ['ids', 'dx', 'dy'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_delete_objects',
    description: 'Delete one or more objects (and attached connectors) from the canvas.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
      },
      required: ['ids'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_connect_objects',
    description: 'Create a connector between two canvas objects, optionally routed through waypoints in order (curving where it turns).',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Optional connector ID.' },
        from: { type: 'string', description: 'Source object ID.' },
        to: { type: 'string', description: 'Target object ID.' },
        waypoints: {
          type: 'array', maxItems: 32,
          description: 'Optional points the connector passes through in order, in 1600x1000 canvas pixel coordinates. They move with the two objects.',
          items: { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false },
        },
        label: { type: 'string', description: 'Optional connector label.' },
        color: { type: 'string', description: 'Optional #RRGGBB color.' },
        startHead: { type: 'string' },
        endHead: { type: 'string' },
      },
      required: ['from', 'to'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_set_lock',
    description: 'Lock or unlock one or more canvas objects.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
        locked: { type: 'boolean' },
      },
      required: ['ids', 'locked'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_set_visibility',
    description: 'Hide or show one or more hideable canvas objects.',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1 },
        hidden: { type: 'boolean' },
      },
      required: ['ids', 'hidden'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_select_objects',
    description: 'Select specific objects in the active canvas UI (pass empty array to clear selection).',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' } },
      },
      required: ['ids'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_focus_object',
    description: 'Pan/center the canvas viewport onto a target object.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        select: { type: 'boolean', description: 'Whether to also select the object (default true).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_highlight_object',
    description: 'Highlight or pulse-animate an object on the canvas without mutating canvas data.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        mode: { type: 'string', enum: ['pulse', 'toggle'], description: 'pulse (temporary animation) or toggle (persistent highlight).' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_get_settings',
    description: 'Read canvas settings, visibility, participants, and group permissions.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'canvas_update_settings',
    description: 'Update canvas settings (canvas_name, description, visibility, initial_group) for canvas managers.',
    inputSchema: {
      type: 'object',
      properties: {
        field: { type: 'string', enum: ['canvas_name', 'description', 'visibility', 'initial_group'] },
        value: { type: 'string' },
      },
      required: ['field', 'value'],
      additionalProperties: false,
    },
  },
  {
    name: 'canvas_execute_code',
    description: 'Execute a code object or blueprint executor on the canvas VM.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Code or executor object ID.' },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
]);

export const CANVAS_MCP_RESOURCES = Object.freeze([
  { uri: 'canvas://summary', name: 'Canvas Summary', description: 'Live canvas metadata, counts, and connection state', mimeType: 'application/json' },
  { uri: 'canvas://manifest', name: 'Canvas Manifest', description: 'Declarative version 1 canvas manifest', mimeType: 'application/json' },
  { uri: 'canvas://selection', name: 'Current Selection', description: 'Currently selected object IDs and payloads', mimeType: 'application/json' },
  { uri: 'canvas://settings', name: 'Canvas Settings', description: 'Canvas settings, visibility, and group permissions', mimeType: 'application/json' },
  { uri: 'canvas://participants', name: 'Canvas Participants', description: 'Online and registered canvas participants', mimeType: 'application/json' },
]);

export function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

export function jsonRpcError(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message: String(message || 'Error'), ...(data !== undefined ? { data } : {}) },
  };
}

export function formatToolSuccess(payload) {
  return {
    content: [{ type: 'text', text: typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2) }],
    structuredContent: typeof payload === 'object' && payload !== null ? payload : { value: payload },
    isError: false,
  };
}

export function formatToolFailure(error) {
  const message = error instanceof Error ? error.message : String(error || 'Unknown error');
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
}

/**
 * Create a pure JSON-RPC 2.0 MCP request dispatcher.
 * Notifications (requests without `id`) return `null`.
 */
export function createMcpRpcDispatcher({
  callTool,
  readResource,
  tools = CANVAS_MCP_TOOLS,
  resources = CANVAS_MCP_RESOURCES,
  serverInfo = MCP_SERVER_INFO,
}) {
  return async function dispatch(message) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) {
      return jsonRpcError(null, -32600, 'Invalid Request');
    }
    const { jsonrpc, id, method, params } = message;
    if (jsonrpc !== '2.0' || typeof method !== 'string' || !method) {
      return jsonRpcError(id ?? null, -32600, 'Invalid JSON-RPC 2.0 request');
    }
    const isNotification = id === undefined;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (method === 'initialize') {
      const requestedVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : MCP_PROTOCOL_VERSION;
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
        ? requestedVersion
        : MCP_PROTOCOL_VERSION;
      return isNotification ? null : jsonRpcResult(id, {
        protocolVersion,
        capabilities: {
          tools: { listChanged: false },
          resources: { subscribe: false, listChanged: false },
        },
        serverInfo,
      });
    }

    if (method === 'ping') {
      return isNotification ? null : jsonRpcResult(id, {});
    }

    if (method === 'tools/list') {
      return isNotification ? null : jsonRpcResult(id, { tools });
    }

    if (method === 'tools/call') {
      const name = params?.name;
      if (typeof name !== 'string' || !name) {
        return isNotification ? null : jsonRpcError(id, -32602, 'tools/call requires string params.name');
      }
      const args = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
        ? params.arguments
        : {};
      if (!tools.some(tool => tool.name === name)) {
        return isNotification ? null : jsonRpcError(id, -32602, `Unknown tool: ${name}`);
      }
      try {
        const data = await callTool(name, args);
        if (['canvas_ide_capture','canvas_capture'].includes(name) && Array.isArray(data?.views)) {
          const views = data.views.map(({ image, ...view }) => ({ ...view, available: Boolean(image) }));
          const result = formatToolSuccess({ views });
          for (const view of data.views) {
            if (view.image) result.content.push({ type: 'image', mimeType: 'image/jpeg', data: view.image });
          }
          return isNotification ? null : jsonRpcResult(id, result);
        }
        return isNotification ? null : jsonRpcResult(id, formatToolSuccess(data));
      } catch (error) {
        return isNotification ? null : jsonRpcResult(id, formatToolFailure(error));
      }
    }

    if (method === 'resources/list') {
      return isNotification ? null : jsonRpcResult(id, { resources });
    }

    if (method === 'resources/read') {
      const uri = params?.uri;
      if (typeof uri !== 'string' || !uri) {
        return isNotification ? null : jsonRpcError(id, -32602, 'resources/read requires string params.uri');
      }
      if (!resources.some(resource => resource.uri === uri)) {
        return isNotification ? null : jsonRpcError(id, -32602, `Unknown resource: ${uri}`);
      }
      try {
        const text = await readResource(uri);
        return isNotification ? null : jsonRpcResult(id, {
          contents: [{
            uri,
            mimeType: 'application/json',
            text: typeof text === 'string' ? text : JSON.stringify(text, null, 2),
          }],
        });
      } catch (error) {
        return isNotification ? null : jsonRpcError(id, -32603, error?.message || 'Failed to read resource');
      }
    }

    return isNotification ? null : jsonRpcError(id, -32601, `Method not found: ${method}`);
  };
}
