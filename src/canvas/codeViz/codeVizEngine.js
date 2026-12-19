import { traceRustCode } from './rustTraceEngine.js';
import { normalizeVizLanguage } from './codeVizModel.js';
import { buildPythonVmTraceScript, parseVmTraceOutput, tracePythonCode } from './pythonTraceEngine.js';
import { traceCppCode } from './cppTraceEngine.js';
import { traceJavaCode } from './javaTraceEngine.js';
import { traceLean4Code } from './lean4TraceEngine.js';

const PATH_VIZ_EXTENSIONS = Object.freeze({
  py: 'python',
  pyw: 'python',
  c: 'cpp',
  h: 'cpp',
  cc: 'cpp',
  cpp: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  rs: 'rust',
  java: 'java',
  lean: 'lean4',
});

/**
 * Infers a supported visualizer language ('python' | 'rust' | 'cpp' | 'java' | 'lean4')
 * from a workspace file path, or returns null when the file extension is not supported.
 */
export function detectVizLanguageFromPath(path) {
  const raw = String(path || '').trim().toLowerCase();
  const base = raw.split('/').pop() || '';
  const dot = base.lastIndexOf('.');
  if (dot < 0) return null;
  return PATH_VIZ_EXTENSIONS[base.slice(dot + 1)] || null;
}

/**
 * Finds the next trace step index executing `lineNumber` (wrapping around to the first match
 * if none occur after `currentIndex`), or -1 when `lineNumber` is never executed.
 */
export function findStepIndexForLine(steps, lineNumber, currentIndex = -1) {
  if (!Array.isArray(steps) || !steps.length) return -1;
  const target = Number(lineNumber);
  if (!Number.isFinite(target) || target < 1) return -1;
  for (let i = Math.max(0, currentIndex + 1); i < steps.length; i++) {
    if (steps[i]?.line === target) return i;
  }
  for (let i = 0; i <= Math.min(currentIndex, steps.length - 1); i++) {
    if (steps[i]?.line === target) return i;
  }
  return -1;
}

/**
 * Advances a single step during playback and reports whether the landed line hits a breakpoint.
 */
export function nextStepWithBreakpoints(steps, currentIndex, breakpoints) {
  const total = Array.isArray(steps) ? steps.length : 0;
  if (total <= 1) return { index: 0, hitBreakpoint: false, finished: true };
  const nextIdx = Math.min(total - 1, Math.max(0, currentIndex + 1));
  const line = steps[nextIdx]?.line;
  const hitBreakpoint = Boolean(breakpoints && typeof breakpoints.has === 'function' && breakpoints.has(line));
  return {
    index: nextIdx,
    hitBreakpoint,
    finished: nextIdx >= total - 1,
  };
}

/**
 * Continues forward from `currentIndex + 1` until the next breakpoint line or the end of the trace.
 */
export function continueToNextBreakpoint(steps, currentIndex, breakpoints) {
  const total = Array.isArray(steps) ? steps.length : 0;
  if (total <= 1) return { index: 0, hitBreakpoint: false };
  const hasBps = Boolean(breakpoints && typeof breakpoints.has === 'function' && breakpoints.size > 0);
  if (hasBps) {
    for (let i = Math.max(0, currentIndex + 1); i < total; i++) {
      if (breakpoints.has(steps[i]?.line)) {
        return { index: i, hitBreakpoint: true };
      }
    }
  }
  return { index: total - 1, hitBreakpoint: false };
}

/**
 * Counts newly created or changed variables in the active step for quick diff badges.
 */
export function summarizeStepChanges(step) {
  if (!step || !Array.isArray(step.frames)) return { added: 0, changed: 0, total: 0 };
  let added = 0;
  let changed = 0;
  for (const frame of step.frames) {
    for (const v of frame.vars || []) {
      if (v.status === 'new') added += 1;
      else if (v.status === 'changed') changed += 1;
    }
  }
  return { added, changed, total: added + changed };
}

/**
 * Traces educational code synchronously in-browser across Python, Rust, C++, Java, and Lean 4,
 * producing a unified step-by-step timeline of variables, Stack/Heap memory,
 * standard-library data structures, and Lean 4 proof states / proof trees.
 */
export function traceCode(language, source = '') {
  const lang = normalizeVizLanguage(language);
  const code = String(source || '');
  if (lang === 'python') return tracePythonCode(code);
  if (lang === 'rust') return traceRustCode(code);
  if (lang === 'cpp') return traceCppCode(code);
  if (lang === 'java') return traceJavaCode(code);
  if (lang === 'lean4') return traceLean4Code(code);
  return tracePythonCode(code);
}

/**
 * Builds a VM execution request payload for real runtime tracing when connected to the canvas VM.
 * Python uses `sys.settrace` instrumentation; Lean 4 / Rust / C++ / Java execute directly on VM and
 * merge real stdout/compiler diagnostics into the trace timeline.
 */
export function buildVmTraceRequest(language, source = '', objectId = 'code-viz') {
  const lang = normalizeVizLanguage(language);
  if (lang === 'python') {
    return {
      objectId,
      language: 'python',
      code: buildPythonVmTraceScript(source),
    };
  }
  return {
    objectId,
    language: lang,
    code: String(source || ''),
  };
}

/**
 * Merges a real canvas VM execution result into a structured trace result.
 */
export function parseVmExecutionTrace(language, source, vmResult) {
  const lang = normalizeVizLanguage(language);
  const stdout = String(vmResult?.output || vmResult?.stdout || '');
  const stderr = String(vmResult?.error || vmResult?.stderr || '');

  if (lang === 'python') {
    const parsed = parseVmTraceOutput(stdout, 'python');
    if (parsed) {
      return { ...parsed, vmError: stderr || null };
    }
  }

  // Merge real VM stdout / diagnostics onto the built-in structural trace so
  // Rust, C++, Java, and Lean 4 still keep full visual structures + real VM verification!
  const base = traceCode(lang, source);
  const steps = base.steps.map((step, idx) => (
    idx === base.steps.length - 1
      ? {
          ...step,
          stdout: stdout || step.stdout,
          ...(stderr ? { vmDiagnostic: stderr } : {}),
        }
      : step
  ));
  return {
    ...base,
    sourceMode: 'vm',
    steps,
    vmExitCode: vmResult?.exitCode ?? vmResult?.exit_code ?? 0,
    vmError: stderr || null,
  };
}
