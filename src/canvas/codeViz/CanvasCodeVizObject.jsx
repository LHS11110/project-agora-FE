import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import Icon from '../../components/Icon.jsx';
import CanvasCodeEditor from '../CanvasCodeEditor.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import DataStructureView from './DataStructureView.jsx';
import MemoryStateView from './MemoryStateView.jsx';
import ProofStateView from './ProofStateView.jsx';
import { buildVmTraceRequest, parseVmExecutionTrace, traceCode } from './codeVizEngine.js';
import {
  CODE_VIZ_PRESETS,
  VIZ_LANGUAGES,
  defaultPresetForLanguage,
  normalizeVizLanguage,
} from './codeVizModel.js';
import './code-viz.css';

const stop = event => event.stopPropagation();

const LANGUAGE_LABELS = {
  python: 'Python',
  cpp: 'C++',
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
 * and activates interactive stepping, Monaco editing, and real VM tracing on single selection.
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

  const language = normalizeVizLanguage(connectedCode?.language || item?.vizLanguage || 'python');
  const code = connectedCode ? String(connectedCode.code || '') : String(item?.vizCode || defaultPresetForLanguage(language).code);
  const presets = CODE_VIZ_PRESETS[language] || CODE_VIZ_PRESETS.python;

  const [editingCode, setEditingCode] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState(850);
  const [vmTrace, setVmTrace] = useState(null); // { key, trace }
  const [runningVm, setRunningVm] = useState(false);
  const [vmError, setVmError] = useState('');

  // Reset code edit mode and playback when deselected so idle objects stay 100% static for WebGPU capture.
  useEffect(() => {
    if (!selected) {
      setEditingCode(false);
      setPlaying(false);
    }
  }, [selected]);

  const traceKey = `${language}:${code}`;
  const builtinTrace = useMemo(() => traceCode(language, code), [language, code]);
  const activeTrace = vmTrace?.key === traceKey ? vmTrace.trace : builtinTrace;
  const steps = activeTrace?.steps || [];
  const totalSteps = Math.max(1, steps.length);

  const persistedStep = Number.isInteger(item?.vizStep) ? item.vizStep : 0;
  const [localStep, setLocalStep] = useState(persistedStep);
  useEffect(() => { setLocalStep(persistedStep); }, [persistedStep]);

  const stepIndex = Math.max(0, Math.min(totalSteps - 1, localStep));
  const currentStep = steps[stepIndex] || { step: 1, line: 1, note: '', frames: [], structures: [], heap: [], stdout: '' };

  const activeTab = useMemo(() => {
    const raw = item?.vizTab || (language === 'lean4' ? 'proof' : 'overview');
    if (language === 'lean4') return raw === 'memory' ? 'memory' : 'proof';
    if (raw === 'proof') return 'overview';
    return raw;
  }, [item?.vizTab, language]);

  const patchItem = useCallback(patch => {
    if (readOnly || !onChange) return;
    onChange(id, patch);
  }, [id, onChange, readOnly]);

  const commitStep = useCallback(nextIdx => {
    const clamped = Math.max(0, Math.min(totalSteps - 1, nextIdx));
    setLocalStep(clamped);
    patchItem({ vizStep: clamped });
  }, [totalSteps, patchItem]);

  useEffect(() => {
    if (!selected || !playing) return undefined;
    const timer = setInterval(() => {
      setLocalStep(prev => {
        if (prev >= totalSteps - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, speedMs);
    return () => clearInterval(timer);
  }, [selected, playing, speedMs, totalSteps]);

  const handleLanguageChange = nextLang => {
    const clean = normalizeVizLanguage(nextLang);
    const preset = defaultPresetForLanguage(clean);
    setPlaying(false);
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
    >
      {/* Top Header */}
      <header className="cv-header">
        <div className="cv-title-group">
          <span className="cv-mark" aria-hidden="true"><Icon name="layers" size={14} /></span>
          <strong className="cv-title">{item?.vizTitle || ui('코드·메모리·증명 시각화')}</strong>
          <span className={`cv-lang-badge is-${language}`}>{LANGUAGE_LABELS[language]}</span>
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
                value={item?.vizPreset || presets[0]?.id || ''}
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

      {/* Stepper Playback Toolbar */}
      <div className="cv-stepper-bar" data-object-action="code-viz" onPointerDown={stop}>
        <div className="cv-stepper-btns">
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex <= 0}
            title={ui('처음 단계')}
            aria-label={ui('처음 단계')}
            onClick={() => { setPlaying(false); commitStep(0); }}
          >⏮</button>
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex <= 0}
            title={ui('이전 단계')}
            aria-label={ui('이전 단계')}
            onClick={() => { setPlaying(false); commitStep(stepIndex - 1); }}
          >◀</button>
          <button
            type="button"
            className={`cv-step-btn is-play${playing ? ' is-active' : ''}`}
            disabled={!selected || totalSteps <= 1}
            title={ui(playing ? '일시정지' : '단계 자동 재생')}
            aria-label={ui(playing ? '일시정지' : '단계 자동 재생')}
            onClick={() => {
              if (!playing && stepIndex >= totalSteps - 1) setLocalStep(0);
              setPlaying(p => !p);
            }}
          >{playing ? '⏸' : '▶'}</button>
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex >= totalSteps - 1}
            title={ui('다음 단계')}
            aria-label={ui('다음 단계')}
            onClick={() => { setPlaying(false); commitStep(stepIndex + 1); }}
          >▶</button>
          <button
            type="button"
            className="cv-step-btn"
            disabled={!selected || stepIndex >= totalSteps - 1}
            title={ui('마지막 단계')}
            aria-label={ui('마지막 단계')}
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
          </span>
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
        {/* Left: Code Viewer with Active Line Highlight OR Monaco Code Editor */}
        <aside className="cv-code-pane" aria-label={ui('실행 코드')}>
          <div className="cv-pane-head">
            <span>{connectedCode ? connectedCode.filename : ui('소스 코드')}</span>
            {currentStep.note && <code className="cv-step-note" title={currentStep.note}>{currentStep.note}</code>}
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
                return (
                  <div key={ln} className={`cv-code-line${active ? ' is-active' : ''}`}>
                    <span className="cv-code-marker">{active ? '▶' : ''}</span>
                    <span className="cv-code-ln">{ln}</span>
                    <span className="cv-code-txt">{lineText || ' '}</span>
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
              <DataStructureView structures={currentStep.structures} />
            ) : activeTab === 'memory' ? (
              <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
            ) : (
              <div className="cv-overview-stack">
                <DataStructureView structures={currentStep.structures} />
                <MemoryStateView language={language} frames={currentStep.frames} heap={currentStep.heap} />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
