import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { canvasToolCategories } from '../src/canvas/canvasToolCatalog.js';
import canvasMessages from '../src/i18n/canvasMessages.js';
import en from '../src/i18n/en.js';
import { findTutorial, searchTutorials, tutorialLabels, tutorialParts, tutorials } from '../src/tutorial/tutorials.js';

const toolIds = canvasToolCategories.flatMap(category => category.tools.map(tool => tool.id));

test('every canvas tool has a tutorial', () => {
  assert.deepEqual(tutorials.map(tutorial => tutorial.id), toolIds, 'write a guide in src/tutorial for the new tool');
});

test('each tutorial is complete in Korean and English', () => {
  for (const { id, ko, en: english, related, needs } of tutorials) {
    for (const text of [ko, english]) {
      assert.ok(text.intro.length > 20, `${id}: intro`);
      assert.ok(text.steps.length >= 2, `${id}: steps`);
      assert.ok(text.tips.length >= 1, `${id}: tips`);
    }
    assert.equal(ko.steps.length, english.steps.length, `${id}: the languages have different steps`);
    assert.equal(ko.tips.length, english.tips.length, `${id}: the languages have different tips`);
    assert.doesNotMatch(JSON.stringify(english).replace(/\[\[.+?\]\]/g, ''), /[가-힣]/, `${id}: Korean in the English text`);
    assert.ok(['write', 'execute', 'cluster', 'admin'].includes(needs), `${id}: needs`);
    for (const other of related) assert.ok(other !== id && findTutorial(other), `${id}: related ${other}`);
  }
});

test('labels quoted from the canvas exist in every language', () => {
  for (const tutorial of tutorials) for (const label of tutorialLabels(tutorial)) {
    assert.ok(en[label], `${tutorial.id}: no English for ${label}`);
    assert.ok(canvasMessages[label], `${tutorial.id}: no zh/ja/fr for ${label}`);
  }
});

test('each tutorial has a picture in both languages', () => {
  for (const { id } of tutorials) for (const locale of ['ko', 'en']) {
    assert.ok(existsSync(new URL(`../src/tutorial/shots/${id}.${locale}.webp`, import.meta.url)), `run scripts/capture-tutorial-shots.mjs ${id}`);
  }
});

test('text is split around the labels of the canvas', () => {
  assert.deepEqual(tutorialParts('[[저장]]을 누르면 [[완료]].'), [{ label: '저장' }, { text: '을 누르면 ' }, { label: '완료' }, { text: '.' }]);
});

test('search matches names, categories and text, and drops empty categories', () => {
  const ids = query => searchTutorials(query, 'ko').flatMap(category => category.tutorials.map(tutorial => tutorial.id));
  assert.deepEqual(ids('  '), toolIds);
  assert.ok(ids('포스트잇').includes('note'));
  assert.ok(ids('CAD').includes('cad-3d'));
  assert.deepEqual(searchTutorials('없는낱말', 'ko'), []);
});
