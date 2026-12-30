import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  BOARD_TIMEZONE,
  TOLERANCE_MS,
  formatVehicleColorShort,
  formatVehicleModel,
  getEditorDisplayName,
  isExcludedAdvisor,
  isTall13,
  todayIsoDate,
} from '../../shared/boardLogic';
import type { Appointment } from '../../shared/types';
import { playChime } from '../utils/audioAndScreen';

export const APPOINTMENT_COLUMNS = [
  { label: 'Hora', track: 'minmax(5.8em, 6.8em)' },
  { label: 'Cliente', track: 'minmax(0, 1.5fr)' },
  { label: 'Vehículo', track: 'minmax(0, 1.65fr)' },
  { label: 'Placa', track: 'minmax(6.2em, 7.6em)' },
  { label: 'Servicio', track: 'minmax(0, 1.8fr)' },
  { label: 'Asesor', track: 'minmax(0, 1.2fr)' },
  { label: 'O.R.', track: 'minmax(6.2em, 7.6em)' },
];

interface RowState {
  past: boolean;
  next: boolean;
  ring: boolean;
  inTolerance: boolean;
  toleranceRemainingMin: number;
}

export const AppointmentsBoard = memo(function AppointmentsBoard({
  citas,
  fecha,
  pubColumns,
  isPublic,
  soundEnabled,
  now,
  onAddClick,
}: {
  citas: Appointment[];
  fecha: string;
  pubColumns: number[];
  isPublic: boolean;
  soundEnabled: boolean;
  now: Date;
  onAddClick?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const chimedIdsRef = useRef<Set<string>>(new Set());

  // Strict one-way downward scroll state: once displaced down, never auto-scrolls back up!
  const highWaterRef = useRef(0);
  const currentAutoTopRef = useRef(0);
  const manualOverrideRef = useRef(false);
  const lastProgrammaticScrollAtRef = useRef(0);
  const lastDateRef = useRef(fecha);
  const lastNextIdxRef = useRef(-1);

  const [showJumpToNext, setShowJumpToNext] = useState(false);

  const visibleRows = useMemo(() => {
    const base = citas
      .filter((c) => c.fecha === fecha && !isExcludedAdvisor(c.asesor))
      .sort((a, b) => a.t.localeCompare(b.t));
    return isPublic ? base.filter((c) => !isTall13(c)) : base;
  }, [citas, fecha, isPublic]);

  const showOr = Boolean(pubColumns[6]);
  const showPlaca = showOr ? false : Boolean(pubColumns[3]);

  const visibleCols = useMemo(
    () =>
      APPOINTMENT_COLUMNS.map((_, idx) => {
        if (idx === 0) return true;
        if (idx === 3) return showPlaca;
        if (idx === 6) return showOr;
        return isPublic ? Boolean(pubColumns[idx]) : true;
      }),
    [isPublic, pubColumns, showOr, showPlaca]
  );

  const gridTemplate = useMemo(
    () => APPOINTMENT_COLUMNS.filter((_, idx) => visibleCols[idx]).map((c) => c.track).join(' '),
    [visibleCols]
  );

  const isToday = fecha === todayIsoDate(now, BOARD_TIMEZONE);

  // Reset scroll tracking only when switching dates
  useEffect(() => {
    if (lastDateRef.current !== fecha) {
      lastDateRef.current = fecha;
      chimedIdsRef.current.clear();
      highWaterRef.current = 0;
      currentAutoTopRef.current = 0;
      manualOverrideRef.current = false;
      lastNextIdxRef.current = -1;
      setShowJumpToNext(false);
      if (scrollRef.current) {
        lastProgrammaticScrollAtRef.current = Date.now();
        scrollRef.current.scrollTop = 0;
      }
    }
  }, [fecha]);

  const { rowStates, nextIdx, shouldRingChime } = useMemo(() => {
    let nextTime: string | null = null;
    let ringNow = false;

    const baseStates: RowState[] = visibleRows.map((row) => {
      if (!isToday) {
        return {
          past: fecha < todayIsoDate(now, BOARD_TIMEZONE),
          next: false,
          ring: false,
          inTolerance: false,
          toleranceRemainingMin: 0,
        };
      }
      const [h, m] = row.t.split(':').map(Number);
      if (Number.isNaN(h) || Number.isNaN(m)) {
        return { past: false, next: false, ring: false, inTolerance: false, toleranceRemainingMin: 0 };
      }

      const scheduled = new Date(now);
      scheduled.setHours(h, m, 0, 0);
      const toleranceEndMs = scheduled.getTime() + TOLERANCE_MS;
      const elapsedSec = (now.getTime() - scheduled.getTime()) / 1000;
      const isRinging = elapsedSec >= 0 && elapsedSec < 15;

      if (elapsedSec >= 0 && elapsedSec < 45 && !chimedIdsRef.current.has(row.id)) {
        chimedIdsRef.current.add(row.id);
        ringNow = true;
      }

      // 20-minute tolerance: remains active until now > scheduled + 20 minutes
      if (now.getTime() > toleranceEndMs) {
        return {
          past: true,
          next: false,
          ring: isRinging,
          inTolerance: false,
          toleranceRemainingMin: 0,
        };
      }

      const inTolerance = now.getTime() >= scheduled.getTime() && now.getTime() <= toleranceEndMs;
      const toleranceRemainingMin = inTolerance
        ? Math.max(1, Math.ceil((toleranceEndMs - now.getTime()) / 60000))
        : 0;

      if (nextTime === null) {
        nextTime = row.t;
      }

      return {
        past: false,
        next: false,
        ring: isRinging,
        inTolerance,
        toleranceRemainingMin,
      };
    });

    const states: RowState[] = baseStates.map((st, idx) => ({
      ...st,
      next: Boolean(nextTime !== null && !st.past && visibleRows[idx].t === nextTime),
    }));

    return {
      rowStates: states,
      nextIdx: states.findIndex((s) => s.next),
      shouldRingChime: ringNow,
    };
  }, [visibleRows, isToday, fecha, now]);

  useEffect(() => {
    if (shouldRingChime && soundEnabled) {
      playChime();
    }
  }, [shouldRingChime, soundEnabled]);

  // Smooth one-way downward scroll ONLY when an appointment exceeds its 20-min tolerance.
  // Once scrolled down (either automatically or manually), it NEVER moves back up!
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 2) {
      setShowJumpToNext(false);
      return;
    }

    const today = todayIsoDate(new Date(), BOARD_TIMEZONE);
    let desiredTop = 0;

    if (visibleRows.length > 0 && (fecha < today || (fecha === today && nextIdx < 0))) {
      desiredTop = maxScroll;
    } else if (nextIdx >= 0) {
      const targetRow = rowRefs.current[nextIdx];
      if (targetRow) {
        const rawTop =
          targetRow.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
        desiredTop = Math.max(0, Math.min(maxScroll, rawTop));
      }
    }

    // Track whether the appointment index actually advanced downward
    const advancedDown = nextIdx !== lastNextIdxRef.current;
    if (advancedDown) {
      lastNextIdxRef.current = nextIdx;
    }

    // Enforce strict monotonic high-water mark so auto-scroll NEVER scrolls back up
    if (desiredTop > highWaterRef.current) {
      highWaterRef.current = desiredTop;
    }

    if (manualOverrideRef.current) {
      // User scrolled manually: do NOT yank them back up or override their scroll position.
      if (nextIdx >= 0 && Math.abs(el.scrollTop - desiredTop) > 48) {
        setShowJumpToNext(true);
      } else {
        setShowJumpToNext(false);
      }
      return;
    }

    const target = Math.min(maxScroll, Math.max(currentAutoTopRef.current, highWaterRef.current));
    if (target > el.scrollTop + 2) {
      currentAutoTopRef.current = target;
      lastProgrammaticScrollAtRef.current = Date.now();
      el.scrollTo({ top: target, behavior: 'smooth' });
    }
    setShowJumpToNext(false);
  }, [nextIdx, visibleRows.length, fecha]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    // Ignore events fired immediately by our own smooth programmatic scroll
    if (Date.now() - lastProgrammaticScrollAtRef.current < 900) return;

    manualOverrideRef.current = true;
    // Raise high-water mark if user scrolled further down
    if (el.scrollTop > highWaterRef.current) {
      highWaterRef.current = el.scrollTop;
    }
    if (nextIdx >= 0) {
      const targetRow = rowRefs.current[nextIdx];
      if (targetRow) {
        const rawTop =
          targetRow.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
        setShowJumpToNext(Math.abs(el.scrollTop - rawTop) > 48);
      }
    }
  };

  const handleJumpToNext = () => {
    const el = scrollRef.current;
    if (!el || nextIdx < 0) return;
    const targetRow = rowRefs.current[nextIdx];
    if (!targetRow) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const rawTop =
      targetRow.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
    const clamped = Math.max(0, Math.min(maxScroll, rawTop));
    manualOverrideRef.current = false;
    highWaterRef.current = clamped;
    currentAutoTopRef.current = clamped;
    lastProgrammaticScrollAtRef.current = Date.now();
    el.scrollTo({ top: clamped, behavior: 'smooth' });
    setShowJumpToNext(false);
  };

  return (
    <section
      className="citas-container relative flex-1 min-w-0 flex flex-col min-h-0"
      style={{ '--gt': gridTemplate } as React.CSSProperties}
    >
      <div className={`citas-cols select-none ${!isPublic ? 'with-gutter' : ''}`}>
        {APPOINTMENT_COLUMNS.map((col, idx) =>
          visibleCols[idx] ? (
            <div key={col.label} className="truncate">
              {col.label}
            </div>
          ) : null
        )}
      </div>

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`citas-scroll flex-1 flex flex-col min-h-0 overflow-y-auto overflow-x-hidden ${
          isPublic ? 'pub-scroll' : 'with-gutter'
        }`}
      >
        {visibleRows.length === 0 ? (
          <div className="py-16 px-4 text-center">
            <p className="text-lg text-[#6b6b6b] mb-4">Sin citas programadas para esta fecha.</p>
            {!isPublic && onAddClick && (
              <button
                type="button"
                onClick={onAddClick}
                className="px-4 py-2 text-sm font-medium rounded-lg border border-[#1a1a1a] bg-white hover:bg-neutral-100 transition-colors cursor-pointer"
              >
                Añadir primera cita
              </button>
            )}
          </div>
        ) : (
          visibleRows.map((row, idx) => {
            const st = rowStates[idx] || {
              past: false,
              next: false,
              ring: false,
              inTolerance: false,
              toleranceRemainingMin: 0,
            };
            const rowClass = [
              'citas-row',
              st.past ? 'past' : '',
              st.next ? 'next' : '',
              st.ring ? 'ring' : '',
            ]
              .filter(Boolean)
              .join(' ');

            return (
              <div
                key={row.id}
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                className={rowClass}
              >
                {visibleCols[0] && (
                  <div className="hora flex flex-col gap-0.5" data-col="0">
                    <span>{row.t}</span>
                    {st.next && (
                      <span className="text-[0.52em] font-sans font-semibold tracking-wide text-[#c3002f] leading-tight">
                        Siguiente
                      </span>
                    )}
                    {row.reprogramada && !st.past && (
                      <span className="text-[0.46em] font-sans font-medium text-[#6b6b6b] leading-tight">
                        Reprogramada
                      </span>
                    )}
                  </div>
                )}

                {visibleCols[1] && (
                  <div className="cli" data-col="1" data-label="Cliente" title={row.cliente || undefined}>
                    {row.cliente || '—'}
                  </div>
                )}

                {visibleCols[2] && (() => {
                  const cleanModel = formatVehicleModel(row.modelo);
                  const shortColor = formatVehicleColorShort(row.color);
                  const fullTitle = [row.modelo, row.color, row.anio].filter(Boolean).join(' · ');
                  return (
                    <div
                      data-col="2"
                      data-label="Vehículo"
                      className="veh-stack"
                      title={fullTitle || undefined}
                    >
                      <span className="veh-model">{cleanModel || '—'}</span>
                      {shortColor && (
                        <span className="veh-color-line">
                          {shortColor}
                        </span>
                      )}
                    </div>
                  );
                })()}

                {visibleCols[3] && (
                  <div className="placa truncate" data-col="3" data-label="Placa">
                    {row.placa || '—'}
                  </div>
                )}

                {visibleCols[4] && (
                  <div
                    className="srv"
                    data-col="4"
                    data-label="Servicio"
                    title={row.servicio || undefined}
                  >
                    {row.servicio || '—'}
                  </div>
                )}

                {visibleCols[5] && (
                  <div
                    className="ase flex items-center min-w-0"
                    data-col="5"
                    data-label="Asesor"
                    title={
                      !isPublic
                        ? `${row.asesor || '—'} · Creada por ${row.createdByLabel || getEditorDisplayName(row.createdBy)}`
                        : row.asesor || undefined
                    }
                  >
                    <span className="truncate">{row.asesor || '—'}</span>
                  </div>
                )}

                {visibleCols[6] && (
                  <div className="placa truncate" data-col="6" data-label="O.R.">
                    {row.referencia || '—'}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {!isPublic && showJumpToNext && nextIdx >= 0 && (
        <button
          type="button"
          onClick={handleJumpToNext}
          className="absolute bottom-3 right-3 px-3 py-1.5 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-lg shadow-sm transition-colors cursor-pointer"
        >
          Ir a siguiente
        </button>
      )}
    </section>
  );
});
