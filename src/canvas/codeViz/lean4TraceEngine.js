// Educational Lean 4 Proof State, Tactic Stepper, Goal Context, and Proof Tree Engine.
// Supports theorem/lemma/example/def/#eval parsing and real-VM goal output merging.

function splitBinders(headerParams = '') {
  const hyps = [];
  const matches = headerParams.matchAll(/\(([^()]+)\)|\{([^{}]+)\}|\[([^\[\]]+)\]/g);
  for (const m of matches) {
    const inner = (m[1] || m[2] || m[3] || '').trim();
    const colon = inner.indexOf(':');
    if (colon < 0) continue;
    const names = inner.slice(0, colon).trim().split(/\s+/).filter(Boolean);
    const type = inner.slice(colon + 1).trim();
    for (const name of names) {
      hyps.push({ name, type, isNew: false });
    }
  }
  return hyps;
}

function replaceIdent(expr, ident, replacement) {
  const escaped = ident.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(expr || '').replace(new RegExp(`\\b${escaped}\\b`, 'g'), replacement);
}

function splitTopLevelArrow(target) {
  const arrow = target.indexOf('→');
  if (arrow >= 0) return [target.slice(0, arrow).trim(), target.slice(arrow + 1).trim()];
  const ascii = target.indexOf('->');
  if (ascii >= 0) return [target.slice(0, ascii).trim(), target.slice(ascii + 2).trim()];
  return null;
}

function splitTopLevelConj(target) {
  const sym = target.includes('∧') ? '∧' : target.includes('/\\') ? '/\\' : target.includes('↔') ? '↔' : null;
  if (!sym) return null;
  const idx = target.indexOf(sym);
  return [target.slice(0, idx).trim(), target.slice(idx + sym.length).trim(), sym];
}

function simplifyTarget(target, hyps = [], extraLemmas = []) {
  let next = String(target || '').trim();
  // Basic algebraic & list simplifications for educational Lean 4 proofs
  next = next.replace(/\(\s*0\s*\+\s*0\s*\)/g, '0');
  next = next.replace(/\b0\s*\+\s*0\b/g, '0');
  next = next.replace(/\(\s*\[\]\s*\+\+\s*([^()]+)\)/g, '$1');
  next = next.replace(/\[\]\s*\+\+\s*([A-Za-z_]\w*)/g, '$1');
  next = next.replace(/\(\s*([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)\s*\)\s*\+\+\s*([A-Za-z_]\w*)/g, '$1 :: ($2 ++ $3)');
  // Apply equality hypotheses mentioned in `simp [ih]` or `rw [h]`
  for (const lemma of extraLemmas) {
    const clean = lemma.replace(/^←\s*/, '').trim();
    const reversed = lemma.trim().startsWith('←');
    const hyp = hyps.find(h => h.name === clean);
    if (hyp && hyp.type.includes('=')) {
      const [lhs, rhs] = hyp.type.split('=').map(s => s.trim());
      const from = reversed ? rhs : lhs;
      const to = reversed ? lhs : rhs;
      if (from && next.includes(from)) {
        next = next.split(from).join(to);
      }
    }
  }
  return next;
}

function isTriviallyReflexive(target) {
  const eqIdx = target.indexOf('=');
  if (eqIdx < 0) return false;
  const lhs = target.slice(0, eqIdx).trim().replace(/\s+/g, ' ');
  const rhs = target.slice(eqIdx + 1).trim().replace(/\s+/g, ' ');
  return lhs === rhs || lhs === `(${rhs})` || `(${lhs})` === rhs;
}

function evaluateSimpleLeanExpr(expr, defs) {
  const s = String(expr || '').trim();
  const call = /^([A-Za-z_]\w*)\s+(-?\d+)$/.exec(s);
  if (call && defs.has(call[1])) {
    const def = defs.get(call[1]);
    const n = Number(call[2]);
    if (def.param && def.body) {
      const body = replaceIdent(def.body, def.param, String(n));
      if (/^[\d\s+\-*()]+$/.test(body)) {
        try {
          // Safe arithmetic-only evaluator (digits and +-*() only)
          const tokens = body.match(/\d+|[+\-*()]/g) || [];
          let pos = 0;
          const parseAdd = () => {
            let v = parseMul();
            while (tokens[pos] === '+' || tokens[pos] === '-') {
              const op = tokens[pos++];
              v = op === '+' ? v + parseMul() : v - parseMul();
            }
            return v;
          };
          const parseMul = () => {
            let v = parseAtom();
            while (tokens[pos] === '*') { pos++; v *= parseAtom(); }
            return v;
          };
          const parseAtom = () => {
            if (tokens[pos] === '(') { pos++; const v = parseAdd(); pos++; return v; }
            return Number(tokens[pos++] || 0);
          };
          return String(parseAdd());
        } catch { /* fallback */ }
      }
    }
  }
  return s;
}

export function traceLean4Code(source = '') {
  const rawLines = String(source || '').replace(/\r\n?/g, '\n').split('\n');
  const defs = new Map();
  const bindings = [];
  const stdoutLines = [];
  const steps = [];

  let theorem = null; // { name, line, target, hyps }
  let inProof = false;
  let proofIndent = 0;
  let nodeSeq = 1;
  let proofNodes = []; // { id, parentId, label, tactic, target, status: 'active'|'open'|'solved' }
  let goals = []; // active goal stack: { id, label, hyps, target }

  const cloneGoals = () => goals.map(g => ({
    id: g.id,
    label: g.label,
    target: g.target,
    hyps: g.hyps.map(h => ({ ...h })),
  }));

  const cloneTree = () => proofNodes.map(n => ({ ...n }));

  const recordStep = (line, tactic, explanation) => {
    const activeGoal = goals[0] || null;
    const frames = [
      {
        name: theorem ? `theorem ${theorem.name}` : 'Lean 4 Context',
        line,
        vars: [
          ...bindings.map(b => ({ name: b.name, type: b.type, value: b.value, status: b.isNew ? 'new' : 'same' })),
          ...(activeGoal ? activeGoal.hyps.map(h => ({ name: h.name, type: h.type, value: h.type, status: h.isNew ? 'new' : 'same' })) : []),
        ],
      },
    ];
    steps.push({
      step: steps.length + 1,
      line,
      note: tactic,
      frames,
      structures: [],
      heap: [],
      stdout: stdoutLines.join('\n'),
      proof: {
        theoremName: theorem?.name || 'Proof',
        tactic,
        explanation,
        completed: Boolean(theorem) && goals.length === 0,
        goals: cloneGoals(),
        tree: cloneTree(),
        bindings: bindings.map(b => ({ name: b.name, type: b.type, value: b.value })),
      },
    });
    // Reset `isNew` flags after recording step
    for (const g of goals) for (const h of g.hyps) h.isNew = false;
    for (const b of bindings) b.isNew = false;
  };

  const closeActiveGoal = () => {
    const finished = goals.shift();
    if (finished) {
      const node = proofNodes.find(n => n.id === finished.id);
      if (node) node.status = 'solved';
    }
    if (goals[0]) {
      const nextNode = proofNodes.find(n => n.id === goals[0].id);
      if (nextNode) nextNode.status = 'active';
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const raw = rawLines[i];
    const line = raw.replace(/--.*$/, '').trim();
    if (!line) continue;
    const indent = raw.match(/^ */)[0].length;

    // `def name (x : T) : R := body`
    const defMatch = /^def\s+([A-Za-z_]\w*)\s*(?:\(([^)]+)\))?\s*:\s*([^:=]+?)\s*:=\s*(.+)$/.exec(line);
    if (defMatch) {
      const [, name, rawParam, retType, body] = defMatch;
      const paramName = rawParam ? rawParam.split(':')[0].trim() : '';
      const paramType = rawParam && rawParam.includes(':') ? rawParam.split(':')[1].trim() : '';
      defs.set(name, { name, param: paramName, paramType, retType: retType.trim(), body: body.trim() });
      bindings.push({
        name,
        type: paramType ? `${paramType} → ${retType.trim()}` : retType.trim(),
        value: body.trim(),
        isNew: true,
      });
      recordStep(lineNo, `def ${name}`, `정의 ${name} : ${retType.trim()} 등록`);
      continue;
    }

    // `#eval expr`
    const evalMatch = /^#eval\s+(.+)$/.exec(line);
    if (evalMatch) {
      const val = evaluateSimpleLeanExpr(evalMatch[1], defs);
      stdoutLines.push(val);
      bindings.push({ name: `#eval ${evalMatch[1].trim()}`, type: 'eval', value: val, isNew: true });
      recordStep(lineNo, line, `식 평가 결과: ${val}`);
      continue;
    }

    // `#check expr`
    const checkMatch = /^#check\s+(.+)$/.exec(line);
    if (checkMatch) {
      const expr = checkMatch[1].trim();
      const def = defs.get(expr);
      const out = def ? `${expr} : ${def.paramType ? `${def.paramType} → ` : ''}${def.retType}` : `${expr} : Type`;
      stdoutLines.push(out);
      recordStep(lineNo, line, `타입 검사: ${out}`);
      continue;
    }

    // `theorem / lemma / example ... : <goal> := by`
    const thmStart = /^(theorem|lemma|example)\s+([A-Za-z_][\w']*|)([\s\S]*):=(?:\s*by)?\s*$/.exec(line);
    if (thmStart && /:=\s*by\s*$/.test(line)) {
      const [, kind, name, sigRaw] = thmStart;
      // Find top-level `:` outside parentheses/braces/brackets separating binders from goal type
      let depth = 0;
      let goalColon = -1;
      for (let ci = 0; ci < sigRaw.length; ci++) {
        const ch = sigRaw[ci];
        if ('({['.includes(ch)) depth++;
        else if (')}]'.includes(ch)) depth = Math.max(0, depth - 1);
        else if (ch === ':' && depth === 0) goalColon = ci;
      }
      if (goalColon >= 0) {
        const params = sigRaw.slice(0, goalColon);
        const rawTarget = sigRaw.slice(goalColon + 1);
        const thmName = name || kind;
        const hyps = splitBinders(params).map(h => ({ ...h, isNew: true }));
        const target = rawTarget.trim();
        theorem = { name: thmName, line: lineNo, target, hyps };
        const rootId = `g${nodeSeq++}`;
        proofNodes = [{ id: rootId, parentId: null, label: thmName, tactic: `${kind} ${thmName}`, target, status: 'active' }];
        goals = [{ id: rootId, label: thmName, hyps, target }];
        inProof = true;
        proofIndent = indent;
        recordStep(lineNo, `${kind} ${thmName}`, `초기 증명 목표 ⊢ ${target} 설정`);
        continue;
      }
    }

    if (!inProof) continue;
    if (indent <= proofIndent && /^(theorem|lemma|example|def|#eval|#check|inductive|structure)\b/.test(line)) {
      inProof = false;
      i--;
      continue;
    }

    // Tactic branch header: `| zero =>` / `| succ k ih =>` / `| nil =>` / `| cons x rest ih =>` / `| intro hp hq =>`
    const caseArm = /^\|\s*([A-Za-z_]\w*)(?:\s+([^=]+?))?\s*=>\s*(.*)$/.exec(line);
    if (caseArm) {
      const [, ctor, rawBinders, inlineTactic] = caseArm;
      const matchingIdx = goals.findIndex(g => g.label === `case ${ctor}` || g.label === ctor);
      if (matchingIdx > 0) {
        const [picked] = goals.splice(matchingIdx, 1);
        goals.unshift(picked);
      }
      if (goals[0]) {
        for (const n of proofNodes) if (n.status === 'active') n.status = 'open';
        const activeNode = proofNodes.find(n => n.id === goals[0].id);
        if (activeNode) activeNode.status = 'active';
        const binderNames = (rawBinders || '').trim().split(/\s+/).filter(Boolean);
        // Rename default branch binders to the user's exact names (e.g., `k ih` or `hp hq`)
        if (binderNames.length && goals[0].binderSlots?.length) {
          goals[0].binderSlots.forEach((slotIdx, bi) => {
            const nextName = binderNames[bi];
            const hyp = goals[0].hyps[slotIdx];
            if (nextName && hyp && hyp.name !== nextName) {
              const oldName = hyp.name;
              hyp.name = nextName;
              hyp.isNew = true;
              goals[0].target = replaceIdent(goals[0].target, oldName, nextName);
              for (const other of goals[0].hyps) {
                if (other !== hyp) other.type = replaceIdent(other.type, oldName, nextName);
              }
            }
          });
          if (activeNode) activeNode.target = goals[0].target;
        }
        recordStep(lineNo, `| ${ctor}${rawBinders ? ' ' + rawBinders.trim() : ''} =>`, `분기 case ${ctor} 진입 · 목표 ⊢ ${goals[0].target}`);
        if (inlineTactic && inlineTactic.trim()) {
          applyTactic(inlineTactic.trim(), lineNo);
        }
      }
      continue;
    }

    applyTactic(line, lineNo);
  }

  function applyTactic(tactic, lineNo) {
    if (!goals.length) return;
    const active = goals[0];
    const activeNode = proofNodes.find(n => n.id === active.id);

    // `induction x with` / `induction x`
    const indMatch = /^induction\s+([A-Za-z_]\w*)(?:\s+with)?$/.exec(tactic);
    if (indMatch) {
      const targetVar = indMatch[1];
      const hyp = active.hyps.find(h => h.name === targetVar);
      const isList = hyp && /^List\b/.test(hyp.type);
      const baseHyps = active.hyps.filter(h => h.name !== targetVar).map(h => ({ ...h }));
      const baseTarget = replaceIdent(active.target, targetVar, isList ? '[]' : '0');
      const baseId = `g${nodeSeq++}`;

      const elemName = isList ? 'x' : 'k';
      const tailName = isList ? 'rest' : null;
      const ihExpr = replaceIdent(active.target, targetVar, isList ? 'rest' : 'k');
      const stepHyps = active.hyps.filter(h => h.name !== targetVar).map(h => ({ ...h }));
      const binderSlots = [];
      if (isList) {
        const elemType = hyp.type.replace(/^List\s+/, '').trim() || 'α';
        binderSlots.push(stepHyps.length);
        stepHyps.push({ name: elemName, type: elemType, isNew: true });
        binderSlots.push(stepHyps.length);
        stepHyps.push({ name: tailName, type: hyp.type, isNew: true });
        binderSlots.push(stepHyps.length);
        stepHyps.push({ name: 'ih', type: ihExpr, isNew: true });
      } else {
        binderSlots.push(stepHyps.length);
        stepHyps.push({ name: elemName, type: 'Nat', isNew: true });
        binderSlots.push(stepHyps.length);
        stepHyps.push({ name: 'ih', type: ihExpr, isNew: true });
      }
      const stepTarget = replaceIdent(active.target, targetVar, isList ? `(${elemName} :: ${tailName})` : `(${elemName} + 1)`);
      const stepId = `g${nodeSeq++}`;

      if (activeNode) activeNode.status = 'solved';
      proofNodes.push(
        { id: baseId, parentId: active.id, label: isList ? 'case nil' : 'case zero', tactic, target: baseTarget, status: 'active' },
        { id: stepId, parentId: active.id, label: isList ? 'case cons' : 'case succ', tactic, target: stepTarget, status: 'open' },
      );
      goals.shift();
      goals.unshift(
        { id: baseId, label: isList ? 'case nil' : 'case zero', hyps: baseHyps, target: baseTarget, binderSlots: [] },
        { id: stepId, label: isList ? 'case cons' : 'case succ', hyps: stepHyps, target: stepTarget, binderSlots },
      );
      recordStep(lineNo, tactic, `${targetVar}에 대한 구조적 귀납법 적용 → 기저 사례와 귀납 단계 2개 하위 목표로 분기`);
      return;
    }

    // `cases h with` / `cases h`
    const casesMatch = /^cases\s+([A-Za-z_]\w*)(?:\s+with)?$/.exec(tactic);
    if (casesMatch) {
      const hName = casesMatch[1];
      const hyp = active.hyps.find(h => h.name === hName);
      const conj = hyp ? splitTopLevelConj(hyp.type) : null;
      if (conj) {
        const [leftT, rightT] = conj;
        const nextHyps = active.hyps.filter(h => h.name !== hName).map(h => ({ ...h }));
        const slot0 = nextHyps.length;
        nextHyps.push({ name: 'left', type: leftT, isNew: true });
        const slot1 = nextHyps.length;
        nextHyps.push({ name: 'right', type: rightT, isNew: true });
        const nextId = `g${nodeSeq++}`;
        if (activeNode) activeNode.status = 'solved';
        proofNodes.push({ id: nextId, parentId: active.id, label: 'case intro', tactic, target: active.target, status: 'active' });
        goals[0] = { id: nextId, label: 'case intro', hyps: nextHyps, target: active.target, binderSlots: [slot0, slot1] };
        recordStep(lineNo, tactic, `가정 ${hName} : ${hyp.type}을 두 구성 가정으로 분해`);
        return;
      }
      // Disjunction `P ∨ Q`
      if (hyp && (hyp.type.includes('∨') || hyp.type.includes('\\/'))) {
        const sep = hyp.type.includes('∨') ? '∨' : '\\/';
        const [leftT, rightT] = hyp.type.split(sep).map(s => s.trim());
        const baseHyps = active.hyps.filter(h => h.name !== hName);
        const h1 = [...baseHyps.map(h => ({ ...h })), { name: 'h1', type: leftT, isNew: true }];
        const h2 = [...baseHyps.map(h => ({ ...h })), { name: 'h2', type: rightT, isNew: true }];
        const id1 = `g${nodeSeq++}`;
        const id2 = `g${nodeSeq++}`;
        if (activeNode) activeNode.status = 'solved';
        proofNodes.push(
          { id: id1, parentId: active.id, label: 'case inl', tactic, target: active.target, status: 'active' },
          { id: id2, parentId: active.id, label: 'case inr', tactic, target: active.target, status: 'open' },
        );
        goals.shift();
        goals.unshift(
          { id: id1, label: 'case inl', hyps: h1, target: active.target, binderSlots: [h1.length - 1] },
          { id: id2, label: 'case inr', hyps: h2, target: active.target, binderSlots: [h2.length - 1] },
        );
        recordStep(lineNo, tactic, `선언 가정 ${hName}을 inl / inr 두 분기로 분할`);
        return;
      }
    }

    // `intro x y` / `intros x y`
    const introMatch = /^intros?(?:\s+(.+))?$/.exec(tactic);
    if (introMatch) {
      const names = (introMatch[1] || 'h').trim().split(/\s+/).filter(Boolean);
      for (const n of names) {
        const arrow = splitTopLevelArrow(active.target);
        if (arrow) {
          active.hyps.push({ name: n, type: arrow[0], isNew: true });
          active.target = arrow[1];
        } else if (/^∀\s*/.test(active.target)) {
          const m = /^∀\s*([A-Za-z_]\w*)\s*(?::\s*([^,]+))?,\s*(.+)$/.exec(active.target);
          if (m) {
            active.hyps.push({ name: n, type: (m[2] || 'Type').trim(), isNew: true });
            active.target = replaceIdent(m[3].trim(), m[1], n);
          }
        }
      }
      if (activeNode) activeNode.target = active.target;
      recordStep(lineNo, tactic, `전칭/함의 전제를 로컬 가정(${names.join(', ')})으로 도입`);
      return;
    }

    // `constructor`
    if (tactic === 'constructor') {
      const conj = splitTopLevelConj(active.target);
      if (conj) {
        const [leftT, rightT] = conj;
        const id1 = `g${nodeSeq++}`;
        const id2 = `g${nodeSeq++}`;
        if (activeNode) activeNode.status = 'solved';
        proofNodes.push(
          { id: id1, parentId: active.id, label: 'left goal', tactic, target: leftT, status: 'active' },
          { id: id2, parentId: active.id, label: 'right goal', tactic, target: rightT, status: 'open' },
        );
        const hypsCopy1 = active.hyps.map(h => ({ ...h }));
        const hypsCopy2 = active.hyps.map(h => ({ ...h }));
        goals.shift();
        goals.unshift(
          { id: id1, label: 'left goal', hyps: hypsCopy1, target: leftT },
          { id: id2, label: 'right goal', hyps: hypsCopy2, target: rightT },
        );
        recordStep(lineNo, tactic, `연언 목표를 ⊢ ${leftT} 와 ⊢ ${rightT} 두 하위 목표로 분할`);
        return;
      }
    }

    // `have h : T := proof`
    const haveMatch = /^have\s+([A-Za-z_]\w*)\s*:\s*([^:=]+?)(?:\s*:=\s*(.+))?$/.exec(tactic);
    if (haveMatch) {
      active.hyps.push({ name: haveMatch[1], type: haveMatch[2].trim(), isNew: true });
      recordStep(lineNo, tactic, `보조 명제 ${haveMatch[1]} : ${haveMatch[2].trim()} 추가`);
      return;
    }

    // `let x := v`
    const letMatch = /^let\s+([A-Za-z_]\w*)(?:\s*:\s*([^:=]+?))?\s*:=\s*(.+)$/.exec(tactic);
    if (letMatch) {
      active.hyps.push({ name: letMatch[1], type: (letMatch[2] || letMatch[3]).trim(), isNew: true });
      bindings.push({ name: letMatch[1], type: (letMatch[2] || 'let').trim(), value: letMatch[3].trim(), isNew: true });
      recordStep(lineNo, tactic, `로컬 바인딩 ${letMatch[1]} := ${letMatch[3].trim()} 정의`);
      return;
    }

    // `rw [a, b]`
    const rwMatch = /^rw\s*\[([^\]]+)\]/.exec(tactic);
    if (rwMatch) {
      const lemmas = rwMatch[1].split(',').map(s => s.trim()).filter(Boolean);
      const before = active.target;
      active.target = simplifyTarget(active.target, active.hyps, lemmas);
      if (activeNode) activeNode.target = active.target;
      if (isTriviallyReflexive(active.target)) {
        closeActiveGoal();
        recordStep(lineNo, tactic, `등식 치환(${lemmas.join(', ')})으로 양변 일치 → 목표 완료`);
      } else {
        recordStep(lineNo, tactic, `등식 치환(${lemmas.join(', ')}): ${before} ↦ ${active.target}`);
      }
      return;
    }

    // `simp` / `simp [...]` / `dsimp`
    const simpMatch = /^d?simp(?:\s*\[([^\]]*)\])?$/.exec(tactic);
    if (simpMatch) {
      const lemmas = (simpMatch[1] || '').split(',').map(s => s.trim()).filter(Boolean);
      active.target = simplifyTarget(active.target, active.hyps, lemmas);
      if (activeNode) activeNode.target = active.target;
      closeActiveGoal();
      recordStep(lineNo, tactic, `단순화 규칙${lemmas.length ? ` [${lemmas.join(', ')}]` : ''} 적용 → 하위 목표 증명 완료`);
      return;
    }

    // Goal-closing tactics: `rfl`, `exact ...`, `assumption`, `omega`, `ring`, `decide`, `linarith`, `trivial`, `contradiction`
    if (/^(rfl|exact\b|assumption|omega|ring|decide|linarith|trivial|contradiction|simp_all)/.test(tactic)) {
      const closingTarget = active.target;
      closeActiveGoal();
      recordStep(lineNo, tactic, `전술 '${tactic}'로 목표 ⊢ ${closingTarget} 증명 완료`);
      return;
    }

    // Fallback: record generic tactic step
    recordStep(lineNo, tactic, `전술 '${tactic}' 적용`);
  }

  if (!steps.length) {
    recordStep(1, 'init', 'Lean 4 증명 및 정의 대기 중');
  }

  return { ok: true, language: 'lean4', sourceMode: 'builtin', steps, error: null };
}
