import { Check, Clock, Lock, X } from 'lucide-react';
import { memo } from 'react';
import { CONE_META } from '../../shared/boardLogic';
import type { ConeColor } from '../../shared/types';
import { CarWashIcon, NoWashIcon, WorkshopIcon } from './StatusIcons';

export const ConeBadge = memo(function ConeBadge({
  color,
  number,
  size = 'md',
  titleOverride,
  locked = false,
  delayed = false,
  serviceTablet = false,
  washOnly = false,
  takumi = false,
  releasedToWash = false,
  workedInShop = false,
  noWash = false,
  released = false,
  showStatusIndicators = false,
  onClick,
  onRemove,
}: {
  color: ConeColor;
  number: number;
  size?: 'sm' | 'md' | 'lg';
  titleOverride?: string;
  locked?: boolean;
  delayed?: boolean;
  serviceTablet?: boolean;
  washOnly?: boolean;
  takumi?: boolean;
  releasedToWash?: boolean;
  workedInShop?: boolean;
  noWash?: boolean;
  released?: boolean;
  showStatusIndicators?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}) {
  const meta = CONE_META[color];
  const isLightCone = color === 'white' || color === 'yellow';
  const stripeFill = color === 'white' ? 'rgba(82,82,91,0.16)' : 'rgba(255,255,255,0.42)';
  const sheenFill = isLightCone ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.16)';
  const shadeFill = isLightCone ? 'rgba(0,0,0,0.06)' : 'rgba(0,0,0,0.14)';
  const baseFill = isLightCone ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.18)';
  const sizeClass =
    size === 'lg'
      ? 'w-[34px] h-[41px]'
      : size === 'sm'
      ? 'w-[22px] h-[27px]'
      : 'w-[24px] h-[29px]';
  const stroke = color === 'white' ? '#52525B' : meta.borderHex;
  const fontSize = size === 'lg' ? '14px' : size === 'sm' ? '9.5px' : '10.5px';
  const bottomClass = size === 'lg' ? 'bottom-[3.5px]' : 'bottom-[2.5px]';
  const interactive = Boolean(onClick);
  const showDelay = showStatusIndicators && delayed;
  const showSt = showStatusIndicators && serviceTablet;
  const showWash = showStatusIndicators && washOnly;
  const showTakumi = showStatusIndicators && takumi;
  const showReleasedToWash = showStatusIndicators && releasedToWash;
  const showShop = showStatusIndicators && workedInShop && !noWash;
  const showNoWash = showStatusIndicators && noWash;
  const showReleased = showStatusIndicators && released && !releasedToWash;

  const ariaExtra = [
    showSt ? 'Lleva Service Tablet' : '',
    showTakumi ? 'Lleva Takumi' : '',
    showWash ? 'Solo lavado' : '',
    showReleasedToWash ? 'Liberada · Pasó a lavado' : '',
    showDelay ? 'Con retardo' : '',
    showNoWash ? 'Trabajada en taller · No lleva lavado' : '',
    showShop ? 'Trabajada en taller' : '',
    showReleased ? 'Liberada' : '',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <span
      role={interactive ? 'button' : undefined}
      tabIndex={interactive ? 0 : undefined}
      onClick={
        interactive
          ? (e) => {
              e.stopPropagation();
              onClick?.();
            }
          : undefined
      }
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                e.stopPropagation();
                onClick?.();
              }
            }
          : undefined
      }
      className={`relative inline-flex items-center justify-center shrink-0 select-none ${sizeClass} ${
        interactive ? 'cursor-pointer hover:scale-105 transition-transform focus:outline-none focus:ring-2 focus:ring-[#c3002f] rounded-sm' : ''
      }`}
      aria-label={`Cono ${meta.label} ${number}${ariaExtra ? ` (${ariaExtra})` : ''}`}
      title={
        titleOverride ||
        `Cono ${meta.label} #${number} · ${meta.advisor}${ariaExtra ? ` · ${ariaExtra}` : ''}`
      }
    >
      <svg viewBox="0 0 28 34" className="w-full h-full overflow-visible" aria-hidden="true">
        <polygon
          points="14,1 17.5,3.5 24.5,27 27.5,33 0.5,33 3.5,27 10.5,3.5"
          fill={meta.bgHex}
        />
        <polygon points="14,1 13.2,33 0.5,33 3.5,27 10.5,3.5" fill={sheenFill} pointerEvents="none" />
        <polygon points="16.2,2.6 17.5,3.5 24.5,27 27.5,33 18.2,33" fill={shadeFill} pointerEvents="none" />
        <polygon points="8.8,9.2 19.2,9.2 20.15,12.4 7.85,12.4" fill={stripeFill} pointerEvents="none" />
        <polygon points="7.43,13.8 20.57,13.8 20.93,15 7.07,15" fill={stripeFill} opacity="0.65" pointerEvents="none" />
        <polygon points="2.1,29.8 25.9,29.8 27.5,33 0.5,33" fill={baseFill} pointerEvents="none" />
        <polygon
          points="14,1 17.5,3.5 24.5,27 27.5,33 0.5,33 3.5,27 10.5,3.5"
          fill="none"
          stroke={stroke}
          strokeWidth={size === 'lg' ? '1.6' : '1.4'}
          strokeLinejoin="round"
        />
      </svg>

      {/* Delay indicator placed directly above the number without altering cone color or shape */}
      {showDelay && (
        <span
          aria-hidden="true"
          title="Orden con retardo"
          className={`absolute left-1/2 -translate-x-1/2 ${
            size === 'lg' ? 'top-[2px] w-[15px] h-[15px]' : 'top-[-3px] w-[12px] h-[12px]'
          } rounded-full bg-[#c3002f] text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10`}
        >
          <Clock className={size === 'lg' ? 'w-2.5 h-2.5 stroke-[2.6]' : 'w-[8px] h-[8px] stroke-[2.8]'} />
        </span>
      )}

      {/* Subtle ST / TK indicators stacked cleanly at top-left so they never collide with × or Lock */}
      {(showSt || showTakumi) && (
        <span className="absolute -top-1.5 -left-1.5 flex flex-col items-start gap-[1px] pointer-events-none z-10">
          {showSt && (
            <span
              aria-hidden="true"
              title="Lleva Service Tablet"
              className={`px-0.5 rounded bg-[#1a1a1a] text-white border border-white font-bold leading-[1.1] tracking-tight shadow-sm ${
                size === 'lg' ? 'text-[8px]' : 'text-[6.5px]'
              }`}
            >
              ST
            </span>
          )}
          {showTakumi && (
            <span
              aria-hidden="true"
              title="Lleva Takumi"
              className={`px-0.5 rounded bg-[#6d28d9] text-white border border-white font-bold leading-[1.1] tracking-tight shadow-sm ${
                size === 'lg' ? 'text-[8px]' : 'text-[6.5px]'
              }`}
            >
              TK
            </span>
          )}
        </span>
      )}

      {/* Car wash icon badge when L (Solo lavado) or released to wash is set */}
      {(showWash || showReleasedToWash) && (
        <span
          aria-hidden="true"
          title={
            showReleasedToWash && showWash
              ? 'Solo lavado · Liberada en taller · Pasó a lavado'
              : showWash
              ? 'Solo lavado'
              : 'Liberada en taller · Pasó a lavado'
          }
          className={`absolute -bottom-1 -left-1.5 rounded-full ${
            showReleasedToWash ? 'bg-[#0891b2]' : 'bg-[#0284c7]'
          } text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10 ${
            size === 'lg' ? 'w-[16px] h-[16px]' : 'w-[13px] h-[13px]'
          }`}
        >
          <CarWashIcon className={size === 'lg' ? 'w-3 h-3' : 'w-[9px] h-[9px]'} />
        </span>
      )}

      {/* Bottom-right badge for no-wash, workshop, secondary car wash, or released checkmark */}
      {showNoWash ? (
        <span
          aria-hidden="true"
          title="Trabajada en taller · No lleva lavado"
          className={`absolute -bottom-1 -right-1.5 rounded-full bg-[#0f766e] text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10 ${
            size === 'lg' ? 'w-[16px] h-[16px]' : 'w-[13px] h-[13px]'
          }`}
        >
          <NoWashIcon className={size === 'lg' ? 'w-2.5 h-2.5' : 'w-[8.5px] h-[8.5px]'} />
        </span>
      ) : showShop ? (
        <span
          aria-hidden="true"
          title="Trabajada en taller"
          className={`absolute -bottom-1 -right-1.5 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10 ${
            size === 'lg' ? 'w-[16px] h-[16px]' : 'w-[13px] h-[13px]'
          }`}
        >
          <WorkshopIcon className={size === 'lg' ? 'w-2.5 h-2.5' : 'w-[8.5px] h-[8.5px]'} />
        </span>
      ) : showReleasedToWash && showWash ? (
        <span
          aria-hidden="true"
          title="Liberada en taller · Pasó a lavado"
          className={`absolute -bottom-1 -right-1.5 rounded-full bg-[#0891b2] text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10 ${
            size === 'lg' ? 'w-[16px] h-[16px]' : 'w-[13px] h-[13px]'
          }`}
        >
          <CarWashIcon className={size === 'lg' ? 'w-3 h-3' : 'w-[9px] h-[9px]'} />
        </span>
      ) : showReleased ? (
        <span
          aria-hidden="true"
          title="Liberada"
          className={`absolute -bottom-1 -right-1.5 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center shadow-sm pointer-events-none z-10 ${
            size === 'lg' ? 'w-[16px] h-[16px]' : 'w-[13px] h-[13px]'
          }`}
        >
          <Check className={size === 'lg' ? 'w-2.5 h-2.5 stroke-[3]' : 'w-[8.5px] h-[8.5px] stroke-[3]'} />
        </span>
      ) : null}

      <span
        className={`absolute inset-x-0 ${bottomClass} text-center font-sans tabular-nums font-extrabold leading-none`}
        style={{
          color: meta.textHex,
          fontSize,
          textShadow: meta.textHex === '#FFFFFF' ? '0 1px 2px rgba(0,0,0,0.55)' : 'none',
        }}
      >
        {number}
      </span>
      {onRemove ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title="Quitar cono"
          aria-label={`Quitar cono ${meta.shortCode}${number}`}
          className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-[#1a1a1a] hover:bg-[#c3002f] text-white flex items-center justify-center shadow-sm cursor-pointer transition-colors z-10"
        >
          <X className="w-2.5 h-2.5 stroke-[3]" />
        </button>
      ) : (
        locked &&
        size !== 'lg' && (
          <span
            aria-hidden="true"
            className="absolute -top-1.5 -right-1.5 w-3.5 h-3.5 rounded-full bg-neutral-700 text-white flex items-center justify-center shadow-sm z-10"
          >
            <Lock className="w-2 h-2 stroke-[2.5]" />
          </span>
        )
      )}
    </span>
  );
});
