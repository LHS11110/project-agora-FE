import test from 'node:test';
import assert from 'node:assert/strict';
import { isLeanLanguage, LEAN_ABBREVIATIONS, leanMonarch, tokenizeLeanLine } from '../src/canvas/lean/leanSyntax.js';
import { runtimeLanguages } from '../src/canvas/runtime/runtimeLanguages.js';
import { codeLanguageLabel, isCodeLanguage } from '../src/canvas/codeLanguages.js';
import { completionKeywords } from '../src/canvas/completions/keywords.js';
import { completionSnippets } from '../src/canvas/completions/snippets.js';
import { translate } from '../src/i18n/locale.js';

const kinds = line => tokenizeLeanLine(line).spans.filter(span => span.kind !== 'plain').map(span => [span.kind, span.text]);

test('Lean 4 is a runnable code object language', () => {
  assert.ok(runtimeLanguages.has('lean4'));
  assert.ok(isCodeLanguage('lean4'));
  assert.equal(codeLanguageLabel('lean4'), 'Lean 4');
  assert.ok(isLeanLanguage('lean') && isLeanLanguage('LEAN4') && !isLeanLanguage('python'));
});

test('commands, comments and primed names are tokenized as Lean reads them', () => {
  assert.deepEqual(kinds('#eval fib 10 -- prints 55'), [['keyword', '#eval'], ['number', '10'], ['comment', '-- prints 55']]);
  assert.deepEqual(kinds("theorem add_zero' (n : Nat) : n + 0 = n := by simp").slice(0, 2), [['keyword', 'theorem'], ['function', "add_zero'"]]);
  const proof = kinds("theorem add_zero' (n : Nat) : n + 0 = n := by simp");
  assert.ok(proof.some(([kind, text]) => kind === 'type' && text === 'Nat'));
  assert.ok(proof.some(([kind, text]) => kind === 'keyword' && text === 'by'));
  assert.ok(proof.some(([kind, text]) => kind === 'function' && text === 'simp'));
  assert.ok(!proof.some(([, text]) => text.includes("'") && text !== "add_zero'"), 'a prime is part of the name, not a character literal');
  assert.deepEqual(kinds('example : ∀ n, n ≥ 0 := fun _ => Nat.zero_le _').filter(([kind]) => kind === 'operator').map(([, text]) => text), ['∀', '≥', ':=', '=>']);
  assert.deepEqual(kinds('def s := "-- not a comment"'), [['keyword', 'def'], ['operator', ':='], ['string', '"-- not a comment"']]);
});

test('nested block comments carry across lines', () => {
  const first = tokenizeLeanLine('def x := 1 /- outer /- inner -/');
  assert.equal(first.depth, 1);
  assert.deepEqual(first.spans.at(-1), { kind: 'comment', text: '/- outer /- inner -/' });
  const second = tokenizeLeanLine('still comment -/ #check x', first.depth);
  assert.equal(second.depth, 0);
  assert.deepEqual(second.spans[0], { kind: 'comment', text: 'still comment -/' });
  assert.ok(second.spans.some(span => span.kind === 'keyword' && span.text === '#check'));
});

test('editor grammar, completions and abbreviations cover Lean', () => {
  assert.ok(leanMonarch.tokenizer.root.length > 0 && leanMonarch.tokenizer.comment.length > 0);
  assert.ok(completionKeywords.lean4.includes('theorem') && completionKeywords.lean4.includes('omega'));
  assert.deepEqual(completionSnippets.lean4.map(([label]) => label).slice(0, 3), ['theorem', 'def', 'main']);
  for (const [, , description] of completionSnippets.lean4) assert.ok(!/[가-힣]/.test(translate(description, 'en')), description);
  assert.equal(LEAN_ABBREVIATIONS.to, '→');
  assert.equal(LEAN_ABBREVIATIONS.forall, '∀');
  assert.equal(LEAN_ABBREVIATIONS['<'], '⟨');
});
