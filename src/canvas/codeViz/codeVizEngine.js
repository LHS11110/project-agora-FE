import { normalizeVizLanguage } from './codeVizModel.js';
import { buildPythonVmTraceScript, parseVmTraceOutput, tracePythonCode } from './pythonTraceEngine.js';
import { traceCppCode } from './cppTraceEngine.js';
import { traceJavaCode } from './javaTraceEngine.js';
import { traceLean4Code } from './lean4TraceEngine.js';

/**
 * Traces educational code synchronously in-browser across Python, C++, Java, and Lean 4,
 * producing a unified step-by-step timeline of variables, Stack/Heap memory,
 * standard-library data structures, and Lean 4 proof states / proof trees.
 */
export function traceCode(language, source = '') {
  const lang = normalizeVizLanguage(language);
  const code = String(source || '');
  if (lang === 'python') return tracePythonCode(code);
  if (lang === 'cpp') return traceCppCode(code);
  if (lang === 'java') return traceJavaCode(code);
  if (lang === 'lean4') return traceLean4Code(code);
  return tracePythonCode(code);
}

/**
 * Builds a VM execution request payload for real runtime tracing when connected to the canvas VM.
 * Python uses `sys.settrace` instrumentation; Lean 4 / C++ / Java execute directly on VM and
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
  // C++, Java, and Lean 4 still keep full visual structures + real VM verification!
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
