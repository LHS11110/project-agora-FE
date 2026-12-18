import { useMemo, useRef } from 'react';
import ItemSubset from '../ItemSubset.js';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';

const waiting = item => ['review', 'revise'].includes(item?.assemblyProduct?.stage);

// Marks products that wait for a person's check. Code is mostly drawn as a raster, not
// DOM, so the mark is drawn over the world (world pixels, kept the same size on screen).
export default function AssemblyReviewMarkers({ items, width, height, scale = 1 }) {
  useUiLocale();
  const subset = useRef(null);
  subset.current ||= new ItemSubset(waiting);
  const entries = useMemo(() => subset.current.update(items), [items]);
  if (!entries.length) return null;
  return entries.map(([id, item]) => <span key={id} className="assembly-review-marker" data-stage={item.assemblyProduct.stage} aria-hidden="true"
    style={{ left: (Number(item.x) || 0) * width, top: (Number(item.y) || 0) * height, transform: `translateY(-100%) scale(${1 / (scale || 1)})` }}>
    {ui(item.assemblyProduct.stage === 'revise' ? '수정 요청됨' : '검증 대기')}
  </span>);
}
