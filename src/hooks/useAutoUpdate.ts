import { useEffect, useRef } from 'react';

const CHECK_INTERVAL_MS = 30_000;
const RELOAD_GUARD_KEY = 'nissan-app-auto-reload-version';

/**
 * Automatically detects newly published app versions and safely reloads open tabs
 * while preserving the exact URL (query tokens & hash) and all localStorage data.
 * Uses sessionStorage loop protection and verifies /api/health before reloading.
 */
export function useAutoUpdate(wsServerVersion?: string | null) {
  const initialVersionRef = useRef<string | null>(null);
  const reloadingRef = useRef(false);

  const attemptSafeReload = async (nextVersion: string) => {
    if (reloadingRef.current || !nextVersion) return;
    try {
      if (sessionStorage.getItem(RELOAD_GUARD_KEY) === nextVersion) {
        // Already reloaded once for this version; avoid any reload loop
        return;
      }
    } catch {
      // Ignore storage errors
    }

    reloadingRef.current = true;
    try {
      const healthRes = await fetch('/api/health', { cache: 'no-store' });
      if (!healthRes.ok) {
        reloadingRef.current = false;
        return;
      }
      const data = (await healthRes.json().catch(() => null)) as { ok?: boolean } | null;
      if (!data?.ok) {
        reloadingRef.current = false;
        return;
      }
      try {
        sessionStorage.setItem(RELOAD_GUARD_KEY, nextVersion);
      } catch {
        // Ignore storage errors
      }
      // Preserves exact original URL, query params (access tokens), hash, and localStorage
      window.location.reload();
    } catch {
      reloadingRef.current = false;
    }
  };

  const evaluateVersion = (candidate?: string | null) => {
    const clean = (candidate || '').trim();
    if (!clean) return;
    if (!initialVersionRef.current) {
      initialVersionRef.current = clean;
      return;
    }
    if (clean !== initialVersionRef.current) {
      void attemptSafeReload(clean);
    }
  };

  useEffect(() => {
    if (wsServerVersion) {
      evaluateVersion(wsServerVersion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wsServerVersion]);

  useEffect(() => {
    let active = true;

    const checkVersion = async () => {
      if (!active || reloadingRef.current) return;
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as { version?: string } | null;
        if (!active || !data?.version) return;
        evaluateVersion(data.version);
      } catch {
        // Ignore transient offline errors
      }
    };

    void checkVersion();
    const interval = window.setInterval(() => {
      void checkVersion();
    }, CHECK_INTERVAL_MS);

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    };
    document.addEventListener('visibilitychange', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);
    window.addEventListener('online', onFocusOrVisible);

    return () => {
      active = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
      window.removeEventListener('online', onFocusOrVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
