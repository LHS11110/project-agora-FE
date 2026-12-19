import { useId, useMemo } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';
import {
  STRUCTURE_SHAPE_LABELS,
  buildStructureGraph,
  chamferPoints,
  diamondPoints,
  hexagonPoints,
} from './structureGraphModel.js';

const EDGE_MARKER_ROLES = ['rail', 'next', 'prev', 'hash', 'tree', 'active', 'dashed', 'immutable', 'new'];

/** Computes the midpoint of an SVG straight or quadratic bezier path for optional micro-labels (e.g. L/R). */
function edgeLabelPos(d) {
  const qMatch = /^M([-\d.]+),([-\d.]+)\s+Q([-\d.]+),([-\d.]+)\s+([-\d.]+),([-\d.]+)/.exec(d || '');
  if (qMatch) {
    const [, x1, y1, cx, cy, x2, y2] = qMatch.map(Number);
    return { x: 0.25 * x1 + 0.5 * cx + 0.25 * x2, y: 0.25 * y1 + 0.5 * cy + 0.25 * y2 };
  }
  const lMatch = /^M([-\d.]+),([-\d.]+)\s+L([-\d.]+),([-\d.]+)/.exec(d || '');
  if (lMatch) {
    const [, x1, y1, x2, y2] = lMatch.map(Number);
    return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
  }
  return null;
}

/** Renders the geometry of a single graph node based on its semantic shape. */
function NodeShape({ node }) {
  const w = node.w ?? 48;
  const h = node.h ?? 30;
  if (node.shape === 'hexagon') {
    return <polygon points={hexagonPoints(node.rx ?? 20, node.ry ?? 16)} className="cv-gshape" />;
  }
  if (node.shape === 'diamond') {
    return <polygon points={diamondPoints(node.rx ?? 22, node.ry ?? 14)} className="cv-gshape" />;
  }
  if (node.shape === 'chamfer') {
    return <polygon points={chamferPoints(w / 2, h / 2, 6)} className="cv-gshape" />;
  }
  if (node.shape === 'circle') {
    return <circle r={node.r ?? 15} className="cv-gshape" />;
  }
  if (node.shape === 'capsule') {
    return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={h / 2} ry={h / 2} className="cv-gshape" />;
  }
  if (node.shape === 'split-box') {
    const ptrW = 14;
    const hw = w / 2;
    const hh = h / 2;
    return (
      <g>
        <rect x={-hw} y={-hh} width={w} height={h} rx="6" className="cv-gshape" />
        {node.doubly && (
          <>
            <line x1={-hw + ptrW} y1={-hh} x2={-hw + ptrW} y2={hh} className="cv-gshape-divider" />
            {node.hasPrev ? (
              <circle cx={-hw + ptrW / 2} cy={0} r="2.6" className="cv-gptr-dot" />
            ) : (
              <text x={-hw + ptrW / 2} y={0} textAnchor="middle" dominantBaseline="central" className="cv-gptr-null">×</text>
            )}
          </>
        )}
        <line x1={hw - ptrW} y1={-hh} x2={hw - ptrW} y2={hh} className="cv-gshape-divider" />
        {node.hasNext ? (
          <circle cx={hw - ptrW / 2} cy={0} r="2.6" className="cv-gptr-dot" />
        ) : (
          <text x={hw - ptrW / 2} y={0} textAnchor="middle" dominantBaseline="central" className="cv-gptr-null">×</text>
        )}
      </g>
    );
  }
  return <rect x={-w / 2} y={-h / 2} width={w} height={h} rx="6" className="cv-gshape" />;
}

function StructureGraphSvg({ graph, kind, label, stepKey }) {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');

  const isStack = kind === 'stack';

  return (
    <svg
      className="cv-struct-graph-svg"
      viewBox={`0 0 ${graph.width} ${graph.height}`}
      role="img"
      aria-label={label}
    >
      <defs>
        {EDGE_MARKER_ROLES.map(role => (
          <marker
            key={role}
            id={`cv-${uid}-arr-${role}`}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto"
            markerUnits="userSpaceOnUse"
          >
            <path d="M0.6,1.1 L7.2,4 L0.6,6.9 L2.1,4 Z" className={`cv-garrow is-${role}`} />
          </marker>
        ))}
      </defs>

      {graph.guides.map(guide => (
        <path key={guide.id} d={guide.d} className={`cv-gguide is-${guide.kind}`} />
      ))}

      <g className="cv-gedges">
        {graph.edges.map(edge => {
          const isNewEdge = stepKey > 0 && edge.state === 'new';
          const markerRole = isNewEdge ? 'new' : (EDGE_MARKER_ROLES.includes(edge.style) ? edge.style : 'rail');
          const lblPos = edge.label ? edgeLabelPos(edge.d) : null;
          return (
            <g
              key={isNewEdge ? `${stepKey}:${edge.id}` : edge.id}
              className={`cv-gedge-group${isNewEdge ? ' is-new' : ''}`}
            >
              <path
                d={edge.d}
                pathLength={isNewEdge ? 1 : undefined}
                className={`cv-gedge is-${edge.style || 'rail'}${isNewEdge ? ' is-new' : ''}`}
                markerEnd={edge.arrow ? `url(#cv-${uid}-arr-${markerRole})` : undefined}
              />
              {lblPos && (
                <text
                  x={lblPos.x}
                  y={lblPos.y - 3}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className="cv-gedge-label"
                >
                  {edge.label}
                </text>
              )}
            </g>
          );
        })}
      </g>

      <g className="cv-gnodes">
        {graph.nodes.map(node => {
          const activeState = stepKey > 0 && node.state && node.state !== 'same' ? node.state : 'same';
          const shouldReplay = activeState === 'new' || activeState === 'changed' || activeState === 'moved';
          const halfH = node.shape === 'hexagon' || node.shape === 'diamond'
            ? (node.ry ?? 16)
            : node.shape === 'circle'
              ? (node.r ?? 15)
              : (node.h ?? 30) / 2;
          const textX = node.shape === 'split-box' && !node.doubly ? -7 : 0;
          const isCompactPointer = node.role === 'pointer' || node.role === 'pointer-alt' || node.role === 'null' || node.role === 'bucket';
          const tooltipText = node.prevValue !== undefined
            ? `${node.fullLabel ?? node.label} (${node.prevValue} → ${node.fullLabel ?? node.label})`
            : (node.fullLabel ?? node.label);

          return (
            <g
              key={node.id}
              className={`cv-gnode is-role-${node.role || 'cell'} is-state-${activeState}${node.isCapacity ? ' is-capacity' : ''}`}
              style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
            >
              <title>{tooltipText}</title>
              <g
                key={shouldReplay ? `${stepKey}:${activeState}` : 'static'}
                className={`cv-gnode-inner${shouldReplay ? ` is-anim-${activeState}` : ''}`}
              >
                <NodeShape node={node} />
                <text
                  x={textX}
                  y={0}
                  textAnchor="middle"
                  dominantBaseline="central"
                  className={`cv-gnode-text${isCompactPointer ? ' is-compact' : ''}`}
                >
                  {node.label}
                </text>
              </g>
              {node.subLabel && (
                isStack ? (
                  <text
                    x={(node.w ?? 112) / 2 + 18}
                    y={0}
                    textAnchor="start"
                    dominantBaseline="central"
                    className="cv-gnode-sub"
                  >
                    {node.subLabel}
                  </text>
                ) : (
                  <text
                    x={0}
                    y={halfH + 9.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    className="cv-gnode-sub"
                  >
                    {node.subLabel}
                  </text>
                )
              )}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function StructureCard({ structure, prevStructures, stepKey }) {
  const { name, addr, kind, typeLabel, items = [], size, capacity } = structure;
  const graph = useMemo(
    () => buildStructureGraph(structure, prevStructures),
    [structure, prevStructures],
  );
  const { diff } = graph;
  const shapeLabel = STRUCTURE_SHAPE_LABELS[kind] || kind;
  const showDiff = stepKey > 0;
  const isHeap = kind === 'min-heap' || kind === 'max-heap';

  return (
    <article
      className={`cv-struct-card${showDiff && diff.isNewStructure ? ' is-fresh-struct' : ''}`}
      data-struct-kind={kind}
    >
      <header className="cv-struct-head">
        <div className="cv-struct-title-row">
          <strong className="cv-struct-name">{name}</strong>
          <span className="cv-type-pill">{typeLabel || kind}</span>
          <span className="cv-shape-badge">{ui(shapeLabel)}</span>
        </div>
        <div className="cv-struct-meta">
          {showDiff && diff.isNewStructure && (
            <span className="cv-diff-chip is-add">{ui('새 구조')}</span>
          )}
          {showDiff && !diff.isNewStructure && diff.addedCount > 0 && (
            <span className="cv-diff-chip is-add">+{diff.addedCount}</span>
          )}
          {showDiff && !diff.isNewStructure && diff.changedCount > 0 && (
            <span className="cv-diff-chip is-change">~{diff.changedCount}</span>
          )}
          {showDiff && !diff.isNewStructure && diff.removedCount > 0 && (
            <span className="cv-diff-chip is-remove">−{diff.removedCount}</span>
          )}
          {size !== undefined && (
            <span className="cv-meta-pill">
              {capacity !== undefined ? `len ${size} / cap ${capacity}` : `size ${size}`}
            </span>
          )}
          {addr && <code className="cv-addr-pill">{addr}</code>}
        </div>
      </header>

      <div className="cv-struct-body">
        {graph.empty ? (
          <div className="cv-empty-inline">{ui('비어 있음')}</div>
        ) : (
          <div className="cv-struct-graph-wrap">
            <StructureGraphSvg
              graph={graph}
              kind={kind}
              label={`${name} · ${ui(shapeLabel)}`}
              stepKey={stepKey}
            />
          </div>
        )}

        {isHeap && items.length > 0 && (
          <div className="cv-heap-array-strip">
            <span className="cv-strip-tag">{kind === 'min-heap' ? 'MIN' : 'MAX'}</span>
            {items.slice(0, 15).map((val, idx) => {
              const st = showDiff ? (diff.itemStates[idx]?.state || 'same') : 'same';
              return (
                <span
                  key={idx}
                  className={`cv-mini-cell${idx === 0 ? ' is-accent' : ''}${st !== 'same' ? ` is-state-${st}` : ''}`}
                >
                  <small>{idx}</small>
                  <b>{val}</b>
                </span>
              );
            })}
          </div>
        )}

        {showDiff && !diff.isNewStructure && diff.removedValues.length > 0 && (
          <div className="cv-removed-strip" key={`${stepKey}:removed`}>
            <span className="cv-removed-label">{ui('제거됨')}</span>
            {diff.removedValues.map((val, idx) => (
              <code key={idx} className="cv-removed-pill">− {val}</code>
            ))}
          </div>
        )}
      </div>
    </article>
  );
}

export default function DataStructureView({ structures = [], prevStructures = [], stepKey = 0 }) {
  useUiLocale();
  if (!structures.length) {
    return (
      <div className="cv-empty-panel">
        <p>{ui('이 실행 단계에서 인식된 표준 라이브러리 자료구조가 아직 없습니다.')}</p>
        <small>{ui('Python(list·deque·heapq·dict·set), C++ STL(vector·stack·queue·priority_queue·map·list), Rust(Vec·VecDeque·BinaryHeap·HashMap·BTreeMap·HashSet·BTreeSet), Java JCF(ArrayList·LinkedList·PriorityQueue·HashMap·TreeMap)를 자동 인식합니다.')}</small>
      </div>
    );
  }
  return (
    <div className="cv-structures-grid">
      {stepKey > 0 && (
        <div className="cv-graph-legend" aria-label={ui('단계 변화 범례')}>
          <span className="cv-legend-item is-add"><i />{ui('값 추가')}</span>
          <span className="cv-legend-item is-change"><i />{ui('값 변경')}</span>
          <span className="cv-legend-item is-move"><i />{ui('위치 이동')}</span>
          <span className="cv-legend-item is-remove"><i />{ui('값 제거')}</span>
        </div>
      )}
      {structures.map((structure, idx) => (
        <StructureCard
          key={`${structure.name}-${structure.kind}-${structure.addr || idx}`}
          structure={structure}
          prevStructures={prevStructures}
          stepKey={stepKey}
        />
      ))}
    </div>
  );
}
