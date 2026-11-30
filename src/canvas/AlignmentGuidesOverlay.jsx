import { useSyncExternalStore } from 'react';

// Draws placement-assistant guides in world pixels inside the camera-scaled overlay layer.
// Stroke widths and labels divide by the camera scale so they stay the same size on screen.
export default function AlignmentGuidesOverlay({ store, width, height }) {
  const { alignments, gaps, scale } = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  if (!alignments.length && !gaps.length) return null;
  const px = value => value / (scale || 1);
  const tick = px(4);
  return <svg className="alignment-guides-layer" width={width} height={height} aria-hidden="true" style={{ strokeWidth: px(1) }}>
    {alignments.map((guide, index) => guide.axis === 'x'
      ? <line key={`a${index}`} className="alignment-guide-line" x1={guide.position} x2={guide.position} y1={guide.start} y2={guide.end} />
      : <line key={`a${index}`} className="alignment-guide-line" y1={guide.position} y2={guide.position} x1={guide.start} x2={guide.end} />)}
    {gaps.map((gap, index) => {
      const mid = (gap.start + gap.end) / 2, label = Math.round(gap.end - gap.start);
      return gap.axis === 'x'
        ? <g key={`g${index}`} className="alignment-gap">
          <line x1={gap.start} x2={gap.end} y1={gap.cross} y2={gap.cross} />
          <line x1={gap.start} x2={gap.start} y1={gap.cross - tick} y2={gap.cross + tick} />
          <line x1={gap.end} x2={gap.end} y1={gap.cross - tick} y2={gap.cross + tick} />
          <text x={mid} y={gap.cross - px(7)} fontSize={px(10)} textAnchor="middle">{label}</text>
        </g>
        : <g key={`g${index}`} className="alignment-gap">
          <line y1={gap.start} y2={gap.end} x1={gap.cross} x2={gap.cross} />
          <line y1={gap.start} y2={gap.start} x1={gap.cross - tick} x2={gap.cross + tick} />
          <line y1={gap.end} y2={gap.end} x1={gap.cross - tick} x2={gap.cross + tick} />
          <text x={gap.cross + px(7)} y={mid} fontSize={px(10)} dominantBaseline="middle">{label}</text>
        </g>;
    })}
  </svg>;
}
