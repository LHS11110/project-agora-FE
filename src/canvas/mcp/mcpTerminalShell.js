import { CANVAS_MCP_RESOURCES, CANVAS_MCP_TOOLS } from './mcpProtocol.js';

const ANSI = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m',
};

const SHORT_COMMANDS = [
  'help', 'clear', 'summary', 'ls', 'get', 'find', 'create', 'update', 'move',
  'delete', 'connect', 'lock', 'unlock', 'hide', 'show', 'select', 'focus',
  'highlight', 'manifest', 'apply', 'settings', 'run', 'mcp',
];

function tokenize(line) {
  const tokens = [];
  let current = '';
  let quote = null;
  let escaped = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escaped = true;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current) tokens.push(current);
  return tokens;
}

function parseJsonTail(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  return JSON.parse(trimmed);
}

function writeLines(term, text) {
  const normalized = String(text || '').replace(/\r?\n/g, '\r\n');
  term.writeln(normalized);
}

function formatHelp() {
  return [
    `${ANSI.bold}${ANSI.cyan}Agora Canvas MCP Management Console${ANSI.reset}`,
    `${ANSI.dim}Standard JSON-RPC 2.0 MCP tools & direct canvas management aliases${ANSI.reset}`,
    '',
    `${ANSI.bold}MCP Commands:${ANSI.reset}`,
    `  ${ANSI.green}mcp tools${ANSI.reset}                         List all MCP tools`,
    `  ${ANSI.green}mcp resources${ANSI.reset}                     List all MCP resources`,
    `  ${ANSI.green}mcp read <uri>${ANSI.reset}                    Read resource (e.g. canvas://summary)`,
    `  ${ANSI.green}mcp call <tool> [json]${ANSI.reset}            Invoke MCP tool with JSON arguments`,
    `  ${ANSI.green}mcp rpc <json>${ANSI.reset}                    Send raw JSON-RPC 2.0 payload`,
    `  ${ANSI.green}mcp bridge [status|connect <url> [token]|disconnect]${ANSI.reset}`,
    '',
    `${ANSI.bold}Quick Aliases:${ANSI.reset}`,
    `  ${ANSI.green}summary${ANSI.reset}                           Canvas metadata, counts, permissions`,
    `  ${ANSI.green}ls [kind]${ANSI.reset}                         List objects on canvas`,
    `  ${ANSI.green}get <id>${ANSI.reset}                          Inspect object JSON`,
    `  ${ANSI.green}find <query>${ANSI.reset}                      Search objects by text/title/id`,
    `  ${ANSI.green}create <kind> [json]${ANSI.reset}              Create object (shape, text, note, code, terminal, ...)`,
    `  ${ANSI.green}update <id> <json>${ANSI.reset}                Patch object fields`,
    `  ${ANSI.green}move <id[,id2]> <dx> <dy>${ANSI.reset}         Translate object(s) in 1600x1000 px`,
    `  ${ANSI.green}delete <id[,id2]>${ANSI.reset}                 Delete object(s)`,
    `  ${ANSI.green}connect <from> <to> [label]${ANSI.reset}       Connect two objects`,
    `  ${ANSI.green}lock|unlock <id[,id2]>${ANSI.reset}            Lock or unlock objects`,
    `  ${ANSI.green}hide|show <id[,id2]>${ANSI.reset}              Hide or reveal objects`,
    `  ${ANSI.green}select [id[,id2]]${ANSI.reset}                 Select objects (empty clears)`,
    `  ${ANSI.green}focus <id>${ANSI.reset}                        Pan camera to object`,
    `  ${ANSI.green}highlight <id> [pulse|toggle]${ANSI.reset}     Highlight object`,
    `  ${ANSI.green}manifest${ANSI.reset}                          Export full JSON manifest`,
    `  ${ANSI.green}apply <json>${ANSI.reset}                      Apply manifest JSON`,
    `  ${ANSI.green}settings [field value]${ANSI.reset}            Read or update canvas settings`,
    `  ${ANSI.green}run <id>${ANSI.reset}                          Execute code/executor object`,
    `  ${ANSI.green}clear${ANSI.reset}                             Clear terminal output`,
  ].join('\n');
}

/**
 * Attach an interactive xterm-based MCP management shell to an xterm Terminal instance.
 */
export function attachMcpTerminalShell({ term, engine, bridge, canvasId }) {
  let line = '';
  let cursor = 0;
  let busy = false;
  const history = [];
  let historyIndex = -1;
  let rpcSeq = 1;

  const promptText = () => `${ANSI.magenta}mcp${ANSI.reset}:${ANSI.cyan}canvas/${canvasId || '0'}${ANSI.reset}$ `;

  const redrawLine = () => {
    term.write(`\r\x1b[2K${promptText()}${line}`);
    const back = line.length - cursor;
    if (back > 0) term.write(`\x1b[${back}D`);
  };

  const printPrompt = () => {
    term.write(promptText());
  };

  const printBanner = () => {
    const bridgeState = bridge?.getState?.();
    const bridgeNote = bridgeState?.status === 'connected'
      ? `${ANSI.green}connected${ANSI.reset} (${bridgeState.url})`
      : `${ANSI.dim}${bridgeState?.status || 'disconnected'}${ANSI.reset}`;
    writeLines(term, `${ANSI.bold}${ANSI.cyan}Agora Canvas MCP Management Console${ANSI.reset} ${ANSI.dim}· protocol 2025-03-26${ANSI.reset}`);
    writeLines(term, `${ANSI.dim}Bridge:${ANSI.reset} ${bridgeNote} · ${ANSI.dim}Type 'help' or 'mcp tools'${ANSI.reset}`);
    printPrompt();
  };

  const runTool = async (name, args) => {
    const response = await engine.handleJsonRpc({
      jsonrpc: '2.0',
      id: rpcSeq++,
      method: 'tools/call',
      params: { name, arguments: args },
    });
    if (response?.error) {
      throw new Error(`${response.error.message} (code ${response.error.code})`);
    }
    const result = response?.result;
    if (result?.isError) {
      throw new Error(result.content?.[0]?.text || 'Tool failed');
    }
    return result?.structuredContent ?? result?.content?.[0]?.text ?? result;
  };

  const executeCommand = async (rawLine) => {
    const trimmed = rawLine.trim();
    if (!trimmed) return;
    const [cmd, ...rest] = tokenize(trimmed);
    const tailAfterCmd = trimmed.slice(cmd.length).trim();

    if (cmd === 'help' || cmd === '?') {
      writeLines(term, formatHelp());
      return;
    }
    if (cmd === 'clear') {
      term.clear();
      return;
    }
    if (cmd === 'summary') {
      writeLines(term, JSON.stringify(await runTool('canvas_get_summary', {}), null, 2));
      return;
    }
    if (cmd === 'ls' || cmd === 'list') {
      const args = rest[0] ? { kind: rest[0] } : {};
      const res = await runTool('canvas_list_objects', args);
      if (!res.objects?.length) {
        writeLines(term, `${ANSI.dim}(no matching objects)${ANSI.reset}`);
        return;
      }
      for (const obj of res.objects) {
        const label = obj.title || obj.label || obj.textPreview || obj.codePreview || obj.filename || '';
        writeLines(term, `${ANSI.cyan}${obj.id}${ANSI.reset}  ${ANSI.yellow}${obj.kind}${obj.runtimeRole ? `:${obj.runtimeRole}` : ''}${ANSI.reset}  (${Math.round(obj.x)},${Math.round(obj.y)} ${Math.round(obj.width)}x${Math.round(obj.height)})${obj.locked ? ' [locked]' : ''}  ${label}`);
      }
      return;
    }
    if (cmd === 'get') {
      if (!rest[0]) throw new Error('Usage: get <id>');
      writeLines(term, JSON.stringify(await runTool('canvas_get_object', { id: rest[0] }), null, 2));
      return;
    }
    if (cmd === 'find' || cmd === 'search') {
      if (!tailAfterCmd) throw new Error('Usage: find <query>');
      writeLines(term, JSON.stringify(await runTool('canvas_search_objects', { query: tailAfterCmd }), null, 2));
      return;
    }
    if (cmd === 'create') {
      const kind = rest[0];
      if (!kind) throw new Error('Usage: create <kind> [json]');
      const jsonStart = trimmed.indexOf('{');
      const fields = jsonStart >= 0 ? parseJsonTail(trimmed.slice(jsonStart)) : {};
      writeLines(term, JSON.stringify(await runTool('canvas_create_object', { kind, fields }), null, 2));
      return;
    }
    if (cmd === 'update') {
      const id = rest[0];
      const jsonStart = trimmed.indexOf('{');
      if (!id || jsonStart < 0) throw new Error('Usage: update <id> <json>');
      const fields = parseJsonTail(trimmed.slice(jsonStart));
      writeLines(term, JSON.stringify(await runTool('canvas_update_object', { id, fields }), null, 2));
      return;
    }
    if (cmd === 'move') {
      if (rest.length < 3) throw new Error('Usage: move <id[,id2]> <dx> <dy>');
      const ids = rest[0].split(',').filter(Boolean);
      writeLines(term, JSON.stringify(await runTool('canvas_move_objects', { ids, dx: Number(rest[1]), dy: Number(rest[2]) }), null, 2));
      return;
    }
    if (cmd === 'delete' || cmd === 'rm') {
      if (!rest[0]) throw new Error('Usage: delete <id[,id2]>');
      const ids = rest.flatMap(token => token.split(',')).filter(Boolean);
      writeLines(term, JSON.stringify(await runTool('canvas_delete_objects', { ids }), null, 2));
      return;
    }
    if (cmd === 'connect') {
      if (rest.length < 2) throw new Error('Usage: connect <from> <to> [label]');
      writeLines(term, JSON.stringify(await runTool('canvas_connect_objects', {
        from: rest[0],
        to: rest[1],
        ...(rest[2] ? { label: rest.slice(2).join(' ') } : {}),
      }), null, 2));
      return;
    }
    if (cmd === 'lock' || cmd === 'unlock') {
      if (!rest[0]) throw new Error(`Usage: ${cmd} <id[,id2]>`);
      const ids = rest.flatMap(token => token.split(',')).filter(Boolean);
      writeLines(term, JSON.stringify(await runTool('canvas_set_lock', { ids, locked: cmd === 'lock' }), null, 2));
      return;
    }
    if (cmd === 'hide' || cmd === 'show') {
      if (!rest[0]) throw new Error(`Usage: ${cmd} <id[,id2]>`);
      const ids = rest.flatMap(token => token.split(',')).filter(Boolean);
      writeLines(term, JSON.stringify(await runTool('canvas_set_visibility', { ids, hidden: cmd === 'hide' }), null, 2));
      return;
    }
    if (cmd === 'select') {
      const ids = rest.flatMap(token => token.split(',')).filter(Boolean);
      writeLines(term, JSON.stringify(await runTool('canvas_select_objects', { ids }), null, 2));
      return;
    }
    if (cmd === 'focus') {
      if (!rest[0]) throw new Error('Usage: focus <id>');
      writeLines(term, JSON.stringify(await runTool('canvas_focus_object', { id: rest[0] }), null, 2));
      return;
    }
    if (cmd === 'highlight') {
      if (!rest[0]) throw new Error('Usage: highlight <id> [pulse|toggle]');
      writeLines(term, JSON.stringify(await runTool('canvas_highlight_object', { id: rest[0], mode: rest[1] || 'pulse' }), null, 2));
      return;
    }
    if (cmd === 'manifest') {
      writeLines(term, JSON.stringify(await runTool('canvas_export_manifest', {}), null, 2));
      return;
    }
    if (cmd === 'apply') {
      const jsonStart = trimmed.indexOf('{');
      if (jsonStart < 0) throw new Error('Usage: apply <manifest-json>');
      const manifest = parseJsonTail(trimmed.slice(jsonStart));
      writeLines(term, JSON.stringify(await runTool('canvas_apply_manifest', { manifest }), null, 2));
      return;
    }
    if (cmd === 'settings') {
      if (!rest.length) {
        writeLines(term, JSON.stringify(await runTool('canvas_get_settings', {}), null, 2));
        return;
      }
      if (rest.length < 2) throw new Error('Usage: settings [field value]');
      writeLines(term, JSON.stringify(await runTool('canvas_update_settings', { field: rest[0], value: rest.slice(1).join(' ') }), null, 2));
      return;
    }
    if (cmd === 'run') {
      if (!rest[0]) throw new Error('Usage: run <id>');
      writeLines(term, JSON.stringify(await runTool('canvas_execute_code', { id: rest[0] }), null, 2));
      return;
    }
    if (cmd === 'mcp') {
      const sub = rest[0];
      if (sub === 'tools') {
        for (const tool of CANVAS_MCP_TOOLS) {
          writeLines(term, `${ANSI.green}${tool.name}${ANSI.reset} — ${tool.description}`);
        }
        return;
      }
      if (sub === 'resources') {
        for (const resource of CANVAS_MCP_RESOURCES) {
          writeLines(term, `${ANSI.cyan}${resource.uri}${ANSI.reset} — ${resource.description}`);
        }
        return;
      }
      if (sub === 'read') {
        if (!rest[1]) throw new Error('Usage: mcp read <uri>');
        const res = await engine.handleJsonRpc({
          jsonrpc: '2.0',
          id: rpcSeq++,
          method: 'resources/read',
          params: { uri: rest[1] },
        });
        if (res?.error) throw new Error(res.error.message);
        writeLines(term, res?.result?.contents?.[0]?.text || '');
        return;
      }
      if (sub === 'call') {
        const toolName = rest[1];
        if (!toolName) throw new Error('Usage: mcp call <tool> [json]');
        const afterTool = trimmed.slice(trimmed.indexOf(toolName) + toolName.length).trim();
        const args = afterTool ? parseJsonTail(afterTool) : {};
        writeLines(term, JSON.stringify(await runTool(toolName, args), null, 2));
        return;
      }
      if (sub === 'rpc') {
        const jsonStart = trimmed.indexOf('{');
        if (jsonStart < 0) throw new Error('Usage: mcp rpc <json>');
        const payload = parseJsonTail(trimmed.slice(jsonStart));
        writeLines(term, JSON.stringify(await engine.handleJsonRpc(payload), null, 2));
        return;
      }
      if (sub === 'bridge') {
        const action = rest[1] || 'status';
        if (action === 'status') {
          writeLines(term, JSON.stringify(bridge?.getState?.() || { status: 'unavailable' }, null, 2));
          return;
        }
        if (action === 'disconnect') {
          bridge?.disconnect?.();
          writeLines(term, 'Bridge disconnected.');
          return;
        }
        if (action === 'connect') {
          if (!rest[2]) throw new Error('Usage: mcp bridge connect <url> [token]');
          await bridge?.connect?.({ url: rest[2], token: rest[3] || '' });
          writeLines(term, JSON.stringify(bridge?.getState?.(), null, 2));
          return;
        }
        throw new Error(`Unknown bridge action: ${action}`);
      }
      throw new Error("Usage: mcp <tools|resources|read|call|rpc|bridge>");
    }

    throw new Error(`Unknown command: ${cmd}. Type 'help' for commands.`);
  };

  const complete = () => {
    const beforeCursor = line.slice(0, cursor);
    const parts = beforeCursor.split(/\s+/);
    if (parts.length <= 1) {
      const prefix = parts[0] || '';
      const matches = SHORT_COMMANDS.filter(c => c.startsWith(prefix));
      if (matches.length === 1) {
        line = `${matches[0]} ${line.slice(cursor)}`;
        cursor = matches[0].length + 1;
        redrawLine();
      } else if (matches.length > 1) {
        term.writeln('');
        writeLines(term, matches.join('  '));
        redrawLine();
      }
      return;
    }
    if (parts[0] === 'mcp' && parts[1] === 'call' && parts.length === 3) {
      const prefix = parts[2] || '';
      const matches = CANVAS_MCP_TOOLS.map(t => t.name).filter(n => n.startsWith(prefix));
      if (matches.length === 1) {
        const nextBefore = `mcp call ${matches[0]} `;
        line = `${nextBefore}${line.slice(cursor)}`;
        cursor = nextBefore.length;
        redrawLine();
      } else if (matches.length > 1) {
        term.writeln('');
        writeLines(term, matches.join('  '));
        redrawLine();
      }
    }
  };

  const runCurrentLine = async () => {
    const submitted = line;
    term.writeln('');
    line = '';
    cursor = 0;
    historyIndex = -1;
    if (submitted.trim()) history.push(submitted);
    busy = true;
    try {
      await executeCommand(submitted);
    } catch (error) {
      writeLines(term, `${ANSI.red}Error: ${error?.message || String(error)}${ANSI.reset}`);
    } finally {
      busy = false;
      printPrompt();
    }
  };

  const disposable = term.onData(data => {
    if (busy) return;
    if (data === '\r' || data === '\n') {
      void runCurrentLine();
      return;
    }
    if (data === '\x03') { // Ctrl+C
      line = '';
      cursor = 0;
      historyIndex = -1;
      term.writeln('^C');
      printPrompt();
      return;
    }
    if (data === '\x0c') { // Ctrl+L
      term.clear();
      redrawLine();
      return;
    }
    if (data === '\x15') { // Ctrl+U
      line = line.slice(cursor);
      cursor = 0;
      redrawLine();
      return;
    }
    if (data === '\t') {
      complete();
      return;
    }
    if (data === '\x7f' || data === '\b') { // Backspace
      if (cursor > 0) {
        line = line.slice(0, cursor - 1) + line.slice(cursor);
        cursor--;
        redrawLine();
      }
      return;
    }
    if (data === '\x1b[A') { // Arrow Up
      if (!history.length) return;
      historyIndex = historyIndex < 0 ? history.length - 1 : Math.max(0, historyIndex - 1);
      line = history[historyIndex];
      cursor = line.length;
      redrawLine();
      return;
    }
    if (data === '\x1b[B') { // Arrow Down
      if (historyIndex < 0) return;
      historyIndex++;
      if (historyIndex >= history.length) {
        historyIndex = -1;
        line = '';
      } else {
        line = history[historyIndex];
      }
      cursor = line.length;
      redrawLine();
      return;
    }
    if (data === '\x1b[D') { // Arrow Left
      if (cursor > 0) { cursor--; redrawLine(); }
      return;
    }
    if (data === '\x1b[C') { // Arrow Right
      if (cursor < line.length) { cursor++; redrawLine(); }
      return;
    }
    if (data === '\x1b[H' || data === '\x01') { // Home / Ctrl+A
      cursor = 0; redrawLine(); return;
    }
    if (data === '\x1b[F' || data === '\x05') { // End / Ctrl+E
      cursor = line.length; redrawLine(); return;
    }
    if (data.startsWith('\x1b')) return;
    // Strip control characters except printable text / paste
    const printable = data.replace(/[\x00-\x1f\x7f]/g, '');
    if (!printable) return;
    line = line.slice(0, cursor) + printable + line.slice(cursor);
    cursor += printable.length;
    redrawLine();
  });

  printBanner();
  return () => disposable.dispose();
}
