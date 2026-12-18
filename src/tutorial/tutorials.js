import { canvasToolCategories } from '../canvas/canvasToolCatalog.js';
import { QUICK_DOCK_TOOLS, quickDockShortcut } from '../canvas/quickDockShortcuts.js';
import board from './guidesBoard.js';
import compute from './guidesCompute.js';

const guides = { ...board, ...compute };

// Names, icons and categories come from the canvas tool catalog, so the tutorial lists what the
// tool panel lists; tests/tutorials.test.js fails when a new tool has no tutorial.
export const tutorialCategories = canvasToolCategories.map(({ id, label, tools }) => ({
  id, label,
  tutorials: tools.filter(tool => guides[tool.id]).map(tool => {
    const dock = QUICK_DOCK_TOOLS.indexOf(tool.id);
    return {
      id: tool.id, label: tool.label, icon: tool.icon, categoryId: id, categoryLabel: label,
      shortcut: dock < 0 ? null : `Ctrl/⌘ + ${quickDockShortcut(dock).replace('+', ' + ')}`,
      needs: 'write', related: [], ...guides[tool.id],
    };
  }),
}));
export const tutorials = tutorialCategories.flatMap(category => category.tutorials);
const byId = new Map(tutorials.map(tutorial => [tutorial.id, tutorial]));
export const findTutorial = id => byId.get(id) || null;
export const tutorialPath = id => `/tutorial/${id}`;

/** The text of a tutorial. It is written in Korean and English; other languages read the English. */
export const tutorialText = (tutorial, locale) => tutorial[locale === 'ko' ? 'ko' : 'en'];

const LABEL = /\[\[(.+?)\]\]/g;
/** Splits text into plain parts and canvas UI labels: [{ text }, { label }]. */
export function tutorialParts(text) {
  return text.split(LABEL).map((part, index) => (index % 2 ? { label: part } : { text: part })).filter(part => part.label || part.text);
}
export const tutorialLabels = tutorial => [...JSON.stringify([tutorial.ko, tutorial.en]).matchAll(LABEL)].map(match => match[1]);

/** Categories with the tutorials whose name, category or text contains every word of the query. */
export function searchTutorials(query, locale, translate = value => value) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return tutorialCategories;
  return tutorialCategories.map(category => ({
    ...category,
    tutorials: category.tutorials.filter(tutorial => {
      const { intro } = tutorialText(tutorial, locale);
      const text = [tutorial.id, tutorial.label, translate(tutorial.label), translate(category.label), intro].join(' ').toLowerCase();
      return words.every(word => text.includes(word));
    }),
  })).filter(category => category.tutorials.length);
}
