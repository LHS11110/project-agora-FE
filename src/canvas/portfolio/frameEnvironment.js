import { ui } from '../../i18n/locale.js';
import { entriesInFrame } from './frameContents.js';
import { hasFrameRole } from './frameModel.js';

// Environment frames: KEY=VALUE lines that the code inside reads as ordinary process
// variables (os.environ, process.env, getenv...). The VM checks the same rules
// (hypervisor runtime_options.py `environment`).
const MAX_VARIABLES = 64, MAX_BYTES = 16384;
const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
// The workers that run the code depend on these.
const RESERVED = new Set(['PATH', 'HOME', 'TMPDIR', 'PYTHONPATH', 'PYTHONHOME', 'PIP_TARGET', 'LD_LIBRARY_PATH', 'LD_PRELOAD', 'BASHOPTS', 'SHELLOPTS', 'BASH_ENV', 'EUID', 'UID', 'PPID', 'IFS', '_']);
const size = variables => Object.entries(variables).reduce((sum, [name, value]) => sum + new TextEncoder().encode(name + value).length, 0);
const limits = variables => (Object.keys(variables).length > MAX_VARIABLES ? ui('환경 변수는 {v0}개까지 쓸 수 있습니다.', { v0: MAX_VARIABLES })
  : size(variables) > MAX_BYTES ? ui('환경 변수는 모두 합쳐 16KB까지 쓸 수 있습니다.') : '');

/**
 * Reads .env text: blank lines and # comments are skipped, `export` and quotes around a
 * whole value are dropped. `problem` is the first thing wrong, '' when there is none.
 */
export function parseFrameEnv(text) {
  const variables = {};
  let problem = '';
  String(text || '').split('\n').forEach((raw, index) => {
    const line = raw.trim().replace(/^export\s+/, '');
    if (!line || line.startsWith('#')) return;
    const at = line.indexOf('='), name = at < 0 ? line : line.slice(0, at).trim(), value = at < 0 ? '' : line.slice(at + 1).trim();
    const wrong = at < 1 || !NAME.test(name) ? '{v0}번째 줄: 이름=값 형식이어야 합니다. 이름에는 영문·숫자·밑줄만 쓰고 숫자로 시작하지 않습니다.'
      : RESERVED.has(name) || name.startsWith('AGORA_') ? '{v0}번째 줄: {v1}은(는) 실행 환경이 쓰는 이름이라 바꿀 수 없습니다.'
        : Object.hasOwn(variables, name) ? '{v0}번째 줄: {v1}이(가) 두 번 있습니다.' : '';
    if (wrong) { problem ||= ui(wrong, { v0: index + 1, v1: name }); return; }
    variables[name] = /^(["']).*\1$/.test(value) && value.length > 1 ? value.slice(1, -1) : value;
  });
  return { variables, problem: problem || limits(variables) };
}

export const isEnvironmentFrame = item => hasFrameRole(item, 'env');

/**
 * The variables the code object `id` runs with. Frames may lie within each other: what an
 * inner one sets wins. Throws when one of them cannot be read, rather than running without it.
 */
export function environmentOf(id, items, query) {
  const around = Object.entries(items).filter(([frameId, frame]) => isEnvironmentFrame(frame) && entriesInFrame(frameId, frame, query).some(entry => String(entry.id) === String(id)))
    .sort(([a, x], [b, y]) => y.width * y.height - x.width * x.height || a.localeCompare(b));
  const all = {};
  for (const [, frame] of around) {
    const { variables, problem } = parseFrameEnv(frame.frameEnv);
    if (problem) throw new Error(ui('‘{v0}’ 프레임의 환경 변수를 확인하세요. {v1}', { v0: frame.title || ui('프레임'), v1: problem }));
    Object.assign(all, variables);
  }
  const problem = limits(all);
  if (problem) throw new Error(problem);
  return all;
}

/** How each language reads a variable with its own standard module or library. */
export const READ_VARIABLE = {
  python: name => `import os\nos.environ["${name}"]`,
  javascript: name => `const { env } = require("node:process")\nenv.${name}`,
  bash: name => `"$${name}"`,
  java: name => `System.getenv("${name}")`,
  c: name => `#include <stdlib.h>\ngetenv("${name}")`,
  rust: name => `std::env::var("${name}")`,
  cpp: name => `#include <cstdlib>\nstd::getenv("${name}")`,
  lean4: name => `← IO.getEnv "${name}"`,
};
