'use client';

const channelName = 'socialconnect-auth';
const tabId = typeof window === 'undefined' ? '' : crypto.randomUUID();

/** Tell other tabs to discard their mounted data after the cookie identity changes. */
export function notifyAuthChange() {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage({ type: 'changed', tabId });
  channel.close();
}

export function watchAuthChange(onChange: () => void) {
  if (typeof BroadcastChannel === 'undefined') return () => undefined;
  const channel = new BroadcastChannel(channelName);
  channel.onmessage = event => {
    if (event.data?.type === 'changed' && event.data.tabId !== tabId) onChange();
  };
  return () => channel.close();
}
