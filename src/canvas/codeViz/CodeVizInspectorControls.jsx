import { useId } from 'react';
import Icon from '../../components/Icon.jsx';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  CODE_VIZ_PRESETS,
  MAX_VIZ_TITLE,
  VIZ_LANGUAGES,
  buildCodeVizPatch,
  defaultPresetForLanguage,
  normalizeVizLanguage,
  readCodeVizData,
} from './codeVizModel.js';

const LANG_LABEL = {
  python: 'Python',
  cpp: 'C++',
  rust: 'Rust',
  java: 'Java',
  lean4: 'Lean 4',
};

export default function CodeVizInspectorControls({ item, onChange, onOpenInIde }) {
  useUiLocale();
  const fieldId = useId();
  const vizData = readCodeVizData(item);
  const lang = vizData.language;
  const presets = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;
  const code = vizData.code;
  const step = vizData.step;
  const emitPatch = patch => onChange?.(buildCodeVizPatch(item, patch));

  return (
    <section className="inspector-section">
      <strong className="inspector-label">{ui('코드·메모리·증명 시각화')}</strong>
      <label className="inspector-field-stack">
        <span>{ui('시각화 제목')}</span>
        <input
          id={`${fieldId}-viz-title`}
          name="viz-title"
          type="text"
          maxLength={MAX_VIZ_TITLE}
          value={vizData.title || ''}
          placeholder={ui('코드·메모리·증명 시각화')}
          aria-label={ui('시각화 제목')}
          onChange={e => emitPatch({ vizTitle: e.target.value.slice(0, MAX_VIZ_TITLE) })}
        />
      </label>

      <div className="inspector-field-row">
        <span>{ui('대상 언어')}</span>
        <select
          id={`${fieldId}-viz-lang`}
          name="inspector-viz-lang"
          aria-label={ui('대상 언어')}
          value={lang}
          onChange={e => {
            const nextLang = normalizeVizLanguage(e.target.value);
            const preset = defaultPresetForLanguage(nextLang);
            emitPatch({
              vizLanguage: nextLang,
              vizPreset: preset.id,
              vizCode: preset.code,
              vizTab: nextLang === 'lean4' ? 'proof' : 'overview',
              vizStep: 0,
            });
          }}
        >
          {VIZ_LANGUAGES.map(l => <option key={l} value={l}>{LANG_LABEL[l]}</option>)}
        </select>
      </div>

      <label className="inspector-field-stack">
        <span>{ui('교육용 예제 불러오기')}</span>
        <select
          id={`${fieldId}-viz-preset`}
          name="inspector-viz-preset"
          aria-label={ui('교육용 예제 불러오기')}
          value={vizData.preset || presets[0]?.id || ''}
          onChange={e => {
            const preset = presets.find(p => p.id === e.target.value);
            if (!preset) return;
            emitPatch({ vizPreset: preset.id, vizCode: preset.code, vizStep: 0 });
          }}
        >
          {presets.map(p => <option key={p.id} value={p.id}>{ui(p.label)}</option>)}
        </select>
      </label>

      {onOpenInIde && (
        <button
          type="button"
          className="inspector-secondary-action"
          onClick={() => onOpenInIde({ language: lang, code, step })}
        >
          <Icon name="dockRight" size={14} />
          <span>{ui('IDE 우측 시각화 패널에서 열기')}</span>
        </button>
      )}

      <small className="inspector-hint">
        {ui('Python·C++·Rust·Java·Lean 4 코드 객체를 연결 도구로 이으면 해당 코드의 자료구조·변수·메모리·증명 상태를 실시간으로 시각화합니다.')}
      </small>
    </section>
  );
}
