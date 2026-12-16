export const themeKey = 'socialconnect-theme';

// Run before the body is painted. The CSS tokens use the resolved theme.
export const initializeTheme = `(() => {
  const key = ${JSON.stringify(themeKey)};
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let preference;
    try { preference = localStorage.getItem(key); } catch {}
    document.documentElement.dataset.theme =
      preference === 'dark' || preference === 'light'
        ? preference : system.matches ? 'dark' : 'light';
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply();
  });
})();`;
