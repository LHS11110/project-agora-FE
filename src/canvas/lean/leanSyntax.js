// Lean 4 syntax shared by the read-only code view (SyntaxCode) and the Monaco
// editor. Lean has no bundled Monaco grammar, and the generic tokenizer misreads
// it: `#eval` is not a comment, `--` and nested `/- -/` are, and `'` belongs to names.

export const LEAN_LANGUAGES = new Set(['lean4', 'lean']);
export const isLeanLanguage = language => LEAN_LANGUAGES.has(String(language || '').toLowerCase());

export const LEAN_KEYWORDS = [
  'abbrev', 'axiom', 'by', 'calc', 'class', 'decreasing_by', 'def', 'deriving', 'do', 'else', 'end',
  'example', 'export', 'extends', 'for', 'fun', 'have', 'if', 'import', 'in', 'inductive', 'instance',
  'let', 'match', 'mutual', 'namespace', 'noncomputable', 'open', 'opaque', 'partial', 'private',
  'protected', 'return', 'section', 'set_option', 'show', 'structure', 'termination_by', 'then',
  'theorem', 'lemma', 'unsafe', 'universe', 'variable', 'where', 'with', 'mut', 'unless', 'try', 'catch',
  'finally', 'break', 'continue', 'at', 'from', 'suffices', 'obtain', 'using', 'macro', 'syntax',
  'macro_rules', 'elab', 'notation', 'infix', 'infixl', 'infixr', 'prefix', 'postfix', 'attribute',
  'local', 'scoped', 'omit', 'include', 'Type', 'Sort', 'Prop', 'λ',
];
// Common tactics and proof terms are shown like functions: they drive the proof state.
export const LEAN_TACTICS = [
  'rfl', 'simp', 'simp_all', 'omega', 'decide', 'exact', 'apply', 'intro', 'intros', 'rintro', 'cases',
  'rcases', 'induction', 'constructor', 'rw', 'rewrite', 'unfold', 'refine', 'exists', 'use', 'left',
  'right', 'contradiction', 'exfalso', 'assumption', 'trivial', 'sorry', 'admit', 'linarith', 'ring',
  'norm_num', 'aesop', 'first', 'repeat', 'all_goals', 'any_goals', 'focus', 'next', 'case', 'specialize',
  'generalize', 'subst', 'injection', 'funext', 'congr', 'ext', 'calc', 'change', 'clear', 'split',
  'exact?', 'apply?', 'show_term', 'native_decide', 'nofun', 'nomatch', 'symm', 'trans',
];
const KEYWORD_SET = new Set(LEAN_KEYWORDS);
const TACTIC_SET = new Set(LEAN_TACTICS);
const CONSTANTS = new Set(['true', 'false', 'True', 'False']);

const IDENT = String.raw`[A-Za-z_\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF\u2100-\u214F][\w'!?\u00C0-\u024F\u0370-\u03FF\u1F00-\u1FFF\u2080-\u209C\u2100-\u214F]*`;
const TOKEN_RE = new RegExp([
  String.raw`--[^\r\n]*`, // line comment
  String.raw`/-`, // block comment start (handled by the caller)
  String.raw`"(?:\\.|[^"\\\r\n])*"`, // string
  String.raw`'(?:\\.|[^'\\\r\n])'`, // character
  String.raw`#[a-z_]+`, // command: #eval, #check, #print, #reduce
  String.raw`@\[[^\]\r\n]*\]`, // attribute
  String.raw`\b(?:0[xXbBoO][\da-fA-F_]+|\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\b`,
  `${IDENT}(?:\\.${IDENT})*`,
  String.raw`:=|=>|->|<-|<;>|\|>\.|\|>|<\||::|[=<>!+\-*/%&|^~?$]{2,}`, // before single punctuation: `:=` is one operator
  String.raw`[()[\]{}⟨⟩,:;.]`,
  String.raw`[=<>!+\-*/%&|^~?$]|[→←↔∀∃¬∧∨⊢≠≤≥×∘∣∈∉⊆∪∩·λΠΣ]`,
  String.raw`\s+`,
].join('|'), 'gu');

/** Tokenize one line. `depth` is the open `/- -/` nesting carried between lines. */
export function tokenizeLeanLine(line, depth = 0) {
  const spans = [];
  let index = 0;
  const push = (kind, text) => { if (text) spans.push({ kind, text }); };
  while (index < line.length) {
    if (depth > 0) {
      const start = index;
      while (index < line.length && depth > 0) {
        if (line.startsWith('/-', index)) { depth += 1; index += 2; }
        else if (line.startsWith('-/', index)) { depth -= 1; index += 2; }
        else index += 1;
      }
      push('comment', line.slice(start, index));
      continue;
    }
    TOKEN_RE.lastIndex = index;
    const match = TOKEN_RE.exec(line);
    if (!match) { push('plain', line.slice(index)); break; }
    if (match.index > index) push('plain', line.slice(index, match.index));
    const text = match[0];
    index = match.index + text.length;
    if (text === '/-') { push('comment', text); depth = 1; continue; }
    push(leanTokenKind(text, line, index), text);
  }
  return { spans: mergeComments(spans), depth };
}

function mergeComments(spans) {
  const merged = [];
  for (const span of spans) {
    const last = merged[merged.length - 1];
    if (last && last.kind === 'comment' && span.kind === 'comment') last.text += span.text;
    else merged.push({ ...span });
  }
  return merged;
}

function leanTokenKind(text, line, end) {
  const first = text[0];
  if (/^\s/u.test(text)) return 'plain';
  if (text.startsWith('--')) return 'comment';
  if (first === '"' || (first === "'" && text.length > 1)) return 'string';
  if (first === '#') return 'keyword';
  if (first === '@') return 'attribute';
  if (/^\d/u.test(text)) return 'number';
  if (/^[()[\]{}⟨⟩,:;.]$/u.test(text)) return 'punctuation';
  if (KEYWORD_SET.has(text)) return 'keyword';
  if (TACTIC_SET.has(text) || CONSTANTS.has(text)) return 'function';
  if (/^[^\p{L}_]/u.test(text)) return 'operator';
  const last = text.slice(text.lastIndexOf('.') + 1);
  if (/^\p{Lu}/u.test(last)) return 'type';
  if (/^\s*\(/u.test(line.slice(end))) return 'function';
  return 'plain';
}

/** Monarch grammar for the editor, with the same token classes as the read-only view. */
export const leanMonarch = {
  defaultToken: '',
  keywords: LEAN_KEYWORDS,
  tactics: LEAN_TACTICS,
  tokenizer: {
    root: [
      [/^%%(?:lean4|rocq)\b.*$/, 'comment'],
      [/--.*$/, 'comment'],
      [/\/-/, 'comment', '@comment'],
      [/"/, 'string', '@string'],
      [/'(?:\\.|[^'\\])'/, 'string'],
      [/#[a-z_]+/, 'keyword'],
      [/@\[[^\]]*\]/, 'attribute.name'],
      [/\d+(?:\.\d+)?/, 'number'],
      [/[A-Za-z_\u00C0-\u024F\u0370-\u03FF][\w'!?\u00C0-\u024F\u0370-\u03FF\u2080-\u209C]*/, {
        cases: { '@keywords': 'keyword', '@tactics': 'predefined', '[A-Z].*': 'type', '@default': 'identifier' },
      }],
      [/[()[\]{}⟨⟩]/, 'delimiter'],
      [/:=|=>|->|<-|[=<>!+\-*/%&|^~?$]+|[→←↔∀∃¬∧∨⊢≠≤≥×∘∣∈∉⊆∪∩·λΠΣ]/, 'operator'],
    ],
    comment: [
      [/[^/-]+/, 'comment'],
      [/\/-/, 'comment', '@push'],
      [/-\//, 'comment', '@pop'],
      [/[/-]/, 'comment'],
    ],
    string: [
      [/[^\\"]+/, 'string'],
      [/\\./, 'string'],
      [/"/, 'string', '@pop'],
    ],
  },
};

export const leanConfiguration = {
  comments: { lineComment: '--', blockComment: ['/-', '-/'] },
  brackets: [['{', '}'], ['[', ']'], ['(', ')'], ['⟨', '⟩']],
  autoClosingPairs: [
    { open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' },
    { open: '⟨', close: '⟩' }, { open: '"', close: '"', notIn: ['string', 'comment'] },
  ],
  surroundingPairs: [{ open: '(', close: ')' }, { open: '[', close: ']' }, { open: '{', close: '}' }, { open: '⟨', close: '⟩' }],
};

// Editors without a Lean input method can still write common symbols: `\to` + space → `→`.
export const LEAN_ABBREVIATIONS = {
  to: '→', r: '→', l: '←', iff: '↔', forall: '∀', all: '∀', exists: '∃', ex: '∃', not: '¬', neg: '¬',
  and: '∧', or: '∨', ne: '≠', le: '≤', ge: '≥', times: '×', comp: '∘', circ: '∘', in: '∈', notin: '∉',
  sub: '⊆', subseteq: '⊆', cup: '∪', cap: '∩', lam: 'λ', fun: 'λ', '<': '⟨', '>': '⟩', N: 'ℕ', Z: 'ℤ',
  Q: 'ℚ', R: 'ℝ', a: 'α', b: 'β', g: 'γ', vdash: '⊢', '.': '·', x: '×',
};
