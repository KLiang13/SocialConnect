'use client';

import { useSyncExternalStore } from 'react';
import { themeKey } from '../theme';

type Theme = 'system' | 'light' | 'dark';
const preferenceChanged = 'socialconnect-theme-changed';
let temporaryPreference: Theme = 'light';

// Light is the default; only an explicit "dark" or "system" choice leaves it.
function readPreference(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    return saved === 'dark' || saved === 'system' ? saved : 'light';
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

function serverPreference(): Theme {
  return 'light';
}

// Previews depict each theme itself, so they use fixed values from design/tokens.json rather than the live theme.
const previews: { value: Theme; label: string; canvas: string; surface: string; line: string }[] = [
  { value: 'light', label: 'Sáng', canvas: '#F1F1F8', surface: '#FFFFFF', line: '#E2E2EE' },
  { value: 'dark', label: 'Tối', canvas: '#0B0B13', surface: '#14141F', line: '#36364E' },
  { value: 'system', label: 'Theo thiết bị', canvas: 'linear-gradient(105deg, #F1F1F8 50%, #0B0B13 50%)', surface: 'linear-gradient(105deg, #FFFFFF 50%, #14141F 50%)', line: '#9A9AB2' },
];

export function ThemeControl() {
  const preference = useSyncExternalStore(subscribe, readPreference, serverPreference);
  function setPreference(value: Theme) {
    temporaryPreference = value;
    try { localStorage.setItem(themeKey, value); } catch {}
    const dark = value === 'dark' || (value === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark-mode', dark);
    window.dispatchEvent(new Event(preferenceChanged));
  }

  return <fieldset className="grid grid-cols-3 gap-3">
    <legend className="sr-only">Chủ đề giao diện</legend>
    {previews.map(item => <label key={item.value} className="group relative flex cursor-pointer flex-col gap-2">
      <input type="radio" name="theme" value={item.value} checked={preference === item.value} onChange={() => setPreference(item.value)} className="peer sr-only" />
      <span aria-hidden="true" style={{ background: item.canvas }}
        className="flex aspect-[4/3] flex-col gap-1.5 rounded-xl p-2.5 ring-1 ring-secondary transition peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-focus-ring peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus-ring motion-reduce:transition-none">
        <span className="h-2 w-1/3 rounded-full" style={{ background: item.line }} />
        <span className="flex-1 rounded-md" style={{ background: item.surface, boxShadow: '0 0 0 1px ' + item.line }} />
      </span>
      <span className="text-center text-sm font-medium text-secondary peer-checked:font-semibold peer-checked:text-primary">{item.label}</span>
    </label>)}
  </fieldset>;
}
