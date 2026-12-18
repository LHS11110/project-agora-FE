import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { CAD_PRESETS, CAD_SNAP_STEPS, normalizeCadShape, normalizeCadView } from './cadModel.js';
import { evaluateCadScene, exportSceneToOBJ, exportSceneToSTL } from './cadCsgEngine.js';

function downloadText(filename, text, mime) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined') return;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CadInspectorControls({ item, onChange }) {
  useUiLocale();
  const view = normalizeCadView(item?.cadView);
  const shapes = Array.isArray(item?.cadShapes) ? item.cadShapes : [];
  const patchView = patch => onChange?.({ cadView: normalizeCadView({ ...view, ...patch }) });

  const exportFile = kind => {
    const evaluated = evaluateCadScene(shapes);
    if (kind === 'stl') downloadText('agora-cad-model.stl', exportSceneToSTL(evaluated, 'agora_cad'), 'model/stl');
    else downloadText('agora-cad-model.obj', exportSceneToOBJ(evaluated, 'agora_cad'), 'text/plain');
  };

  return (
    <section className="inspector-section">
      <strong className="inspector-label">{ui('3D 모델링 (WebGPU)')}</strong>
      <div className="inspector-field-row">
        <span>{ui('투영')}</span>
        <div className="inspector-segmented">
          <button type="button" className={!view.ortho ? 'is-active' : ''} onClick={() => patchView({ ortho: false })}>{ui('투시')}</button>
          <button type="button" className={view.ortho ? 'is-active' : ''} onClick={() => patchView({ ortho: true })}>{ui('직교')}</button>
        </div>
      </div>
      <div className="inspector-field-row">
        <span>{ui('스냅 간격')}</span>
        <select name="cad-snap-grid" value={view.snapGrid} onChange={e => patchView({ snapGrid: Number(e.target.value) })}>
          {CAD_SNAP_STEPS.map(step => <option key={step} value={step}>{step} mm</option>)}
        </select>
      </div>
      <label className="inspector-toggle-row">
        <input name="cad-show-grid" type="checkbox" checked={view.showGrid !== false} onChange={e => patchView({ showGrid: e.target.checked })} />
        <span>{ui('작업평면 격자 표시')}</span>
      </label>
      <div className="inspector-field-row">
        <span>{ui('예제 모델')}</span>
        <select name="cad-preset"
          defaultValue=""
          onChange={e => {
            const preset = CAD_PRESETS.find(p => p.id === e.target.value);
            if (!preset) return;
            onChange?.({
              cadShapes: preset.shapes().map((s, i) => normalizeCadShape(s, i)),
              cadView: normalizeCadView({ ...view, ...preset.view }),
            });
            e.target.value = '';
          }}
        >
          <option value="">{ui('선택…')}</option>
          {CAD_PRESETS.map(p => <option key={p.id} value={p.id}>{ui(p.label)}</option>)}
        </select>
      </div>
      <div className="inspector-field-row">
        <span>{ui('내보내기')}</span>
        <div className="inspector-segmented">
          <button type="button" onClick={() => exportFile('stl')}>STL</button>
          <button type="button" onClick={() => exportFile('obj')}>OBJ</button>
        </div>
      </div>
    </section>
  );
}
