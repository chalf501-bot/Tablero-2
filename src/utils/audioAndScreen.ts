let audioCtx: AudioContext | null = null;

export function unlockAudio() {
  try {
    if (!audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  } catch {
    // Audio unavailable
  }
}

export function playChime() {
  try {
    unlockAudio();
    if (!audioCtx || audioCtx.state !== 'running') return;
    const ctx = audioCtx;
    const notes = [587.33, 783.99, 1046.5];
    const now = ctx.currentTime;

    for (let repeat = 0; repeat < 2; repeat++) {
      const base = now + repeat * 0.72;
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, base + i * 0.14);
        gain.gain.setValueAtTime(0.0001, base + i * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.16, base + i * 0.14 + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, base + i * 0.14 + 0.42);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(base + i * 0.14);
        osc.stop(base + i * 0.14 + 0.44);
      });
    }
  } catch {
    // Ignore audio playback failures
  }
}

export function playNotificationChime(urgent = false) {
  try {
    unlockAudio();
    if (!audioCtx || audioCtx.state !== 'running') return;
    const ctx = audioCtx;
    const now = ctx.currentTime;
    const notes = urgent ? [783.99, 987.77, 1174.66] : [659.25, 880.0];
    const step = urgent ? 0.095 : 0.11;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = urgent ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * step);
      gain.gain.setValueAtTime(0.0001, now + i * step);
      gain.gain.exponentialRampToValueAtTime(urgent ? 0.15 : 0.12, now + i * step + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * step + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * step);
      osc.stop(now + i * step + 0.3);
    });
  } catch {
    // Ignore audio errors
  }
}

export function getShareBaseUrl(): string {
  const { origin, pathname } = window.location;
  const fixedOrigin = origin.replace('://ais-dev-', '://ais-pre-');
  return `${fixedOrigin}${pathname}`;
}

export function getPublicUrl(boardId: string, forExternalCopy = false): string {
  const { origin, pathname } = window.location;
  const baseOrigin = forExternalCopy ? origin.replace('://ais-dev-', '://ais-pre-') : origin;
  return `${baseOrigin}${pathname}?tablero=${encodeURIComponent(boardId)}&modo=publico#publico`;
}

export type ProjectScreenResult =
  | { status: 'blocked' }
  | { status: 'moved-to-secondary'; screenLabel: string; fullscreenApplied: boolean }
  | { status: 'opened-window' };

interface ScreenDetailLike {
  label?: string;
  isPrimary?: boolean;
  availLeft: number;
  availTop: number;
  availWidth: number;
  availHeight: number;
}

export function isInIframe(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function openPublicDisplayWindowSync(boardId: string): Window | null {
  try {
    const url = getPublicUrl(boardId, false);
    return window.open(
      url,
      `nissan-publico-${boardId}`,
      'popup=yes,width=1280,height=720,menubar=no,toolbar=no,location=no,status=no'
    );
  } catch {
    return null;
  }
}

export async function openPublicDisplayWindow(boardId: string): Promise<ProjectScreenResult> {
  const win = openPublicDisplayWindowSync(boardId);
  if (!win) {
    return { status: 'blocked' };
  }

  let secondary: ScreenDetailLike | null = null;
  try {
    const getScreens = (
      window as unknown as {
        getScreenDetails?: () => Promise<{ screens: ScreenDetailLike[] }>;
      }
    ).getScreenDetails;
    if (typeof getScreens === 'function') {
      const details = await getScreens();
      secondary = details.screens.find((s) => !s.isPrimary) || null;
    }
  } catch {
    secondary = null;
  }

  if (secondary) {
    try {
      win.moveTo(secondary.availLeft, secondary.availTop);
      win.resizeTo(secondary.availWidth, secondary.availHeight);
    } catch {
      // Cross-origin or window placement blocked
    }
    let fullscreenApplied = false;
    try {
      await new Promise((res) => setTimeout(res, 450));
      if (win.document?.documentElement?.requestFullscreen) {
        await win.document.documentElement.requestFullscreen();
        fullscreenApplied = true;
      }
    } catch {
      fullscreenApplied = false;
    }
    return {
      status: 'moved-to-secondary',
      screenLabel: secondary.label || 'monitor externo',
      fullscreenApplied,
    };
  }

  return { status: 'opened-window' };
}
