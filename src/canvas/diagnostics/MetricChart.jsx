import { useId, useMemo, useState } from 'react';
import { ui } from '../../i18n/locale.js';

const WIDTH = 600, PAD_TOP = 8, PAD_BOTTOM = 16, PAD_LEFT = 4, PAD_RIGHT = 4;

function niceMax(value) {
  if (!(value > 0)) return 1;
  const exponent = 10 ** Math.floor(Math.log10(value));
  const fraction = value / exponent;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * exponent;
}

const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/**
 * A time chart of one or more series on a shared axis. `stacked` draws areas on
 * top of each other (CPU by kind, memory by use). Hover shows every value at
 * that time; the newest values are shown otherwise.
 */
export default function MetricChart({ t = [], lines, format = value => String(value), max = null, height = 120, stacked = false, label, compact = false }) {
  const titleId = useId();
  const [hover, setHover] = useState(null);
  const count = t.length;
  const geometry = useMemo(() => {
    if (count < 2) return null;
    const start = t[0], span = Math.max(1, t[count - 1] - start);
    const plotHeight = height - PAD_TOP - (compact ? 2 : PAD_BOTTOM);
    const totals = t.map((_, index) => stacked
      ? lines.reduce((sum, line) => sum + (Number(line.values[index]) || 0), 0)
      : Math.max(0, ...lines.map(line => Number(line.values[index]) || 0)));
    const top = max ?? niceMax(Math.max(...totals));
    const x = index => PAD_LEFT + ((t[index] - start) / span) * (WIDTH - PAD_LEFT - PAD_RIGHT);
    const y = value => PAD_TOP + plotHeight - Math.min(1, Math.max(0, value / top)) * plotHeight;
    const base = new Array(count).fill(0);
    const paths = lines.map(line => {
      const lower = base.slice();
      const upper = line.values.map((value, index) => (stacked ? lower[index] : 0) + (Number(value) || 0));
      if (stacked) upper.forEach((value, index) => { base[index] = value; });
      const edge = upper.map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`);
      const bottom = (stacked ? lower : new Array(count).fill(0)).map((value, index) => `${x(index).toFixed(1)},${y(value).toFixed(1)}`).reverse();
      return { line: edge.join(' '), area: [...edge, ...bottom].join(' ') };
    });
    return { top, x, y, paths, plotHeight, start };
  }, [t, count, lines, max, height, stacked, compact]);

  const index = hover ?? (count ? count - 1 : null);
  const move = event => {
    if (!geometry) return;
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    const target = t[0] + ratio * (t[count - 1] - t[0]);
    let best = 0;
    for (let i = 1; i < count; i++) if (Math.abs(t[i] - target) < Math.abs(t[best] - target)) best = i;
    setHover(best);
  };
  const readout = index == null ? null : lines.map(line => ({ label: line.label, color: line.color, value: line.values[index] }));

  return <figure className={`vm-chart${compact ? ' is-compact' : ''}`} aria-labelledby={titleId}>
    {!compact && <figcaption id={titleId}>
      <span className="vm-chart-title">{label}</span>
      <span className="vm-chart-readout">
        {readout?.map(entry => <span key={entry.label}><i style={{ background: entry.color }} aria-hidden="true" />{entry.label} <b>{entry.value == null ? '—' : format(entry.value)}</b></span>)}
        {hover != null && <time>{clock(t[hover])}</time>}
      </span>
    </figcaption>}
    {compact && <figcaption id={titleId} className="vm-visually-hidden">{label}</figcaption>}
    <div className="vm-chart-plot" onPointerMove={move} onPointerLeave={() => setHover(null)}>
      {geometry ? <svg viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
        {!compact && [0.25, 0.5, 0.75].map(fraction => <line key={fraction} className="vm-chart-grid" x1={PAD_LEFT} x2={WIDTH - PAD_RIGHT} y1={geometry.y(geometry.top * fraction)} y2={geometry.y(geometry.top * fraction)} />)}
        {geometry.paths.map((path, i) => <g key={lines[i].label}>
          <polygon points={path.area} fill={lines[i].color} fillOpacity={stacked ? 0.55 : 0.14} />
          <polyline points={path.line} fill="none" stroke={lines[i].color} strokeWidth={compact ? 1.6 : 1.4} vectorEffect="non-scaling-stroke" />
        </g>)}
        {hover != null && <line className="vm-chart-cursor" x1={geometry.x(hover)} x2={geometry.x(hover)} y1={PAD_TOP} y2={PAD_TOP + geometry.plotHeight} />}
      </svg> : <div className="vm-chart-empty" style={{ height }}>{ui('데이터를 모으는 중…')}</div>}
      {geometry && !compact && <span className="vm-chart-max">{format(geometry.top)}</span>}
      {geometry && !compact && <span className="vm-chart-span">{ui('{v0}분', { v0: Math.max(1, Math.round((t[count - 1] - t[0]) / 60000)) })}</span>}
    </div>
  </figure>;
}
