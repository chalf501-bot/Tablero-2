import { memo, useEffect, useMemo, useState } from 'react';
import { BOARD_TIMEZONE, getZonedDateParts } from '../../shared/boardLogic';

export type ActiveSeason = 'navidad' | 'reyes' | null;

/**
 * Determines the active seasonal theme using the dealership board timezone:
 * - Dec 1 to Dec 31: 'navidad' (Christmas)
 * - Jan 1 to Jan 6: 'reyes' (Three Wise Men / Día de Reyes)
 */
export function getActiveSeason(now: Date): ActiveSeason {
  const { isoDate } = getZonedDateParts(now, BOARD_TIMEZONE);
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  const month = Number(m[1]);
  const day = Number(m[2]);
  if (month === 12 && day >= 1 && day <= 31) return 'navidad';
  if (month === 1 && day >= 1 && day <= 6) return 'reyes';
  return null;
}

interface FlakeSpec {
  id: number;
  leftPct: number;
  size: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
  opacity: number;
  kind: 'crystal' | 'dot';
  color: string;
}

// Deterministic pseudo-random helper so flake positions never jump on re-render
function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function buildFlakes(count: number): FlakeSpec[] {
  const colors = ['#5d9bd0', '#74abdb', '#8bbbe2', '#4c8dc5'];
  return Array.from({ length: count }, (_, i) => {
    const r1 = seeded(i + 1);
    const r2 = seeded(i + 101);
    const r3 = seeded(i + 201);
    const r4 = seeded(i + 301);
    const r5 = seeded(i + 401);
    const isCrystal = i % 3 !== 0;
    return {
      id: i,
      leftPct: 1 + r1 * 98,
      size: isCrystal ? 12 + r2 * 10 : 5 + r2 * 4.5,
      durationSec: 11 + r3 * 12,
      delaySec: -r4 * 22,
      driftPx: (r5 - 0.5) * 48,
      opacity: isCrystal ? 0.54 + r2 * 0.28 : 0.44 + r2 * 0.28,
      kind: isCrystal ? 'crystal' : 'dot',
      color: colors[i % colors.length],
    };
  });
}

function buildStars(count: number) {
  const colors = ['#d9a01b', '#eab308', '#c3002f', '#b47b16'];
  return Array.from({ length: count }, (_, i) => {
    const r1 = seeded(i + 501);
    const r2 = seeded(i + 601);
    const r3 = seeded(i + 701);
    const r4 = seeded(i + 801);
    return {
      id: i,
      leftPct: 2 + r1 * 96,
      topPct: 4 + r2 * 84,
      size: 8 + r3 * 9,
      durationSec: 2.8 + r4 * 3.4,
      delaySec: -r3 * 5,
      color: colors[i % colors.length],
      opacity: 0.35 + r2 * 0.32,
    };
  });
}

function SnowflakeSvg({ size, color }: { size: number; color: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="1.9"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93 4.93 19.07M12 5.5 9.8 3.6M12 5.5l2.2-1.9M12 18.5l-2.2 1.9M12 18.5l2.2 1.9" />
    </svg>
  );
}

/**
 * Subtle full-viewport falling snowflakes (Dec) or twinkling golden stars (Jan 1-6).
 * Always pointer-events-none so it never interferes with clicks, scrolling, or readability.
 */
export const SeasonalParticles = memo(function SeasonalParticles({ season }: { season: ActiveSeason }) {
  const flakes = useMemo(() => buildFlakes(12), []);
  const stars = useMemo(() => buildStars(10), []);

  if (!season) return null;

  return (
    <div
      className="fixed inset-0 pointer-events-none overflow-hidden z-20"
      style={{ contain: 'layout paint style' }}
      aria-hidden="true"
    >
      {season === 'navidad'
        ? flakes.map((f) => (
            <span
              key={f.id}
              className="seasonal-flake"
              style={{
                left: `${f.leftPct}%`,
                top: '-24px',
                opacity: f.opacity,
                animationDuration: `${f.durationSec}s`,
                animationDelay: `${f.delaySec}s`,
                // CSS custom variable for gentle horizontal drift
                ['--drift' as string]: `${f.driftPx}px`,
              }}
            >
              {f.kind === 'crystal' ? (
                <SnowflakeSvg size={f.size} color={f.color} />
              ) : (
                <span
                  className="block rounded-full"
                  style={{
                    width: `${f.size}px`,
                    height: `${f.size}px`,
                    backgroundColor: f.color,
                  }}
                />
              )}
            </span>
          ))
        : stars.map((s) => (
            <svg
              key={s.id}
              width={s.size}
              height={s.size}
              viewBox="0 0 24 24"
              fill={s.color}
              className="seasonal-star"
              style={{
                left: `${s.leftPct}%`,
                top: `${s.topPct}%`,
                opacity: s.opacity,
                animationDuration: `${s.durationSec}s`,
                animationDelay: `${s.delaySec}s`,
              }}
            >
              <path d="M12 1.5l2.3 7.7 7.7 2.3-7.7 2.3-2.3 7.7-2.3-7.7L2 11.5l7.7-2.3L12 1.5z" />
            </svg>
          ))}
    </div>
  );
});

const CHRISTMAS_SCENE_COUNT = 10;
const CHRISTMAS_ROTATE_MS = 5 * 60 * 1000; // Change scene every 5 minutes

function SnowGround() {
  return (
    <>
      <ellipse cx="92" cy="76" rx="88" ry="4.5" fill="#e8f1f8" />
      <path d="M6 76 Q34 70 64 74 Q98 69 132 74 Q156 70 178 76 Z" fill="#f2f7fc" />
    </>
  );
}

function MiniPine({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <rect x="25" y="56" width="8" height="12" rx="1.5" fill="#7c4a26" />
      <polygon points="29,34 6,58 52,58" fill="#156c3a" />
      <polygon points="29,22 10,45 48,45" fill="#198245" />
      <polygon points="29,11 15,31 43,31" fill="#1e9651" />
      <path d="M22 21 Q29 24 36 21" stroke="#eef6fc" strokeWidth="1.6" fill="none" strokeLinecap="round" opacity="0.85" />
      <path d="M16 37 Q29 41 42 37" stroke="#eef6fc" strokeWidth="1.8" fill="none" strokeLinecap="round" opacity="0.85" />
      <polygon
        className="seasonal-twinkle"
        points="29,2 31.3,7.3 37,7.6 32.6,11.1 34,16.5 29,13.4 24,16.5 25.4,11.1 21,7.6 26.7,7.3"
        fill="#facc15"
        stroke="#d97706"
        strokeWidth="0.6"
      />
      <circle className="seasonal-twinkle" cx="24" cy="24" r="2.2" fill="#ef4444" />
      <circle className="seasonal-twinkle" cx="35" cy="28" r="2" fill="#fde047" style={{ animationDelay: '0.5s' }} />
      <circle className="seasonal-twinkle" cx="19" cy="39" r="2.2" fill="#60a5fa" style={{ animationDelay: '1.1s' }} />
      <circle className="seasonal-twinkle" cx="30" cy="40" r="2.3" fill="#c3002f" style={{ animationDelay: '0.3s' }} />
      <circle className="seasonal-twinkle" cx="16" cy="52" r="2.2" fill="#fde047" style={{ animationDelay: '0.8s' }} />
      <circle className="seasonal-twinkle" cx="42" cy="53" r="2.2" fill="#ef4444" style={{ animationDelay: '1.0s' }} />
    </g>
  );
}

function GiftBox({
  x,
  y,
  w = 14,
  h = 11,
  color = '#c3002f',
  ribbon = '#facc15',
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  color?: string;
  ribbon?: string;
}) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <rect x="0" y="0" width={w} height={h} rx="1.4" fill={color} />
      <rect x={w / 2 - 1.3} y="0" width="2.6" height={h} fill={ribbon} />
      <rect x="0" y={h / 2 - 1.2} width={w} height="2.4" fill={ribbon} />
      <circle cx={w / 2 - 2} cy="-0.8" r="1.8" fill={ribbon} />
      <circle cx={w / 2 + 2} cy="-0.8" r="1.8" fill={ribbon} />
    </g>
  );
}

function MiniReindeer({
  x,
  y,
  scale = 1,
  className = '',
  gallop = false,
  wagTail = false,
  glowRing = false,
}: {
  x: number;
  y: number;
  scale?: number;
  className?: string;
  gallop?: boolean;
  wagTail?: boolean;
  glowRing?: boolean;
}) {
  return (
    <g transform={`translate(${x}, ${y}) scale(${scale})`}>
      <g className={className}>
        {/* Legs */}
        <line
          className={gallop ? 'seasonal-leg-a' : ''}
          x1="12"
          y1="30"
          x2="10"
          y2="44"
          stroke="#6f4627"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <line
          className={gallop ? 'seasonal-leg-b' : ''}
          x1="18"
          y1="30"
          x2="21"
          y2="44"
          stroke="#5b371d"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <line
          className={gallop ? 'seasonal-leg-b' : ''}
          x1="30"
          y1="30"
          x2="28"
          y2="44"
          stroke="#6f4627"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        <line
          className={gallop ? 'seasonal-leg-a' : ''}
          x1="36"
          y1="30"
          x2="40"
          y2="43"
          stroke="#5b371d"
          strokeWidth="3.2"
          strokeLinecap="round"
        />
        {/* Tail */}
        <path
          className={wagTail ? 'seasonal-tail-wag' : ''}
          d="M8 25 Q2 23 4 28"
          stroke="#f5e6d3"
          strokeWidth="2.8"
          fill="none"
          strokeLinecap="round"
        />
        {/* Body */}
        <ellipse cx="24" cy="26" rx="16" ry="8.5" fill="#9a6439" />
        <ellipse cx="24" cy="29.5" rx="11" ry="4" fill="#b98356" />
        {/* Scarf */}
        <path d="M31 19 Q38 22 42 18" stroke="#c3002f" strokeWidth="3.6" strokeLinecap="round" fill="none" />
        <path className={gallop ? 'seasonal-tail-wag' : ''} d="M35 20 L31 28 L35 29 L38 21" fill="#c3002f" />
        {/* Neck & head */}
        <path d="M33 21 Q38 14 40 10" stroke="#9a6439" strokeWidth="7.5" strokeLinecap="round" fill="none" />
        <ellipse cx="44" cy="11" rx="8" ry="5.5" fill="#9a6439" />
        <ellipse cx="48" cy="12.5" rx="4.5" ry="3.2" fill="#d9a87c" />
        {/* Antlers */}
        <path d="M40 6 L37 -2 M38 2 L34 1 M43 6 L45 -2 M44 2 L48 0" stroke="#5c361a" strokeWidth="2" strokeLinecap="round" fill="none" />
        {/* Ear & eye */}
        <ellipse className={wagTail ? 'seasonal-ear-wiggle' : ''} cx="37" cy="9" rx="3.2" ry="1.8" transform="rotate(-20 37 9)" fill="#7d4f2b" />
        <circle cx="44.5" cy="9.5" r="1.2" fill="#1a1a1a" />
        {/* Glowing Rudolph nose + optional warm pulse ring */}
        {glowRing && (
          <circle
            className="seasonal-nose-ring"
            cx="52.5"
            cy="12"
            r="3.2"
            fill="none"
            stroke="#fb7185"
            strokeWidth="1.2"
          />
        )}
        <circle className="seasonal-nose-glow" cx="52.5" cy="12" r="2.7" fill="#e11d48" />
      </g>
    </g>
  );
}

function MiniElf({
  x,
  y,
  suit = '#15803d',
  hat = '#c3002f',
  wave = false,
  className = '',
  flip = false,
  cheers = false,
}: {
  x: number;
  y: number;
  suit?: string;
  hat?: string;
  wave?: boolean;
  className?: string;
  flip?: boolean;
  cheers?: boolean;
}) {
  return (
    <g transform={`translate(${x}, ${y})`}>
      <g transform={flip ? 'translate(46, 0) scale(-1, 1)' : undefined}>
        <g className={className}>
          {/* Boots */}
          <path d="M12 50 L20 50 Q23 50 22 46" stroke="#7c2d12" strokeWidth="4" fill="none" strokeLinecap="round" />
          <path d="M26 50 L34 50 Q37 50 36 46" stroke="#7c2d12" strokeWidth="4" fill="none" strokeLinecap="round" />
          {/* Tunic */}
          <path d="M13 46 L17 24 L31 24 L35 46 Z" fill={suit} />
          <rect x="14.5" y="34" width="19" height="4" fill="#1a1a1a" />
          <rect x="21.5" y="33" width="5" height="6" rx="1" fill="#facc15" />
          {/* Left arm */}
          <g className={cheers ? 'seasonal-flap-left' : ''}>
            <path d="M16 27 Q8 24 6 17" stroke={suit} strokeWidth="5" strokeLinecap="round" fill="none" />
            <circle cx="6" cy="16" r="2.6" fill="#fed7ba" />
          </g>
          {/* Right arm */}
          <g className={wave || cheers ? 'seasonal-santa-wave' : ''}>
            <path d="M32 27 Q40 24 43 17" stroke={suit} strokeWidth="5" strokeLinecap="round" fill="none" />
            <circle cx="43.5" cy="16" r="2.6" fill="#fed7ba" />
          </g>
          {/* Head & ears */}
          <polygon points="15,17 9,14 15,20" fill="#fed7ba" />
          <polygon points="33,17 39,14 33,20" fill="#fed7ba" />
          <circle cx="24" cy="18" r="8" fill="#fed7ba" />
          <circle cx="21" cy="16.5" r="1.1" fill="#1a1a1a" />
          <circle cx="27" cy="16.5" r="1.1" fill="#1a1a1a" />
          <circle cx="19" cy="19.5" r="1.4" fill="#fca5a5" opacity="0.7" />
          <circle cx="29" cy="19.5" r="1.4" fill="#fca5a5" opacity="0.7" />
          <path d="M21 20.5 Q24 23.2 27 20.5" stroke="#1a1a1a" strokeWidth="1.1" fill="none" strokeLinecap="round" />
          {/* Pointy elf hat */}
          <path d="M14 13 Q22 -1 37 2 L32 13 Z" fill={hat} />
          <rect x="14" y="11" width="20" height="3.8" rx="1.9" fill="#facc15" />
          <circle cx="37.5" cy="2.5" r="2.8" fill="#facc15" />
        </g>
      </g>
    </g>
  );
}

/* --- SCENE 0: Classic Santa laughing & waving + Snowman tipping hat --- */
function SceneSantaClassic() {
  return (
    <>
      <SnowGround />
      <g transform="translate(2, 8)">
        <GiftBox x={8} y={59} w={12} h={9} color="#c3002f" ribbon="#facc15" />
        <GiftBox x={36} y={61} w={10} h={7} color="#2563eb" ribbon="#fef08a" />
        <MiniPine x={0} y={0} />
      </g>
      <g transform="translate(55, 14)">
        <g className="seasonal-snowman">
          <g className="seasonal-twig-wave">
            <path d="M12 31 L2 23 M5 25 L2 28" stroke="#6b4423" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          </g>
          <path d="M36 31 L46 23 M43 25 L47 26" stroke="#6b4423" strokeWidth="1.9" strokeLinecap="round" fill="none" />
          <circle cx="24" cy="47" r="14" fill="#ffffff" stroke="#b9c9d8" strokeWidth="1.5" />
          <circle cx="24" cy="29" r="10.5" fill="#ffffff" stroke="#b9c9d8" strokeWidth="1.5" />
          <circle cx="24" cy="42" r="1.6" fill="#1a1a1a" />
          <circle cx="24" cy="47.5" r="1.6" fill="#1a1a1a" />
          <circle cx="24" cy="53" r="1.6" fill="#1a1a1a" />
          <circle cx="24" cy="16" r="8.2" fill="#ffffff" stroke="#b9c9d8" strokeWidth="1.5" />
          <path d="M15.5 23.5 Q24 27.5 32.5 23.5" stroke="#c3002f" strokeWidth="4" strokeLinecap="round" fill="none" />
          <path d="M29 24.5 L33 34 L28 34.5 L26 25" fill="#c3002f" />
          <circle cx="21" cy="14" r="1.2" fill="#1a1a1a" />
          <circle cx="27" cy="14" r="1.2" fill="#1a1a1a" />
          <polygon points="24,15.5 33,17.2 24,18.2" fill="#f97316" />
          <path d="M20.8 19.6 Q24 22 27.2 19.6" stroke="#1a1a1a" strokeWidth="1.1" fill="none" strokeLinecap="round" />
          {/* Playful tipping top hat */}
          <g className="seasonal-hat-tip">
            <rect x="13.5" y="7.5" width="21" height="2.8" rx="1.2" fill="#1f2937" />
            <rect x="17" y="-2" width="14" height="10" rx="1.5" fill="#1f2937" />
            <rect x="17" y="5" width="14" height="2.5" fill="#c3002f" />
          </g>
        </g>
      </g>
      <g transform="translate(108, 1) scale(1.13)">
        <g className="seasonal-belly-laugh">
          <ellipse cx="20" cy="63" rx="6" ry="3.2" fill="#1a1a1a" />
          <ellipse cx="34" cy="63" rx="6" ry="3.2" fill="#1a1a1a" />
          <path d="M12 60 Q11 33 27 33 Q43 33 42 60 Z" fill="#c3002f" />
          <rect x="11" y="57" width="32" height="5" rx="2.5" fill="#ffffff" stroke="#d5dde6" strokeWidth="1" />
          <rect x="24.5" y="34" width="5" height="23" fill="#ffffff" />
          <rect x="12.5" y="45" width="29" height="4.8" fill="#1a1a1a" />
          <rect x="23" y="44" width="8" height="6.8" rx="1.2" fill="#facc15" stroke="#a16207" strokeWidth="0.9" />
          <rect x="25" y="45.8" width="4" height="3.2" fill="#1a1a1a" />
          <path d="M15 37 Q7 43 10 51" stroke="#c3002f" strokeWidth="6.5" strokeLinecap="round" fill="none" />
          <circle cx="10" cy="51.5" r="3.4" fill="#1f2937" />
          <g className="seasonal-santa-wave">
            <path d="M38 37 Q47 32 51 22" stroke="#c3002f" strokeWidth="6.5" strokeLinecap="round" fill="none" />
            <circle cx="51" cy="21" r="3.3" fill="#ffffff" stroke="#d5dde6" strokeWidth="0.8" />
            <circle cx="52.5" cy="18" r="3.5" fill="#1f2937" />
          </g>
          <circle cx="27" cy="22.5" r="9" fill="#fed7ba" />
          <path d="M17.5 23 Q16 34 27 36.5 Q38 34 36.5 23 Q32.5 27.5 27 26.5 Q21.5 27.5 17.5 23 Z" fill="#ffffff" stroke="#d5dde6" strokeWidth="1" />
          <path d="M27 24 Q22.5 22.5 20.5 25.8 Q24 27 27 25.3 Q30 27 33.5 25.8 Q31.5 22.5 27 24 Z" fill="#ffffff" stroke="#d5dde6" strokeWidth="0.7" />
          <circle cx="23.5" cy="20.5" r="1.2" fill="#1a1a1a" />
          <circle cx="30.5" cy="20.5" r="1.2" fill="#1a1a1a" />
          <circle cx="27" cy="22.7" r="2.1" fill="#e11d48" />
          <path d="M17 17 Q26 1 39 10 Q42 12 43 16 L36 16 Q32 10 17 17 Z" fill="#c3002f" />
          <rect x="16" y="14" width="22" height="4.8" rx="2.4" fill="#ffffff" stroke="#d5dde6" strokeWidth="1" />
          <circle className="seasonal-tail-wag" cx="43.5" cy="17.5" r="3.4" fill="#ffffff" stroke="#d5dde6" strokeWidth="1" />
        </g>
      </g>
    </>
  );
}

/* --- SCENE 1: Galloping Sleigh + Sparkle Trail --- */
function SceneSleighRudolph() {
  return (
    <>
      <SnowGround />
      {/* Golden magic sparkles trailing behind sleigh */}
      <g>
        <circle className="seasonal-sparkle-trail" cx="14" cy="48" r="2.2" fill="#facc15" />
        <circle className="seasonal-sparkle-trail" cx="16" cy="56" r="1.7" fill="#fde047" style={{ animationDelay: '0.45s' }} />
        <circle className="seasonal-sparkle-trail" cx="18" cy="39" r="1.9" fill="#fbbf24" style={{ animationDelay: '0.9s' }} />
      </g>
      <g className="seasonal-sleigh">
        {/* Reins */}
        <path d="M84 42 Q103 48 122 39" stroke="#facc15" strokeWidth="1.5" fill="none" />
        {/* Sleigh runners */}
        <path d="M14 66 L76 66 Q88 66 88 55" stroke="#d97706" strokeWidth="3.2" fill="none" strokeLinecap="round" />
        <line x1="25" y1="60" x2="25" y2="66" stroke="#b45309" strokeWidth="2.5" />
        <line x1="60" y1="60" x2="60" y2="66" stroke="#b45309" strokeWidth="2.5" />
        {/* Gift sack inside sleigh bouncing slightly */}
        <g className="seasonal-cargo-jostle">
          <circle cx="28" cy="40" r="12" fill="#92400e" />
          <GiftBox x={18} y={24} w={11} h={9} color="#15803d" ribbon="#facc15" />
          <GiftBox x={30} y={28} w={9} h={8} color="#2563eb" ribbon="#ffffff" />
        </g>
        {/* Mini Santa cheering on sleigh */}
        <g transform="translate(36, 16)">
          <path d="M10 30 Q10 15 20 15 Q30 15 30 30 Z" fill="#c3002f" />
          <g className="seasonal-flap-right">
            <path d="M27 19 Q34 14 36 8" stroke="#c3002f" strokeWidth="4.6" strokeLinecap="round" fill="none" />
            <circle cx="36" cy="7" r="2.6" fill="#1f2937" />
          </g>
          <circle cx="20" cy="12" r="6.5" fill="#fed7ba" />
          <path d="M13 13 Q13 21 20 22 Q27 21 27 13 Z" fill="#ffffff" />
          <circle cx="17.8" cy="10.5" r="0.95" fill="#1a1a1a" />
          <circle cx="22.2" cy="10.5" r="0.95" fill="#1a1a1a" />
          <circle cx="20" cy="12.5" r="1.5" fill="#e11d48" />
          <path d="M12 8 Q19 -2 29 5 L26 8 Z" fill="#c3002f" />
          <circle cx="29.5" cy="5.5" r="2.4" fill="#ffffff" />
        </g>
        {/* Sleigh body */}
        <path d="M12 42 Q14 62 28 62 L70 62 Q82 62 84 44 L72 44 Q67 52 54 52 L28 52 Q20 52 18 42 Z" fill="#c3002f" />
        <path d="M12 42 L18 42 M72 44 L84 44" stroke="#facc15" strokeWidth="2.8" strokeLinecap="round" />
        {/* Rudolph galloping hard */}
        <MiniReindeer x={110} y={20} scale={1.08} className="seasonal-gallop" gallop wagTail glowRing />
      </g>
    </>
  );
}

/* --- SCENE 2: Dancing Elves Tossing Ornament + Surprise Popping Gift Lid --- */
function SceneElvesGifts() {
  return (
    <>
      <SnowGround />
      <MiniElf x={10} y={22} suit="#15803d" hat="#c3002f" cheers className="seasonal-elf-dance" />
      {/* Center gift box with popping lid */}
      <g transform="translate(64, 48)">
        <rect x="0" y="0" width="28" height="24" rx="1.6" fill="#c3002f" />
        <rect x="12" y="0" width="4" height="24" fill="#facc15" />
        <rect x="0" y="10" width="28" height="3.5" fill="#facc15" />
        {/* Surprise ribbon lid popping open */}
        <g className="seasonal-lid-pop">
          <rect x="-2" y="-5" width="32" height="6" rx="1.5" fill="#991b1b" />
          <rect x="12" y="-5" width="4" height="6" fill="#facc15" />
          <circle cx="11" cy="-6" r="2.6" fill="#facc15" />
          <circle cx="17" cy="-6" r="2.6" fill="#facc15" />
        </g>
      </g>
      <GiftBox x={96} y={56} w={18} h={16} color="#15803d" ribbon="#ef4444" />
      {/* Candy cane */}
      <path d="M56 72 L56 44 Q56 35 63 35 Q69 35 69 42" stroke="#ffffff" strokeWidth="5" fill="none" strokeLinecap="round" />
      <path d="M56 72 L56 44 Q56 35 63 35 Q69 35 69 42" stroke="#c3002f" strokeWidth="5" strokeDasharray="4.5 4.5" fill="none" strokeLinecap="round" />
      {/* Ornament tossed playfully back and forth between the two elves */}
      <g className="seasonal-toss-arc">
        <circle cx="52" cy="36" r="4.5" fill="#2563eb" stroke="#facc15" strokeWidth="1.2" />
        <rect x="50.5" y="30" width="3" height="2" fill="#facc15" />
      </g>
      <MiniElf x={118} y={22} suit="#c3002f" hat="#15803d" cheers flip className="seasonal-elf-dance-alt" />
    </>
  );
}

/* --- SCENE 3: Playful Rudolph Bowing to Wobbling Gift & Wagging Tail --- */
function SceneRudolphPines() {
  return (
    <>
      <SnowGround />
      <MiniPine x={2} y={8} scale={0.92} />
      <MiniReindeer
        x={48}
        y={14}
        scale={1.3}
        className="seasonal-reindeer-bow"
        wagTail
        glowRing
      />
      {/* Mysterious gift wobbling as Rudolph sniffs it */}
      <g className="seasonal-gift-wobble">
        <GiftBox x={118} y={56} w={18} h={15} color="#c3002f" ribbon="#facc15" />
      </g>
      <MiniPine x={136} y={14} scale={0.82} />
      {/* Floating heart/sparkle */}
      <circle className="seasonal-sparkle-trail" cx="116" cy="24" r="2" fill="#fb7185" />
    </>
  );
}

/* --- SCENE 4: Snowman Family Playful Snowball Toss --- */
function SceneSnowmanFamily() {
  return (
    <>
      <SnowGround />
      <MiniPine x={0} y={12} scale={0.85} />
      {/* Big snowman swishing broom */}
      <g transform="translate(46, 11)">
        <g className="seasonal-snowman">
          <g className="seasonal-broom-swish">
            <line x1="8" y1="60" x2="10" y2="18" stroke="#7c4a26" strokeWidth="2.4" />
            <path d="M5 18 L15 18 L17 10 L3 10 Z" fill="#d97706" />
          </g>
          <circle cx="28" cy="48" r="14.5" fill="#fff" stroke="#b9c9d8" strokeWidth="1.5" />
          <circle cx="28" cy="30" r="10.5" fill="#fff" stroke="#b9c9d8" strokeWidth="1.5" />
          <circle cx="28" cy="17" r="8" fill="#fff" stroke="#b9c9d8" strokeWidth="1.5" />
          <path d="M19 24 Q28 28 37 24" stroke="#c3002f" strokeWidth="4" fill="none" strokeLinecap="round" />
          <circle cx="25" cy="15" r="1.2" fill="#1a1a1a" />
          <circle cx="31" cy="15" r="1.2" fill="#1a1a1a" />
          <polygon points="28,16.5 36,18 28,19" fill="#f97316" />
          <g className="seasonal-hat-tip">
            <rect x="19" y="8" width="18" height="3" rx="1" fill="#1f2937" />
            <rect x="22" y="-1" width="12" height="9" rx="1.2" fill="#1f2937" />
          </g>
        </g>
      </g>
      {/* Snowball flying playfully between big snowman and baby snowman */}
      <circle className="seasonal-snowball-arc" cx="84" cy="34" r="4.2" fill="#ffffff" stroke="#93c5fd" strokeWidth="1.2" />
      {/* Baby snowman hopping to catch snowball */}
      <g transform="translate(114, 28)">
        <g className="seasonal-penguin-jump">
          <circle cx="20" cy="34" r="10.5" fill="#fff" stroke="#b9c9d8" strokeWidth="1.5" />
          <circle cx="20" cy="19" r="8" fill="#fff" stroke="#b9c9d8" strokeWidth="1.5" />
          <path d="M11 19 Q20 7 29 19" stroke="#c3002f" strokeWidth="2.5" fill="none" />
          <circle cx="11.5" cy="19" r="3" fill="#c3002f" />
          <circle cx="28.5" cy="19" r="3" fill="#c3002f" />
          <circle cx="17.5" cy="17.5" r="1.1" fill="#1a1a1a" />
          <circle cx="22.5" cy="17.5" r="1.1" fill="#1a1a1a" />
          <polygon points="20,18.5 14,19.8 20,20.8" fill="#f97316" />
          <path d="M14 25 Q20 28 26 25" stroke="#15803d" strokeWidth="3.2" fill="none" strokeLinecap="round" />
        </g>
      </g>
      <GiftBox x={148} y={59} w={15} h={13} color="#c3002f" ribbon="#facc15" />
    </>
  );
}

/* --- SCENE 5: Flapping Jumping Penguin + Belly-Sliding Penguin --- */
function ScenePenguins() {
  return (
    <>
      <SnowGround />
      <MiniPine x={0} y={14} scale={0.8} />
      {/* Jumping flapping penguin */}
      <g transform="translate(46, 20)">
        <g className="seasonal-penguin-jump">
          <ellipse cx="14" cy="51" rx="5" ry="2.6" fill="#f97316" />
          <ellipse cx="28" cy="51" rx="5" ry="2.6" fill="#f97316" />
          <ellipse className="seasonal-flap-left" cx="7" cy="34" rx="4.5" ry="11" fill="#1f2937" />
          <ellipse className="seasonal-flap-right" cx="35" cy="34" rx="4.5" ry="11" fill="#1f2937" />
          <ellipse cx="21" cy="34" rx="14" ry="18" fill="#1f2937" />
          <ellipse cx="21" cy="36" rx="9.5" ry="13.5" fill="#ffffff" />
          <circle cx="17" cy="20" r="1.7" fill="#1a1a1a" />
          <circle cx="25" cy="20" r="1.7" fill="#1a1a1a" />
          <polygon points="18,22.5 24,22.5 21,26.5" fill="#f97316" />
          <path d="M10 28 Q21 32 32 28" stroke="#c3002f" strokeWidth="3.8" fill="none" strokeLinecap="round" />
          <path d="M11 13 Q21 0 33 7 L29 13 Z" fill="#c3002f" />
          <rect x="10" y="11" width="21" height="3.8" rx="1.9" fill="#ffffff" />
          <circle cx="33.5" cy="7.5" r="2.8" fill="#ffffff" />
        </g>
      </g>
      {/* Second penguin sliding joyfully on its belly */}
      <g transform="translate(104, 46)">
        <g className="seasonal-belly-slide">
          <ellipse cx="24" cy="18" rx="20" ry="10.5" fill="#1f2937" />
          <ellipse cx="24" cy="22" rx="15" ry="6" fill="#ffffff" />
          {/* Little orange feet kicked back */}
          <ellipse cx="2" cy="15" rx="4.2" ry="2.4" fill="#f97316" />
          <ellipse cx="4" cy="21" rx="4.2" ry="2.4" fill="#f97316" />
          {/* Happy eye & beak facing right */}
          <circle cx="37" cy="14" r="1.6" fill="#ffffff" />
          <circle cx="37.4" cy="14" r="1" fill="#1a1a1a" />
          <polygon points="43,14 50,16.5 43,19" fill="#f97316" />
          {/* Green scarf fluttering back */}
          <path d="M31 11 Q24 8 15 10" stroke="#15803d" strokeWidth="3.4" fill="none" strokeLinecap="round" />
          {/* Mini Santa hat */}
          <path d="M30 8 Q35 -3 43 4 L39 9 Z" fill="#c3002f" />
          <circle cx="43.5" cy="4" r="2.2" fill="#ffffff" />
          {/* Slide snow puff */}
          <circle cx="10" cy="25" r="2.4" fill="#dbeafe" />
        </g>
      </g>
    </>
  );
}

/* --- SCENE 6: Polar Bear Sipping Steaming Cocoa & Wiggling Ear --- */
function ScenePolarBear() {
  return (
    <>
      <SnowGround />
      <g transform="translate(20, 12)">
        <g className="seasonal-snowman">
          <ellipse cx="24" cy="58" rx="7" ry="4" fill="#e5edf5" />
          <ellipse cx="48" cy="58" rx="7" ry="4" fill="#e5edf5" />
          <ellipse cx="36" cy="44" rx="22" ry="17" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
          <path d="M18 31 Q36 37 54 31" stroke="#c3002f" strokeWidth="5.2" fill="none" strokeLinecap="round" />
          <path d="M44 33 L49 46 L42 46 L39 34" fill="#c3002f" />
          {/* Wiggling ear */}
          <circle className="seasonal-ear-wiggle" cx="23" cy="12" r="5" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.3" />
          <circle cx="49" cy="12" r="5" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.3" />
          <ellipse cx="36" cy="21" rx="16" ry="13" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
          <ellipse cx="36" cy="24" rx="7" ry="4.5" fill="#f1f5f9" />
          <circle cx="30" cy="19" r="1.6" fill="#1a1a1a" />
          <circle cx="42" cy="19" r="1.6" fill="#1a1a1a" />
          <ellipse cx="36" cy="22.8" rx="2.7" ry="1.9" fill="#1a1a1a" />
          <path d="M23 11 Q36 -3 51 6 L47 12 Z" fill="#c3002f" />
          <rect x="22" y="9" width="26" height="4.4" rx="2.2" fill="#ffffff" />
          <circle cx="51.5" cy="6.5" r="3" fill="#ffffff" />
        </g>
      </g>
      {/* Mug lifts to sip with rising steam curls */}
      <g transform="translate(88, 42)">
        <g className="seasonal-bear-sip">
          <path className="seasonal-steam-rise" d="M4 -2 Q2 -7 5 -11" stroke="#94a3b8" strokeWidth="1.5" fill="none" strokeLinecap="round" />
          <path className="seasonal-steam-rise" d="M11 -2 Q9 -7 12 -11" stroke="#94a3b8" strokeWidth="1.5" fill="none" strokeLinecap="round" style={{ animationDelay: '1.0s' }} />
          <rect x="0" y="2" width="17" height="20" rx="3" fill="#c3002f" />
          <path d="M17 6 Q23 6 23 12 Q23 18 17 18" stroke="#c3002f" strokeWidth="3" fill="none" />
          <ellipse cx="8.5" cy="2.5" rx="7.5" ry="2.5" fill="#7c4a26" />
        </g>
      </g>
      <GiftBox x={128} y={54} w={18} h={18} color="#15803d" ribbon="#facc15" />
      <GiftBox x={148} y={59} w={15} h={13} color="#2563eb" ribbon="#ffffff" />
    </>
  );
}

/* --- SCENE 7: Santa Ringing Golden Bell + Peeking Teddy from Sack --- */
function SceneSantaSack() {
  return (
    <>
      <SnowGround />
      {/* Vintage swaying street lamp */}
      <g transform="translate(18, 8)">
        <rect x="9" y="18" width="4" height="48" fill="#1f2937" />
        <rect x="4" y="64" width="14" height="4" rx="1.5" fill="#1f2937" />
        <g className="seasonal-lamp-sway">
          <polygon points="4,18 18,18 20,7 2,7" fill="#fef08a" stroke="#1f2937" strokeWidth="1.6" />
          <polygon points="11,1 22,8 0,8" fill="#c3002f" />
          <circle className="seasonal-twinkle" cx="11" cy="12" r="7" fill="#fde047" opacity="0.28" />
        </g>
      </g>
      {/* Santa with peeking toy in sack and ringing golden bell */}
      <g transform="translate(66, 4) scale(1.08)">
        <g className="seasonal-elf-dance">
          {/* Cute teddy bear peeking up & down out of Santa's sack */}
          <g className="seasonal-peek-up">
            <circle cx="49" cy="13" r="3" fill="#b45309" />
            <circle cx="57" cy="13" r="3" fill="#b45309" />
            <circle cx="53" cy="16" r="5" fill="#d97706" />
            <circle cx="51.2" cy="15.2" r="0.9" fill="#1a1a1a" />
            <circle cx="54.8" cy="15.2" r="0.9" fill="#1a1a1a" />
            <circle cx="53" cy="17.2" r="1.2" fill="#7c2d12" />
          </g>
          {/* Sack */}
          <ellipse cx="52" cy="34" rx="16" ry="18" fill="#92400e" />
          <path d="M41 18 Q52 24 61 15" stroke="#facc15" strokeWidth="2.4" fill="none" />
          <path d="M55 18 L58 6 Q60 2 64 4" stroke="#ef4444" strokeWidth="3.2" fill="none" strokeLinecap="round" />
          <ellipse cx="20" cy="61" rx="6" ry="3.2" fill="#1a1a1a" />
          <ellipse cx="36" cy="59" rx="6" ry="3.2" fill="#1a1a1a" />
          <path d="M12 58 Q13 31 28 31 Q43 31 42 58 Z" fill="#c3002f" />
          <rect x="11" y="55" width="32" height="5" rx="2.5" fill="#fff" />
          <rect x="13" y="43" width="28" height="4.5" fill="#1a1a1a" />
          <rect x="23" y="42" width="7.5" height="6.5" rx="1" fill="#facc15" />
          <path d="M35 34 Q42 30 47 26" stroke="#c3002f" strokeWidth="6" strokeLinecap="round" fill="none" />
          <circle cx="47" cy="25" r="3" fill="#1f2937" />
          {/* Left hand ringing golden bell */}
          <path d="M16 35 Q8 30 6 22" stroke="#c3002f" strokeWidth="6" strokeLinecap="round" fill="none" />
          <circle cx="6" cy="21" r="3.2" fill="#1f2937" />
          <g className="seasonal-bell-ring">
            <path d="M2 13 L10 13 L12 21 L0 21 Z" fill="#facc15" stroke="#b45309" strokeWidth="0.9" />
            <circle cx="6" cy="22" r="1.7" fill="#b45309" />
            {/* Chime lines */}
            <path d="M-3 15 L-5 13 M15 15 L17 13" stroke="#d97706" strokeWidth="1.2" strokeLinecap="round" />
          </g>
          {/* Head */}
          <circle cx="28" cy="21" r="8.8" fill="#fed7ba" />
          <path d="M19 22 Q18 33 28 35 Q38 33 37 22 Z" fill="#fff" />
          <circle cx="25" cy="19" r="1.2" fill="#1a1a1a" />
          <circle cx="31" cy="19" r="1.2" fill="#1a1a1a" />
          <circle cx="28" cy="21.5" r="1.9" fill="#e11d48" />
          <path d="M18 16 Q27 0 40 9 L36 15 Z" fill="#c3002f" />
          <rect x="17" y="13" width="22" height="4.5" rx="2.2" fill="#fff" />
          <circle cx="40.5" cy="10" r="3.2" fill="#fff" />
        </g>
      </g>
    </>
  );
}

/* --- SCENE 8: Rolling Gift Wagon with Spinning Spoked Wheels --- */
function SceneElfWagon() {
  return (
    <>
      <SnowGround />
      <g className="seasonal-wagon-roll">
        {/* Red Wagon rolling back and forth */}
        <g transform="translate(12, 36)">
          <g className="seasonal-cargo-jostle">
            <GiftBox x={6} y={-2} w={16} h={14} color="#15803d" ribbon="#facc15" />
            <GiftBox x={24} y={-8} w={16} h={20} color="#2563eb" ribbon="#fef08a" />
          </g>
          <rect x="0" y="10" width="46" height="17" rx="3" fill="#c3002f" />
          <rect x="0" y="10" width="46" height="3.5" rx="1.5" fill="#facc15" />
          {/* Left spinning wheel with spokes */}
          <g className="seasonal-wheel-spin">
            <circle cx="11" cy="30" r="6" fill="#1f2937" />
            <line x1="6" y1="30" x2="16" y2="30" stroke="#e5e7eb" strokeWidth="1.4" />
            <line x1="11" y1="25" x2="11" y2="35" stroke="#e5e7eb" strokeWidth="1.4" />
            <circle cx="11" cy="30" r="1.8" fill="#facc15" />
          </g>
          {/* Right spinning wheel with spokes */}
          <g className="seasonal-wheel-spin">
            <circle cx="36" cy="30" r="6" fill="#1f2937" />
            <line x1="31" y1="30" x2="41" y2="30" stroke="#e5e7eb" strokeWidth="1.4" />
            <line x1="36" y1="25" x2="36" y2="35" stroke="#e5e7eb" strokeWidth="1.4" />
            <circle cx="36" cy="30" r="1.8" fill="#facc15" />
          </g>
          <line x1="46" y1="20" x2="66" y2="12" stroke="#1f2937" strokeWidth="2.4" strokeLinecap="round" />
        </g>
        <MiniElf x={68} y={22} suit="#15803d" hat="#c3002f" wave className="seasonal-elf-dance" />
      </g>
      <MiniPine x={128} y={8} scale={0.94} />
    </>
  );
}

/* --- SCENE 9: Cozy Fireplace, Swaying Stockings, Rising Embers & Kicked Bauble --- */
function SceneFireplace() {
  return (
    <>
      <SnowGround />
      <g transform="translate(12, 14)">
        <rect x="0" y="4" width="76" height="58" rx="2" fill="#b45309" />
        <rect x="-4" y="0" width="84" height="7" rx="2" fill="#78350f" />
        <path d="M16 62 L16 32 Q38 22 60 32 L60 62 Z" fill="#1f2937" />
        {/* Rising sparks/embers */}
        <circle className="seasonal-ember-rise" cx="34" cy="40" r="1.8" fill="#fde047" />
        <circle className="seasonal-ember-rise" cx="42" cy="42" r="1.4" fill="#fb923c" style={{ animationDelay: '0.6s' }} />
        <circle className="seasonal-ember-rise" cx="37" cy="38" r="1.6" fill="#fef08a" style={{ animationDelay: '1.2s' }} />
        {/* Flickering flame */}
        <g className="seasonal-flame">
          <path d="M27 60 Q31 40 38 38 Q46 42 49 60 Z" fill="#f97316" />
          <path d="M32 60 Q35 46 38 45 Q42 48 44 60 Z" fill="#facc15" />
        </g>
        <rect x="23" y="57" width="30" height="5" rx="2.5" fill="#78350f" />
        {/* Swaying stockings */}
        <g className="seasonal-stocking-sway">
          <path d="M14 7 L14 19 L21 19" stroke="#c3002f" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <rect x="10" y="7" width="8" height="3.2" rx="1" fill="#fff" />
        </g>
        <g className="seasonal-stocking-sway" style={{ animationDelay: '0.8s' }}>
          <path d="M38 7 L38 19 L45 19" stroke="#15803d" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <rect x="34" y="7" width="8" height="3.2" rx="1" fill="#fff" />
        </g>
        <g className="seasonal-stocking-sway" style={{ animationDelay: '1.5s' }}>
          <path d="M62 7 L62 19 L69 19" stroke="#c3002f" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          <rect x="58" y="7" width="8" height="3.2" rx="1" fill="#fff" />
        </g>
      </g>
      <MiniReindeer x={94} y={24} scale={1.06} className="seasonal-gallop" wagTail />
      {/* Playful ornament ball kicked/bounced by the reindeer */}
      <g className="seasonal-kick-ball">
        <circle cx="144" cy="66" r="5" fill="#c3002f" stroke="#facc15" strokeWidth="1.4" />
        <circle cx="142.5" cy="64.5" r="1.4" fill="#fca5a5" />
      </g>
    </>
  );
}

function ChristmasSceneSvg({ className }: { className: string }) {
  const [sceneIdx, setSceneIdx] = useState(() =>
    Math.floor(Date.now() / CHRISTMAS_ROTATE_MS) % CHRISTMAS_SCENE_COUNT
  );

  useEffect(() => {
    const checkRotation = () => {
      const next = Math.floor(Date.now() / CHRISTMAS_ROTATE_MS) % CHRISTMAS_SCENE_COUNT;
      setSceneIdx((prev) => (prev === next ? prev : next));
    };
    const id = window.setInterval(checkRotation, 15000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <svg
      key={sceneIdx}
      viewBox="0 0 184 80"
      className={`${className} seasonal-scene-enter`}
      aria-hidden="true"
    >
      {sceneIdx === 0 && <SceneSantaClassic />}
      {sceneIdx === 1 && <SceneSleighRudolph />}
      {sceneIdx === 2 && <SceneElvesGifts />}
      {sceneIdx === 3 && <SceneRudolphPines />}
      {sceneIdx === 4 && <SceneSnowmanFamily />}
      {sceneIdx === 5 && <ScenePenguins />}
      {sceneIdx === 6 && <ScenePolarBear />}
      {sceneIdx === 7 && <SceneSantaSack />}
      {sceneIdx === 8 && <SceneElfWagon />}
      {sceneIdx === 9 && <SceneFireplace />}
    </svg>
  );
}

function ReyesSceneSvg({ className }: { className: string }) {
  return (
    <svg
      viewBox="0 0 320 76"
      className={className}
      aria-hidden="true"
    >
      {/* Subtle desert sand horizon */}
      <ellipse cx="160" cy="72" rx="152" ry="4.5" fill="#f6efe0" />

      {/* Guiding Star of Bethlehem */}
      <g transform="translate(274, 2)">
        <g className="seasonal-twinkle">
          <path
            d="M12 0 L14.8 9 L24 12 L14.8 15 L12 24 L9.2 15 L0 12 L9.2 9 Z"
            fill="#f59e0b"
          />
          <circle cx="12" cy="12" r="3" fill="#fef9c3" />
        </g>
      </g>

      {/* --- 1. MELCHOR + CAMEL --- */}
      <g transform="translate(8, 12)">
        <g className="seasonal-caravan-1">
        {/* Camel */}
        <g transform="translate(26, 20)">
          {/* Legs */}
          <line x1="10" y1="25" x2="8" y2="39" stroke="#a67c52" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="18" y1="25" x2="20" y2="39" stroke="#926a43" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="29" y1="25" x2="27" y2="39" stroke="#a67c52" strokeWidth="3.2" strokeLinecap="round" />
          <line x1="36" y1="25" x2="39" y2="39" stroke="#926a43" strokeWidth="3.2" strokeLinecap="round" />
          {/* Body & Hump */}
          <ellipse cx="23" cy="22" rx="16" ry="8.5" fill="#c69c6d" />
          <ellipse cx="22" cy="13" rx="7.5" ry="6.5" fill="#c69c6d" />
          {/* Royal saddle blanket */}
          <rect x="14" y="13" width="16" height="8" rx="2" fill="#c3002f" />
          <line x1="14" y1="18.5" x2="30" y2="18.5" stroke="#facc15" strokeWidth="1.4" />
          {/* Neck & Head */}
          <path d="M35 20 Q43 17 44 8 Q46 5 51 6" stroke="#c69c6d" strokeWidth="5.8" strokeLinecap="round" fill="none" />
          <ellipse cx="50" cy="7.5" rx="5.2" ry="3.5" fill="#c69c6d" />
          <circle cx="51" cy="6.6" r="0.9" fill="#1a1a1a" />
          <circle cx="46" cy="4" r="1.4" fill="#a67c52" />
          {/* Tail */}
          <path d="M7 22 Q2 26 4 31" stroke="#8b6239" strokeWidth="1.6" fill="none" strokeLinecap="round" />
        </g>
        {/* King Melchor */}
        <g transform="translate(0, 10)">
          <path d="M8 49 L11 24 Q17 20 23 24 L26 49 Z" fill="#b91c1c" />
          <rect x="14" y="24" width="6" height="25" fill="#facc15" opacity="0.85" />
          {/* Head & White Beard */}
          <circle cx="17" cy="16" r="6.5" fill="#f5cba7" />
          <path d="M11 17 Q11 26 17 27 Q23 26 23 17 Z" fill="#f8fafc" />
          <circle cx="14.8" cy="14.8" r="0.95" fill="#1a1a1a" />
          <circle cx="19.2" cy="14.8" r="0.95" fill="#1a1a1a" />
          {/* Gold Crown */}
          <polygon points="10.5,11 12,4 15,8 17,3 19,8 22,4 23.5,11" fill="#facc15" stroke="#b45309" strokeWidth="0.7" />
          {/* Gift (Gold box) */}
          <rect x="20" y="30" width="7" height="6" rx="1" fill="#facc15" stroke="#b45309" strokeWidth="0.7" />
        </g>
        </g>
      </g>

      {/* --- 2. GASPAR + HORSE --- */}
      <g transform="translate(106, 12)">
        <g className="seasonal-caravan-2">
        {/* Horse */}
        <g transform="translate(26, 20)">
          <line x1="10" y1="25" x2="7" y2="39" stroke="#5b3a29" strokeWidth="3" strokeLinecap="round" />
          <line x1="18" y1="25" x2="19" y2="39" stroke="#4a2e20" strokeWidth="3" strokeLinecap="round" />
          <line x1="29" y1="25" x2="31" y2="39" stroke="#5b3a29" strokeWidth="3" strokeLinecap="round" />
          <line x1="36" y1="25" x2="39" y2="39" stroke="#4a2e20" strokeWidth="3" strokeLinecap="round" />
          <ellipse cx="23" cy="21" rx="15" ry="8" fill="#7c4f35" />
          {/* Blanket */}
          <rect x="14" y="14" width="15" height="7.5" rx="2" fill="#15803d" />
          <line x1="14" y1="19" x2="29" y2="19" stroke="#fde047" strokeWidth="1.4" />
          {/* Neck, Mane, Head */}
          <path d="M34 18 L42 6" stroke="#7c4f35" strokeWidth="7.5" strokeLinecap="round" />
          <path d="M33 13 Q37 7 40 4" stroke="#362218" strokeWidth="2.8" fill="none" strokeLinecap="round" />
          <ellipse cx="45" cy="7.5" rx="6" ry="3.6" transform="rotate(14 45 7.5)" fill="#7c4f35" />
          <circle cx="45.5" cy="6.4" r="0.95" fill="#1a1a1a" />
          <polygon points="41,3.5 43,-1 45,3.5" fill="#7c4f35" />
          {/* Tail */}
          <path d="M8 20 Q2 25 3 34" stroke="#362218" strokeWidth="2.6" fill="none" strokeLinecap="round" />
        </g>
        {/* King Gaspar */}
        <g transform="translate(0, 10)">
          <path d="M8 49 L11 24 Q17 20 23 24 L26 49 Z" fill="#15803d" />
          <rect x="14" y="24" width="6" height="25" fill="#fde047" opacity="0.85" />
          <circle cx="17" cy="16" r="6.5" fill="#e6b08a" />
          <path d="M12 18 Q13 24.5 17 25 Q21 24.5 22 18 Z" fill="#5c3a21" />
          <circle cx="14.8" cy="14.8" r="0.95" fill="#1a1a1a" />
          <circle cx="19.2" cy="14.8" r="0.95" fill="#1a1a1a" />
          {/* Turban + Crown */}
          <ellipse cx="17" cy="9.5" rx="7.5" ry="4.5" fill="#f59e0b" />
          <path d="M11 9 Q17 13 23 9" stroke="#fef08a" strokeWidth="1.2" fill="none" />
          <circle cx="17" cy="7.5" r="2" fill="#c3002f" />
          {/* Gift (Incense chalice) */}
          <rect x="20" y="30" width="7" height="6" rx="1" fill="#fde047" stroke="#b45309" strokeWidth="0.7" />
        </g>
        </g>
      </g>

      {/* --- 3. BALTASAR + ELEPHANT --- */}
      <g transform="translate(202, 12)">
        <g className="seasonal-caravan-3">
        {/* Elephant */}
        <g transform="translate(25, 16)">
          {/* Sturdy legs */}
          <rect x="8" y="28" width="6" height="15" rx="2.5" fill="#8b95a5" />
          <rect x="16" y="29" width="6" height="14" rx="2.5" fill="#768193" />
          <rect x="27" y="28" width="6" height="15" rx="2.5" fill="#8b95a5" />
          <rect x="35" y="29" width="6" height="14" rx="2.5" fill="#768193" />
          {/* Body */}
          <ellipse cx="24" cy="24" rx="17" ry="12" fill="#94a3b8" />
          {/* Royal Blanket */}
          <rect x="14" y="13" width="17" height="10" rx="2" fill="#4f46e5" />
          <line x1="14" y1="20.5" x2="31" y2="20.5" stroke="#facc15" strokeWidth="1.5" />
          {/* Head */}
          <circle cx="41" cy="17" r="8.5" fill="#94a3b8" />
          {/* Big Ear */}
          <ellipse cx="36" cy="17.5" rx="4.5" ry="6.2" fill="#7d8da3" />
          {/* Animated playful trunk */}
          <path
            className="seasonal-trunk"
            d="M48 19 Q55 21 54 30 Q53 34 50 32"
            stroke="#94a3b8"
            strokeWidth="4.4"
            strokeLinecap="round"
            fill="none"
          />
          {/* Small tusk */}
          <path d="M46 22 Q50 24 51 21" stroke="#fffdf7" strokeWidth="1.8" strokeLinecap="round" fill="none" />
          <circle cx="43.5" cy="15.2" r="1" fill="#1a1a1a" />
          {/* Tail */}
          <path d="M7 24 Q2 28 3 34" stroke="#64748b" strokeWidth="1.5" fill="none" strokeLinecap="round" />
        </g>
        {/* King Baltasar */}
        <g transform="translate(0, 10)">
          <path d="M8 49 L11 24 Q17 20 23 24 L26 49 Z" fill="#4338ca" />
          <rect x="14" y="24" width="6" height="25" fill="#facc15" opacity="0.85" />
          <circle cx="17" cy="16" r="6.5" fill="#7c4a2d" />
          <circle cx="14.8" cy="14.8" r="0.95" fill="#1a1a1a" />
          <circle cx="19.2" cy="14.8" r="0.95" fill="#1a1a1a" />
          <path d="M14.5 19 Q17 21 19.5 19" stroke="#f5cba7" strokeWidth="0.9" fill="none" strokeLinecap="round" />
          {/* Gold Crown */}
          <polygon points="10.5,11 12,4 15,8 17,3 19,8 22,4 23.5,11" fill="#facc15" stroke="#b45309" strokeWidth="0.7" />
          {/* Gift (Myrrh jar) */}
          <rect x="20" y="30" width="7" height="6" rx="1" fill="#38bdf8" stroke="#0369a1" strokeWidth="0.7" />
        </g>
        </g>
      </g>
    </svg>
  );
}

/**
 * Compact seasonal vignette designed to sit neatly in the empty white space
 * beside the "Entregas" heading in the header, resting right on the divider line.
 * Removes vertical overhead from the appointments and deliveries boards.
 */
export const SeasonalHeaderScene = memo(function SeasonalHeaderScene({
  season,
  compact = false,
  mobile = false,
}: {
  season: ActiveSeason;
  compact?: boolean;
  mobile?: boolean;
}) {
  if (!season || season === 'navidad') return null;

  const heightClass = mobile
    ? 'h-[34px]'
    : compact
    ? 'h-[38px] sm:h-[42px] lg:h-[48px]'
    : 'h-[32px] lg:h-[36px] xl:h-[40px]';

  return (
    <div
      aria-label="Decoración de Reyes Magos"
      className={`pointer-events-none select-none shrink-0 flex items-end overflow-visible ${mobile ? 'mb-0' : '-mb-[5px]'}`}
    >
      <ReyesSceneSvg className={`${heightClass} w-auto shrink-0 overflow-visible`} />
    </div>
  );
});
