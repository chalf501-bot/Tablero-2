/**
 * Subtle optional haptic feedback helper for supported mobile devices (Android/Chrome).
 * Safely no-ops on desktop browsers or devices without Vibration API support.
 */
export function hapticTap(pattern: number | number[] = 10): void {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(pattern);
    }
  } catch {
    // Ignore unsupported or blocked vibration calls
  }
}
