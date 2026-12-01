/* ---------------------------------------------------------------------------
 * Colour theme. 'system' follows the OS; 'light' and 'dark' set data-theme on
 * <html>, which the inline script in index.html also reads before first paint.
 * ------------------------------------------------------------------------- */
import { $ } from './store.js';

export const THEME_KEY = 'embedded-c-trainer-theme';
export const THEMES = ['system', 'light', 'dark'];

let theme = 'system';
try { theme = THEMES.includes(localStorage.getItem(THEME_KEY)) ? localStorage.getItem(THEME_KEY) : 'system'; } catch (_) {}
export const currentTheme = () => theme;

function applyTheme() {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  // The name contains the visible text, which on a phone is just the theme.
  $('theme-toggle').innerHTML = `<span class="theme-word">Theme: </span>${theme}`;
  $('theme-toggle').setAttribute('aria-label', `Theme: ${theme}`);
}

export function initTheme() {
  $('theme-toggle').addEventListener('click', () => {
    theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    try { localStorage.setItem(THEME_KEY, theme); } catch (_) {}
    applyTheme();
  });
  applyTheme();
}
