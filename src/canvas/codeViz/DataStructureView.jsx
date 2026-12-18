import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';

function HeapTreeSvg({ items = [], isMin = true }) {
  const capped = items.slice(0, 15);
  if (!capped.length) {
    return <div className="cv-empty-inline">{ui('비어 있음')}</div>;
  }
  const width = 320;
  const levels = Math.floor(Math.log2(capped.length)) + 1;
  const rowH = 44;
  const height = Math.max(66, levels * rowH + 18);

  const posOf = idx => {
    const level = Math.floor(Math.log2(idx + 1));
    const levelStart = (1 << level) - 1;
    const offset = idx - levelStart;
    const countInLevel = 1 << level;
    const x = ((offset + 0.5) / countInLevel) * (width - 28) + 14;
    const y = level * rowH + 22;
    return { x, y };
  };

  return (
    <div className="cv-heap-wrap">
      <svg className="cv-svg-diagram" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ui(isMin ? '최소 힙 트리' : '최대 힙 트리')}>
        {capped.map((_, idx) => {
          if (idx === 0) return null;
          const parent = posOf((idx - 1) >> 1);
          const child = posOf(idx);
          return <line key={`e-${idx}`} x1={parent.x} y1={parent.y} x2={child.x} y2={child.y} className="cv-svg-edge" />;
        })}
        {capped.map((val, idx) => {
          const { x, y } = posOf(idx);
          return (
            <g key={`n-${idx}`} transform={`translate(${x}, ${y})`}>
              <circle r="14" className={`cv-svg-node${idx === 0 ? ' is-root' : ''}`} />
              <text textAnchor="middle" dominantBaseline="central" className="cv-svg-node-text">
                {String(val).slice(0, 5)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="cv-heap-array-strip">
        <span className="cv-strip-tag">{isMin ? 'MIN' : 'MAX'}</span>
        {capped.map((val, idx) => (
          <span key={idx} className={`cv-mini-cell${idx === 0 ? ' is-accent' : ''}`}>
            <small>{idx}</small>
            <b>{val}</b>
          </span>
        ))}
      </div>
    </div>
  );
}

function BinaryTreeSvg({ root }) {
  if (!root) return <div className="cv-empty-inline">{ui('비어 있음')}</div>;
  const nodes = [];
  const edges = [];
  const width = 320;
  const walk = (node, depth, minX, maxX) => {
    if (!node || depth > 4) return null;
    const x = (minX + maxX) / 2;
    const y = depth * 44 + 22;
    const me = { x, y, value: node.value, addr: node.addr, isRoot: depth === 0 };
    nodes.push(me);
    if (node.left) {
      const child = walk(node.left, depth + 1, minX, x);
      if (child) edges.push({ x1: x, y1: y, x2: child.x, y2: child.y });
    }
    if (node.right) {
      const child = walk(node.right, depth + 1, x, maxX);
      if (child) edges.push({ x1: x, y1: y, x2: child.x, y2: child.y });
    }
    return me;
  };
  walk(root, 0, 14, width - 14);
  const maxY = nodes.reduce((m, n) => Math.max(m, n.y), 22);

  return (
    <svg className="cv-svg-diagram" viewBox={`0 0 ${width} ${maxY + 28}`} role="img" aria-label={ui('이진 트리 시각화')}>
      {edges.map((e, i) => <line key={i} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} className="cv-svg-edge" />)}
      {nodes.map((n, i) => (
        <g key={i} transform={`translate(${n.x}, ${n.y})`}>
          <circle r="14" className={`cv-svg-node${n.isRoot ? ' is-root' : ''}`} />
          <text textAnchor="middle" dominantBaseline="central" className="cv-svg-node-text">
            {String(n.value).slice(0, 5)}
          </text>
        </g>
      ))}
    </svg>
  );
}

function GraphSvg({ graph }) {
  const nodes = (graph?.nodes || []).slice(0, 12);
  const edges = graph?.edges || [];
  if (!nodes.length) return <div className="cv-empty-inline">{ui('비어 있음')}</div>;
  const width = 320;
  const height = 148;
  const cx = width / 2;
  const cy = height / 2;
  const rx = 114;
  const ry = 48;
  const coords = new Map();
  nodes.forEach((label, idx) => {
    const angle = (idx / nodes.length) * Math.PI * 2 - Math.PI / 2;
    coords.set(label, { x: cx + Math.cos(angle) * rx, y: cy + Math.sin(angle) * ry });
  });

  return (
    <svg className="cv-svg-diagram" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ui('그래프 시각화')}>
      {edges.map((edge, idx) => {
        const a = coords.get(edge.from);
        const b = coords.get(edge.to);
        if (!a || !b) return null;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 1;
        const x1 = a.x + (dx / dist) * 14;
        const y1 = a.y + (dy / dist) * 14;
        const x2 = b.x - (dx / dist) * 16;
        const y2 = b.y - (dy / dist) * 16;
        return (
          <g key={idx}>
            <line x1={x1} y1={y1} x2={x2} y2={y2} className="cv-svg-edge" />
            <circle cx={x2} cy={y2} r="2.6" className="cv-svg-arrow-dot" />
          </g>
        );
      })}
      {nodes.map((label, idx) => {
        const { x, y } = coords.get(label);
        return (
          <g key={label} transform={`translate(${x}, ${y})`}>
            <circle r="13" className={`cv-svg-node${idx === 0 ? ' is-root' : ''}`} />
            <text textAnchor="middle" dominantBaseline="central" className="cv-svg-node-text">
              {String(label).slice(0, 4)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function StructureCard({ structure }) {
  const { name, addr, kind, typeLabel, items = [], entries = [], nodes = [], size, capacity, doubly, graph, tree } = structure;

  return (
    <article className="cv-struct-card" data-struct-kind={kind}>
      <header className="cv-struct-head">
        <div className="cv-struct-title-row">
          <strong className="cv-struct-name">{name}</strong>
          <span className="cv-type-pill">{typeLabel || kind}</span>
        </div>
        <div className="cv-struct-meta">
          {size !== undefined && (
            <span className="cv-meta-pill">
              {capacity !== undefined ? `len ${size} / cap ${capacity}` : `size ${size}`}
            </span>
          )}
          {addr && <code className="cv-addr-pill">{addr}</code>}
        </div>
      </header>

      <div className="cv-struct-body">
        {(kind === 'list' || kind === 'vector' || kind === 'array' || kind === 'tuple') && (
          <div className="cv-array-strip">
            {items.length === 0 && <div className="cv-empty-inline">{ui('비어 있음')}</div>}
            {items.slice(0, 20).map((val, idx) => (
              <div key={idx} className="cv-array-cell">
                <span className="cv-cell-idx">[{idx}]</span>
                <span className="cv-cell-val">{val}</span>
              </div>
            ))}
            {capacity !== undefined && capacity > items.length && Array.from({ length: Math.min(4, capacity - items.length) }).map((_, i) => (
              <div key={`cap-${i}`} className="cv-array-cell is-capacity">
                <span className="cv-cell-idx">[{items.length + i}]</span>
                <span className="cv-cell-val">·</span>
              </div>
            ))}
          </div>
        )}

        {kind === 'stack' && (
          <div className="cv-stack-col">
            {items.length === 0 ? (
              <div className="cv-empty-inline">{ui('빈 스택')}</div>
            ) : (
              [...items].reverse().slice(0, 12).map((val, idx) => (
                <div key={idx} className={`cv-stack-slot${idx === 0 ? ' is-top' : ''}`}>
                  {idx === 0 && <span className="cv-ptr-badge">TOP</span>}
                  <span>{val}</span>
                </div>
              ))
            )}
          </div>
        )}

        {(kind === 'queue' || kind === 'deque') && (
          <div className="cv-queue-strip">
            <span className="cv-ptr-badge">FRONT</span>
            {items.length === 0 ? (
              <div className="cv-empty-inline">{ui('비어 있음')}</div>
            ) : (
              items.slice(0, 14).map((val, idx) => (
                <div key={idx} className="cv-queue-node">
                  <span>{val}</span>
                  {idx < items.length - 1 && <span className="cv-arrow-glyph">{kind === 'deque' ? '⇄' : '→'}</span>}
                </div>
              ))
            )}
            <span className="cv-ptr-badge is-back">BACK</span>
          </div>
        )}

        {(kind === 'min-heap' || kind === 'max-heap') && (
          <HeapTreeSvg items={items} isMin={kind === 'min-heap'} />
        )}

        {kind === 'linked-list' && (
          <div className="cv-linked-strip">
            <span className="cv-ptr-badge">HEAD</span>
            {nodes.length === 0 ? (
              <span className="cv-null-pill">NULL</span>
            ) : (
              nodes.slice(0, 10).map((node, idx) => (
                <div key={node.addr || idx} className="cv-ll-segment">
                  <div className="cv-ll-node">
                    {doubly && <span className="cv-ll-ptr">{node.hasPrev ? '◀' : '∅'}</span>}
                    <span className="cv-ll-val">{node.value}</span>
                    <span className="cv-ll-ptr">{node.nextAddr ? '▶' : '∅'}</span>
                  </div>
                  <span className="cv-arrow-glyph">{doubly && idx < nodes.length - 1 ? '⇄' : '→'}</span>
                </div>
              ))
            )}
            {nodes.length > 0 && <span className="cv-null-pill">NULL</span>}
          </div>
        )}

        {kind === 'tree' && <BinaryTreeSvg root={tree} />}

        {kind === 'graph' && <GraphSvg graph={graph} />}

        {kind === 'set' && (
          <div className="cv-set-chips">
            {items.length === 0 ? (
              <div className="cv-empty-inline">{ui('빈 집합')}</div>
            ) : (
              items.slice(0, 24).map((val, idx) => <span key={idx} className="cv-set-chip">{val}</span>)
            )}
          </div>
        )}

        {(kind === 'dict' || kind === 'hash-map' || kind === 'tree-map') && (
          <div className="cv-map-list">
            {entries.length === 0 ? (
              <div className="cv-empty-inline">{ui('빈 맵')}</div>
            ) : (
              entries.slice(0, 16).map((entry, idx) => (
                <div key={idx} className="cv-map-row">
                  {entry.bucket !== undefined && <span className="cv-bucket-tag">B{entry.bucket}</span>}
                  <span className="cv-map-key">{entry.key}</span>
                  <span className="cv-arrow-glyph">→</span>
                  <span className="cv-map-val">{entry.value}</span>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </article>
  );
}

export default function DataStructureView({ structures = [] }) {
  useUiLocale();
  if (!structures.length) {
    return (
      <div className="cv-empty-panel">
        <p>{ui('이 실행 단계에서 인식된 표준 라이브러리 자료구조가 아직 없습니다.')}</p>
        <small>{ui('Python(list·deque·heapq·dict·set), C++ STL(vector·stack·queue·priority_queue·map·list), Java JCF(ArrayList·LinkedList·PriorityQueue·HashMap·TreeMap)를 자동 인식합니다.')}</small>
      </div>
    );
  }
  return (
    <div className="cv-structures-grid">
      {structures.map((structure, idx) => (
        <StructureCard key={`${structure.name}-${structure.addr || idx}`} structure={structure} />
      ))}
    </div>
  );
}
