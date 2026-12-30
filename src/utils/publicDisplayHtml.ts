import {
  BOARD_TIMEZONE,
  CONE_META,
  SATURDAY_SLOTS,
  TOLERANCE_MINUTES,
  WEEKDAY_SLOTS,
} from '../../shared/boardLogic';
import type { BoardState } from '../../shared/types';

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildPublicDisplayHtml(initialState: BoardState, originOverride?: string): string {
  const safeBoardId = serializeForScript(initialState.boardId);
  const safeState = serializeForScript(initialState);
  const safeConeMeta = serializeForScript(CONE_META);
  const safeWeekdaySlots = serializeForScript(WEEKDAY_SLOTS);
  const safeSaturdaySlots = serializeForScript(SATURDAY_SLOTS);
  const safeBoardTz = serializeForScript(BOARD_TIMEZONE);

  let serverOrigin = originOverride || '';
  if (!serverOrigin && typeof window !== 'undefined') {
    serverOrigin = window.location.origin;
  }
  const safeServerOrigin = serializeForScript(serverOrigin);

  return `<!doctype html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Citas de servicio</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Archivo:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@500;600;700&display=swap" rel="stylesheet" />
  <style>
    :root {
      --bg: #fff;
      --ink: #1a1a1a;
      --mute: #6b6b6b;
      --line: #e5e7eb;
      --red: #c3002f;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      height: 100%;
      width: 100%;
      background: var(--bg);
      color: var(--ink);
      font-family: Archivo, system-ui, Segoe UI, Arial, sans-serif;
      overflow: hidden;
    }
    .shell {
      height: 100vh;
      width: 100%;
      display: flex;
      flex-direction: column;
      padding: 10px 22px 12px;
      overflow: hidden;
    }
    header {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
      align-items: center;
      gap: 12px;
      padding-bottom: 8px;
      border-bottom: 2px solid var(--ink);
      flex-shrink: 0;
    }
    .brand { display: flex; align-items: center; gap: 12px; min-width: 0; justify-self: start; }
    .logo { height: 46px; width: auto; flex-shrink: 0; }
    h1 { font-size: clamp(19px, 2.2vw, 28px); font-weight: 700; letter-spacing: -0.02em; line-height: 1.15; white-space: nowrap; }
    .sub { font-size: clamp(11.5px, 1.05vw, 14px); color: var(--mute); margin-top: 2px; white-space: nowrap; }
    .sub strong { color: var(--ink); font-variant-numeric: tabular-nums; }
    .clock-wrap { text-align: center; justify-self: center; flex-shrink: 0; }
    .clock { font-size: clamp(24px, 3.2vw, 44px); font-weight: 600; line-height: 1; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .date-label { font-size: clamp(11px, 1vw, 13.5px); color: var(--mute); margin-top: 3px; white-space: nowrap; }
    .ent-title-wrap {
      justify-self: end;
      align-self: end;
      width: clamp(288px, 22vw, 336px);
      padding-left: 12px;
      padding-bottom: 1px;
    }
    .ent-title-wrap h2 { font-size: clamp(16px, 1.45vw, 20px); font-weight: 700; line-height: 1.1; white-space: nowrap; }
    main {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: row;
      gap: 12px;
      padding-top: 6px;
      overflow: hidden;
    }
    .citas-section {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      container-type: inline-size;
    }
    .citas-cols, .citas-row {
      display: grid;
      grid-template-columns: var(--gt);
      align-items: center;
      column-gap: clamp(14px, 2cqw, 28px);
    }
    .citas-cols {
      color: var(--mute);
      border-bottom: 1px solid var(--line);
      padding: 10px 14px 8px;
      font-size: clamp(11px, min(1.25cqw, 1.65vh), 15px);
      font-weight: 600;
      user-select: none;
    }
    .scroll-area {
      flex: 1;
      display: flex;
      flex-direction: column;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      scrollbar-width: none;
      -ms-overflow-style: none;
    }
    .scroll-area::-webkit-scrollbar { width: 0; height: 0; display: none; }
    .citas-row {
      flex-shrink: 0;
      border-bottom: 1px solid var(--line);
      min-height: clamp(56px, 6.8vh, 86px);
      padding: 10px 14px;
      font-size: clamp(13px, min(1.4cqw, 1.95vh), 20px);
    }
    .citas-row > div { min-width: 0; overflow-wrap: break-word; }
    .hora { font-size: 1.18em; font-weight: 700; font-variant-numeric: tabular-nums; display: flex; flex-direction: column; gap: 2px; line-height: 1.15; }
    .tag-next { font-size: 0.52em; font-weight: 700; color: var(--red); letter-spacing: 0.02em; }
    .tag-rep { font-size: 0.46em; font-weight: 500; color: var(--mute); }
    .cli, .srv { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.38; }
    .ase { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .veh-stack { display: flex; flex-direction: column; justify-content: center; gap: 2px; min-width: 0; line-height: 1.25; overflow: visible; }
    .veh-model { font-weight: 400; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .veh-color-line { font-size: 0.86em; font-weight: 500; color: #5a5a5a; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .placa { font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: 0.02em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .past { color: #8b8f98; background: #f3f4f6; }
    .past .hora, .past .placa, .past .veh-color-line { color: #8b8f98; }
    .next { background: #fdf3f5; box-shadow: inset 0 1px #c3002f40, inset 0 -1px #c3002f40; }
    .next .hora { color: var(--red); }
    @keyframes appt-ring { 0%, 100% { background: #fff; } 50% { background: #ffd3dc; } }
    .ring { animation: 1s ease-in-out 12 appt-ring; }
    .empty { padding: 48px 16px; text-align: center; color: var(--mute); font-size: 18px; }

    .entregas {
      width: clamp(288px, 22vw, 336px);
      min-width: 288px;
      max-width: 340px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      min-height: 0;
      border-left: 1px solid var(--line);
      padding-left: 12px;
    }
    .ent-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
      height: 100%;
    }
    .slot-row {
      display: grid;
      grid-template-columns: clamp(5.2rem, 6.2vw, 6.2rem) minmax(0, 1fr);
      align-items: center;
      gap: 8px;
      padding: 4px 10px;
      border: 1px solid var(--line);
      border-radius: 6px;
      background: #fff;
      flex: 0 0 calc((100% - 60px) / 11);
      min-height: 46px;
    }
    .slot-row.past-slot { background: #fafafa; color: #8b8f98; border-color: #eceef0; }
    .slot-time { font-size: clamp(13px, 1.05vw, 16px); font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .cones { display: flex; flex-wrap: nowrap; align-items: center; gap: 5px; min-height: 36px; }
    .cone { position: relative; width: clamp(32px, 2.5vw, 40px); height: clamp(39px, 3vw, 48px); display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; }
    .cone svg { width: 100%; height: 100%; display: block; }
    .cone-num {
      position: absolute; left: 0; right: 0; bottom: 3.5px;
      text-align: center; font-size: clamp(13px, 1.05vw, 16px); font-weight: 800; line-height: 1; font-variant-numeric: tabular-nums;
    }
    .dash { color: #b5b5b5; font-size: 14px; }

    @container (max-width: 640px) {
      .citas-cols { display: none; }
      .citas-row {
        grid-template-columns: 5.5em minmax(0, 1fr) minmax(0, 1fr);
        grid-template-areas: 'h c v' 'h s s' 'h p a';
        align-items: start;
        gap: 0.6em 1.1em;
        padding: 0.9em 1rem;
        font-size: clamp(13px, min(2.4cqw, 2.3vh), 18px);
      }
      .citas-row > div { white-space: normal; overflow-wrap: anywhere; overflow: visible; }
      .citas-row .cli, .citas-row .srv, .citas-row .ase { white-space: normal; -webkit-line-clamp: unset; display: block; }
      .citas-row > [data-col='0'] { grid-area: h; }
      .citas-row > [data-col='1'] { grid-area: c; }
      .citas-row > [data-col='2'] { grid-area: v; }
      .citas-row > [data-col='3'], .citas-row > [data-col='6'] { grid-area: p; }
      .citas-row > [data-col='4'] { grid-area: s; }
      .citas-row > [data-col='5'] { grid-area: a; }
      .citas-row > [data-label]::before {
        content: attr(data-label);
        color: var(--mute);
        margin-bottom: 0.15em;
        font-size: 0.72em;
        font-weight: 600;
        display: block;
      }
    }
    @container (max-width: 460px) {
      .citas-row {
        grid-template-columns: 5em minmax(0, 1fr);
        grid-template-areas: 'h c' 'h v' 'h s' 'h p' 'h a';
        gap: 0.5em 0.9em;
      }
    }
    @media (max-width: 820px) {
      header { grid-template-columns: minmax(0, 1fr) auto; }
      .ent-title-wrap { display: none; }
      main { flex-direction: column; }
      .entregas { width: 100%; min-width: 0; max-width: none; border-left: none; border-top: 1px solid var(--line); padding-left: 0; padding-top: 8px; max-height: 40vh; }
    }
    @media (prefers-reduced-motion: reduce) {
      .ring { animation: none; background: #ffd3dc; }
    }
  </style>
</head>
<body>
  <div class="shell">
    <header>
      <div class="brand">
        <svg class="logo" role="img" aria-label="Nissan" viewBox="0 0 264.58 221.38" fill="#1a1a1a" xmlns="http://www.w3.org/2000/svg">
          <g transform="translate(170.24 5.0558)"><g transform="matrix(.52497 0 0 .52497 -170.24 -5.0558)"><g>
            <path d="m293.7 227.7c-.4.1-2 .1-2.7.1h-51.6v12h52.5c.4 0 3.5 0 4.1-.1 10.7-1 15.6-9.9 15.6-17.7 0-8-5.1-16.6-14.8-17.5-1.9-.2-3.5-.2-4.2-.2h-34.3c-1.5 0-3.2-.1-3.8-.3-2.7-.7-3.7-3.1-3.7-5.1 0-1.8 1-4.2 3.8-5 .8-.2 1.7-.3 3.6-.3h49.5v-11.8h-50.3c-2.1 0-3.7.1-5 .3-8.6 1.2-14.6 8.1-14.6 16.9 0 7.2 4.5 15.6 14.4 17 1.8.2 4.3.2 5.4.2h33.4c.6 0 2.1 0 2.4.1 3.8.5 5.1 3.3 5.1 5.8 0 2.4-1.5 5-4.8 5.6z"/>
            <path d="m195.9 227.7c-.4.1-2 .1-2.6.1h-51.7v12h52.5c.4 0 3.5 0 4.1-.1 10.7-1 15.6-9.9 15.6-17.7 0-8-5.1-16.6-14.8-17.5-1.9-.2-3.5-.2-4.2-.2h-34.3c-1.5 0-3.2-.1-3.8-.3-2.7-.7-3.7-3.1-3.7-5.1 0-1.8 1-4.2 3.8-5 .8-.2 1.7-.3 3.6-.3h49.5v-11.8h-50.3c-2.1 0-3.7.1-5 .3-8.6 1.2-14.6 8.1-14.6 16.9 0 7.2 4.5 15.6 14.4 17 1.8.2 4.3.2 5.4.2h33.4c.6 0 2.1 0 2.4.1 3.8.5 5.1 3.3 5.1 5.8 0 2.4-1.4 5-4.8 5.6z"/>
            <rect x="101.7" y="181.4" width="13" height="58.7"/>
            <polygon points="73 240.1 73 181.4 60 181.4 60 225.2 16.7 181.4 0 181.4 0 240.1 13 240.1 13 196.1 56.6 240.1"/>
            <polygon points="491.1 181.4 491.1 225.2 447.8 181.4 431.1 181.4 431.1 240.1 444.1 240.1 444.1 196.1 487.6 240.1 504 240.1 504 181.4"/>
            <path d="m363.4 181.4-36.6 58.7h15.8l6.5-10.5h42.7l6.5 10.5h15.7l-36.6-58.7zm21.7 37.1h-29.3l14.7-23.6z"/>
            <path d="m72.3 148.1c26.2-76.5 98.4-127.9 179.8-127.9s153.7 51.4 179.8 127.9l.2.6h57.3v-6.9l-23.8-2.8c-14.7-1.7-17.8-8.2-21.8-16.4l-1-2c-34.4-73.2-109.3-120.6-190.7-120.6-81.5 0-156.3 47.4-190.7 120.8l-1 2c-4 8.2-7.1 14.7-21.8 16.4l-23.8 2.8v6.9h57.2z"/>
            <path d="m432.1 272.9-.2.6c-26.2 76.5-98.4 127.8-179.8 127.8s-153.7-51.4-179.8-127.9l-.2-.6h-57.2v6.9l23.8 2.8c14.7 1.7 17.8 8.2 21.8 16.4l1 2c34.4 73.4 109.3 120.8 190.7 120.8s156.3-47.4 190.7-120.7l1-2c4-8.2 7.1-14.7 21.8-16.4l23.8-2.8v-6.9z"/>
          </g></g></g>
        </svg>
        <div style="min-width:0">
          <h1>Citas de servicio</h1>
          <div class="sub" id="sub-line"></div>
        </div>
      </div>
      <div class="clock-wrap">
        <div class="clock" id="clock">--:--:--</div>
        <div class="date-label" id="today-label"></div>
      </div>
      <div class="ent-title-wrap">
        <h2 id="ent-title">Entregas</h2>
      </div>
    </header>

    <main id="main">
      <section class="citas-section" id="citas-sec">
        <div class="citas-cols" id="citas-cols"></div>
        <div class="scroll-area" id="citas-scroll"></div>
      </section>
      <aside class="entregas" id="entregas">
        <div class="scroll-area" id="ent-scroll">
          <div class="ent-list" id="ent-list"></div>
        </div>
      </aside>
    </main>
  </div>

  <script>
    (function() {
      const BOARD_ID = ${safeBoardId};
      const SERVER_ORIGIN = ${safeServerOrigin};
      const CONE_META = ${safeConeMeta};
      const EXCLUDED_ADVISOR = 'FLORANYELI JIMENEZ HERNANDEZ';
      const TALL13_RE = /\\bTALL\\s*[-]?\\s*13\\b/i;
      const TOLERANCE_MS = ${TOLERANCE_MINUTES} * 60 * 1000;
      const BOARD_TZ = ${safeBoardTz};
      const WEEKDAY_SLOTS = ${safeWeekdaySlots};
      const SATURDAY_SLOTS = ${safeSaturdaySlots};
      const DAY_NAMES = ['domingo','lunes','martes','miércoles','jueves','viernes','sábado'];
      const MONTH_NAMES = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
      const COLS = [
        { label: 'Hora', track: 'minmax(5.8em, 6.8em)' },
        { label: 'Cliente', track: 'minmax(0, 1.5fr)' },
        { label: 'Vehículo', track: 'minmax(0, 1.65fr)' },
        { label: 'Placa', track: 'minmax(6.2em, 7.6em)' },
        { label: 'Servicio', track: 'minmax(0, 1.8fr)' },
        { label: 'Asesor', track: 'minmax(0, 1.2fr)' },
        { label: 'O.R.', track: 'minmax(6.2em, 7.6em)' }
      ];

      let state = ${safeState};
      let lastDate = state.fecha;
      let lastRenderSig = '';
      let highWater = 0;
      let autoTop = 0;
      let manualScrolled = false;
      let lastProgAt = 0;
      let entManual = false;
      let entProgAt = 0;
      let wsConnected = false;

      const norm = (s) => (s || '').normalize('NFD').replace(/[\\u0300-\\u036f]/g, '').toUpperCase().replace(/\\s+/g, ' ').trim();
      const esc = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
      const COLOR_FILLER = { DE:1, DEL:1, LA:1, EL:1, LOS:1, LAS:1, Y:1, CON:1, E:1 };
      const formatVehicleModel = (raw) => {
        if (!raw) return '';
        let s = String(raw).replace(/\\s+/g, ' ').trim();
        if (!s) return '';
        s = s.replace(/^NI(?:[\\s.\\-:/]+)(?=\\S)/i, '');
        s = s.replace(/\\b(?:[2345]|dos|tres|cuatro|cinco)\\s*(?:puertas?|ptas?\\.?)\\b/gi, ' ');
        s = s.replace(/(?:^|\\s)[2345]\\s*p\\.?(?=\\s|$|[.,;:/])/gi, ' ');
        s = s.replace(/(?:^|\\s)\\d\\.\\d{1,2}(?:\\s*(?:lts?|litros?|l)\\.?)?(?=\\s|$|[.,;:/])/gi, ' ');
        s = s.replace(/(?:^|\\s)\\d+\\s*(?:cil\\.?|cilindros?|v\\d+)\\b/gi, ' ');
        s = s.replace(/\\b(?:doble\\s+cabina|cabina\\s+(?:sencilla|regular|doble)|cab\\.?\\s*(?:reg|senc|dob)\\.?\\b)/gi, ' ');
        s = s.replace(/(?:^|\\s)(?:cvt|t\\/[ma]?|tm|ta|aut\\.?|autom[aá]tic[oa]|std\\.?|est[aá]ndar|manual|4x[24]|awd|fwd|2wd)(?=\\s|$|[.,;:/])/gi, ' ');
        s = s.replace(/\\s*[,;/]\\s*(?=[,;/]|$)/g, ' ').replace(/\\s+/g, ' ').replace(/^[\\s.,;\\-:/]+|[\\s.,;\\-:/]+$/g, '').trim();
        const words = s.split(/\\s+/).filter(Boolean);
        if (words.length > 2) s = words.slice(0, 2).join(' ');
        return s || String(raw).trim();
      };
      const titleEs = (w) => {
        const l = String(w || '').toLocaleLowerCase('es-MX');
        return l.charAt(0).toLocaleUpperCase('es-MX') + l.slice(1);
      };
      const formatVehicleColorShort = (raw) => {
        if (!raw) return '';
        let s = String(raw).replace(/\\s+/g, ' ').trim();
        if (!s) return '';
        s = s.replace(/^[A-Z0-9]{2,4}\\s*[-:]\\s*(?=[A-ZÁÉÍÓÚÑ])/i, '').trim();
        const rt = s.split(/\\s+/).filter(Boolean);
        const tk = (rt.length > 1 && /\\d/.test(rt[0]) && /^[A-ZÁÉÍÓÚÑ]+$/i.test(rt[1])) ? rt.slice(1) : rt;
        const ct = tk.map((t) => t.replace(/^[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+|[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$/g, '')).filter(Boolean);
        if (!ct.length) return '';
        const first = titleEs(ct[0]);
        if (ct.length === 1) return first;
        const rest = ct.slice(1);
        const sig = rest.find((w) => !COLOR_FILLER[norm(w)]) || rest[0];
        const ini = sig ? sig.charAt(0).toLocaleUpperCase('es-MX') : '';
        return ini ? first + ' ' + ini + '.' : first;
      };
      const todayIso = (d) => {
        try {
          const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BOARD_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
          const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
          const y = get('year'), m = get('month'), day = get('day');
          if (y && m && day) return y + '-' + m + '-' + day;
        } catch (e) {}
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      };
      const buildHalfHourSlots = (startHHMM, endHHMM) => {
        const toMin = (s) => {
          const m = /^(\\d{2}):(\\d{2})$/.exec(s || '');
          return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
        };
        const s = toMin(startHHMM), e = toMin(endHHMM);
        if (Number.isNaN(s) || Number.isNaN(e) || e < s) return WEEKDAY_SLOTS;
        const out = [];
        for (let t = s; t <= e; t += 30) {
          out.push(String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'));
        }
        return out;
      };
      const isSat = (iso) => {
        const m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(iso);
        if (!m) return false;
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay() === 6;
      };
      const getActiveSlots = (iso, st) => {
        const custom = st && st.customSchedules && st.customSchedules[iso];
        if (custom && custom.startHour && custom.endHour) {
          return buildHalfHourSlots(custom.startHour, custom.endHour);
        }
        return isSat(iso) ? SATURDAY_SLOTS : WEEKDAY_SLOTS;
      };
      const fmtDate = (iso) => {
        const m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(iso);
        if (!m) return iso;
        const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return DAY_NAMES[d.getDay()] + ' ' + d.getDate() + ' de ' + MONTH_NAMES[d.getMonth()];
      };
      const fmtSlot = (hhmm) => {
        const [h, min] = hhmm.split(':').map(Number);
        const suf = h >= 12 ? 'p.m.' : 'a.m.';
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return h12 + ':' + String(min).padStart(2, '0') + ' ' + suf;
      };
      const isTall13 = (c) => [c.cliente, c.modelo, c.anio, c.placa, c.servicio, c.asesor, c.tel].some((f) => typeof f === 'string' && TALL13_RE.test(f));

      function updateClock() {
        const now = new Date();
        document.getElementById('clock').textContent =
          String(now.getHours()).padStart(2, '0') + ':' +
          String(now.getMinutes()).padStart(2, '0') + ':' +
          String(now.getSeconds()).padStart(2, '0');
        document.getElementById('today-label').textContent =
          DAY_NAMES[now.getDay()] + ' ' + now.getDate() + ' de ' + MONTH_NAMES[now.getMonth()];
        return now;
      }

      function applyState(nextState, fromServer) {
        if (!nextState || typeof nextState !== 'object') return;
        const nextTs = Number(nextState.updatedAt || 0);
        const curTs = Number(state.updatedAt || 0);
        if (!fromServer && nextTs && curTs && nextTs < curTs) return;
        state = nextState;
        render(true);
      }

      function render(force) {
        const now = updateClock();
        const minuteBucket = now.getFullYear() + '-' + now.getMonth() + '-' + now.getDate() + '-' + now.getHours() + '-' + now.getMinutes();
        const sig = String(state.updatedAt || 0) + '|' + state.fecha + '|' + minuteBucket;
        if (!force && sig === lastRenderSig) return;
        lastRenderSig = sig;

        if (state.fecha !== lastDate) {
          lastDate = state.fecha;
          highWater = 0; autoTop = 0; manualScrolled = false;
          entManual = false;
          document.getElementById('citas-scroll').scrollTop = 0;
          document.getElementById('ent-scroll').scrollTop = 0;
        }

        const pub = Array.isArray(state.pub) ? state.pub : [1,1,1,1,1,1,0];
        const showOr = Boolean(pub[6]);
        const showPlaca = showOr ? false : Boolean(pub[3]);
        const visCols = COLS.map((_, i) => (i === 0 ? true : i === 3 ? showPlaca : i === 6 ? showOr : Boolean(pub[i])));
        const gt = COLS.filter((_, i) => visCols[i]).map((c) => c.track).join(' ');
        document.getElementById('citas-sec').style.setProperty('--gt', gt);
        document.getElementById('citas-cols').innerHTML = COLS.map((c, i) => visCols[i] ? '<div>' + esc(c.label) + '</div>' : '').join('');

        const rows = (Array.isArray(state.citas) ? state.citas : [])
          .filter((c) => c.fecha === state.fecha && norm(c.asesor) !== EXCLUDED_ADVISOR && !isTall13(c))
          .sort((a, b) => a.t.localeCompare(b.t));

        document.getElementById('sub-line').textContent = 'Bienvenido · En un momento le atendemos';

        const today = todayIso(now);
        const isToday = state.fecha === today;
        let nextTime = null;
        let nextIdx = -1;

        const rowFlags = rows.map((row, idx) => {
          let past = false;
          let ring = false;
          if (!isToday && state.fecha < today) {
            past = true;
          } else if (isToday) {
            const [h, m] = row.t.split(':').map(Number);
            const sched = new Date(now);
            sched.setHours(h, m, 0, 0);
            const endMs = sched.getTime() + TOLERANCE_MS;
            const elSec = (now.getTime() - sched.getTime()) / 1000;
            if (elSec >= 0 && elSec < 15) ring = true;
            if (now.getTime() > endMs) {
              past = true;
            } else if (nextTime === null) {
              nextTime = row.t;
              nextIdx = idx;
            }
          }
          return { past, ring };
        });

        const htmlRows = rows.map((row, idx) => {
          const fl = rowFlags[idx];
          const isNext = nextTime !== null && !fl.past && row.t === nextTime;
          let cls = 'citas-row';
          if (fl.ring) cls += ' ring';
          if (fl.past) cls += ' past';
          if (isNext) cls += ' next';
          const tag = isNext ? '<span class="tag-next">Siguiente</span>' : '';
          const repTag = row.reprogramada && !fl.past ? '<span class="tag-rep">Reprogramada</span>' : '';
          let cells = '';
          if (visCols[0]) cells += '<div class="hora" data-col="0"><span>' + esc(row.t) + '</span>' + tag + repTag + '</div>';
          if (visCols[1]) cells += '<div class="cli" data-col="1" data-label="Cliente">' + esc(row.cliente || '—') + '</div>';
          if (visCols[2]) {
            const cleanModel = formatVehicleModel(row.modelo);
            const shortColor = formatVehicleColorShort(row.color);
            cells += '<div class="veh-stack" data-col="2" data-label="Vehículo"><span class="veh-model">' + esc(cleanModel || '—') + '</span>' + (shortColor ? '<span class="veh-color-line">' + esc(shortColor) + '</span>' : '') + '</div>';
          }
          if (visCols[3]) cells += '<div class="placa" data-col="3" data-label="Placa">' + esc(row.placa || '—') + '</div>';
          if (visCols[4]) cells += '<div class="srv" data-col="4" data-label="Servicio">' + esc(row.servicio || '—') + '</div>';
          if (visCols[5]) cells += '<div class="ase" data-col="5" data-label="Asesor">' + esc(row.asesor || '—') + '</div>';
          if (visCols[6]) cells += '<div class="placa" data-col="6" data-label="O.R.">' + esc(row.referencia || '—') + '</div>';
          return '<div class="' + cls + '" data-idx="' + idx + '">' + cells + '</div>';
        }).join('');

        const sc = document.getElementById('citas-scroll');
        if (rows.length === 0) {
          highWater = 0;
          autoTop = 0;
          manualScrolled = false;
          sc.scrollTop = 0;
        }
        sc.innerHTML = rows.length ? htmlRows : '<div class="empty">Sin citas programadas para esta fecha.</div>';

        // Strict one-way downward scroll for appointments: never moves back up once displaced down
        if (!manualScrolled && rows.length > 0) {
          const maxScroll = Math.max(0, sc.scrollHeight - sc.clientHeight);
          if (maxScroll > 2) {
            let desired = 0;
            if (state.fecha < today || (isToday && nextIdx < 0)) {
              desired = maxScroll;
            } else if (nextIdx >= 0) {
              const node = sc.querySelector('[data-idx="' + nextIdx + '"]');
              if (node) {
                const rawTop = node.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop;
                desired = Math.max(0, Math.min(maxScroll, rawTop));
              }
            }
            if (desired > highWater) highWater = desired;
            const target = Math.min(maxScroll, Math.max(autoTop, highWater));
            if (target > sc.scrollTop + 2) {
              autoTop = target;
              lastProgAt = Date.now();
              sc.scrollTo({ top: target, behavior: 'smooth' });
            }
          }
        }

        // Entregas: respect custom > special > regular schedule and preserve any out-of-window cones
        document.getElementById('ent-title').textContent = 'Entregas';
        const baseSlots = getActiveSlots(state.fecha, state);
        const dayMap = (state.entregas && state.entregas[state.fecha]) || {};
        const visibleDayMap = {};
        Object.keys(dayMap).forEach((s) => {
          const arr = Array.isArray(dayMap[s]) ? dayMap[s].filter((c) => c && c.color !== 'yellow') : [];
          if (arr.length > 0) visibleDayMap[s] = arr;
        });
        const extraSlots = Object.keys(visibleDayMap).filter((s) => baseSlots.indexOf(s) === -1);
        const slots = baseSlots.concat(extraSlots).sort();
        let entAnchorIdx = -1;

        document.getElementById('ent-list').innerHTML = slots.map((slot, idx) => {
          const list = Array.isArray(visibleDayMap[slot]) ? visibleDayMap[slot] : [];
          let pastSlot = state.fecha < today;
          if (isToday) {
            const [h, m] = slot.split(':').map(Number);
            const end = new Date(now); end.setHours(h, m + 30, 0, 0);
            pastSlot = now.getTime() > end.getTime();
          }
          const canScrollPast = pastSlot && list.length === 0;
          if (!canScrollPast && entAnchorIdx === -1) entAnchorIdx = idx;
          const conesHtml = list.length
            ? list.map((c) => {
                const meta = CONE_META[c.color] || CONE_META.blue;
                const stroke = c.color === 'white' ? '#52525B' : meta.borderHex;
                const shadow = meta.textHex === '#FFFFFF' ? '0 1px 2px rgba(0,0,0,0.6)' : 'none';
                const isLight = c.color === 'white' || c.color === 'yellow';
                const stripeFill = c.color === 'white' ? 'rgba(82,82,91,0.16)' : 'rgba(255,255,255,0.42)';
                const sheenFill = isLight ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.16)';
                const shadeFill = isLight ? 'rgba(0,0,0,0.06)' : 'rgba(0,0,0,0.14)';
                const baseFill = isLight ? 'rgba(0,0,0,0.08)' : 'rgba(0,0,0,0.18)';
                return '<span class="cone" title="Cono ' + esc(meta.label) + ' #' + esc(c.number) + '">' +
                  '<svg viewBox="0 0 28 34">' +
                  '<polygon points="14,1 17.5,3.5 24.5,27 27.5,33 0.5,33 3.5,27 10.5,3.5" fill="' + meta.bgHex + '"/>' +
                  '<polygon points="14,1 13.2,33 0.5,33 3.5,27 10.5,3.5" fill="' + sheenFill + '"/>' +
                  '<polygon points="16.2,2.6 17.5,3.5 24.5,27 27.5,33 18.2,33" fill="' + shadeFill + '"/>' +
                  '<polygon points="8.8,9.2 19.2,9.2 20.15,12.4 7.85,12.4" fill="' + stripeFill + '"/>' +
                  '<polygon points="7.43,13.8 20.57,13.8 20.93,15 7.07,15" fill="' + stripeFill + '" opacity="0.65"/>' +
                  '<polygon points="2.1,29.8 25.9,29.8 27.5,33 0.5,33" fill="' + baseFill + '"/>' +
                  '<polygon points="14,1 17.5,3.5 24.5,27 27.5,33 0.5,33 3.5,27 10.5,3.5" fill="none" stroke="' + stroke + '" stroke-width="1.6" stroke-linejoin="round"/>' +
                  '</svg>' +
                  '<span class="cone-num" style="color:' + meta.textHex + ';text-shadow:' + shadow + '">' + esc(c.number) + '</span></span>';
              }).join('')
            : '<span class="dash">—</span>';
          return '<div class="slot-row' + (canScrollPast ? ' past-slot' : '') + '" data-slot-idx="' + idx + '"><div class="slot-time">' + esc(fmtSlot(slot)) + '</div><div class="cones">' + conesHtml + '</div></div>';
        }).join('');

        if (!entManual) {
          const escroll = document.getElementById('ent-scroll');
          const maxE = Math.max(0, escroll.scrollHeight - escroll.clientHeight);
          const resolvedIdx = entAnchorIdx >= 0 ? entAnchorIdx : slots.length - 1;
          const node = escroll.querySelector('[data-slot-idx="' + resolvedIdx + '"]');
          if (maxE > 2) {
            const target = entAnchorIdx >= 0 && node
              ? Math.max(0, Math.min(maxE, node.getBoundingClientRect().top - escroll.getBoundingClientRect().top + escroll.scrollTop))
              : maxE;
            if (Math.abs(target - escroll.scrollTop) > 2) {
              entProgAt = Date.now();
              escroll.scrollTo({ top: target, behavior: 'smooth' });
            }
          }
        }
      }

      document.getElementById('citas-scroll').addEventListener('scroll', function() {
        if (Date.now() - lastProgAt < 900) return;
        manualScrolled = true;
        if (this.scrollTop > highWater) highWater = this.scrollTop;
      });
      document.getElementById('ent-scroll').addEventListener('scroll', function() {
        if (Date.now() - entProgAt < 800) return;
        entManual = true;
      });

      function toggleFs() {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen().catch(() => {});
      }
      let tapCount = 0;
      let tapTimer = null;
      document.addEventListener('click', () => {
        tapCount += 1;
        if (tapTimer) clearTimeout(tapTimer);
        if (tapCount >= 3) {
          tapCount = 0;
          toggleFs();
          return;
        }
        tapTimer = setTimeout(() => { tapCount = 0; }, 650);
      });

      // 1) Direct WebSocket sync to server — stays 100% live EVEN if operator tab is closed!
      function connectDirectWs() {
        if (!SERVER_ORIGIN) return;
        const wsUrl = SERVER_ORIGIN.replace(/^http/, 'ws') + '/ws';
        let ws;
        try {
          ws = new WebSocket(wsUrl);
        } catch (e) {
          setTimeout(connectDirectWs, 3000);
          return;
        }
        ws.onopen = () => {
          wsConnected = true;
          try {
            ws.send(JSON.stringify({
              type: 'join',
              boardId: BOARD_ID,
              clientId: 'pub-' + Math.random().toString(36).slice(2, 10),
              label: 'Pantalla proyección',
              viewMode: 'public',
            }));
          } catch (e) {}
        };
        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data));
            if (msg.type === 'sync' && msg.state) {
              applyState(msg.state, true);
            }
          } catch (e) {}
        };
        ws.onclose = () => {
          wsConnected = false;
          setTimeout(connectDirectWs, 2000);
        };
        ws.onerror = () => {
          try { ws.close(); } catch (e) {}
        };
      }
      connectDirectWs();

      // 2) Fallback HTTP poll ONLY when WebSocket is disconnected
      setInterval(() => {
        if (wsConnected || !SERVER_ORIGIN) return;
        fetch(SERVER_ORIGIN + '/api/boards/' + encodeURIComponent(BOARD_ID))
          .then((r) => r.ok ? r.json() : null)
          .then((data) => { if (data && data.state) applyState(data.state, true); })
          .catch(() => {});
      }, 6000);

      // 3) Instant same-PC BroadcastChannel sync from operator tab (when open)
      try {
        const ch = new BroadcastChannel('nissan-citas-pub-' + BOARD_ID);
        ch.onmessage = (ev) => {
          if (ev.data && ev.data.type === 'pub:state' && ev.data.state) {
            applyState(ev.data.state);
          }
        };
        ch.postMessage({ type: 'pub:ready', boardId: BOARD_ID });
      } catch (e) {}

      window.addEventListener('message', (ev) => {
        if (ev.data && ev.data.type === 'pub:state' && ev.data.state) {
          applyState(ev.data.state);
        }
      });

      render(true);
      setInterval(() => render(false), 1000);
    })();
  </script>
</body>
</html>`;
}
