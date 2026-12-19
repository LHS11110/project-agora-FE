import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import CanvasCodeEditor from '../CanvasCodeEditor.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import DataStructureView from './DataStructureView.jsx';
import MemoryStateView from './MemoryStateView.jsx';
import ProofStateView from './ProofStateView.jsx';
import {
  buildVmTraceRequest,
  continueToNextBreakpoint,
  findStepIndexForLine,
  nextStepWithBreakpoints,
  parseVmExecutionTrace,
  summarizeStepChanges,
  traceCode,
} from './codeVizEngine.js';
import {
  CODE_VIZ_PRESETS,
  VIZ_LANGUAGES,
  buildCodeVizPatch,
  defaultPresetForLanguage,
  normalizeVizLanguage,
  readCodeVizData,
} from './codeVizModel.js';
import './code-viz.css';

const stop = event => event.stopPropagation();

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
 * Educational Code, Memory, Standard-Library Data Structure, and Lean 4 Proof Visualizer.
 * Renders crisp static HTML + SVG while idle so WebGPU presents it with 0 DOM,
 * and activates interactive line-by-line stepping, breakpoints, Monaco editing, and real VM tracing on single selection.
 */
export default function CanvasCodeVizObject({
  id,
  item,
  store,
  connectedCode = null,
  selected = false,
  readOnly = false,
  canExecute = false,
  onChange,
}) {
  useUiLocale();
  const fieldId = useId();
  const activeLineRef = useRef(null);

  const vizData = useMemo(() => readCodeVizData(item), [item]);
  const language = normalizeVizLanguage(connectedCode?.language || vizData.language || 'python');
  const code = connectedCode ? String(connectedCode.code || '') : String(vizData.code || defaultPresetForLanguage(language).code);
  const presets = CODE_VIZ_PRESETS[language] || CODE_VIZ_PRESETS.python;

  const [editingCode, setEditingCode] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(850);
  const [breakpoints, setBreakpoints] = useState(() => new Set());
  const [hitBreakpoint, setHitBreakpoint] = useState(false);
  const [vmTrace, setVmTrace] = useState(null); // { key, trace }
  const [runningVm, setRunningVm] = useState(false);
  const [vmError, setVmError] = useState('');

  // Reset code edit mode and playback when deselected so idle objects stay 100% static for WebGPU capture.
  useEffect(() => {
    if (!selected) {
      setEditingCode(false);
      setPlaying(false);
      setHitBreakpoint(false);
    }
  }, [selected]);

  const traceKey = `${language}:${code}`;
  useEffect(() => {
    setBreakpoints(new Set());
    setHitBreakpoint(false);
  }, [traceKey]);

  const builtinTrace = useMemo(() => traceCode(language, code), [language, code]);
  const activeTrace = vmTrace?.key === traceKey ? vmTrace.trace : builtinTrace;
  const steps = activeTrace?.steps || [];
  const totalSteps = Math.max(1, steps.length);

  const executableLines = useMemo(() => {
    const set = new Set();
    for (const s of steps) {
      if (Number.isInteger(s?.line) && s.line > 0) set.add(s.line);
    }
    return set;
  }, [steps]);

  const persistedStep = Number.isInteger(vizData.step) ? vizData.step : 0;
  const [localStep, setLocalStep] = useState(persistedStep);
  useEffect(() => { setLocalStep(persistedStep); }, [persistedStep]);

  const stepIndex = Math.max(0, Math.min(totalSteps - 1, localStep));
  const currentStep = steps[stepIndex] || { step: 1, line: 1, note: '', frames: [], structures: [], heap: [], stdout: '' };
  const prevStructures = stepIndex > 0 ? (steps[stepIndex - 1]?.structures || []) : [];
  const nextStep = stepIndex < totalSteps - 1 ? steps[stepIndex + 1] : null;
  const stepChanges = useMemo(() => summarizeStepChanges(currentStep), [currentStep]);

  // Smoothly keep the active line visible during single-line stepping.
  useEffect(() => {
    if (!selected || editingCode) return;
    activeLineRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected, editingCode, stepIndex]);

  const activeTab = useMemo(() => {
    const raw = vizData.tab || (language === 'lean4' ? 'proof' : 'overview');
    if (language === 'lean4') return raw === 'memory' ? 'memory' : 'proof';
    if (raw === 'proof') return 'overview';
    return raw;
  }, [vizData.tab, language]);

  const patchItem = useCallback(patch => {
    if (readOnly || !onChange) return;
    onChange(id, buildCodeVizPatch(item, patch));
  }, [id, item, onChange, readOnly]);

  const commitStep = useCallback((nextIdx, { pausedAtBp = false } = {}) => {
    const clamped = Math.max(0, Math.min(totalSteps - 1, nextIdx));
    setLocalStep(clamped);
    setHitBreakpoint(pausedAtBp);
    patchItem({ vizStep: clamped });
  }, [totalSteps, patchItem]);

  const stepNext = useCallback(() => {
    setPlaying(false);
    if (stepIndex >= totalSteps - 1) return;
    const nextIdx = stepIndex + 1;
    const bp = breakpoints.has(steps[nextIdx]?.line);
    commitStep(nextIdx, { pausedAtBp: bp });
  }, [stepIndex, totalSteps, breakpoints, steps, commitStep]);

  const stepPrev = useCallback(() => {
    setPlaying(false);
    if (stepIndex <= 0) return;
    commitStep(stepIndex - 1, { pausedAtBp: false });
  }, [stepIndex, commitStep]);

  const handleContinueToBreakpoint = useCallback(() => {
    setPlaying(false);
    const res = continueToNextBreakpoint(steps, stepIndex, breakpoints);
    commitStep(res.index, { pausedAtBp: res.hitBreakpoint });
  }, [steps, stepIndex, breakpoints, commitStep]);

  const toggleBreakpoint = useCallback(lineNumber => {
    setBreakpoints(prev => {
      const next = new Set(prev);
      if (next.has(lineNumber)) next.delete(lineNumber);
      else next.add(lineNumber);
      return next;
    });
    setHitBreakpoint(false);
  }, []);

  const handleClickCodeLine = useCallback(lineNumber => {
    if (!selected) return;
    const targetIdx = findStepIndexForLine(steps, lineNumber, stepIndex);
    if (targetIdx < 0) return;
    setPlaying(false);
    commitStep(targetIdx, { pausedAtBp: breakpoints.has(lineNumber) });
  }, [selected, steps, stepIndex, breakpoints, commitStep]);

  // F10 / Shift+F10 line-by-line keyboard stepping while selected (and not typing in an input/editor).
  useEffect(() => {
    if (!selected || editingCode) return undefined;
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
  }, [selected, editingCode, stepNext, stepPrev]);

  useEffect(() => {
    if (!selected || !playing) return undefined;
    const timer = setInterval(() => {
      setLocalStep(prev => {
        const res = nextStepWithBreakpoints(steps, prev, breakpoints);
        if (res.hitBreakpoint) {
          setPlaying(false);
          setHitBreakpoint(true);
          patchItem({ vizStep: res.index });
          return res.index;
        }
        if (res.finished) {
          setPlaying(false);
          setHitBreakpoint(false);
          patchItem({ vizStep: res.index });
          return res.index;
        }
        setHitBreakpoint(false);
        return res.index;
      });
    }, speedMs);
    return () => clearInterval(timer);
  }, [selected, playing, speedMs, steps, breakpoints, patchItem]);

  const handleLanguageChange = nextLang => {
    const clean = normalizeVizLanguage(nextLang);
    const preset = defaultPresetForLanguage(clean);
    setPlaying(false);
    setHitBreakpoint(false);
    setVmTrace(null);
    setVmError('');
    setLocalStep(0);
    patchItem({
      vizLanguage: clean,
      vizPreset: preset.id,
      vizCode: preset.code,
      vizTab: clean === 'lean4' ? 'proof' : 'overview',
      vizStep: 0,
    });
  };

  const handlePresetChange = presetId => {
    const preset = presets.find(p => p.id === presetId);
    if (!preset) return;
    setPlaying(false);
    setHitBreakpoint(false);
    setVmTrace(null);
    setVmError('');
    setLocalStep(0);
    patchItem({ vizPreset: preset.id, vizCode: preset.code, vizStep: 0 });
  };

  const handleRunVm = async () => {
    if (!canExecute || !store?.executeTrace || runningVm) return;
    setRunningVm(true);
    setVmError('');
    try {
      const req = buildVmTraceRequest(language, code, id);
      const res = await store.executeTrace(req);
      const merged = parseVmExecutionTrace(language, code, res);
      setVmTrace({ key: traceKey, trace: merged });
      if (merged.vmError) setVmError(merged.vmError);
      const endStep = Math.max(0, (merged.steps?.length || 1) - 1);
      setLocalStep(endStep);
      patchItem({ vizStep: endStep });
    } catch (err) {
      setVmError(err?.message || ui('VM 실행에 실패했습니다.'));
    } finally {
      setRunningVm(false);
    }
  };

  const codeLines = useMemo(() => code.replace(/\r\n?/g, '\n').split('\n'), [code]);

  return (
    <section
      className={`canvas-code-viz-object${selected ? ' is-selected' : ''}`}
      data-viz-language={language}
      data-viz-mode={activeTrace?.sourceMode || 'builtin'}
      data-viz-step={stepIndex}
      data-viz-line={currentStep.line}
    >
      {/* Top Header */}
      <header className="cv-header">
        <div className="cv-title-group">
          <span className="cv-mark" aria-hidden="true"><Icon name="layers" size={14} /></span>
          <strong className="cv-title">{vizData.title || ui('코드·메모리·증명 시각화')}</strong>
          <span className={`cv-lang-badge is-${language}`}>{LANGUAGE_LABELS[language]}</span>
          {language === "rust" && <span className="cv-type-pill" title={ui('VM 실행 결과는 실제 출력이며, 소유권과 자료구조는 지원하는 문장을 분석한 추정값입니다.')}>{ui('메모리 추정')}</span>}
          {connectedCode && (
            <span className="cv-linked-pill" title={ui('연결된 코드 객체의 소스를 실시간으로 시각화합니다.')}>
              {ui('연결됨')}: {connectedCode.filename}
            </span>
          )}
          {activeTrace?.sourceMode === 'vm' && (
            <span className="cv-vm-pill">VM</span>
          )}
        </div>

        <div className="cv-header-actions" data-object-action="code-viz" onPointerDown={stop}>
          {selected && !connectedCode && !readOnly && (
            <>
              <select
                id={`${fieldId}-lang`}
                name="viz-language"
                className="cv-select"
                aria-label={ui('시각화 언어')}
                value={language}
                onChange={e => handleLanguageChange(e.target.value)}
              >
                {VIZ_LANGUAGES.map(l => (
                  <option key={l} value={l}>{LANGUAGE_LABELS[l]}</option>
                ))}
              </select>
              <select
                id={`${fieldId}-preset`}
                name="viz-preset"
                className="cv-select is-preset"
                aria-label={ui('교육용 예제 선택')}
                value={vizData.preset || presets[0]?.id || ''}
                onChange={e => handlePresetChange(e.target.value)}
              >
                {presets.map(p => (
                  <option key={p.id} value={p.id}>{ui(p.label)}</option>
                ))}
              </select>
              <button
                type="button"
                className={`cv-btn${editingCode ? ' is-active' : ''}`}
                onClick={() => setEditingCode(v => !v)}
              >
                <Icon name="code" size={11} />
                <span>{ui(editingCode ? '단계 보기' : '코드 편집')}</span>
              </button>
            </>
          )}
          {selected && store?.openIdeService && (
            <button
              type="button"
              className="cv-btn"
              data-testid="cv-open-ide-panel"
              title={ui('IDE 우측 한 줄 실행·시각화 패널에서 열기')}
              onClick={() => store.openIdeService('', {
                ideTab: 'explorer',
                vizOpen: true,
                vizLanguage: language,
                vizCode: code,
                vizStep: stepIndex,
              })}
            >
              <Icon name="dockRight" size={11} />
              <span>{ui('IDE 패널')}</span>
            </button>
          )}
          {selected && canExecute && store?.executeTrace && (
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
        </div>
      </header>

      {/* Interactive Line-by-Line Debugger Toolbar */}
      <div className="cv-stepper-bar" data-object-action="code-viz" onPointerDown={stop}>
        <div className="cv-stepper-btns">
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex <= 0}
            title={ui('처음으로')}
            aria-label={ui('처음으로')}
            onClick={() => { setPlaying(false); commitStep(0); }}
          >⏮</button>
          <button
            type="button"
            className="cv-step-btn"
            data-testid="cv-step-prev"
            disabled={!selected || stepIndex <= 0}
            title={ui('이전 줄 (Shift+F10)')}
            aria-label={ui('이전 줄')}
            onClick={stepPrev}
          >◀</button>
          <button
            type="button"
            className="cv-step-primary"
            data-testid="cv-step-next"
            disabled={!selected || stepIndex >= totalSteps - 1}
            title={ui('코드를 한 줄씩 실행합니다 (F10)')}
            onClick={stepNext}
          >
            <span>{ui('한 줄 실행')}</span>
            <kbd>F10</kbd>
          </button>
          <button
            type="button"
            className={`cv-step-btn is-play${playing ? ' is-active' : ''}`}
            disabled={!selected || totalSteps <= 1}
            title={ui(playing ? '일시정지' : '자동 한 줄 재생')}
            aria-label={ui(playing ? '일시정지' : '자동 한 줄 재생')}
            onClick={() => {
              setHitBreakpoint(false);
              if (!playing && stepIndex >= totalSteps - 1) setLocalStep(0);
              setPlaying(p => !p);
            }}
          >{playing ? '⏸' : '▶'}</button>
          {selected && breakpoints.size > 0 && (
            <button
              type="button"
              className="cv-step-continue"
              data-testid="cv-continue-bp"
              disabled={stepIndex >= totalSteps - 1}
              title={ui('다음 중단점까지 계속 실행')}
              onClick={handleContinueToBreakpoint}
            >
              {ui('중단점까지')}
            </button>
          )}
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex >= totalSteps - 1}
            title={ui('끝까지 실행')}
            aria-label={ui('끝까지 실행')}
            onClick={() => { setPlaying(false); commitStep(totalSteps - 1); }}
          >⏭</button>
        </div>

        <div className="cv-step-scrubber">
          {selected ? (
            <input
              id={`${fieldId}-scrubber`}
              name="viz-step-range"
              type="range"
              min={0}
              max={Math.max(0, totalSteps - 1)}
              value={stepIndex}
              aria-label={ui('실행 단계 슬라이더')}
              onChange={e => { setPlaying(false); commitStep(Number(e.target.value)); }}
            />
          ) : (
            <div className="cv-static-track">
              <div className="cv-static-fill" style={{ width: `${totalSteps > 1 ? (stepIndex / (totalSteps - 1)) * 100 : 100}%` }} />
            </div>
          )}
          <span className="cv-step-counter">
            {ui('단계 {cur}/{total}', { cur: stepIndex + 1, total: totalSteps })} · L{currentStep.line}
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

        {selected && (
          <select
            id={`${fieldId}-speed`}
            name="viz-speed"
            className="cv-select is-speed"
            aria-label={ui('재생 속도')}
            value={speedMs}
            onChange={e => setSpeedMs(Number(e.target.value))}
          >
            {SPEED_OPTIONS.map(opt => <option key={opt.ms} value={opt.ms}>{opt.label}</option>)}
          </select>
        )}
      </div>

      {vmError && (
        <div className="cv-error-banner" role="alert">
          <span>{vmError}</span>
          {selected && <button type="button" onClick={() => setVmError('')} aria-label={ui('닫기')}>×</button>}
        </div>
      )}

      {/* Main Split Workspace */}
      <div
        className="cv-body"
        data-object-action="code-viz"
        onPointerDown={event => {
          if (selected || event.target.closest('button,input,select,textarea')) stop(event);
        }}
        onKeyDown={event => { if (selected) stop(event); }}
        onDoubleClick={stop}
        onWheel={event => { if (selected) stop(event); }}
      >
        {/* Left: Code Viewer with Active Line Highlight, Next Line Cue, & Breakpoints OR Monaco Code Editor */}
        <aside className="cv-code-pane" aria-label={ui('실행 코드')}>
          <div className="cv-pane-head">
            <span>{connectedCode ? connectedCode.filename : ui('소스 코드')}</span>
            {currentStep.note ? (
              <code className="cv-step-note" title={currentStep.note}>{currentStep.note}</code>
            ) : selected ? (
              <span className="cv-gutter-hint">{ui('여백 클릭: 중단점')}</span>
            ) : null}
          </div>

          {selected && editingCode && !connectedCode && !readOnly ? (
            <div className="cv-monaco-slot">
              <CanvasCodeEditor
                key={`${id}-${language}`}
                value={code}
                language={language}
                onChange={nextCode => {
                  setVmTrace(null);
                  patchItem({ vizCode: nextCode });
                }}
              />
            </div>
          ) : (
            <div className="cv-code-lines">
              {codeLines.slice(0, selected ? 200 : 32).map((lineText, idx) => {
                const ln = idx + 1;
                const active = ln === currentStep.line;
                const isNext = !active && nextStep?.line === ln;
                const hasBp = breakpoints.has(ln);
                const reachable = executableLines.has(ln);
                return (
                  <div
                    key={ln}
                    ref={active ? activeLineRef : null}
                    className={`cv-code-line${active ? ' is-active' : ''}${isNext ? ' is-next' : ''}${hasBp ? ' has-bp' : ''}${selected && reachable ? ' is-clickable' : ''}`}
                    data-line={ln}
                  >
                    {selected ? (
                      <button
                        type="button"
                        className={`cv-bp-btn${hasBp ? ' is-set' : ''}`}
                        aria-label={ui('{line}번 줄 중단점 토글', { line: ln })}
                        aria-pressed={hasBp}
                        title={ui(hasBp ? '중단점 해제' : '중단점 설정')}
                        onClick={e => { e.stopPropagation(); toggleBreakpoint(ln); }}
                      >
                        {hasBp ? '●' : ''}
                      </button>
                    ) : (
                      <span className="cv-bp-static">{hasBp ? '●' : ''}</span>
                    )}
                    <span className="cv-code-marker">{active ? '▶' : isNext ? '⇢' : ''}</span>
                    <span className="cv-code-ln">{ln}</span>
                    <span
                      className="cv-code-txt"
                      onClick={selected && reachable ? () => handleClickCodeLine(ln) : undefined}
                      title={selected && reachable ? ui('클릭하여 {line}번 줄 실행 상태로 이동', { line: ln }) : undefined}
                    >
                      {lineText || ' '}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {currentStep.stdout && (
            <div className="cv-stdout-box">
              <div className="cv-stdout-head">{ui('표준 출력 (stdout)')}</div>
              <pre>{currentStep.stdout}</pre>
            </div>
          )}
        </aside>

        {/* Right: Data Structures / Memory & Variables / Lean 4 Proof Views */}
        <div className="cv-visual-pane">
          <div className="cv-viz-tabs" role="tablist" aria-label={ui('시각화 보기')}>
            {language === 'lean4' ? (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'proof'}
                  className={`cv-viz-tab${activeTab === 'proof' ? ' is-active' : ''}`}
                  onClick={() => patchItem({ vizTab: 'proof' })}
                >
                  {ui('증명·목표 트리')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'memory'}
                  className={`cv-viz-tab${activeTab === 'memory' ? ' is-active' : ''}`}
                  onClick={() => patchItem({ vizTab: 'memory' })}
                >
                  {ui('컨텍스트 변수')}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'overview'}
                  className={`cv-viz-tab${activeTab === 'overview' ? ' is-active' : ''}`}
                  onClick={() => patchItem({ vizTab: 'overview' })}
                >
                  {ui('전체 보기')}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'structures'}
                  className={`cv-viz-tab${activeTab === 'structures' ? ' is-active' : ''}`}
                  onClick={() => patchItem({ vizTab: 'structures' })}
                >
                  {ui('자료구조 ({count})', { count: currentStep.structures?.length || 0 })}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'memory'}
                  className={`cv-viz-tab${activeTab === 'memory' ? ' is-active' : ''}`}
                  onClick={() => patchItem({ vizTab: 'memory' })}
                >
                  {ui('변수·메모리')}
                </button>
              </>
            )}
          </div>

          <div className="cv-visual-scroll">
            {language === 'lean4' ? (
              activeTab === 'memory' ? (
                <MemoryStateView language="lean4" frames={currentStep.frames} heap={currentStep.heap} />
              ) : (
                <ProofStateView proof={currentStep.proof} />
              )
            ) : activeTab === 'structures' ? (
              <DataStructureView structures={currentStep.structures} prevStructures={prevStructures} stepKey={stepIndex} />
            ) : activeTab === 'memory' ? (
              <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
            ) : (
              <div className="cv-overview-stack">
                <DataStructureView structures={currentStep.structures} prevStructures={prevStructures} stepKey={stepIndex} />
                <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
