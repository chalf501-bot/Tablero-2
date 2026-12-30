import { memo, useEffect, useState } from 'react';

const DAY_NAMES = [
  'domingo',
  'lunes',
  'martes',
  'miércoles',
  'jueves',
  'viernes',
  'sábado',
];
const MONTH_NAMES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function formatNow(d: Date) {
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(
    2,
    '0'
  )}:${String(d.getSeconds()).padStart(2, '0')}`;
  const date = `${DAY_NAMES[d.getDay()]} ${d.getDate()} de ${MONTH_NAMES[d.getMonth()]}`;
  return { time, date };
}

/**
 * Isolated 1-second ticking clock so second updates never force the entire board,
 * cones, or notification lists to re-render.
 */
export const LiveClock = memo(function LiveClock({
  timeClassName,
  dateClassName,
}: {
  timeClassName: string;
  dateClassName: string;
}) {
  const [tick, setTick] = useState<Date>(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setTick(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const { time, date } = formatNow(tick);
  return (
    <>
      <div className={timeClassName}>{time}</div>
      <div className={dateClassName}>{date}</div>
    </>
  );
});
