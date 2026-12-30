import { useEffect, useRef, useState } from 'react';

interface BackStackEntry {
  id: number;
  onBack: () => void;
  poppedByBrowser: boolean;
}

const backStack: BackStackEntry[] = [];
let nextLayerId = 1;
let ignoreNextPopCount = 0;
let listenerBound = false;

let rootGuardEnabled = false;
let rootGuardSeeded = false;
let lastRootBackAt = 0;
let rootExitTimer: number | null = null;
const rootExitSubscribers = new Set<(visible: boolean) => void>();

function notifyRootExit(visible: boolean) {
  rootExitSubscribers.forEach((fn) => fn(visible));
}

function isTouchOrStandaloneMobile(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    const isCoarsePointer = window.matchMedia('(pointer: coarse)').matches;
    const isNarrowViewport = window.innerWidth <= 1024;
    return isStandalone || (isCoarsePointer && isNarrowViewport);
  } catch {
    return false;
  }
}

function currentUrl(): string {
  return window.location.href;
}

function seedRootGuardIfNeeded() {
  if (typeof window === 'undefined' || !rootGuardEnabled || rootGuardSeeded) return;
  if (!isTouchOrStandaloneMobile()) return;
  try {
    const state = window.history.state;
    if (state && (state.__nissanRootGuard || state.__nissanAppActive || state.__nissanBack)) {
      rootGuardSeeded = true;
      return;
    }
    const baseState = state && typeof state === 'object' ? { ...state } : {};
    window.history.replaceState({ ...baseState, __nissanRootGuard: true }, '', currentUrl());
    window.history.pushState({ ...baseState, __nissanAppActive: true }, '', currentUrl());
    rootGuardSeeded = true;
  } catch {
    // Ignore history API restrictions
  }
}

function handleGlobalPopState(event: PopStateEvent) {
  if (ignoreNextPopCount > 0) {
    ignoreNextPopCount -= 1;
    return;
  }

  // 1) If any overlay, modal, sub-view, or secondary mobile tab is open, close ONLY the topmost one
  if (backStack.length > 0) {
    const top = backStack.pop()!;
    top.poppedByBrowser = true;
    top.onBack();
    return;
  }

  // 2) At the root screen on mobile/PWA, require a second Back gesture within 2.2s to exit
  if (rootGuardEnabled && isTouchOrStandaloneMobile() && event.state?.__nissanRootGuard) {
    const now = Date.now();
    if (now - lastRootBackAt < 2200) {
      lastRootBackAt = 0;
      notifyRootExit(false);
      if (rootExitTimer) {
        window.clearTimeout(rootExitTimer);
        rootExitTimer = null;
      }
      // Allow the browser/OS to exit naturally on second back press
      window.history.back();
      return;
    }
    lastRootBackAt = now;
    notifyRootExit(true);
    if (rootExitTimer) window.clearTimeout(rootExitTimer);
    rootExitTimer = window.setTimeout(() => {
      notifyRootExit(false);
      rootExitTimer = null;
    }, 2200);
    try {
      const baseState =
        event.state && typeof event.state === 'object' ? { ...event.state } : {};
      delete baseState.__nissanRootGuard;
      window.history.pushState({ ...baseState, __nissanAppActive: true }, '', currentUrl());
    } catch {
      // Ignore history errors
    }
  }
}

function ensurePopStateListener() {
  if (typeof window === 'undefined' || listenerBound) return;
  window.addEventListener('popstate', handleGlobalPopState);
  listenerBound = true;
}

/**
 * Connects an in-app UI layer (modal, drawer, sub-view, or mobile tab) to the Android/iOS
 * hardware/swipe Back gesture so returning closes the layer instead of exiting the app.
 */
export function useBackHandler(active: boolean, onBack: () => void) {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    ensurePopStateListener();

    const entry: BackStackEntry = {
      id: nextLayerId++,
      onBack: () => onBackRef.current(),
      poppedByBrowser: false,
    };
    backStack.push(entry);

    try {
      const prevState =
        window.history.state && typeof window.history.state === 'object'
          ? { ...window.history.state }
          : {};
      window.history.pushState(
        {
          ...prevState,
          __nissanBack: true,
          __nissanLayerId: entry.id,
        },
        '',
        currentUrl()
      );
    } catch {
      // Ignore history API errors
    }

    return () => {
      const idx = backStack.findIndex((item) => item.id === entry.id);
      if (idx !== -1) {
        backStack.splice(idx, 1);
      }
      if (!entry.poppedByBrowser) {
        try {
          if (window.history.state?.__nissanLayerId === entry.id) {
            ignoreNextPopCount += 1;
            window.history.back();
          }
        } catch {
          // Ignore history API errors
        }
      }
    };
  }, [active]);
}

/**
 * Prevents accidental exits from the root screen on mobile/PWA devices by asking
 * the user to swipe or press Back a second time within 2.2 seconds.
 */
export function useRootBackExitGuard(enabled: boolean): boolean {
  const [showToast, setShowToast] = useState(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    ensurePopStateListener();
    rootGuardEnabled = true;
    rootExitSubscribers.add(setShowToast);
    seedRootGuardIfNeeded();

    return () => {
      rootExitSubscribers.delete(setShowToast);
      if (rootExitSubscribers.size === 0) {
        rootGuardEnabled = false;
      }
      if (rootExitTimer) {
        window.clearTimeout(rootExitTimer);
        rootExitTimer = null;
      }
    };
  }, [enabled]);

  return showToast;
}
