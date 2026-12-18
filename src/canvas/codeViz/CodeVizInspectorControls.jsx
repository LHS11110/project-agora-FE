import { useId } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  CODE_VIZ_PRESETS,
  MAX_VIZ_TITLE,
  VIZ_LANGUAGES,
  defaultPresetForLanguage,
  normalizeVizLanguage,
} from './codeVizModel.js';

const LANG_LABEL = {
  python: 'Python',
  cpp: 'C++',
  java: 'Java',
  lean4: 'Lean 4',
};

export default function CodeVizInspectorControls({ item, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const lang = normalizeVizLanguage(item?.vizLanguage || 'python');
  const presets = CODE_VIZ_PRESETS[lang] || CODE_VIZ_PRESETS.python;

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
          value={item?.vizTitle || ''}
          placeholder={ui('코드·메모리·증명 시각화')}
          aria-label={ui('시각화 제목')}
          onChange={e => onChange?.({ vizTitle: e.target.value.slice(0, MAX_VIZ_TITLE) })}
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
            onChange?.({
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
          value={item?.vizPreset || presets[0]?.id || ''}
          onChange={e => {
            const preset = presets.find(p => p.id === e.target.value);
            if (!preset) return;
            onChange?.({ vizPreset: preset.id, vizCode: preset.code, vizStep: 0 });
          }}
        >
          {presets.map(p => <option key={p.id} value={p.id}>{ui(p.label)}</option>)}
        </select>
      </label>

      <small className="inspector-hint">
        {ui('Python·C++·Java·Lean 4 코드 객체를 연결 도구로 이으면 해당 코드의 자료구조·변수·메모리·증명 상태를 실시간으로 시각화합니다.')}
      </small>
    </section>
  );
}
