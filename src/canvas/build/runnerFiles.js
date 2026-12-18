// What a built image uses to run several code objects in order, as the canvas does: one
// interpreter per language keeps its variables between its code objects, what a connected
// object received is the standard input of the next code, and the first failure ends the run.
// The texts are copied into the image as they are. Their messages are the container's log.

export const RUNNER_DIRECTORY = '/usr/local/lib/agora';

/** The text as written, where `\${` stands for a shell's `${`. */
const script = ({ raw }) => raw[0].replaceAll('\\${', '${');

/** Reads plan.sh (dockerBuild.js): NAME, KIND, SOURCE, INPUT, CAPTURE, input_N, program_N, worker_KIND. */
export const RUN = script`#!/bin/bash
# Runs the code objects of a canvas frame in order.
here=$(dirname "$(readlink -f "$0")")
. "$here/plan.sh"
work="$(mktemp -d /tmp/agora.XXXXXX)" || exit 1
declare -A PID REQUEST REPLY
active= collector=

children() { printf '%s\n' "$active" "$collector" "\${PID[@]}"; }
leave() {
  trap - TERM INT
  for pid in $(children); do kill -TERM "$pid" 2>/dev/null; done
  for pid in $(children); do wait "$pid" 2>/dev/null; done
  rm -rf "$work"
  exit "$1"
}
trap 'leave 143' TERM
trap 'leave 130' INT

# Standard input of a step: the results and values connected to it, in their order.
from_step() {
  [ -s "$work/$1.out" ] || return 0
  cat "$work/$1.out"
  [ -z "$(tail -c 1 "$work/$1.out")" ] || echo
}
constant() { [ -z "$1" ] || printf '%s\n' "$1"; }
from_value() { # step type minimum maximum options...
  local step=$1 type=$2 low=$3 high=$4 text number option; shift 4
  text=$(cat "$work/$step.out"; printf x); text=\${text%x}
  if [ "$type" = text ]; then constant "\${text%$'\n'}"; return; fi
  text="\${text#"\${text%%[![:space:]]*}"}"; text="\${text%"\${text##*[![:space:]]}"}"
  if [ "$type" = select ]; then
    for option; do [ "$option" != "$text" ] || { constant "$text"; return; }; done
  fi
  number='^[+-]?([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?$'
  [[ $text =~ $number ]] || { refuse "$text"; return 1; }
  awk -v v="$text" -v l="$low" -v h="$high" -v t="$type" 'BEGIN { exit !(v+0 >= l+0 && v+0 <= h+0 && (t == "real" || v+0 == int(v+0))) }' || { refuse "$text"; return 1; }
  if [ "$type" = select ]; then number=$(awk -v v="$text" 'BEGIN { print int(v)+1 }'); constant "\${!number}"; else constant "$text"; fi
}
refuse() { echo "agora: \"$1\" is outside the type or range of the connected value" >&2; }

# Background processes must not hold the pipes of the workers: one would never see the end of its requests.
alone() { local pipe; for pipe in "\${REQUEST[@]}" "\${REPLY[@]}"; do exec {pipe}>&-; done; }

launch() { # kind
  local kind=$1
  rm -f "$work/$kind.request" "$work/$kind.reply" "$work/$kind.stdin"
  mkfifo "$work/$kind.request" "$work/$kind.reply" && : > "$work/$kind.stdin"
  exec {request}<>"$work/$kind.request" {reply}<>"$work/$kind.reply"
  REQUEST[$kind]=$request REPLY[$kind]=$reply
  { alone; "worker_$kind" "$work/$kind.request" "$work/$kind.reply"; } <"$work/$kind.stdin" &
  PID[$kind]=$!
}
release() { # kind: closing its requests lets a worker end once its own work is done
  local request=\${REQUEST[$1]} reply=\${REPLY[$1]}
  exec {request}>&- {reply}>&-
  wait "\${PID[$1]}"; local status=$?
  unset "PID[$1]" "REQUEST[$1]" "REPLY[$1]"
  return "$status"
}

run_step() { # number
  local step=$1 kind=\${KIND[$1]} input= output= status
  if [ "\${INPUT[$step]}" = 1 ]; then
    input="$work/$step.in"
    "input_$step" >"$input" || return 1
  fi
  if [ "\${CAPTURE[$step]}" = 1 ]; then
    output="$work/$step.pipe"; mkfifo "$output"
    { alone; exec tee "$work/$step.out"; } <"$output" &
    collector=$!
  fi
  if [ "$kind" = program ]; then
    if [ -n "$output" ]; then { alone; "program_$step"; } <"\${input:-/dev/null}" >"$output" 2>&1 &
    else { alone; "program_$step"; } <"\${input:-/dev/null}" & fi
    active=$!; wait "$active"; status=$?; active=
  else
    [ -n "\${PID[$kind]}" ] || launch "$kind"
    [ -z "$input" ] || cat "$input" >>"$work/$kind.stdin"
    printf '%s\t%s\t%s\n' "\${SOURCE[$step]}" "$input" "$output" >&"\${REQUEST[$kind]}"
    until read -r -t 1 status <&"\${REPLY[$kind]}"; do
      # The code ended its interpreter: a later code of this language starts a new one.
      kill -0 "\${PID[$kind]}" 2>/dev/null || { release "$kind"; status=$?; break; }
    done
  fi
  if [ -n "$output" ]; then
    # A process the code left behind may still hold the output: its result is complete without it.
    for _ in {1..20}; do kill -0 "$collector" 2>/dev/null || break; sleep .1; done
    collector=
  fi
  return "$status"
}

total=\${#KIND[@]}
for ((number = 0; number < total; number++)); do
  run_step "$number"; status=$?
  if [ "$status" != 0 ]; then
    echo "agora: [$((number + 1))/$total] \${NAME[$number]} — exit $status" >&2
    leave "$status"
  fi
done
# Servers and timers that the last codes of a language started go on until they end.
status=0
for kind in "\${!PID[@]}"; do release "$kind" || status=$?; done
rm -rf "$work"
exit "$status"
`;

export const PYTHON_WORKER = script`"""Runs the Python codes of a built canvas frame in one interpreter."""
import os, sys, traceback, types

def work(requests, replies):
    # Classes the codes define are looked up in __main__ (pickle, multiprocessing).
    main = types.ModuleType('__main__')
    sys.modules['__main__'] = main
    for line in requests:
        source, given, captured = line.rstrip('\n').split('\t')
        stream = os.open(given or os.devnull, os.O_RDONLY)
        os.dup2(stream, 0); os.close(stream)
        sys.stdin = open(0, 'r', encoding='utf-8', errors='replace', closefd=False)
        kept = None
        if captured:
            kept = (os.dup(1), os.dup(2))
            stream = os.open(captured, os.O_WRONLY)
            os.dup2(stream, 1); os.dup2(stream, 2); os.close(stream)
        status = 0
        main.__file__ = source
        sys.argv = [source]
        try:
            with open(source, 'rb') as file: code = compile(file.read(), source, 'exec')
            exec(code, main.__dict__)
        except SystemExit as ending:
            if isinstance(ending.code, int): status = ending.code & 255
            elif ending.code is not None: print(ending.code, file=sys.stderr); status = 1
        except BaseException: traceback.print_exc(); status = 1
        sys.stdout.flush(); sys.stderr.flush()
        if kept:
            os.dup2(kept[0], 1); os.dup2(kept[1], 2); os.close(kept[0]); os.close(kept[1])
        os.write(replies, b'%d\n' % status)

if __name__ == '__main__':
    sys.path[0] = os.getcwd()
    original = sys.modules['__main__']
    work(open(sys.argv[1]), os.open(sys.argv[2], os.O_WRONLY))
`;

export const JAVASCRIPT_WORKER = script`// Runs the JavaScript codes of a built canvas frame in one Node.js context.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const readline = require('node:readline'), { createRequire } = require('node:module');
const [, , requests, replies] = process.argv, reply = fs.openSync(replies, 'w');
const streams = ['stdout', 'stderr'].map(name => ({ stream: process[name], write: process[name].write, isTTY: process[name].isTTY }));
const flush = ({ stream, write }) => new Promise(done => write.call(stream, '', done));
// What a code did not read of its input must not reach the next one. (0 is a regular file.)
const drain = () => { const rest = Buffer.alloc(65536); while (fs.readSync(0, rest, 0, rest.length, null) > 0); };
const input = fs.createReadStream(requests);
(async () => {
  for await (const line of readline.createInterface({ input })) {
    const [source, , captured] = line.split('\t');
    let status = 0, capture = null;
    if (captured) {
      capture = fs.openSync(captured, 'w');
      // Passed on as text: without the colours console.log uses on a terminal.
      for (const { stream } of streams) { stream.isTTY = false; stream.write = (chunk, encoding, done) => {
        fs.writeSync(capture, typeof chunk === 'string' ? Buffer.from(chunk, typeof encoding === 'string' ? encoding : 'utf8') : chunk);
        const callback = typeof encoding === 'function' ? encoding : done;
        if (callback) process.nextTick(callback);
        return true;
      }; }
    }
    Object.defineProperty(process, 'stdin', { configurable: true, value: fs.createReadStream(null, { fd: 0, autoClose: false }) });
    Object.assign(globalThis, { require: createRequire(source), __filename: source, __dirname: path.dirname(source) });
    process.argv = [process.argv[0], source];
    try { await new vm.Script(fs.readFileSync(source, 'utf8'), { filename: source }).runInThisContext(); }
    catch (error) { process.stderr.write((error?.stack || String(error)) + '\n'); status = 1; }
    await Promise.all(streams.map(flush));
    if (capture !== null) { for (const { stream, write, isTTY } of streams) Object.assign(stream, { write, isTTY }); fs.closeSync(capture); }
    drain();
    fs.writeSync(reply, status + '\n');
  }
})();
`;

export const BASH_WORKER = script`# Runs the shell codes of a built canvas frame in one shell.
exec {__agora_requests}<"$1" {__agora_replies}>"$2"
while IFS= read -r -u "$__agora_requests" __agora_line; do
  __agora_source=\${__agora_line%%$'\t'*} __agora_line=\${__agora_line#*$'\t'}
  __agora_input=\${__agora_line%%$'\t'*} __agora_output=\${__agora_line#*$'\t'}
  set --
  if [ -n "$__agora_output" ]; then . "$__agora_source" <"\${__agora_input:-/dev/null}" >"$__agora_output" 2>&1
  else . "$__agora_source" <"\${__agora_input:-/dev/null}"; fi
  echo "$?" >&"$__agora_replies"
done
`;

/** Build-time check: a code that cannot be compiled or lacks a package fails the build, not the run. */
export const PYTHON_CHECK = script`"""Compiles the Python files named and looks for packages they import but the image lacks."""
import ast, importlib.util, os, sys, warnings
warnings.simplefilter('ignore')
sys.path.insert(0, os.getcwd())
failed = False

def imports(tree):
    found = []
    def visit(node, optional):
        for child in ast.iter_child_nodes(node):
            if isinstance(child, ast.Import) and not optional: found.extend((child.lineno, name.name) for name in child.names)
            elif isinstance(child, ast.ImportFrom) and not optional and not child.level: found.append((child.lineno, child.module))
            # An import that may fail is the code's own business.
            visit(child, optional or (isinstance(node, ast.Try) and child in node.body and bool(node.handlers)))
    visit(tree, False)
    return found

for path in sys.argv[1:]:
    try: tree = ast.parse(open(path, 'rb').read(), path)
    except SyntaxError as error:
        print(f'{path}:{error.lineno}: {error.msg}'); failed = True
        continue
    for line, module in imports(tree):
        name = module.partition('.')[0]
        if name in sys.modules or name in sys.builtin_module_names: continue
        try: known = importlib.util.find_spec(name) is not None
        except (ImportError, ValueError): known = False
        if not known: print(f"{path}:{line}: No module named '{name}' (requirements.txt)"); failed = True
sys.exit(1 if failed else 0)
`;

export const JAVASCRIPT_CHECK = script`// Compiles the JavaScript files named and looks for packages they require but the image lacks.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createRequire, isBuiltin } = require('node:module'), { spawnSync } = require('node:child_process');
for (const name of process.argv.slice(2)) {
  const file = path.resolve(name), code = fs.readFileSync(file, 'utf8');
  if (name.endsWith('.mjs')) { if (spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' }).status) process.exitCode = 1; }
  else try { new vm.Script(code, { filename: name }); } catch (error) { console.error(error.stack.split('\n    at')[0]); process.exitCode = 1; continue; }
  const used = [...code.matchAll(/\brequire\(\s*(['"])([^'"\n]+)\1\s*\)/g), ...code.matchAll(/^\s*(?:import|export)\b[^'"\n;]*(['"])([^'"\n]+)\1/gm)];
  for (const module of new Set(used.map(match => match[2]))) {
    if (isBuiltin(module) || /^(?:\.|\/|[a-z]+:)/.test(module)) continue;
    const folder = module.split('/').slice(0, module.startsWith('@') ? 2 : 1).join('/');
    if (createRequire(file).resolve.paths(module).some(place => fs.existsSync(path.join(place, folder)))) continue;
    console.error(name + ": Cannot find module '" + module + "' (package.json)"); process.exitCode = 1;
  }
}
`;
