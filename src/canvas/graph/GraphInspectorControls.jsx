import { useId } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import { GRAPH_PRESETS, normalizeGraphExpression, normalizeGraphView } from './graphModel.js';
import { createId } from '../canvasIds.js';

export default function GraphInspectorControls({ item, onChange }) {
  useUiLocale();
  const fieldId = useId();
  const mode = item.graphMode === '3d' ? '3d' : '2d';
  const view = normalizeGraphView(item.graphView);

  const patchView = patch => onChange?.({ graphView: normalizeGraphView({ ...view, ...patch }) });

  return (
    <section className="inspector-section">
      <strong className="inspector-label">{ui('수식 그래프 (WebGPU)')}</strong>
      <div className="theme-switch" role="group" aria-label={ui('그래프 차원')}>
        <button
          type="button"
          className={mode === '2d' ? 'active' : ''}
          aria-pressed={mode === '2d'}
          onClick={() => onChange?.({ graphMode: '2d' })}
        >2D</button>
        <button
          type="button"
          className={mode === '3d' ? 'active' : ''}
          aria-pressed={mode === '3d'}
          onClick={() => onChange?.({ graphMode: '3d' })}
        >3D</button>
      </div>

      <div className="table-config-grid">
        <label>
          X min
          <input id={`${fieldId}-xmin`} name="graph-xmin" type="number" step="0.5" value={view.xMin} onChange={e => patchView({ xMin: Number(e.target.value) })} />
        </label>
        <label>
          X max
          <input id={`${fieldId}-xmax`} name="graph-xmax" type="number" step="0.5" value={view.xMax} onChange={e => patchView({ xMax: Number(e.target.value) })} />
        </label>
        <label>
          Y min
          <input id={`${fieldId}-ymin`} name="graph-ymin" type="number" step="0.5" value={view.yMin} onChange={e => patchView({ yMin: Number(e.target.value) })} />
        </label>
        <label>
          Y max
          <input id={`${fieldId}-ymax`} name="graph-ymax" type="number" step="0.5" value={view.yMax} onChange={e => patchView({ yMax: Number(e.target.value) })} />
        </label>
        {mode === '3d' && (
          <>
            <label>
              Z min
              <input id={`${fieldId}-zmin`} name="graph-zmin" type="number" step="0.5" value={view.zMin} onChange={e => patchView({ zMin: Number(e.target.value) })} />
            </label>
            <label>
              Z max
              <input id={`${fieldId}-zmax`} name="graph-zmax" type="number" step="0.5" value={view.zMax} onChange={e => patchView({ zMax: Number(e.target.value) })} />
            </label>
          </>
        )}
      </div>

      {mode === '3d' && (
        <label style={{ display: 'grid', gap: 4, fontSize: 11 }}>
          <span>{ui('3D 곡면 품질')}</span>
          <select
            id={`${fieldId}-quality`}
            name="graph-surface-quality"
            value={view.surfaceQuality}
            onChange={e => patchView({ surfaceQuality: e.target.value })}
          >
            <option value="fast">{ui('빠름')}</option>
            <option value="balanced">{ui('균형')}</option>
            <option value="high">{ui('고정밀')}</option>
          </select>
        </label>
      )}

      <label style={{ display: 'grid', gap: 4, fontSize: 11 }}>
        <span>{ui('수식 프리셋 적용')}</span>
        <select
          id={`${fieldId}-preset`}
          name="graph-inspector-preset"
          defaultValue=""
          onChange={e => {
            const preset = GRAPH_PRESETS.find(p => p.id === e.target.value);
            if (!preset) return;
            onChange?.({
              graphMode: preset.mode,
              graphExpressions: preset.expressions.map((ex, i) => normalizeGraphExpression({ ...ex, id: createId() }, i)),
              graphView: normalizeGraphView({ ...view, ...preset.view }),
            });
            e.target.value = '';
          }}
        >
          <option value="">{ui('프리셋 선택…')}</option>
          {GRAPH_PRESETS.map(p => (
            <option key={p.id} value={p.id}>{ui(p.label)}</option>
          ))}
        </select>
      </label>

      <small className="inspector-hint">
        {ui('배열([1...5]), 조건부({x<0:-x, x^2}), 미분(f\'(x), d/dx), 적분(int(f(t),t,0,x))을 2D·3D WebGPU 그래프로 그립니다.')}
      </small>
    </section>
  );
}
