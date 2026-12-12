'use client';

import { useEffect, useRef } from 'react';

type LiveEvent = 'access.changed' | 'notification.changed' | 'conversation.changed' |
  'message.created' | 'message.hidden' | 'receipt.changed' | 'session.revoked' | 'refresh';

type LiveSignal = { type: 'presence.changed'; data: { userId: string; online: boolean } } |
  { type: 'typing.changed'; data: { conversationId: string; userId: string; typing: boolean } };
type LiveOptions = { onReady?: () => void; onSignal?: (event: LiveSignal) => void; onDisconnect?: () => void };

export function useLiveAccess(handler: (event: LiveEvent) => void, enabled = true, options?: LiveOptions) {
  const latest = useRef(handler);
  const listeners = useRef(options);
  const active = useRef<WebSocket | undefined>(undefined);
  useEffect(() => { latest.current = handler; listeners.current = options; }, [handler, options]);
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
      active.current = socket;
      socket.onopen = () => { delay = 1000; if (connected) refresh(); connected = true; };
      socket.onmessage = (message: MessageEvent<string>) => {
        try {
          const frame = JSON.parse(message.data);
          const event = frame.type;
          if (event === 'ready') listeners.current?.onReady?.();
          if (event === 'presence.changed' && typeof frame.data?.userId === 'string' && typeof frame.data?.online === 'boolean' ||
            event === 'typing.changed' && typeof frame.data?.userId === 'string' && typeof frame.data?.conversationId === 'string' && typeof frame.data?.typing === 'boolean') {
            listeners.current?.onSignal?.(frame);
          }
          if (event === 'session.revoked') {
            disposed = true;
            window.location.replace('/login');
          } else if (event === 'access.changed' || event === 'notification.changed' ||
            event === 'conversation.changed' || event === 'message.created' ||
            event === 'message.hidden' || event === 'receipt.changed') emit(event);
        } catch { /* Ignore frames not understood by this client. */ }
      };
      socket.onclose = () => {
        if (disposed) return;
        active.current = undefined;
        listeners.current?.onDisconnect?.();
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
      active.current = undefined;
    };
  }, [enabled]);
  return active;
}
