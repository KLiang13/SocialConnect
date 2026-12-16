'use client';

import { useSyncExternalStore } from 'react';
import { themeKey } from '../theme';

type Theme = 'system' | 'light' | 'dark';
const preferenceChanged = 'socialconnect-theme-changed';
let temporaryPreference: Theme = 'system';

function readPreference(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return temporaryPreference;
  }
}

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(preferenceChanged, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(preferenceChanged, listener);
  };
}

function systemPreference(): Theme {
  return 'system';
}

export function ThemeControl() {
  const preference = useSyncExternalStore(subscribe, readPreference, systemPreference);
  function setPreference(value: Theme) {
    temporaryPreference = value;
    try { localStorage.setItem(themeKey, value); } catch {}
    document.documentElement.dataset.theme = value === 'system'
      ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : value;
    window.dispatchEvent(new Event(preferenceChanged));
  }

  return <section className="identity-form" aria-labelledby="theme-title">
    <h2 id="theme-title">Giao diện</h2>
    <label htmlFor="theme-preference">Chủ đề</label>
    <select id="theme-preference" value={preference} onChange={event => setPreference(event.currentTarget.value as Theme)}>
      <option value="system">Theo hệ thống</option>
      <option value="light">Sáng</option>
      <option value="dark">Tối</option>
    </select>
  </section>;
}
