export const THEME_STORAGE_KEY = 'agora_canvas_theme';

export function readStoredTheme() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function applyDocumentTheme(nextTheme) {
  const theme = nextTheme === 'dark' ? 'dark' : 'light';
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme;
  }
  return theme;
}

export function persistTheme(nextTheme) {
  const theme = applyDocumentTheme(nextTheme);
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch { /* ignore storage errors */ }
  return theme;
}
