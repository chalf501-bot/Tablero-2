import {
  BOARD_TIMEZONE,
  appointmentKey,
  formatVehicleModel,
  isExcludedAdvisor,
  normalizeText,
  sanitizeTime,
  todayIsoDate,
} from '../../shared/boardLogic';
import type { Appointment, ImportSummary } from '../../shared/types';

function readUint16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  // Copy into a fresh ArrayBuffer-backed Uint8Array for broad browser/Blob compatibility
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

function normalizeZipPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+/, '').trim();
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const byNs = root.getElementsByTagNameNS('*', localName);
  if (byNs && byNs.length > 0) return Array.from(byNs);
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if ((el.localName || el.tagName.split(':').pop() || '').toLowerCase() === target) {
      out.push(el);
    }
  }
  return out;
}

function hasAncestorLocalName(el: Element, localName: string): boolean {
  const target = localName.toLowerCase();
  let parent = el.parentElement;
  while (parent) {
    if ((parent.localName || parent.tagName.split(':').pop() || '').toLowerCase() === target) {
      return true;
    }
    parent = parent.parentElement;
  }
  return false;
}

function isXmlParseError(doc: Document): boolean {
  return (
    doc.getElementsByTagName('parsererror').length > 0 ||
    getElementsByLocalName(doc, 'parsererror').length > 0
  );
}

async function unzipXlsx(buffer: ArrayBuffer): Promise<Map<string, string>> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  // Locate End of Central Directory (EOCD)
  let eocdOffset = -1;
  const minOffset = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('El archivo no es un ZIP/XLSX válido.');
  }

  const cdCount = readUint16(view, eocdOffset + 10);
  let cdOffset = readUint32(view, eocdOffset + 16);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, string>();

  for (let i = 0; i < cdCount; i++) {
    if (cdOffset + 46 > bytes.length) break;
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = readUint16(view, cdOffset + 10);
    const compSize = readUint32(view, cdOffset + 20);
    const nameLen = readUint16(view, cdOffset + 28);
    const extraLen = readUint16(view, cdOffset + 30);
    const commentLen = readUint16(view, cdOffset + 32);
    const localOffset = readUint32(view, cdOffset + 42);
    if (cdOffset + 46 + nameLen > bytes.length) break;
    const rawName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    const name = normalizeZipPath(rawName);
    const lowerName = name.toLowerCase();

    cdOffset += 46 + nameLen + extraLen + commentLen;

    const wanted =
      lowerName === 'xl/sharedstrings.xml' ||
      lowerName === 'xl/workbook.xml' ||
      lowerName === 'xl/_rels/workbook.xml.rels' ||
      (lowerName.startsWith('xl/worksheets/') && lowerName.endsWith('.xml'));
    if (!wanted) continue;

    if (localOffset + 30 > bytes.length) continue;
    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const localNameLen = readUint16(view, localOffset + 26);
    const localExtraLen = readUint16(view, localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart < 0 || dataStart + compSize > bytes.length) continue;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    let inflated: Uint8Array;
    if (method === 0) {
      inflated = compressed;
    } else if (method === 8) {
      inflated = await inflateRaw(compressed);
    } else {
      continue;
    }
    entries.set(lowerName, decoder.decode(inflated));
  }

  return entries;
}

function getOrderedSheetPaths(entries: Map<string, string>): string[] {
  const allSheets = Array.from(entries.keys())
    .filter((k) => k.startsWith('xl/worksheets/') && k.endsWith('.xml'))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const workbookXml = entries.get('xl/workbook.xml');
  const relsXml = entries.get('xl/_rels/workbook.xml.rels');
  if (!workbookXml || !relsXml) return allSheets;

  try {
    const parser = new DOMParser();
    const relsDoc = parser.parseFromString(relsXml, 'application/xml');
    const wbDoc = parser.parseFromString(workbookXml, 'application/xml');
    if (isXmlParseError(relsDoc) || isXmlParseError(wbDoc)) return allSheets;

    const targetById = new Map<string, string>();
    for (const rel of getElementsByLocalName(relsDoc, 'Relationship')) {
      const id = rel.getAttribute('Id') || '';
      const rawTarget = (rel.getAttribute('Target') || '').replace(/\\/g, '/').trim();
      if (!id || !rawTarget) continue;
      let resolved = rawTarget.replace(/^\/+/, '');
      if (!resolved.toLowerCase().startsWith('xl/')) {
        resolved = `xl/${resolved.replace(/^\.\//, '')}`;
      }
      targetById.set(id, resolved.toLowerCase());
    }

    const ordered: string[] = [];
    for (const sheetEl of getElementsByLocalName(wbDoc, 'sheet')) {
      const state = (sheetEl.getAttribute('state') || '').toLowerCase();
      if (state === 'hidden' || state === 'veryhidden') continue;
      const rid =
        sheetEl.getAttribute('r:id') ||
        sheetEl.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
        '';
      const target = targetById.get(rid);
      if (target && entries.has(target) && !ordered.includes(target)) {
        ordered.push(target);
      }
    }

    for (const p of allSheets) {
      if (!ordered.includes(p)) ordered.push(p);
    }
    return ordered;
  } catch {
    return allSheets;
  }
}

function colLettersToIndex(ref: string): number {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

function parseSharedStrings(xml: string | undefined): string[] {
  if (!xml) return [];
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (isXmlParseError(doc)) return [];
  const items = getElementsByLocalName(doc, 'si');
  return items.map((si) => {
    const tNodes = getElementsByLocalName(si, 't').filter((t) => !hasAncestorLocalName(t, 'rPh'));
    return tNodes.map((t) => t.textContent || '').join('');
  });
}

function parseSheetRows(sheetXml: string, sharedStrings: string[]): string[][] {
  const doc = new DOMParser().parseFromString(sheetXml, 'application/xml');
  if (isXmlParseError(doc)) return [];
  const rowNodes = getElementsByLocalName(doc, 'row');
  const rows: string[][] = [];

  for (const rowNode of rowNodes) {
    const cells = getElementsByLocalName(rowNode, 'c');
    const out: string[] = [];
    for (const c of cells) {
      const ref = c.getAttribute('r') || '';
      const colIdx = ref ? colLettersToIndex(ref) : out.length;
      const type = (c.getAttribute('t') || '').toLowerCase();
      let val = '';
      if (type === 's') {
        const v = getElementsByLocalName(c, 'v')[0]?.textContent || '';
        const idx = Number(v);
        val = !Number.isNaN(idx) ? sharedStrings[idx] || '' : '';
      } else if (type === 'inlinestr') {
        val = getElementsByLocalName(c, 't')
          .filter((t) => !hasAncestorLocalName(t, 'rPh'))
          .map((t) => t.textContent || '')
          .join('');
      } else if (type === 'b') {
        const v = getElementsByLocalName(c, 'v')[0]?.textContent || '';
        val = v === '1' ? 'SI' : v === '0' ? 'NO' : v;
      } else if (type === 'e') {
        val = '';
      } else {
        val = getElementsByLocalName(c, 'v')[0]?.textContent || '';
        if (!val) {
          const inlineT = getElementsByLocalName(c, 't').filter(
            (t) => !hasAncestorLocalName(t, 'rPh')
          );
          if (inlineT.length > 0) {
            val = inlineT.map((t) => t.textContent || '').join('');
          }
        }
      }
      out[colIdx] = val.replace(/[\u00a0\u200b-\u200d\ufeff\u00ad]/g, (m) => (m === '\u00a0' ? ' ' : '')).trim();
    }
    if (out.some((cell) => cell && cell.trim() !== '')) {
      rows.push(out.map((c) => c || ''));
    }
  }
  return rows;
}

function decodeTextBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  if (utf8.includes('\uFFFD')) {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return utf8;
    }
  }
  return utf8;
}

function parseHtmlTableRows(html: string): string[][] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tables = Array.from(doc.querySelectorAll('table'));
  let bestRows: string[][] = [];
  for (const table of tables) {
    const rows: string[][] = [];
    const trs = Array.from(table.querySelectorAll('tr'));
    for (const tr of trs) {
      const cells = Array.from(tr.querySelectorAll('th, td')).map((cell) =>
        (cell.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
      );
      if (cells.some((c) => c !== '')) rows.push(cells);
    }
    if (rows.length > bestRows.length) bestRows = rows;
  }
  return bestRows;
}

function parseSpreadsheetMlRows(xml: string): string[][] {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (isXmlParseError(doc)) return [];
  const rowNodes = getElementsByLocalName(doc, 'Row');
  const rows: string[][] = [];
  for (const rowNode of rowNodes) {
    const cells = getElementsByLocalName(rowNode, 'Cell');
    const out: string[] = [];
    let colIdx = 0;
    for (const cell of cells) {
      const ssIdx =
        cell.getAttribute('ss:Index') ||
        cell.getAttributeNS('urn:schemas-microsoft-com:office:spreadsheet', 'Index');
      if (ssIdx) {
        const parsed = Number(ssIdx);
        if (!Number.isNaN(parsed) && parsed > 0) colIdx = parsed - 1;
      }
      const dataEl = getElementsByLocalName(cell, 'Data')[0];
      out[colIdx] = (dataEl?.textContent || cell.textContent || '').replace(/\u00a0/g, ' ').trim();
      colIdx++;
    }
    if (out.some((c) => c && c.trim() !== '')) {
      rows.push(out.map((c) => c || ''));
    }
  }
  return rows;
}

function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, '');
  const sampleLines = clean.split(/\r?\n/).slice(0, 10).filter((l) => l.trim().length > 0);
  const countChar = (ch: string) =>
    sampleLines.reduce((acc, line) => acc + (line.split(ch).length - 1), 0);

  const tabCount = countChar('\t');
  const semiCount = countChar(';');
  const commaCount = countChar(',');
  let delim = ',';
  if (tabCount > semiCount && tabCount > commaCount) delim = '\t';
  else if (semiCount > commaCount) delim = ';';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delim) {
      row.push(field.replace(/\u00a0/g, ' ').trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.replace(/\u00a0/g, ' ').trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  row.push(field.replace(/\u00a0/g, ' ').trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

const SPANISH_MONTHS: Record<string, string> = {
  ENE: '01',
  ENERO: '01',
  JAN: '01',
  JANUARY: '01',
  FEB: '02',
  FEBRERO: '02',
  FEBRUARY: '02',
  MAR: '03',
  MARZO: '03',
  MARCH: '03',
  ABR: '04',
  ABRIL: '04',
  APR: '04',
  APRIL: '04',
  MAY: '05',
  MAYO: '05',
  JUN: '06',
  JUNIO: '06',
  JUNE: '06',
  JUL: '07',
  JULIO: '07',
  JULY: '07',
  AGO: '08',
  AGOSTO: '08',
  AUG: '08',
  AUGUST: '08',
  SEP: '09',
  SEPT: '09',
  SEPTIEMBRE: '09',
  SET: '09',
  SETIEMBRE: '09',
  SEPTEMBER: '09',
  OCT: '10',
  OCTUBRE: '10',
  OCTOBER: '10',
  NOV: '11',
  NOVIEMBRE: '11',
  NOVEMBER: '11',
  DIC: '12',
  DICIEMBRE: '12',
  DEC: '12',
  DECEMBER: '12',
};

function formatValidIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function normalizeExcelDate(raw: string, fallbackDate: string): string {
  const v = (raw || '').replace(/\u00a0/g, ' ').trim();
  if (!v) return fallbackDate;

  // YYYY-MM-DD or YYYY/MM/DD
  const ymd = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[T\s].*)?$/.exec(v);
  if (ymd) {
    const formatted = formatValidIsoDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
    if (formatted) return formatted;
  }

  // DD/MM/YYYY or DD-MM-YYYY (swaps safely if month > 12 and day <= 12, i.e. MM/DD/YYYY)
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})(?:[T\s].*)?$/.exec(v);
  if (dmy) {
    let day = Number(dmy[1]);
    let month = Number(dmy[2]);
    const year = dmy[3].length === 2 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    if (month > 12 && day >= 1 && day <= 12) {
      const tmp = day;
      day = month;
      month = tmp;
    }
    const formatted = formatValidIsoDate(year, month, day);
    if (formatted) return formatted;
  }

  // Spanish/English text month: "24 dic 2026", "24/dic/26", "24 de diciembre de 2026"
  const norm = normalizeText(v).replace(/\bDE\b/g, ' ').replace(/\s+/g, ' ').trim();
  const textDate = /^(\d{1,2})[\s/.-]+([A-Z]{3,10})[\s/.,-]+(\d{2,4})/.exec(norm);
  if (textDate) {
    const day = Number(textDate[1]);
    const monthStr = SPANISH_MONTHS[textDate[2]];
    const year = textDate[3].length === 2 ? 2000 + Number(textDate[3]) : Number(textDate[3]);
    if (monthStr) {
      const formatted = formatValidIsoDate(year, Number(monthStr), day);
      if (formatted) return formatted;
    }
  }

  // Excel serial date (supports comma decimal separator)
  const num = Number(v.replace(',', '.'));
  if (!Number.isNaN(num) && num > 20000 && num < 80000) {
    const utcDays = Math.floor(num - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    const formatted = formatValidIsoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    if (formatted) return formatted;
  }

  return fallbackDate;
}

function normalizeExcelTime(raw: string): string | null {
  const v = (raw || '').replace(/\u00a0/g, ' ').trim();
  if (!v) return null;

  // Match HH:MM (or HH.MM / HH:MM:SS.sss) optionally preceded by a date (e.g. "2026-12-24 09:00" or "24/12/2026T14:30:00")
  // and optionally followed by AM/PM, "a. m.", "p. m.", "a m", "hrs", "hs", "h"
  const timeMatch =
    /(?:^|[T\s])(\d{1,2})[:.](\d{2})(?::\d{2}(?:\.\d+)?)?\s*(A\.?\s*M\.?|P\.?\s*M\.?|HRS\.?|HS\.?|H)?\s*$/i.exec(
      v
    );
  if (timeMatch) {
    let h = Number(timeMatch[1]);
    const min = Number(timeMatch[2]);
    const rawMer = (timeMatch[3] || '').toUpperCase().replace(/[^AP]/g, '');
    if (rawMer === 'P' && h < 12) h += 12;
    if (rawMer === 'A' && h === 12) h = 0;
    return sanitizeTime(`${h}:${String(min).padStart(2, '0')}`);
  }

  // Plain 4-digit HHMM time (e.g. "0830", "1400")
  const compactMatch = /^(\d{2})(\d{2})$/.exec(v);
  if (compactMatch) {
    return sanitizeTime(`${compactMatch[1]}:${compactMatch[2]}`);
  }

  // Excel fractional day time OR combined Excel date+time serial (e.g. 0.375 or 46380.375)
  const num = Number(v.replace(',', '.'));
  if (!Number.isNaN(num) && num >= 0 && num < 80000) {
    const isDateTimeSerial = num > 20000 && num < 80000;
    if (num < 2 || (isDateTimeSerial && Math.abs(num - Math.floor(num)) > 1e-6)) {
      const frac = num >= 1 ? num % 1 : num;
      const totalMinutes = Math.round(frac * 24 * 60);
      const h = Math.floor(totalMinutes / 60) % 24;
      const min = totalMinutes % 60;
      return sanitizeTime(`${h}:${String(min).padStart(2, '0')}`);
    }
  }

  return null;
}

function stripInvisibleChars(raw: string): string {
  return (raw || '').replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').replace(/\u00a0/g, ' ');
}

function formatReferenciaValue(raw: string): string {
  const trimmed = stripInvisibleChars(raw).trim();
  if (!trimmed) return '';
  if (/^\d+\.0+$/.test(trimmed)) {
    return trimmed.replace(/\.0+$/, '');
  }
  if (/^\d+(?:\.\d+)?[eE][+-]?\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num) && Number.isSafeInteger(Math.round(num))) {
      return String(Math.round(num));
    }
  }
  return trimmed.toUpperCase();
}

type FieldKey = 'fecha' | 't' | 'cliente' | 'modelo' | 'anio' | 'color' | 'placa' | 'referencia' | 'servicio' | 'asesor' | 'tel';

const HEADER_RULES: Array<{ key: FieldKey; label: string; patterns: RegExp[] }> = [
  {
    key: 'fecha',
    label: 'Fecha',
    patterns: [/^FECHA\s*CI$/, /\bFECHA\b/, /^FEC\.?\b/, /\bDIA\b/, /\bDATE\b/],
  },
  {
    key: 't',
    label: 'Hora',
    patterns: [/^HORA$/, /\bHORA\b/, /\bHORARIO\b/, /\bCITA\s*HORA\b/, /^HR\.?$/, /\bHR\.?\s*CITA\b/, /\bTIME\b/],
  },
  {
    key: 'cliente',
    label: 'Cliente',
    patterns: [/^CONTACTO$/, /\bCLIENTE\b/, /\bCONTACTO\b/, /\bPROPIETARIO\b/, /\bRAZON\s*SOCIAL\b/, /\bTITULAR\b/],
  },
  {
    key: 'modelo',
    label: 'Vehículo',
    patterns: [/^MARCA\s*MODELO$/, /\bVEHICULO\b/, /\bMODELO\b/, /\bUNIDAD\b/, /\bAUTO\b/, /\bCARRO\b/, /\bMARCA\b/, /\bVERSION\b/],
  },
  {
    key: 'anio',
    label: 'Año',
    patterns: [/^ANO\s*VEH$/, /\bANO\b/, /\bANIO\b/, /\bYEAR\b/],
  },
  {
    key: 'color',
    label: 'Color',
    patterns: [/^COLOR(\s*(EXT|EXTERIOR|VEH|VEHICULO|UNIDAD))?$/, /\bCOLOR\b(?!.*\bINT)/, /\bTONO\b/, /\bPINTURA\b/],
  },
  {
    key: 'placa',
    label: 'Placa',
    patterns: [/^PLACA$/, /\bPLACA/, /\bMATRICULA\b/, /\bVIN\b/, /\bSERIE\b/],
  },
  {
    key: 'referencia',
    label: 'O.R. (Referencia)',
    patterns: [
      /^REFERENCI[A]?\.?$/,
      /^REFEREN/,
      /^REFER/,
      /\bREFERENCIA[S]?\b/,
      /\bREFERENCI\b/,
      /^REF\.?$/,
      /\bREF\.?\s*(ORDEN|OR|SERVICIO|NO|NUM)?\b/,
      /^(?:NO\.?|NUM\.?|N[°º]?)\s*REF\.?$/,
      /\bO\.?\s*[\/.]?\s*R\.?\b/,
      /\bORDEN(\s*DE)?\s*(REPARACION|SERVICIO)\b/,
    ],
  },
  {
    key: 'servicio',
    label: 'Servicio',
    patterns: [
      /^AVERIA$/,
      /\bSERVICIO\b/,
      /\bAVERIA\b/,
      /\bTRABAJO\b/,
      /\bMOTIVO\b/,
      /\bOPERACION\b/,
      /\bMANTENIMIENTO\b/,
      /\bOBSERVACION/,
      /\bDESCRIPCION\b/,
    ],
  },
  {
    key: 'asesor',
    label: 'Asesor',
    patterns: [/^NOMBRE$/, /\bASESOR\b/, /\bRECEPCIONISTA\b/, /\bCONSULTOR\b/, /\bAPS\b/, /\bVENDEDOR\b/],
  },
  {
    key: 'tel',
    label: 'Teléfono',
    patterns: [/\bTEL/, /\bCEL/, /\bMOVIL\b/, /\bPHONE\b/, /\bWHATSAPP\b/],
  },
];

function scoreHeaderRow(row: string[]): number {
  const headers = row.map((c) => normalizeText(stripInvisibleChars(c)));
  let score = 0;
  for (const rule of HEADER_RULES) {
    if (headers.some((h) => h && rule.patterns.some((re) => re.test(h)))) score++;
  }
  return score;
}

function findBestHeaderRow(rows: string[][]): { index: number; score: number } {
  let headerRowIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(25, rows.length); i++) {
    const score = scoreHeaderRow(rows[i]);
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = i;
    }
  }
  return { index: headerRowIdx, score: bestScore };
}

function buildColumnMap(headerCells: string[], sampleRows: string[][] = []): Partial<Record<FieldKey, number>> {
  const colMap: Partial<Record<FieldKey, number>> = {};
  const usedCols = new Set<number>();

  // Check whether there is a dedicated advisor header while "NOMBRE" is also present
  const hasExplicitAdvisorHeader = headerCells.some((h) =>
    /\b(ASESOR|RECEPCIONISTA|CONSULTOR|APS|VENDEDOR)\b/.test(h)
  );
  const hasExplicitClientHeader = headerCells.some((h) =>
    /\b(CLIENTE|CONTACTO|PROPIETARIO|TITULAR|RAZON\s*SOCIAL)\b/.test(h)
  );

  // First pass: exact matches
  for (const rule of HEADER_RULES) {
    if (rule.key === 'asesor' && hasExplicitAdvisorHeader && !hasExplicitClientHeader) {
      continue;
    }
    const idx = headerCells.findIndex(
      (h, cIdx) => !usedCols.has(cIdx) && h && rule.patterns[0].test(h)
    );
    if (idx !== -1) {
      colMap[rule.key] = idx;
      usedCols.add(idx);
    }
  }

  // Second pass: fuzzy matches
  for (const rule of HEADER_RULES) {
    if (colMap[rule.key] !== undefined) continue;
    const patterns =
      rule.key === 'asesor' && hasExplicitAdvisorHeader && !hasExplicitClientHeader
        ? rule.patterns.slice(1)
        : rule.patterns;
    const idx = headerCells.findIndex(
      (h, cIdx) => !usedCols.has(cIdx) && h && patterns.some((re) => re.test(h))
    );
    if (idx !== -1) {
      colMap[rule.key] = idx;
      usedCols.add(idx);
    }
  }

  // If no client column matched yet, allow a remaining "NOMBRE" column to act as client
  if (colMap.cliente === undefined) {
    const nombreIdx = headerCells.findIndex((h, cIdx) => !usedCols.has(cIdx) && /\bNOMBRE\b/.test(h));
    if (nombreIdx !== -1) {
      colMap.cliente = nombreIdx;
      usedCols.add(nombreIdx);
    }
  }

  // Fallback for Referencia / O.R.: never steal ORIGEN or ORI columns
  if (colMap.referencia === undefined) {
    const refFallbackIdx = headerCells.findIndex((h, cIdx) => {
      if (usedCols.has(cIdx) || !h) return false;
      if (/\bORIGEN\b/.test(h) || /^ORI\b/.test(h)) return false;
      return /\bREFER/.test(h) || /\bREF\.?\b/.test(h) || /\bO\.?\s*[\/.]?\s*R\.?\b/.test(h);
    });
    if (refFallbackIdx !== -1) {
      colMap.referencia = refFallbackIdx;
      usedCols.add(refFallbackIdx);
    }
  }

  // Exact DMS "Informe" layout fallback: column between Tall and EST/Placa with 5–12 digit order numbers
  if (colMap.referencia === undefined && sampleRows.length > 0) {
    const tallIdx = headerCells.findIndex((h) => /^TALL/.test(h));
    const estIdx = headerCells.findIndex((h) => /^EST\b/.test(h));
    const candidateIndices: number[] = [];
    if (tallIdx !== -1 && estIdx !== -1 && estIdx > tallIdx + 1) {
      for (let c = tallIdx + 1; c < estIdx; c++) candidateIndices.push(c);
    } else if (tallIdx !== -1 && tallIdx + 1 < headerCells.length) {
      candidateIndices.push(tallIdx + 1);
    } else if (colMap.placa !== undefined) {
      for (let c = Math.max(0, colMap.placa - 3); c < colMap.placa; c++) candidateIndices.push(c);
    }
    for (const cIdx of candidateIndices) {
      if (usedCols.has(cIdx)) continue;
      const h = headerCells[cIdx] || '';
      if (/\b(ORIGEN|ORI|FECHA|TALL|EST|PLACA|VIN|COLOR|HORA|ASES|NOMBRE|CONTACTO|TEL|CORREO|AVERIA)\b/.test(h)) {
        continue;
      }
      const nonEmpty = sampleRows
        .map((r) => stripInvisibleChars(r[cIdx] || '').trim())
        .filter(Boolean);
      if (nonEmpty.length === 0) continue;
      const orderLikeCount = nonEmpty.filter((v) => /^\d{5,12}(?:\.0+)?$/.test(v) || /^\d+(?:\.\d+)?[eE][+-]?\d+$/.test(v)).length;
      if (orderLikeCount >= Math.ceil(nonEmpty.length * 0.6)) {
        colMap.referencia = cIdx;
        usedCols.add(cIdx);
        break;
      }
    }
  }

  // If no time column matched separately, reuse fecha when its header or sample values include time
  if (colMap.t === undefined && colMap.fecha !== undefined) {
    const fechaIdx = colMap.fecha;
    const fechaHeader = headerCells[fechaIdx] || '';
    const sampleHasTime = sampleRows.some((r) => {
      const val = (r[fechaIdx] || '').replace(/\u00a0/g, ' ').trim();
      return /[:.]/.test(val) && Boolean(normalizeExcelTime(val));
    });
    if (/\bHORA\b|\bHR\b|\bTIME\b/.test(fechaHeader) || sampleHasTime) {
      colMap.t = fechaIdx;
    }
  }

  return colMap;
}

export interface ParsedImportResult {
  citas: Appointment[];
  summary: ImportSummary;
}

async function extractRowsFromFile(file: File): Promise<string[][]> {
  const lowerName = file.name.toLowerCase();
  const buffer = await file.arrayBuffer();
  const sig = new Uint8Array(buffer.slice(0, Math.min(8, buffer.byteLength)));
  const isZip = sig[0] === 0x50 && sig[1] === 0x4b;
  const isOle2 = sig[0] === 0xd0 && sig[1] === 0xcf;

  if (isZip) {
    const entries = await unzipXlsx(buffer);
    const shared = parseSharedStrings(entries.get('xl/sharedstrings.xml'));
    const sheetPaths = getOrderedSheetPaths(entries);
    if (sheetPaths.length === 0) {
      throw new Error('No se encontró ninguna hoja legible dentro del archivo Excel.');
    }

    let bestRows: string[][] = [];
    let bestScore = -1;
    for (const sp of sheetPaths) {
      const xml = entries.get(sp);
      if (!xml) continue;
      const candidate = parseSheetRows(xml, shared);
      if (candidate.length < 2) {
        if (candidate.length > bestRows.length && bestScore < 0) bestRows = candidate;
        continue;
      }
      const { score } = findBestHeaderRow(candidate);
      if (
        score > bestScore ||
        (score === bestScore && candidate.length > bestRows.length)
      ) {
        bestScore = score;
        bestRows = candidate;
      }
    }
    return bestRows;
  }

  if (isOle2) {
    throw new Error(
      'El archivo .xls antiguo no es compatible. Guárdalo como Excel (.xlsx) o CSV (.csv) e inténtalo de nuevo.'
    );
  }

  // Fallback for CSV, TSV, TXT, HTML-table ".xls", or SpreadsheetML XML ".xls"
  const text = decodeTextBuffer(buffer);
  const trimmedHead = text.replace(/^\uFEFF/, '').trimStart().slice(0, 500).toLowerCase();
  if (trimmedHead.includes('<table') || (trimmedHead.includes('<html') && text.toLowerCase().includes('<table'))) {
    const htmlRows = parseHtmlTableRows(text);
    if (htmlRows.length > 0) return htmlRows;
  }
  if (trimmedHead.includes('<?xml') && text.includes('schemas-microsoft-com:office:spreadsheet')) {
    const xmlRows = parseSpreadsheetMlRows(text);
    if (xmlRows.length > 0) return xmlRows;
  }

  if (
    lowerName.endsWith('.csv') ||
    lowerName.endsWith('.tsv') ||
    lowerName.endsWith('.txt') ||
    text.includes(',') ||
    text.includes(';') ||
    text.includes('\t')
  ) {
    return parseCsvRows(text);
  }

  throw new Error('No se pudo reconocer el formato del archivo. Usa Excel (.xlsx) o CSV (.csv).');
}

export async function parseScheduleFile(
  file: File,
  existingCitas: Appointment[],
  fallbackDate = todayIsoDate(new Date(), BOARD_TIMEZONE)
): Promise<ParsedImportResult> {
  const rows = await extractRowsFromFile(file);

  if (rows.length < 2) {
    throw new Error('El archivo no contiene suficientes filas para importar citas.');
  }

  const { index: headerRowIdx } = findBestHeaderRow(rows);
  const headerCells = rows[headerRowIdx].map((c) => normalizeText(stripInvisibleChars(c)));
  const colMap = buildColumnMap(headerCells, rows.slice(headerRowIdx + 1, headerRowIdx + 12));

  const recognizedColumns = HEADER_RULES.filter((r) => colMap[r.key] !== undefined).map((r) => r.label);
  const missingColumns = HEADER_RULES.filter(
    (r) => colMap[r.key] === undefined && r.key !== 'tel' && r.key !== 'anio' && r.key !== 'color'
  ).map((r) => r.label);

  if (colMap.t === undefined && colMap.cliente === undefined) {
    throw new Error('No se reconocieron columnas de Hora o Cliente en el archivo.');
  }
  if (colMap.t === undefined) {
    throw new Error('No se reconoció la columna de Hora en el archivo.');
  }

  const existingByKey = new Map<string, Appointment>();
  const existingByOrig = new Map<string, Appointment>();
  for (const ex of existingCitas) {
    existingByKey.set(appointmentKey(ex), ex);
    if (ex.originalKey) existingByOrig.set(ex.originalKey, ex);
  }

  const seenInFile = new Set<string>();
  const parsedCitas: Appointment[] = [];
  const warnings: string[] = [];
  const datesSet = new Set<string>();
  let added = 0;
  let updated = 0;
  let unchanged = 0;
  let duplicates = 0;
  let rejected = 0;
  let excludedAdvisorCount = 0;

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    const get = (key: FieldKey) => (colMap[key] !== undefined ? (row[colMap[key]!] || '').trim() : '');

    const rawTime = get('t');
    const cliente = get('cliente');
    const rawDate = get('fecha');
    if (!rawTime && !cliente) continue;

    // Fallback: if time cell is empty but date cell contains date+time, try extracting time from date cell
    const t = normalizeExcelTime(rawTime) || (rawDate ? normalizeExcelTime(rawDate) : null);
    if (!t) {
      rejected++;
      if (warnings.length < 8) {
        warnings.push(`Fila ${r + 1}: hora no reconocida "${rawTime || '(vacía)'}".`);
      }
      continue;
    }
    if (!cliente) {
      rejected++;
      if (warnings.length < 8) {
        warnings.push(`Fila ${r + 1}: falta el nombre del cliente.`);
      }
      continue;
    }

    const fecha = normalizeExcelDate(rawDate || rawTime, fallbackDate);
    const asesor = get('asesor');

    const appt: Appointment = {
      id: `imp-${Date.now()}-${r}-${Math.random().toString(36).slice(2, 6)}`,
      fecha,
      t,
      cliente,
      modelo: formatVehicleModel(get('modelo')),
      anio: get('anio').replace(/\D/g, '').slice(0, 4),
      color: get('color') || undefined,
      placa: get('placa').toUpperCase(),
      referencia: formatReferenciaValue(get('referencia')) || undefined,
      servicio: get('servicio'),
      asesor,
      tel: get('tel') || undefined,
    };

    const key = appointmentKey(appt);
    if (seenInFile.has(key)) {
      duplicates++;
      continue;
    }
    seenInFile.add(key);

    if (isExcludedAdvisor(asesor)) {
      excludedAdvisorCount++;
    }
    datesSet.add(fecha);

    const existing = existingByKey.get(key) || existingByOrig.get(key);
    if (existing) {
      const isResched = existing.originalKey === key && appointmentKey(existing) !== key;
      const fields: Array<
        keyof Pick<
          Appointment,
          't' | 'cliente' | 'modelo' | 'anio' | 'color' | 'placa' | 'referencia' | 'servicio' | 'asesor' | 'tel'
        >
      > = ['t', 'cliente', 'modelo', 'anio', 'color', 'placa', 'referencia', 'servicio', 'asesor', 'tel'];
      let hasDiff = false;
      for (const f of fields) {
        if (isResched && f === 't') continue;
        const nv = (appt[f] || '').toString().trim();
        if (nv && nv !== (existing[f] || '')) {
          hasDiff = true;
          break;
        }
      }
      if (hasDiff) updated++;
      else unchanged++;
    } else {
      added++;
    }
    parsedCitas.push(appt);
  }

  if (excludedAdvisorCount > 0 && warnings.length < 10) {
    warnings.push(
      `${excludedAdvisorCount} ${
        excludedAdvisorCount === 1 ? 'cita pertenece' : 'citas pertenecen'
      } a un asesor excluido y no se muestran en el tablero.`
    );
  }

  return {
    citas: parsedCitas,
    summary: {
      fileName: file.name,
      added,
      updated,
      unchanged,
      duplicates,
      rejected,
      warnings,
      recognizedColumns,
      missingColumns,
      snapshot: existingCitas.map((c) => ({ ...c })),
      importedDates: Array.from(datesSet).sort(),
      excludedAdvisorCount,
    },
  };
}
