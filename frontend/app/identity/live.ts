'use client';

import { useEffect, useRef } from 'react';

type LiveEvent = 'access.changed' | 'notification.changed' | 'session.revoked' | 'refresh';

export function useLiveAccess(handler: (event: LiveEvent) => void, enabled = true) {
  const latest = useRef(handler);
  useEffect(() => { latest.current = handler; }, [handler]);
  useEffect(() => {
    if (!enabled) return;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let delay = 1000;
    let connected = false;
    const emit = (event: LiveEvent) => latest.current(event);
    const refresh = () => { if (document.visibilityState === 'visible') emit('refresh'); };
    function connect() {
      const endpoint = new URL('/ws', window.location.href);
      endpoint.protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      socket = new WebSocket(endpoint);
      socket.onopen = () => { delay = 1000; if (connected) refresh(); connected = true; };
      socket.onmessage = (message: MessageEvent<string>) => {
        try {
          const event = JSON.parse(message.data).type;
          if (event === 'session.revoked') {
            disposed = true;
            window.location.replace('/login');
          } else if (event === 'access.changed' || event === 'notification.changed') emit(event);
        } catch { /* Ignore frames not understood by this client. */ }
      };
      socket.onclose = () => {
        if (disposed) return;
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 15000);
      };
    }
    connect();
    const timer = setInterval(refresh, 10000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      clearTimeout(retry);
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      socket?.close();
    };
  }, [enabled]);
}
