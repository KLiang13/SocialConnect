export const themeKey = 'socialconnect-theme';

// Runs before the body paints. Light is the default; dark only when chosen or when "system" is picked and the OS is dark.
export const initializeTheme = `(() => {
  const key = ${JSON.stringify(themeKey)};
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => {
    let preference;
    try { preference = localStorage.getItem(key); } catch {}
    const resolved = preference === 'dark' || (preference === 'system' && system.matches) ? 'dark' : 'light';
    document.documentElement.dataset.theme = resolved;
    document.documentElement.classList.toggle('dark-mode', resolved === 'dark');
  };
  apply();
  system.addEventListener('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) apply();
  });
})();`;
