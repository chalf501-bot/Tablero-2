import { memo } from 'react';
import { YELLOW_CONE_RETENTION_MS, isActiveYellowCone } from '../../shared/boardLogic';
import type { ConeEntry, DailyOrderRecord } from '../../shared/types';

export interface OrderCounts {
  total: number;
  done: number;
  pending: number;
}

export function isConeOrderDone(cone: ConeEntry): boolean {
  return Boolean(cone.workedInShop || cone.releasedToWash || cone.noWash || cone.released);
}

/**
 * Counts orders for a given date plus active yellow (AM) carry-over cones.
 * Uses the independent `dailyOrderLog` ledger so deleting a cone NEVER reduces
 * the day's loaded ("cargadas") count.
 * When `onlyOwnerId` is provided, strictly counts orders belonging to that APS.
 */
export function computeOrderCounts(
  entregas: Record<string, Record<string, ConeEntry[]>> | undefined,
  targetFecha: string,
  nowMs: number,
  onlyOwnerId?: string | null,
  dailyOrderLog?: Record<string, Record<string, DailyOrderRecord>>
): OrderCounts {
  let total = 0;
  let done = 0;
  const seenIds = new Set<string>();

  // 1. Seed from the independent daily order ledger for targetFecha (preserves deleted orders in total)
  const dayLedger = dailyOrderLog?.[targetFecha];
  if (dayLedger && typeof dayLedger === 'object') {
    for (const [coneId, rec] of Object.entries(dayLedger)) {
      if (!rec) continue;
      if (onlyOwnerId && rec.ownerId !== onlyOwnerId) continue;
      const id = rec.coneId || coneId;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      total += 1;
      if (rec.worked) {
        done += 1;
      }
    }
  }

  // 2. Include live cones on targetFecha (if not yet logged) + active carry-over yellow AM cones
  for (const [coneDate, dayMap] of Object.entries(entregas || {})) {
    if (!dayMap) continue;
    const isTargetDay = coneDate === targetFecha;
    for (const list of Object.values(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (!cone) continue;
        if (onlyOwnerId && cone.ownerId !== onlyOwnerId) continue;
        const isCarryOverYellow =
          coneDate < targetFecha &&
          isActiveYellowCone(cone) &&
          (typeof cone.addedAt !== 'number' ||
            cone.addedAt <= 0 ||
            nowMs - cone.addedAt < YELLOW_CONE_RETENTION_MS);
        if (!isTargetDay && !isCarryOverYellow) continue;
        if (cone.id) {
          if (seenIds.has(cone.id)) continue;
          seenIds.add(cone.id);
        }
        total += 1;
        if (isConeOrderDone(cone)) {
          done += 1;
        }
      }
    }
  }

  return { total, done, pending: Math.max(0, total - done) };
}

export const OrderProgressStrip = memo(function OrderProgressStrip({
  counts,
  label,
  compact = false,
}: {
  counts: OrderCounts;
  label?: string;
  compact?: boolean;
}) {
  const pct = counts.total > 0 ? Math.round((counts.done / counts.total) * 100) : 0;

  return (
    <div
      aria-label={label ? `${label}: resumen de órdenes` : 'Resumen de órdenes'}
      className={`border-b border-neutral-200 bg-neutral-50/80 shrink-0 ${
        compact ? 'px-2.5 py-2 mb-2 rounded-lg border' : 'px-3.5 sm:px-4 py-2.5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 text-xs sm:text-[13px] tabular-nums">
          {label && (
            <span className="font-semibold text-[#1a1a1a] whitespace-nowrap">{label}</span>
          )}
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="font-extrabold text-[#1a1a1a] text-sm sm:text-[15px]">
              {counts.total}
            </span>
            <span className="text-[#6b6b6b]">
              {counts.total === 1 ? 'cargada' : 'cargadas'}
            </span>
          </span>
          <span className="text-neutral-300" aria-hidden="true">
            |
          </span>
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="font-extrabold text-[#159447] text-sm sm:text-[15px]">
              {counts.done}
            </span>
            <span className="text-[#159447] font-medium">
              {counts.done === 1 ? 'trabajada' : 'trabajadas'}
            </span>
          </span>
          <span className="text-neutral-300" aria-hidden="true">
            |
          </span>
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span
              className={`font-extrabold text-sm sm:text-[15px] ${
                counts.pending > 0 ? 'text-[#c3002f]' : 'text-[#6b6b6b]'
              }`}
            >
              {counts.pending}
            </span>
            <span
              className={`font-medium ${
                counts.pending > 0 ? 'text-[#c3002f]' : 'text-[#6b6b6b]'
              }`}
            >
              {counts.pending === 1 ? 'pendiente' : 'pendientes'}
            </span>
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 min-w-[96px] sm:min-w-[140px]">
          <div
            className="flex-1 h-1.5 bg-neutral-200 rounded-full overflow-hidden"
            role="progressbar"
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`Avance de órdenes: ${pct}%`}
          >
            <div
              className="h-full bg-[#159447] transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-[11px] font-bold text-[#4a4a4a] tabular-nums w-8 text-right">
            {pct}%
          </span>
        </div>
      </div>
    </div>
  );
});
