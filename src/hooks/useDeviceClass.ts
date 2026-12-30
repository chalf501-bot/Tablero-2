import { useEffect, useState } from 'react';

export type DeviceClass = 'phone' | 'tablet' | 'desktop';

function detectDeviceClass(): DeviceClass {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'desktop';
  }
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const maxTouchPoints = navigator.maxTouchPoints || 0;

  // Explicit tablet detection (iPad, iPadOS masquerading as Mac, Android tablets without "Mobile")
  const isTabletUA =
    /iPad|Tablet|PlayBook|Silk/i.test(ua) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua)) ||
    (platform === 'MacIntel' && maxTouchPoints > 1);

  if (isTabletUA) {
    return 'tablet';
  }

  // Explicit phone UA detection (works in both portrait and landscape orientations)
  const isPhoneUA = /iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|IEMobile|Opera Mini/i.test(
    ua
  );
  if (isPhoneUA) {
    return 'phone';
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  // Narrow viewport fallback (e.g. mobile preview or small phone browsers)
  if (vw < 640 || (maxTouchPoints > 1 && Math.min(vw, vh) < 600)) {
    return 'phone';
  }
  if (maxTouchPoints > 1 && vw <= 1280) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Automatically classifies the current device into 'phone', 'tablet', or 'desktop'.
 * Updates reactively on resize / orientation change without requiring any manual toggle.
 */
export function useDeviceClass(): DeviceClass {
  const [deviceClass, setDeviceClass] = useState<DeviceClass>(() => detectDeviceClass());

  useEffect(() => {
    const update = () => {
      const next = detectDeviceClass();
      setDeviceClass((prev) => (prev === next ? prev : next));
    };
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);

  return deviceClass;
}
