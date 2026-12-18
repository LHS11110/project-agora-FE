import { useState } from 'react';
import { ui } from '../../i18n/locale.js';
import { useUiLocale } from '../../i18n/useUiLocale.js';

function ProofTreeSvg({ tree = [] }) {
  if (!tree.length) return null;
  const childrenByParent = new Map();
  let root = tree[0];
  for (const node of tree) {
    if (!node.parentId) root = node;
    const key = node.parentId || '__root__';
    if (!childrenByParent.has(key)) childrenByParent.set(key, []);
    childrenByParent.get(key).push(node);
  }

  const width = 340;
  const positioned = [];
  const edges = [];

  const layout = (node, depth, minX, maxX) => {
    if (!node || depth > 5) return null;
    const x = (minX + maxX) / 2;
    const y = depth * 54 + 24;
    const item = { ...node, x, y };
    positioned.push(item);
    const kids = childrenByParent.get(node.id) || [];
    if (kids.length) {
      const span = (maxX - minX) / kids.length;
      kids.forEach((child, idx) => {
        const res = layout(child, depth + 1, minX + idx * span, minX + (idx + 1) * span);
        if (res) edges.push({ x1: x, y1: y + 14, x2: res.x, y2: res.y - 14 });
      });
    }
    return item;
  };
  layout(root, 0, 10, width - 10);
  const maxY = positioned.reduce((m, n) => Math.max(m, n.y), 24);

  return (
    <svg className="cv-svg-diagram cv-proof-tree-svg" viewBox={`0 0 ${width} ${maxY + 30}`} role="img" aria-label={ui('Lean 4 증명 트리')}>
      {edges.map((e, i) => <line key={i} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} className="cv-svg-edge" />)}
      {positioned.map(n => (
        <g key={n.id} transform={`translate(${n.x}, ${n.y})`}>
          <rect x="-54" y="-15" width="108" height="30" rx="7" className={`cv-proof-node is-${n.status}`} />
          <text textAnchor="middle" dominantBaseline="central" className="cv-proof-node-label">
            {`${n.status === 'solved' ? '✓ ' : n.status === 'active' ? '● ' : '○ '}${String(n.label).slice(0, 14)}`}
          </text>
        </g>
      ))}
    </svg>
  );
}

export default function ProofStateView({ proof }) {
  useUiLocale();
  const [selectedGoalIdx, setSelectedGoalIdx] = useState(0);

  if (!proof) {
    return (
      <div className="cv-empty-panel">
        <p>{ui('Lean 4 정리(theorem/lemma)와 전술(by ...)을 작성하면 증명 목표와 트리가 시각화됩니다.')}</p>
      </div>
    );
  }

  const goals = proof.goals || [];
  const safeIdx = Math.min(selectedGoalIdx, Math.max(0, goals.length - 1));
  const activeGoal = goals[safeIdx] || null;
  const bindings = proof.bindings || [];

  return (
    <div className="cv-proof-layout">
      {/* Applied Tactic & Status */}
      <div className={`cv-proof-banner${proof.completed ? ' is-complete' : ''}`}>
        <div className="cv-proof-banner-head">
          <code className="cv-tactic-pill">{proof.tactic}</code>
          <span className={`cv-proof-status${proof.completed ? ' is-complete' : ''}`}>
            {proof.completed
              ? ui('모든 목표 증명 완료')
              : ui('남은 목표 {count}개', { count: goals.length })}
          </span>
        </div>
        {proof.explanation && <p className="cv-proof-explain">{proof.explanation}</p>}
      </div>

      {/* Active Goal Context (Lean 4 Infoview) */}
      <section className="cv-proof-card">
        <header className="cv-mem-head">
          <strong>{ui('증명 목표 상태 (Tactic State)')}</strong>
          {goals.length > 1 && (
            <div className="cv-goal-tabs">
              {goals.map((g, i) => (
                <button
                  key={g.id}
                  type="button"
                  className={`cv-goal-tab${i === safeIdx ? ' is-active' : ''}`}
                  onClick={() => setSelectedGoalIdx(i)}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}
        </header>

        {proof.completed ? (
          <div className="cv-proof-done-box">
            <strong>✓ Goals accomplished!</strong>
            <span>{ui('{name} 정리가 성공적으로 증명되었습니다.', { name: proof.theoremName })}</span>
          </div>
        ) : activeGoal ? (
          <div className="cv-goal-box">
            <div className="cv-goal-label">{activeGoal.label}</div>
            <div className="cv-hyps-list">
              {activeGoal.hyps.length === 0 ? (
                <div className="cv-empty-inline">{ui('로컬 가정 없음')}</div>
              ) : (
                activeGoal.hyps.map((h, i) => (
                  <div key={`${h.name}-${i}`} className={`cv-hyp-row${h.isNew ? ' is-new' : ''}`}>
                    <span className="cv-hyp-name">{h.name}</span>
                    <span className="cv-hyp-colon">:</span>
                    <code className="cv-hyp-type">{h.type}</code>
                    {h.isNew && <span className="cv-diff-tag is-new">{ui('도입')}</span>}
                  </div>
                ))
              )}
            </div>
            <div className="cv-turnstile-box">
              <span className="cv-turnstile">⊢</span>
              <code className="cv-goal-target">{activeGoal.target}</code>
            </div>
          </div>
        ) : (
          <div className="cv-empty-inline">{ui('활성 증명 목표 없음')}</div>
        )}
      </section>

      {/* Visual Proof Tree */}
      {proof.tree?.length > 0 && (
        <section className="cv-proof-card">
          <header className="cv-mem-head">
            <strong>{ui('증명 분기 트리 (Proof Tree)')}</strong>
            <span className="cv-meta-pill">{proof.tree.length}</span>
          </header>
          <ProofTreeSvg tree={proof.tree} />
        </section>
      )}

      {/* Definitions & Evaluated Expressions */}
      {bindings.length > 0 && (
        <section className="cv-proof-card">
          <header className="cv-mem-head">
            <strong>{ui('정의 및 변수 상태 (def / let / #eval)')}</strong>
            <span className="cv-meta-pill">{bindings.length}</span>
          </header>
          <div className="cv-var-rows">
            {bindings.map((b, i) => (
              <div key={`${b.name}-${i}`} className="cv-var-row">
                <div className="cv-var-left">
                  <span className="cv-var-name">{b.name}</span>
                  <span className="cv-type-pill">{b.type}</span>
                </div>
                <div className="cv-var-right">
                  <code className="cv-var-val">{b.value}</code>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
