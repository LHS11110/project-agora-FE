import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { baseName } from '../ide/ideModel.js';
import DataStructureView from './DataStructureView.jsx';
import MemoryStateView from './MemoryStateView.jsx';
import ProofStateView from './ProofStateView.jsx';
import {
  buildVmTraceRequest,
  continueToNextBreakpoint,
  detectVizLanguageFromPath,
  findStepIndexForLine,
  nextStepWithBreakpoints,
  parseVmExecutionTrace,
  summarizeStepChanges,
  traceCode,
} from './codeVizEngine.js';
import {
  CODE_VIZ_PRESETS,
  VIZ_LANGUAGES,
  defaultPresetForLanguage,
  normalizeVizLanguage,
} from './codeVizModel.js';
import './code-viz.css';

const LANGUAGE_LABELS = {
  python: 'Python',
  cpp: 'C++',
  rust: 'Rust',
  java: 'Java',
  lean4: 'Lean 4',
};

const SPEED_OPTIONS = [
  { label: '0.5x', ms: 1400 },
  { label: '1x', ms: 850 },
  { label: '2x', ms: 420 },
];

/**
 * Collapsible right-side Line-by-Line Debugger, Data Structure, Memory & Lean 4 Proof
 * Visualizer panel inside `IdeServiceView`.
 *
 * Supports:
 * - Live binding to the open VM file in Monaco (`.py`, `.cpp`, `.cc`, `.java`, `.lean`)
 *   with synchronized active-line highlight, next-line indicator, gutter breakpoints & F10 stepping.
 * - Standalone / educational sandbox mode with Python, C++, Java & Lean 4 presets and
 *   interactive line-by-line execution even when no supported VM file is open.
 */
export default function IdeCodeVizPanel({
  open = false,
  onClose,
  activePath = '',
  activeCode = '',
  canWrite = false,
  canExecute = false,
  initialLanguage = 'python',
  initialCode = '',
  initialStep = 0,
  initialNonce = 0,
  fileBreakpoints = null,
  onToggleFileBreakpoint = null,
  onDebugCursorChange = null,
  stepControlRef = null,
  onExecuteCode = null,
  onPlaceCodeVizOnCanvas = null,
}) {
  useUiLocale();
  const fieldId = useId();
  const activeLineRef = useRef(null);

  const fileLanguage = useMemo(() => detectVizLanguageFromPath(activePath), [activePath]);
  const hasSupportedFile = Boolean(activePath && fileLanguage);

  const [sourceMode, setSourceMode] = useState(() => (
    initialCode ? 'sandbox' : (hasSupportedFile ? 'file' : 'sandbox')
  ));
  const [sandboxLang, setSandboxLang] = useState(() => normalizeVizLanguage(initialLanguage || 'python'));
  const [sandboxPresetId, setSandboxPresetId] = useState(() => defaultPresetForLanguage(initialLanguage || 'python').id);
  const [sandboxCode, setSandboxCode] = useState(() => (
    initialCode || defaultPresetForLanguage(initialLanguage || 'python').code
  ));
  const [editingSandbox, setEditingSandbox] = useState(false);
  const [showFileCodePreview, setShowFileCodePreview] = useState(false);

  const [stepIndex, setStepIndex] = useState(() => Math.max(0, Number(initialStep) || 0));
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(850);
  const [activeTab, setActiveTab] = useState('overview'); // 'overview' | 'structures' | 'memory' | 'proof'
  const [sandboxBreakpoints, setSandboxBreakpoints] = useState(() => new Set());
  const [hitBreakpoint, setHitBreakpoint] = useState(false);
  const [vmTrace, setVmTrace] = useState(null);
  const [runningVm, setRunningVm] = useState(false);
  const [vmError, setVmError] = useState('');

  // React to explicit launches from Canvas Code Visualizer ("IDE 패널" button).
  const lastNonceRef = useRef(initialNonce);
  useEffect(() => {
    if (!initialNonce || initialNonce === lastNonceRef.current) return;
    lastNonceRef.current = initialNonce;
    const cleanLang = normalizeVizLanguage(initialLanguage || 'python');
    const fallbackPreset = defaultPresetForLanguage(cleanLang);
    setSourceMode('sandbox');
    setSandboxLang(cleanLang);
    setSandboxPresetId(fallbackPreset.id);
    setSandboxCode(initialCode || fallbackPreset.code);
    setStepIndex(Math.max(0, Number(initialStep) || 0));
    setActiveTab(cleanLang === 'lean4' ? 'proof' : 'overview');
    setEditingSandbox(false);
    setPlaying(false);
    setHitBreakpoint(false);
    setVmTrace(null);
    setVmError('');
  }, [initialNonce, initialLanguage, initialCode, initialStep]);

  // Auto-bind to newly opened supported VM files inside IDE.
  const prevActivePathRef = useRef(activePath);
  useEffect(() => {
    if (activePath === prevActivePathRef.current) return;
    prevActivePathRef.current = activePath;
    if (activePath && detectVizLanguageFromPath(activePath)) {
      setSourceMode('file');
      setStepIndex(0);
      setPlaying(false);
      setHitBreakpoint(false);
      setVmTrace(null);
      setVmError('');
    }
  }, [activePath]);

  const effectiveMode = sourceMode === 'file' && hasSupportedFile ? 'file' : 'sandbox';
  const language = effectiveMode === 'file' ? fileLanguage : sandboxLang;
  const code = effectiveMode === 'file' ? String(activeCode || '') : sandboxCode;
  const presets = CODE_VIZ_PRESETS[sandboxLang] || CODE_VIZ_PRESETS.python;

  const breakpoints = effectiveMode === 'file'
    ? (fileBreakpoints || new Set())
    : sandboxBreakpoints;

  const toggleBreakpoint = useCallback(lineNumber => {
    setHitBreakpoint(false);
    if (effectiveMode === 'file' && onToggleFileBreakpoint) {
      onToggleFileBreakpoint(lineNumber);
      return;
    }
    setSandboxBreakpoints(prev => {
      const next = new Set(prev);
      if (next.has(lineNumber)) next.delete(lineNumber);
      else next.add(lineNumber);
      return next;
    });
  }, [effectiveMode, onToggleFileBreakpoint]);

  const traceKey = `${effectiveMode}:${activePath}:${language}:${code}`;
  const builtinTrace = useMemo(() => traceCode(language, code), [language, code]);
  const activeTrace = vmTrace?.key === traceKey ? vmTrace.trace : builtinTrace;
  const steps = activeTrace?.steps || [];
  const totalSteps = Math.max(1, steps.length);

  const clampedStep = Math.max(0, Math.min(totalSteps - 1, stepIndex));
  useEffect(() => {
    if (stepIndex !== clampedStep) setStepIndex(clampedStep);
  }, [stepIndex, clampedStep]);

  const currentStep = steps[clampedStep] || { step: 1, line: 1, note: '', frames: [], structures: [], heap: [], stdout: '' };
  const prevStructures = clampedStep > 0 ? (steps[clampedStep - 1]?.structures || []) : [];
  const nextStep = clampedStep < totalSteps - 1 ? steps[clampedStep + 1] : null;
  const stepChanges = useMemo(() => summarizeStepChanges(currentStep), [currentStep]);

  const executableLines = useMemo(() => {
    const set = new Set();
    for (const s of steps) {
      if (Number.isInteger(s?.line) && s.line > 0) set.add(s.line);
    }
    return set;
  }, [steps]);

  const resolvedTab = useMemo(() => {
    if (language === 'lean4') return activeTab === 'memory' ? 'memory' : 'proof';
    if (activeTab === 'proof') return 'overview';
    return activeTab;
  }, [language, activeTab]);

  // Synchronize executing line & next line back to the IDE's Monaco editor when bound to the active VM file.
  useEffect(() => {
    if (!onDebugCursorChange) return;
    if (!open || effectiveMode !== 'file') {
      onDebugCursorChange({ activeLine: null, nextLine: null });
      return;
    }
    onDebugCursorChange({
      activeLine: currentStep?.line ?? null,
      nextLine: nextStep?.line ?? null,
    });
  }, [open, effectiveMode, currentStep?.line, nextStep?.line, onDebugCursorChange]);

  useEffect(() => () => {
    onDebugCursorChange?.({ activeLine: null, nextLine: null });
  }, [onDebugCursorChange]);

  useEffect(() => {
    if (!open || editingSandbox) return;
    activeLineRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [open, editingSandbox, clampedStep]);

  const stepNext = useCallback(() => {
    setPlaying(false);
    setStepIndex(prev => {
      const cur = Math.max(0, Math.min(totalSteps - 1, prev));
      if (cur >= totalSteps - 1) return cur;
      const next = cur + 1;
      setHitBreakpoint(Boolean(breakpoints?.has?.(steps[next]?.line)));
      return next;
    });
  }, [totalSteps, breakpoints, steps]);

  const stepPrev = useCallback(() => {
    setPlaying(false);
    setHitBreakpoint(false);
    setStepIndex(prev => Math.max(0, prev - 1));
  }, []);

  const handleContinueToBreakpoint = useCallback(() => {
    setPlaying(false);
    const res = continueToNextBreakpoint(steps, clampedStep, breakpoints);
    setStepIndex(res.index);
    setHitBreakpoint(res.hitBreakpoint);
  }, [steps, clampedStep, breakpoints]);

  const handleClickCodeLine = useCallback(lineNumber => {
    const targetIdx = findStepIndexForLine(steps, lineNumber, clampedStep);
    if (targetIdx < 0) return;
    setPlaying(false);
    setStepIndex(targetIdx);
    setHitBreakpoint(Boolean(breakpoints?.has?.(lineNumber)));
  }, [steps, clampedStep, breakpoints]);

  // Expose stepNext/stepPrev so Monaco F10 / Shift+F10 commands invoke the exact same handlers.
  useEffect(() => {
    if (!stepControlRef) return;
    stepControlRef.current = { stepNext, stepPrev };
    return () => {
      if (stepControlRef.current?.stepNext === stepNext) stepControlRef.current = null;
    };
  }, [stepControlRef, stepNext, stepPrev]);

  // Global F10 / Shift+F10 when the IDE visualizer panel is open (outside text inputs).
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = event => {
      if (event.key !== 'F10') return;
      const activeEl = document.activeElement;
      if (activeEl?.closest?.('.monaco-editor, input, textarea, select')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) stepPrev();
      else stepNext();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, stepNext, stepPrev]);

  // Auto-playback interval pausing cleanly at breakpoints.
  useEffect(() => {
    if (!open || !playing) return undefined;
    const timer = setInterval(() => {
      setStepIndex(prev => {
        const res = nextStepWithBreakpoints(steps, prev, breakpoints);
        if (res.hitBreakpoint) {
          setPlaying(false);
          setHitBreakpoint(true);
          return res.index;
        }
        if (res.finished) {
          setPlaying(false);
          setHitBreakpoint(false);
          return res.index;
        }
        setHitBreakpoint(false);
        return res.index;
      });
    }, speedMs);
    return () => clearInterval(timer);
  }, [open, playing, speedMs, steps, breakpoints]);

  const handleSandboxLanguageChange = nextLang => {
    const clean = normalizeVizLanguage(nextLang);
    const preset = defaultPresetForLanguage(clean);
    setPlaying(false);
    setHitBreakpoint(false);
    setVmTrace(null);
    setVmError('');
    setSandboxLang(clean);
    setSandboxPresetId(preset.id);
    setSandboxCode(preset.code);
    setSandboxBreakpoints(new Set());
    setStepIndex(0);
    setActiveTab(clean === 'lean4' ? 'proof' : 'overview');
  };

  const handleSandboxPresetChange = presetId => {
    const preset = presets.find(p => p.id === presetId);
    if (!preset) return;
    setPlaying(false);
    setHitBreakpoint(false);
    setVmTrace(null);
    setVmError('');
    setSandboxPresetId(preset.id);
    setSandboxCode(preset.code);
    setSandboxBreakpoints(new Set());
    setStepIndex(0);
  };

  const handleRunVm = async () => {
    if (!canExecute || !onExecuteCode || runningVm) return;
    setRunningVm(true);
    setVmError('');
    try {
      const req = buildVmTraceRequest(language, code, `ide-viz-${language}`);
      const res = await onExecuteCode(req);
      const merged = parseVmExecutionTrace(language, code, res);
      setVmTrace({ key: traceKey, trace: merged });
      if (merged.vmError) setVmError(merged.vmError);
      setStepIndex(Math.max(0, (merged.steps?.length || 1) - 1));
    } catch (err) {
      setVmError(err?.message || ui('VM 실행에 실패했습니다.'));
    } finally {
      setRunningVm(false);
    }
  };

  const codeLines = useMemo(() => code.replace(/\r\n?/g, '\n').split('\n'), [code]);

  if (!open) return null;

  return (
    <aside
      className="ide-viz-panel"
      data-testid="ide-viz-panel"
      data-viz-language={language}
      data-viz-source={effectiveMode}
      data-viz-step={clampedStep}
      data-viz-line={currentStep.line}
      aria-label={ui('한 줄 실행 · 자료구조/메모리 시각화 패널')}
    >
      {/* Panel Header */}
      <header className="ide-viz-header">
        <div className="ide-viz-header-title">
          <span className="cv-mark" aria-hidden="true"><Icon name="layers" size={13} /></span>
          <strong>{ui('한 줄 실행 · 시각화')}</strong>
          <span className={`cv-lang-badge is-${language}`}>{LANGUAGE_LABELS[language]}</span>
          {language === "rust" && <span className="cv-type-pill" title={ui('VM 실행 결과는 실제 출력이며, 소유권과 자료구조는 지원하는 문장을 분석한 추정값입니다.')}>{ui('메모리 추정')}</span>}
          {activeTrace?.sourceMode === 'vm' && <span className="cv-vm-pill">VM</span>}
        </div>
        <div className="ide-viz-header-actions">
          {canExecute && onExecuteCode && (
            <button
              type="button"
              className="cv-btn is-primary"
              disabled={runningVm}
              title={ui('캔버스 VM에서 실제 실행 및 추적')}
              onClick={handleRunVm}
            >
              <Icon name="play" size={11} />
              <span>{ui(runningVm ? 'VM 실행 중…' : 'VM 실행')}</span>
            </button>
          )}
          {canWrite && onPlaceCodeVizOnCanvas && (
            <button
              type="button"
              className="cv-btn"
              data-testid="ide-viz-place-canvas"
              title={ui('현재 코드와 단계를 캔버스 시각화 객체로 배치')}
              onClick={() => onPlaceCodeVizOnCanvas({
                language,
                code,
                step: clampedStep,
                title: effectiveMode === 'file' ? baseName(activePath) : `${LANGUAGE_LABELS[language]} Visualizer`,
                switchToCanvas: true,
              })}
            >
              <Icon name="grid" size={11} />
              <span>{ui('캔버스에 배치')}</span>
            </button>
          )}
          <button
            type="button"
            className="cv-step-btn"
            aria-label={ui('패널 닫기')}
            title={ui('패널 닫기')}
            onClick={onClose}
          >
            <Icon name="close" size={12} />
          </button>
        </div>
      </header>

      {/* Source Selector: Live IDE File vs Sandbox Presets */}
      <div className="ide-viz-source-bar">
        <div className="ide-viz-source-toggle" role="group" aria-label={ui('시각화 대상')}>
          <button
            type="button"
            className={effectiveMode === 'file' ? 'is-active' : ''}
            disabled={!hasSupportedFile}
            title={hasSupportedFile
              ? ui('현재 IDE에 열린 {name} 파일을 실시간 추적합니다.', { name: baseName(activePath) })
              : ui('Python(.py), C++(.cpp), Rust(.rs), Java(.java), Lean 4(.lean) 파일을 열면 자동 연동됩니다.')}
            onClick={() => {
              setSourceMode('file');
              setPlaying(false);
              setStepIndex(0);
            }}
          >
            {hasSupportedFile ? `${ui('열린 파일')} (${baseName(activePath)})` : ui('열린 파일')}
          </button>
          <button
            type="button"
            className={effectiveMode === 'sandbox' ? 'is-active' : ''}
            onClick={() => {
              setSourceMode('sandbox');
              setPlaying(false);
              setStepIndex(0);
            }}
          >
            {ui('연습 예제')}
          </button>
        </div>

        {effectiveMode === 'sandbox' && (
          <>
            <select
              id={`${fieldId}-lang`}
              name="ide-viz-language"
              className="cv-select"
              aria-label={ui('시각화 언어')}
              value={sandboxLang}
              onChange={e => handleSandboxLanguageChange(e.target.value)}
            >
              {VIZ_LANGUAGES.map(l => (
                <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>
              ))}
            </select>
            <select
              id={`${fieldId}-preset`}
              name="ide-viz-preset"
              className="cv-select is-preset"
              aria-label={ui('교육용 예제 선택')}
              value={sandboxPresetId}
              onChange={e => handleSandboxPresetChange(e.target.value)}
            >
              {presets.map(p => (
                <option key={p.id} value={p.id}>{ui(p.label)}</option>
              ))}
            </select>
            <button
              type="button"
              className={`cv-btn${editingSandbox ? ' is-active' : ''}`}
              onClick={() => setEditingSandbox(v => !v)}
            >
              <Icon name="code" size={11} />
              <span>{ui(editingSandbox ? '단계 보기' : '코드 편집')}</span>
            </button>
          </>
        )}
      </div>

      {/* Line-by-Line Stepper Controls */}
      <div className="ide-viz-step-bar">
        <div className="ide-viz-step-row">
          <button
            type="button"
            className="cv-step-btn"
            disabled={clampedStep <= 0}
            title={ui('처음으로')}
            aria-label={ui('처음으로')}
            onClick={() => { setPlaying(false); setHitBreakpoint(false); setStepIndex(0); }}
          >⏮</button>
          <button
            type="button"
            className="cv-step-btn"
            data-testid="ide-viz-step-prev"
            disabled={clampedStep <= 0}
            title={ui('이전 줄 (Shift+F10)')}
            aria-label={ui('이전 줄')}
            onClick={stepPrev}
          >◀</button>
          <button
            type="button"
            className="cv-step-primary"
            data-testid="ide-viz-step-next"
            disabled={clampedStep >= totalSteps - 1}
            title={ui('코드를 한 줄씩 실행합니다 (F10)')}
            onClick={stepNext}
          >
            <span>{ui('한 줄 실행')}</span>
            <kbd>F10</kbd>
          </button>
          <button
            type="button"
            className={`cv-step-btn is-play${playing ? ' is-active' : ''}`}
            disabled={totalSteps <= 1}
            title={ui(playing ? '일시정지' : '자동 한 줄 재생')}
            aria-label={ui(playing ? '일시정지' : '자동 한 줄 재생')}
            onClick={() => {
              setHitBreakpoint(false);
              if (!playing && clampedStep >= totalSteps - 1) setStepIndex(0);
              setPlaying(p => !p);
            }}
          >{playing ? '⏸' : '▶'}</button>
          {breakpoints.size > 0 && (
            <button
              type="button"
              className="cv-step-continue"
              data-testid="ide-viz-continue-bp"
              disabled={clampedStep >= totalSteps - 1}
              title={ui('다음 중단점까지 계속 실행')}
              onClick={handleContinueToBreakpoint}
            >
              {ui('중단점까지')}
            </button>
          )}
          <button
            type="button"
            className="cv-step-btn"
            disabled={clampedStep >= totalSteps - 1}
            title={ui('끝까지 실행')}
            aria-label={ui('끝까지 실행')}
            onClick={() => { setPlaying(false); setHitBreakpoint(false); setStepIndex(totalSteps - 1); }}
          >⏭</button>
          <select
            id={`${fieldId}-speed`}
            name="ide-viz-speed"
            className="cv-select is-speed"
            aria-label={ui('재생 속도')}
            value={speedMs}
            onChange={e => setSpeedMs(Number(e.target.value))}
          >
            {SPEED_OPTIONS.map(opt => <option key={opt.ms} value={opt.ms}>{opt.label}</option>)}
          </select>
        </div>

        <div className="ide-viz-status-row">
          <input
            id={`${fieldId}-scrubber`}
            name="ide-viz-step-range"
            type="range"
            min={0}
            max={Math.max(0, totalSteps - 1)}
            value={clampedStep}
            aria-label={ui('실행 단계 슬라이더')}
            onChange={e => { setPlaying(false); setHitBreakpoint(false); setStepIndex(Number(e.target.value)); }}
          />
          <span className="cv-step-counter">
            {ui('단계 {cur}/{total}', { cur: clampedStep + 1, total: totalSteps })} · L{currentStep.line}
            {nextStep ? ` → L${nextStep.line}` : ''}
          </span>
          {hitBreakpoint && (
            <span className="cv-bp-hit-pill" role="status">
              ● {ui('중단점 L{line}', { line: currentStep.line })}
            </span>
          )}
          {stepChanges.total > 0 && (
            <span className="cv-diff-summary-pill">
              {ui('변경 {count}', { count: stepChanges.total })}
            </span>
          )}
        </div>
      </div>

      {vmError && (
        <div className="cv-error-banner" role="alert">
          <span>{vmError}</span>
          <button type="button" onClick={() => setVmError('')} aria-label={ui('닫기')}>×</button>
        </div>
      )}

      {/* Code Viewer / Live File Sync Banner */}
      {effectiveMode === 'file' ? (
        <div className={`ide-viz-code-section${showFileCodePreview ? '' : ' is-collapsed'}`}>
          <div className="cv-pane-head">
            <button
              type="button"
              className="ide-viz-pane-toggle"
              aria-expanded={showFileCodePreview}
              onClick={() => setShowFileCodePreview(v => !v)}
            >
              <Icon name="chevron" size={11} className={`ide-tree-chevron${showFileCodePreview ? ' is-open' : ''}`} />
              <span>{ui('에디터 줄 동기화')} · L{currentStep.line}</span>
            </button>
            {currentStep.note && <code className="cv-step-note" title={currentStep.note}>{currentStep.note}</code>}
          </div>
          {showFileCodePreview && (
            <div className="cv-code-lines">
              {codeLines.slice(0, 200).map((lineText, idx) => {
                const ln = idx + 1;
                const active = ln === currentStep.line;
                const isNext = !active && nextStep?.line === ln;
                const hasBp = breakpoints.has(ln);
                const reachable = executableLines.has(ln);
                return (
                  <div
                    key={ln}
                    ref={active ? activeLineRef : null}
                    className={`cv-code-line${active ? ' is-active' : ''}${isNext ? ' is-next' : ''}${hasBp ? ' has-bp' : ''}${reachable ? ' is-clickable' : ''}`}
                    data-line={ln}
                  >
                    <button
                      type="button"
                      className={`cv-bp-btn${hasBp ? ' is-set' : ''}`}
                      aria-label={ui('{line}번 줄 중단점 토글', { line: ln })}
                      aria-pressed={hasBp}
                      onClick={() => toggleBreakpoint(ln)}
                    >
                      {hasBp ? '●' : ''}
                    </button>
                    <span className="cv-code-marker">{active ? '▶' : isNext ? '⇢' : ''}</span>
                    <span className="cv-code-ln">{ln}</span>
                    <span
                      className="cv-code-txt"
                      onClick={reachable ? () => handleClickCodeLine(ln) : undefined}
                    >
                      {lineText || ' '}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="ide-viz-code-section">
          <div className="cv-pane-head">
            <span>{ui('소스 코드')}</span>
            {currentStep.note ? (
              <code className="cv-step-note" title={currentStep.note}>{currentStep.note}</code>
            ) : (
              <span className="cv-gutter-hint">{ui('여백 클릭: 중단점')}</span>
            )}
          </div>
          {editingSandbox ? (
            <textarea
              id={`${fieldId}-sandbox-code`}
              name="ide-viz-sandbox-code"
              className="ide-monaco-fallback"
              aria-label={ui('코드 편집')}
              value={sandboxCode}
              onChange={e => {
                setVmTrace(null);
                setSandboxCode(e.target.value);
              }}
            />
          ) : (
            <div className="cv-code-lines">
              {codeLines.slice(0, 200).map((lineText, idx) => {
                const ln = idx + 1;
                const active = ln === currentStep.line;
                const isNext = !active && nextStep?.line === ln;
                const hasBp = breakpoints.has(ln);
                const reachable = executableLines.has(ln);
                return (
                  <div
                    key={ln}
                    ref={active ? activeLineRef : null}
                    className={`cv-code-line${active ? ' is-active' : ''}${isNext ? ' is-next' : ''}${hasBp ? ' has-bp' : ''}${reachable ? ' is-clickable' : ''}`}
                    data-line={ln}
                  >
                    <button
                      type="button"
                      className={`cv-bp-btn${hasBp ? ' is-set' : ''}`}
                      aria-label={ui('{line}번 줄 중단점 토글', { line: ln })}
                      aria-pressed={hasBp}
                      onClick={() => toggleBreakpoint(ln)}
                    >
                      {hasBp ? '●' : ''}
                    </button>
                    <span className="cv-code-marker">{active ? '▶' : isNext ? '⇢' : ''}</span>
                    <span className="cv-code-ln">{ln}</span>
                    <span
                      className="cv-code-txt"
                      onClick={reachable ? () => handleClickCodeLine(ln) : undefined}
                      title={reachable ? ui('클릭하여 {line}번 줄 실행 상태로 이동', { line: ln }) : undefined}
                    >
                      {lineText || ' '}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Visualization Tabs */}
      <div className="cv-viz-tabs" role="tablist" aria-label={ui('시각화 보기')}>
        {language === 'lean4' ? (
          <>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'proof'}
              className={`cv-viz-tab${resolvedTab === 'proof' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('proof')}
            >
              {ui('증명·목표 트리')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'memory'}
              className={`cv-viz-tab${resolvedTab === 'memory' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('memory')}
            >
              {ui('컨텍스트 변수')}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'overview'}
              className={`cv-viz-tab${resolvedTab === 'overview' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              {ui('전체 보기')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'structures'}
              className={`cv-viz-tab${resolvedTab === 'structures' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('structures')}
            >
              {ui('자료구조 ({count})', { count: currentStep.structures?.length || 0 })}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={resolvedTab === 'memory'}
              className={`cv-viz-tab${resolvedTab === 'memory' ? ' is-active' : ''}`}
              onClick={() => setActiveTab('memory')}
            >
              {ui('변수·메모리')}
            </button>
          </>
        )}
      </div>

      {/* Scrollable Data Structures, Variables/Memory, Proof Tree & stdout */}
      <div className="ide-viz-body">
        {currentStep.stdout && (
          <div className="cv-stdout-box">
            <div className="cv-stdout-head">{ui('표준 출력 (stdout)')}</div>
            <pre>{currentStep.stdout}</pre>
          </div>
        )}
        {language === 'lean4' ? (
          resolvedTab === 'memory' ? (
            <MemoryStateView language="lean4" frames={currentStep.frames} heap={currentStep.heap} />
          ) : (
            <ProofStateView proof={currentStep.proof} />
          )
        ) : resolvedTab === 'structures' ? (
          <DataStructureView structures={currentStep.structures} prevStructures={prevStructures} stepKey={clampedStep} />
        ) : resolvedTab === 'memory' ? (
          <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
        ) : (
          <div className="cv-overview-stack">
            <DataStructureView structures={currentStep.structures} prevStructures={prevStructures} stepKey={clampedStep} />
            <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
          </div>
        )}
      </div>
    </aside>
  );
}
