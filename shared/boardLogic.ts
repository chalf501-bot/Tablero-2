import type {
  Appointment,
  BoardAction,
  BoardState,
  ClientRole,
  ConeBackupEntry,
  ConeColor,
  ConeEntry,
  ConeHistoryEntry,
  ConeMeta,
  DailyOrderRecord,
  DeliveryNotification,
  DeliveryNotificationKind,
  SpecialScheduleEntry,
  WhatsappContact,
} from './types.ts';

export const EXCLUDED_ADVISOR = 'FLORANYELI JIMENEZ HERNANDEZ';
export const PUBLIC_HIDDEN_PATTERN = /\bTALL\s*[-]?\s*13\b/i;

/** Client tolerance window in minutes before an appointment is marked past and scrolled out */
export const TOLERANCE_MINUTES = 20;
export const TOLERANCE_MS = TOLERANCE_MINUTES * 60 * 1000;

export const MAX_CONES_PER_SLOT = 4;

/**
 * Cones are NEVER auto-deleted before 24 hours have passed since registration.
 * Owners (and Admin) may manually delete their own cones at any moment.
 */
export const CONE_RETENTION_MS = 24 * 60 * 60 * 1000;
/** Yellow (AM) cones stay fixed for 82 hours unless manually deleted by the APS/Admin */
export const YELLOW_CONE_RETENTION_MS = 82 * 60 * 60 * 1000;
/** Daily hour (14:00 = 2:00 p. m.) when Sabrina is prompted for an AM yellow cone status comment */
export const YELLOW_STATUS_HOUR = 14;
/** Hour (08:00 = 8:00 a. m.) when cones registered on an earlier day for a future date activate for Controlista */
export const FUTURE_CONE_ACTIVATION_HOUR = 8;
/** Keep deleted-cone tombstones for 30 days so stale client caches can never resurrect deleted cones */
export const TOMBSTONE_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
/** Controlista first pending reminder delay: 1 h 15 min after established delivery time */
export const CONTROLISTA_FIRST_DELAY_REMINDER_MS = 75 * 60 * 1000;
/** Controlista subsequent pending reminder interval: every 1 hour while unit remains unworked */
export const CONTROLISTA_REPEAT_REMINDER_MS = 60 * 60 * 1000;
/** Legacy alias kept for compatibility */
export const CONE_MIN_LOCK_MS = CONE_RETENTION_MS;

export function getConeRetentionMs(color?: ConeColor | string): number {
  return color === 'yellow' ? YELLOW_CONE_RETENTION_MS : CONE_RETENTION_MS;
}

/**
 * Normalizes public-column visibility flags to exactly 7 elements:
 * [Hora, Cliente, Vehículo, Placa, Servicio, Asesor, O.R.]
 * Enforces mutual exclusivity: when O.R. (index 6) is active, Placa (index 3) is forced to 0.
 */
export function normalizePubColumns(raw?: ReadonlyArray<number | boolean> | null): number[] {
  const defaults = [1, 1, 1, 1, 1, 1, 0];
  if (!Array.isArray(raw) || raw.length === 0) return defaults;
  const next = Array.from({ length: 7 }, (_, i) => {
    if (i === 0) return 1;
    if (i < raw.length) return raw[i] ? 1 : 0;
    return defaults[i];
  });
  if (next[6]) next[3] = 0;
  return next;
}

export function isConeWorkedOrReleased(
  cone?: Pick<ConeEntry, 'workedInShop' | 'releasedToWash' | 'noWash' | 'released'> | null
): boolean {
  return Boolean(cone && (cone.workedInShop || cone.releasedToWash || cone.noWash || cone.released));
}

/**
 * Returns the timestamp when a cone's operational 24h (or 82h AM) retention cycle starts:
 * - Cones placed on the same day (or past day) start immediately at addedAt.
 * - Cones placed on an earlier day for a future date start at 08:00 a. m. of the scheduled date.
 */
export function getConeCycleStartMs(
  fecha: string,
  cone: Pick<ConeEntry, 'addedAt'> | null | undefined,
  timeZone = BOARD_TIMEZONE,
  fallbackNowMs = Date.now()
): number {
  const addedAt = typeof cone?.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : fallbackNowMs;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return addedAt;
  const addedParts = getZonedDateParts(new Date(addedAt), timeZone);
  if (addedParts.isoDate < fecha) {
    const activationMs = getZonedTimestampMs(
      fecha,
      `${String(FUTURE_CONE_ACTIVATION_HOUR).padStart(2, '0')}:00`,
      timeZone
    );
    if (activationMs !== null) return activationMs;
  }
  return addedAt;
}

/**
 * Returns true once a cone is active for Controlista/Gerente operations, Entregas panel,
 * and operational alerts/timers. Future cones registered on an earlier day stay in
 * "Próximas entregas" until 8:00 a. m. of their scheduled date.
 */
export function isConeActivatedForControlista(
  cone: Pick<ConeEntry, 'addedAt'> | null | undefined,
  fecha: string,
  nowMs = Date.now(),
  timeZone = BOARD_TIMEZONE
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return true;
  const addedAt = typeof cone?.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs;
  const addedParts = getZonedDateParts(new Date(addedAt), timeZone);
  if (addedParts.isoDate >= fecha) return true;
  const nowParts = getZonedDateParts(new Date(nowMs), timeZone);
  if (nowParts.isoDate > fecha) return true;
  if (nowParts.isoDate === fecha && nowParts.hour >= FUTURE_CONE_ACTIVATION_HOUR) return true;
  return false;
}

export function isActiveYellowCone(
  cone?: Pick<ConeEntry, 'color' | 'released' | 'workedInShop'> | null
): boolean {
  return Boolean(cone && cone.color === 'yellow' && !cone.released && !cone.workedInShop);
}

/**
 * Counts only regular (non-yellow AM) cones toward MAX_CONES_PER_SLOT.
 * Yellow (AM) cones stay fixed for review (82 h) without consuming the 4 normal slots.
 */
export function countRegularCones(
  cones?: ReadonlyArray<Pick<ConeEntry, 'color'>> | null
): number {
  if (!Array.isArray(cones)) return 0;
  let count = 0;
  for (const cone of cones) {
    if (cone && cone.color !== 'yellow') count += 1;
  }
  return count;
}

/**
 * Yellow (AM) cones are NEVER shown on the public screen, and among APS users
 * only the APS who owns the pending cone (plus Controlista and Admin) sees it.
 */
export function isYellowConeVisibleToRole(
  cone: Pick<ConeEntry, 'color' | 'ownerId'> | null | undefined,
  role: ClientRole,
  editorId?: string | null
): boolean {
  if (!cone || cone.color !== 'yellow') return true;
  if (role === 'admin' || role === 'controlista' || role === 'gerente') return true;
  if (role === 'public') return false;
  const expectedOwner = editorId || (role === 'projector' ? 'projector' : '');
  if (!expectedOwner) return false;
  return cone.ownerId === expectedOwner;
}

export function filterEntregasForRole(
  entregas: Record<string, Record<string, ConeEntry[]>> | undefined,
  role: ClientRole,
  editorId?: string | null
): Record<string, Record<string, ConeEntry[]>> {
  if (!entregas || typeof entregas !== 'object') return {};
  if (role === 'admin' || role === 'controlista' || role === 'gerente') return entregas;
  const next: Record<string, Record<string, ConeEntry[]>> = {};
  for (const [fechaKey, dayMap] of Object.entries(entregas)) {
    if (!dayMap || typeof dayMap !== 'object') continue;
    let hasSlot = false;
    const nextDay: Record<string, ConeEntry[]> = {};
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!Array.isArray(list)) continue;
      const filtered = list
        .filter((cone) => isYellowConeVisibleToRole(cone, role, editorId))
        .map((cone) => {
          if (role === 'public' && cone.history) {
            const { history: _history, ...rest } = cone;
            return rest;
          }
          return cone;
        });
      if (filtered.length > 0) {
        nextDay[slot] = filtered;
        hasSlot = true;
      }
    }
    if (hasSlot) next[fechaKey] = nextDay;
  }
  return next;
}

export interface PendingYellowConeItem {
  sourceFecha: string;
  slot: string;
  cone: ConeEntry;
}

export function getPendingYellowConesForDate(
  entregas: Record<string, Record<string, ConeEntry[]>> | undefined,
  targetFecha: string,
  role: ClientRole,
  editorId?: string | null,
  nowMs = Date.now(),
  timeZone = BOARD_TIMEZONE
): PendingYellowConeItem[] {
  if (!entregas || typeof entregas !== 'object' || role === 'public') return [];
  const targetDayStartMs = getZonedTimestampMs(targetFecha, '00:00', timeZone);
  const items: PendingYellowConeItem[] = [];
  const sortedDates = Object.keys(entregas).sort();
  for (const coneDate of sortedDates) {
    if (coneDate >= targetFecha) continue;
    const dayMap = entregas[coneDate];
    if (!dayMap || typeof dayMap !== 'object') continue;
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (!isActiveYellowCone(cone)) continue;
        if (!isYellowConeVisibleToRole(cone, role, editorId)) continue;
        const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs;
        const expiresAt = addedAt + YELLOW_CONE_RETENTION_MS;
        if (nowMs >= expiresAt) continue;
        if (targetDayStartMs !== null && targetDayStartMs >= expiresAt) continue;
        items.push({ sourceFecha: coneDate, slot, cone });
      }
    }
  }
  return items;
}

const SHORT_ES_MONTHS = [
  'ene',
  'feb',
  'mar',
  'abr',
  'may',
  'jun',
  'jul',
  'ago',
  'sep',
  'oct',
  'nov',
  'dic',
];

export function formatShortSpanishDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate || '');
  if (!m) return isoDate;
  const day = Number(m[3]);
  const monthIdx = Number(m[2]) - 1;
  const monthLabel = SHORT_ES_MONTHS[monthIdx] || m[2];
  return `${day} ${monthLabel}`;
}

export function sanitizeYellowConeName(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 36);
}

export function sanitizeConeDescription(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, 160);
}

export function getActiveYellowConeIds(state: Pick<BoardState, 'entregas'>): Set<string> {
  const ids = new Set<string>();
  for (const dayMap of Object.values(state.entregas || {})) {
    for (const list of Object.values(dayMap || {})) {
      if (!Array.isArray(list)) continue;
      for (const c of list) {
        if (c?.id && isActiveYellowCone(c)) ids.add(c.id);
      }
    }
  }
  return ids;
}

export function getNotificationConeId(notif: DeliveryNotification, knownIds?: Set<string>): string | null {
  if (notif.coneId) return notif.coneId;
  if (!notif.id || !knownIds) return null;
  for (const cid of knownIds) {
    if (
      notif.id.startsWith(`notif-${cid}-`) ||
      notif.id.startsWith(`notif-rem75-${cid}-`) ||
      notif.id.startsWith(`notif-rem60-${cid}-`) ||
      notif.id.startsWith(`notif-delay-${cid}-`) ||
      notif.id.startsWith(`notif-shop-${cid}-`) ||
      notif.id.startsWith(`notif-am-status-${cid}-`) ||
      notif.id.startsWith(`notif-am-cmt-${cid}-`) ||
      notif.id.startsWith(`notif-rel-${cid}-`)
    ) {
      return cid;
    }
  }
  return null;
}

export const MAX_STORED_NOTIFICATIONS = 150;
export const REMINDER_FIRST_MS = 75 * 60 * 1000; // 1 hora con 15 minutos antes (ej. 10:45 para 12:00)
export const REMINDER_SECOND_MS = 60 * 60 * 1000; // 1 hora antes (ej. 11:00 para 12:00)

export function makeConeKey(fecha: string, slot: string, color: ConeColor, number: number): string {
  return `${fecha}|${slot}|${color}:${Number(number)}`;
}

/** The 4 official named editors */
export const EDITOR_SLOTS = ['editor-1', 'editor-2', 'editor-3', 'editor-4'] as const;

export const DEFAULT_EDITORS: Array<{
  id: (typeof EDITOR_SLOTS)[number];
  name: string;
  canUploadExcel: boolean;
}> = [
  { id: 'editor-1', name: 'Feliciana', canUploadExcel: true },
  { id: 'editor-2', name: 'Orlando', canUploadExcel: false },
  { id: 'editor-3', name: 'Beatriz', canUploadExcel: true },
  { id: 'editor-4', name: 'Bryan', canUploadExcel: false },
];

export const DEFAULT_EDITOR_NAMES: Record<string, string> = {
  'editor-1': 'Feliciana',
  'editor-2': 'Orlando',
  'editor-3': 'Beatriz',
  'editor-4': 'Bryan',
  admin: 'Administrador',
  projector: 'PC Principal',
  controlista: 'Sabrina',
  gerente: 'Gerente',
  'editor-general': 'APS',
};

export function sanitizeEditorId(raw?: string | null): string | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned) return null;
  if (/^[1-9]\d{0,2}$/.test(cleaned)) return `editor-${Number(cleaned)}`;
  if (/^editor-[1-9]\d{0,2}$/.test(cleaned)) return `editor-${Number(cleaned.slice(7))}`;
  return null;
}

export function sanitizeControlistaId(raw?: string | null): string | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === 'controlista') return 'controlista';
  if (/^controlista-[2-9]\d{0,2}$/.test(cleaned) || /^controlista-1\d{1,2}$/.test(cleaned)) {
    return `controlista-${Number(cleaned.slice(12))}`;
  }
  return null;
}

export function sanitizeGerenteId(raw?: string | null): string | null {
  const cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned) return null;
  if (cleaned === 'gerente') return 'gerente';
  if (/^gerente-[2-9]\d{0,2}$/.test(cleaned) || /^gerente-1\d{1,2}$/.test(cleaned)) {
    return `gerente-${Number(cleaned.slice(8))}`;
  }
  return null;
}

export function getEditorDisplayName(
  editorId?: string | null,
  customNames?: Record<string, string>
): string {
  if (!editorId) return 'PC Principal';
  if (customNames && customNames[editorId]) return customNames[editorId];
  if (DEFAULT_EDITOR_NAMES[editorId]) return DEFAULT_EDITOR_NAMES[editorId];
  if (editorId === 'projector') return 'PC Principal';
  const match = /^editor-(\d+)$/.exec(editorId);
  if (match) return `APS ${match[1]}`;
  return editorId;
}

export function canRoleUploadExcel(
  role: ClientRole,
  editorId?: string | null,
  editorExcelFlags?: Record<string, boolean>,
  projectorCanUploadExcel = false
): boolean {
  if (role === 'admin') return true;
  if (role === 'public' || role === 'controlista' || role === 'gerente') return false;
  if (role === 'projector') return Boolean(projectorCanUploadExcel);
  if (role === 'editor' && editorId) {
    if (editorExcelFlags && typeof editorExcelFlags[editorId] === 'boolean') {
      return editorExcelFlags[editorId];
    }
    return editorId === 'editor-1' || editorId === 'editor-3';
  }
  return false;
}

export const DEFAULT_WHATSAPP_DIRECTORY: Array<{
  id: string;
  name: string;
  phone: string;
  editorId: string | null;
}> = [
  { id: 'wa-editor-3', name: 'Beatriz', phone: '9984017468', editorId: 'editor-3' },
  { id: 'wa-editor-1', name: 'Feliciana', phone: '2411152590', editorId: 'editor-1' },
  { id: 'wa-editor-4', name: 'Bryan', phone: '2411470960', editorId: 'editor-4' },
  { id: 'wa-editor-2', name: 'Orlando', phone: '2462421027', editorId: 'editor-2' },
];

export function normalizeMxPhone(raw?: string | null): string | null {
  const digits = String(raw || '').replace(/\D+/g, '');
  if (digits.length === 10) return digits;
  if (digits.length === 12 && digits.startsWith('52')) return digits.slice(2);
  if (digits.length === 13 && digits.startsWith('521')) return digits.slice(3);
  return null;
}

export function ensureDefaultWhatsappDirectory(state: BoardState): boolean {
  let changed = false;
  if (!Array.isArray(state.whatsappDirectory)) {
    state.whatsappDirectory = [];
    changed = true;
  }
  const nowMs = Date.now();
  for (const seed of DEFAULT_WHATSAPP_DIRECTORY) {
    const existsByEditor =
      seed.editorId && state.whatsappDirectory.some((c) => c.editorId === seed.editorId);
    const existsById = state.whatsappDirectory.some((c) => c.id === seed.id);
    const existsByName = state.whatsappDirectory.some(
      (c) => normalizeText(c.name) === normalizeText(seed.name)
    );
    if (!existsByEditor && !existsById && !existsByName) {
      state.whatsappDirectory.push({
        id: seed.id,
        name: seed.name,
        phone: seed.phone,
        editorId: seed.editorId,
        updatedAt: nowMs,
      });
      changed = true;
    }
  }
  return changed;
}

export function findWhatsappContactForCone(
  cone: Pick<ConeEntry, 'ownerId' | 'ownerLabel'>,
  directory?: WhatsappContact[]
): WhatsappContact | null {
  if (!Array.isArray(directory) || directory.length === 0) return null;
  const ownerId = cone.ownerId || '';
  if (ownerId) {
    const byEditor = directory.find((c) => c.editorId && c.editorId === ownerId);
    if (byEditor) return byEditor;
  }
  const normLabel = normalizeText(cone.ownerLabel || getEditorDisplayName(ownerId));
  if (normLabel) {
    const byName = directory.find((c) => normalizeText(c.name) === normLabel);
    if (byName) return byName;
  }
  return null;
}

export function buildWhatsAppReleaseMessage(
  apsName: string,
  coneNumber: number,
  description: string
): string {
  const safeName = (apsName || 'APS').trim();
  const rawDesc = (description || '').trim();
  const safeDesc = rawDesc
    ? /[.!?]$/.test(rawDesc)
      ? rawDesc
      : `${rawDesc}.`
    : 'Sin observaciones adicionales.';
  return `Hola, ${safeName}. Le informamos que la unidad correspondiente al cono amarillo #${coneNumber} ya fue liberada en taller.\n\nDetalle: ${safeDesc}\n\nQuedamos atentos. Saludos cordiales.`;
}

export function buildWhatsAppReleaseUrl(phone: string, message: string): string | null {
  const normalized = normalizeMxPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/52${normalized}?text=${encodeURIComponent(message)}`;
}

export function canRoleManageAppointments(role: ClientRole): boolean {
  return role === 'admin';
}

export function canRoleReceiveNotifications(role: ClientRole): boolean {
  return role === 'controlista' || role === 'gerente' || role === 'admin' || role === 'editor';
}

export function canRoleManageUsersAndLinks(role: ClientRole): boolean {
  return role === 'admin';
}

export function canRoleToggleSpecialDeliveries(
  role: ClientRole,
  editorId?: string | null,
  editorSpecialFlags?: Record<string, boolean>
): boolean {
  if (role === 'admin') return true;
  if (role === 'editor' && editorId) {
    if (editorSpecialFlags && typeof editorSpecialFlags[editorId] === 'boolean') {
      return editorSpecialFlags[editorId];
    }
    // Default authorized APS: Feliciana (editor-1) and Beatriz (editor-3)
    return editorId === 'editor-1' || editorId === 'editor-3';
  }
  return false;
}

export function canRoleManageSpecialSchedules(
  role: ClientRole,
  controlistaCanManageSchedules = true,
  editorId?: string | null,
  editorSpecialFlags?: Record<string, boolean>
): boolean {
  if (role === 'admin') return true;
  if (role === 'controlista') return Boolean(controlistaCanManageSchedules);
  if (role === 'editor' && editorId) {
    return canRoleToggleSpecialDeliveries(role, editorId, editorSpecialFlags);
  }
  return false;
}

export function getAppointmentOwnerId(cita: Pick<Appointment, 'createdBy'>): string {
  return cita.createdBy || 'admin';
}

export function canModifyAppointment(
  _cita: Pick<Appointment, 'createdBy'>,
  _actorEditorId: string | null | undefined,
  role: ClientRole
): boolean {
  return role === 'admin';
}

export function getConeOwnerId(cone: Pick<ConeEntry, 'ownerId'>): string {
  return cone.ownerId || 'projector';
}

export function canEditCone(
  cone: Pick<ConeEntry, 'ownerId'>,
  actorEditorId: string | null | undefined,
  role: ClientRole
): boolean {
  if (role === 'public' || role === 'controlista' || role === 'gerente') return false;
  if (role === 'admin') return true;
  if (!actorEditorId) return false;
  return getConeOwnerId(cone) === actorEditorId;
}

export function getConeLockRemainingMs(
  cone: Pick<ConeEntry, 'addedAt'>,
  nowMs = Date.now()
): number {
  const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : 0;
  if (!addedAt) return 0;
  return Math.max(0, CONE_MIN_LOCK_MS - (nowMs - addedAt));
}

export function formatRemainingDuration(ms: number): string {
  if (ms <= 0) return '0 min';
  const totalMinutes = Math.ceil(ms / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0 && minutes > 0) return `${hours} h ${minutes} min`;
  if (hours > 0) return `${hours} h`;
  return `${minutes} min`;
}

export function formatDaysHoursDuration(ms: number): string {
  if (ms <= 0) return '0 min';
  const totalMinutes = Math.ceil(ms / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const minutes = totalMinutes % 60;
  if (days > 0) {
    return `${days} d ${hours} h`;
  }
  if (totalHours > 0 && minutes > 0) {
    return `${totalHours} h ${minutes} min`;
  }
  if (totalHours > 0) {
    return `${totalHours} h`;
  }
  return `${minutes} min`;
}

export interface YellowConeCountdown {
  addedAt: number;
  expiresAt: number;
  remainingMs: number;
  expired: boolean;
  days: number;
  hours: number;
  minutes: number;
  remainingLabel: string;
  startIsoDate: string;
  endIsoDate: string;
  stayRangeLabel: string;
  expiresLabel: string;
  dayNumber: number;
  totalDays: number;
}

export function getYellowConeCountdown(
  cone: Pick<ConeEntry, 'color' | 'addedAt'> | null | undefined,
  nowMs = Date.now(),
  timeZone = BOARD_TIMEZONE
): YellowConeCountdown | null {
  if (!cone || cone.color !== 'yellow') return null;
  const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs;
  const expiresAt = addedAt + YELLOW_CONE_RETENTION_MS;
  const remainingMs = Math.max(0, expiresAt - nowMs);
  const totalMinutes = Math.ceil(remainingMs / 60000);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  const minutes = totalMinutes % 60;
  const startParts = getZonedDateParts(new Date(addedAt), timeZone);
  const endParts = getZonedDateParts(new Date(expiresAt), timeZone);
  const endTime24 = `${String(endParts.hour).padStart(2, '0')}:${String(endParts.minute).padStart(2, '0')}`;
  const startShort = formatShortSpanishDate(startParts.isoDate);
  const endShort = formatShortSpanishDate(endParts.isoDate);
  const startMs = Date.UTC(
    Number(startParts.isoDate.slice(0, 4)),
    Number(startParts.isoDate.slice(5, 7)) - 1,
    Number(startParts.isoDate.slice(8, 10))
  );
  const endMs = Date.UTC(
    Number(endParts.isoDate.slice(0, 4)),
    Number(endParts.isoDate.slice(5, 7)) - 1,
    Number(endParts.isoDate.slice(8, 10))
  );
  const totalDays = Math.max(1, Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1);
  const nowParts = getZonedDateParts(new Date(nowMs), timeZone);
  const nowDayMs = Date.UTC(
    Number(nowParts.isoDate.slice(0, 4)),
    Number(nowParts.isoDate.slice(5, 7)) - 1,
    Number(nowParts.isoDate.slice(8, 10))
  );
  const rawDayNumber = Math.floor((nowDayMs - startMs) / (24 * 60 * 60 * 1000)) + 1;
  const dayNumber = Math.max(1, Math.min(totalDays, rawDayNumber));

  return {
    addedAt,
    expiresAt,
    remainingMs,
    expired: remainingMs <= 0,
    days,
    hours,
    minutes,
    remainingLabel: formatDaysHoursDuration(remainingMs),
    startIsoDate: startParts.isoDate,
    endIsoDate: endParts.isoDate,
    stayRangeLabel: startShort === endShort ? startShort : `${startShort} – ${endShort}`,
    expiresLabel: `${endShort} · ${formatSlotLabel(endTime24)}`,
    dayNumber,
    totalDays,
  };
}

export function canDeleteCone(
  cone: Pick<ConeEntry, 'ownerId' | 'addedAt'>,
  actorEditorId: string | null | undefined,
  role: ClientRole,
  _nowMs = Date.now(),
  _allowAdminOverride = true
): { allowed: boolean; locked: boolean; remainingMs: number; reason?: string } {
  if (role === 'gerente') {
    return {
      allowed: false,
      locked: false,
      remainingMs: 0,
      reason: 'El perfil de Gerente es exclusivamente de lectura y no puede eliminar conos.',
    };
  }
  if (role === 'public' || role === 'controlista') {
    return {
      allowed: false,
      locked: false,
      remainingMs: 0,
      reason: 'Tu enlace es solo de visualización y no puede eliminar conos.',
    };
  }
  if (role === 'admin') {
    return { allowed: true, locked: false, remainingMs: 0 };
  }
  if (!actorEditorId || getConeOwnerId(cone) !== actorEditorId) {
    return {
      allowed: false,
      locked: false,
      remainingMs: 0,
      reason: 'Solo el APS que colocó este cono (o el Administrador) puede eliminarlo.',
    };
  }
  // Owners may manually delete their own cones at any moment.
  return { allowed: true, locked: false, remainingMs: 0 };
}

export const CONE_META: Record<ConeColor, ConeMeta> = {
  blue: {
    color: 'blue',
    label: 'Azul',
    shortCode: 'A',
    advisor: 'ORLANDO HERNÁNDEZ MARTÍNEZ',
    bgHex: '#1769C2',
    textHex: '#FFFFFF',
    borderHex: '#12539B',
  },
  yellow: {
    color: 'yellow',
    label: 'Amarillo',
    shortCode: 'AM',
    advisor: 'ASESOR AMARILLO',
    bgHex: '#F5C400',
    textHex: '#1A1A1A',
    borderHex: '#CFA500',
  },
  red: {
    color: 'red',
    label: 'Rojo',
    shortCode: 'R',
    advisor: 'ASESOR ROJO',
    bgHex: '#D62828',
    textHex: '#FFFFFF',
    borderHex: '#AE1E1E',
  },
  green: {
    color: 'green',
    label: 'Verde',
    shortCode: 'V',
    advisor: 'URIEL MICHAEL VARGAS SUSANO',
    bgHex: '#159447',
    textHex: '#FFFFFF',
    borderHex: '#107638',
  },
  white: {
    color: 'white',
    label: 'Blanco',
    shortCode: 'B',
    advisor: 'FELICIANA AGUILA ORDAZ',
    bgHex: '#FFFFFF',
    textHex: '#1A1A1A',
    borderHex: '#555555',
  },
};

export const CONE_ORDER: ConeColor[] = ['blue', 'yellow', 'red', 'green', 'white'];

const CONE_PATTERNS: Array<[RegExp, ConeColor]> = [
  [/^(AM|AMA|AMARILLO)$/, 'yellow'],
  [/^(A|AZ|AZUL)$/, 'blue'],
  [/^(R|RO|ROJO)$/, 'red'],
  [/^(V|VE|VERDE)$/, 'green'],
  [/^(B|BL|BLANCO)$/, 'white'],
];

export const WEEKDAY_SLOTS: string[] = [
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
  '17:00',
  '17:30',
  '18:00',
];

export const SATURDAY_SLOTS: string[] = [
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '12:00',
  '12:30',
  '13:00',
  '13:30',
  '14:00',
];

export function normalizeText(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizePlate(value: string): string {
  return normalizeText(value).replace(/[^A-Z0-9]/g, '');
}

const VEHICLE_COLOR_FILLER_WORDS = new Set(['DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'Y', 'CON', 'E']);

/**
 * Cleans up raw Excel/DMS vehicle model strings for compact, readable board display:
 * - Removes leading "NI" brand prefix (e.g. "NI NP300 Pick Up" -> "NP300 Pick Up")
 * - Removes engine displacement tokens (e.g. "2.0 L", "2.0", "2.5", "1.6 Lts")
 * - Removes door counts (e.g. "4 puertas", "5 Puertas", "4P", "cuatro puertas")
 */
export function formatVehicleModel(raw?: string): string {
  if (!raw) return '';
  let s = raw.toString().replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // Remove leading "NI" prefix (e.g. "NI March Advance", "NI. Versa", "NI-NP300")
  s = s.replace(/^NI(?:[\s.\-:/]+)(?=\S)/i, '');

  // Remove door counts (e.g. "4 puertas", "5 Puertas", "cuatro puertas", "4 ptas", "4P", "5P")
  s = s.replace(/\b(?:[2345]|dos|tres|cuatro|cinco)\s*(?:puertas?|ptas?\.?)\b/gi, ' ');
  s = s.replace(/(?:^|\s)[2345]\s*p\.?(?=\s|$|[.,;:/])/gi, ' ');

  // Remove engine displacements & cylinder counts (e.g. "2.0 L", "2.0", "1.6 Lts", "4 CIL")
  s = s.replace(/(?:^|\s)\d\.\d{1,2}(?:\s*(?:lts?|litros?|l)\.?)?(?=\s|$|[.,;:/])/gi, ' ');
  s = s.replace(/(?:^|\s)\d+\s*(?:cil\.?|cilindros?|v\d+)\b/gi, ' ');

  // Remove body/transmission/spec noise (e.g. "DOBLE CABINA", "CVT", "T/M", "T/A", "T/", "AUT", "STD")
  s = s.replace(/\b(?:doble\s+cabina|cabina\s+(?:sencilla|regular|doble)|cab\.?\s*(?:reg|senc|dob)\.?\b)/gi, ' ');
  s = s.replace(/(?:^|\s)(?:cvt|t\/[ma]?|tm|ta|aut\.?|autom[aá]tic[oa]|std\.?|est[aá]ndar|manual|4x[24]|awd|fwd|2wd)(?=\s|$|[.,;:/])/gi, ' ');

  // Clean leftover punctuation/separators and extra spaces
  s = s
    .replace(/\s*[,;/]\s*(?=[,;/]|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.,;\-:/]+|[\s.,;\-:/]+$/g, '')
    .trim();

  // Keep long model names concise (max 2 words, e.g. "SENTRA SR PLATINUM" -> "SENTRA SR")
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length > 2) {
    s = words.slice(0, 2).join(' ');
  }

  return s || raw.toString().trim();
}

function titleCaseEsWord(word: string): string {
  const lower = word.toLocaleLowerCase('es-MX');
  return lower.charAt(0).toLocaleUpperCase('es-MX') + lower.slice(1);
}

/**
 * Formats vehicle colors compactly:
 * - Single word: "GRIS" -> "Gris", "BLANCO" -> "Blanco"
 * - Multi-word: "Gris Oxford" -> "Gris O.", "Blanco Perlado" -> "Blanco P.", "Rojo Burdeos" -> "Rojo B."
 */
export function formatVehicleColorShort(raw?: string): string {
  if (!raw) return '';
  let s = raw.toString().replace(/\s+/g, ' ').trim();
  if (!s) return '';

  // Strip optional leading paint code like "KAD - GRIS OXFORD" or "QAB BLANCO PERLADO"
  s = s.replace(/^[A-Z0-9]{2,4}\s*[-:]\s*(?=[A-ZÁÉÍÓÚÑ])/i, '').trim();
  const rawTokens = s.split(/\s+/).filter(Boolean);
  const tokens =
    rawTokens.length > 1 && /\d/.test(rawTokens[0]) && /^[A-ZÁÉÍÓÚÑ]+$/i.test(rawTokens[1])
      ? rawTokens.slice(1)
      : rawTokens;

  const cleanTokens = tokens
    .map((t) => t.replace(/^[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+|[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$/g, ''))
    .filter(Boolean);

  if (cleanTokens.length === 0) return '';

  const first = titleCaseEsWord(cleanTokens[0]);
  if (cleanTokens.length === 1) return first;

  const rest = cleanTokens.slice(1);
  const significant =
    rest.find((w) => !VEHICLE_COLOR_FILLER_WORDS.has(normalizeText(w))) || rest[0];
  const initial = significant ? significant.charAt(0).toLocaleUpperCase('es-MX') : '';

  return initial ? `${first} ${initial}.` : first;
}

/**
 * Formats an advisor's full name compactly for the board:
 * - "Orlando Hernández" -> "Orlando H."
 * - "Orlando Hernández Martinez" -> "Orlando H."
 * - "Feliciana Aguila Ordaz" -> "Feliciana A."
 * - "Uriel Michael Vargas Susano" -> "Uriel V."
 */
export function formatAdvisorShort(raw?: string): string {
  if (!raw) return '';
  const tokens = raw
    .toString()
    .replace(/\s+/g, ' ')
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/^[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+|[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+$/g, ''))
    .filter(Boolean);

  if (tokens.length === 0) return '';
  const first = titleCaseEsWord(tokens[0]);
  if (tokens.length === 1) return first;

  // For Mexican full names with 4+ words (2 given names + 2 surnames), pick the first surname (length - 2)
  const rest = tokens.slice(1);
  const meaningfulRest = rest.filter((w) => !VEHICLE_COLOR_FILLER_WORDS.has(normalizeText(w)));
  const pool = meaningfulRest.length > 0 ? meaningfulRest : rest;
  const surname = tokens.length >= 4 && pool.length >= 2 ? pool[pool.length - 2] : pool[0];
  const initial = surname ? surname.charAt(0).toLocaleUpperCase('es-MX') : '';

  return initial ? `${first} ${initial}.` : first;
}

export function isExcludedAdvisor(asesor?: string): boolean {
  return normalizeText(asesor || '') === EXCLUDED_ADVISOR;
}

export function isTall13(cita: Appointment): boolean {
  const fields = [cita.cliente, cita.modelo, cita.anio, cita.color, cita.placa, cita.servicio, cita.asesor, cita.tel];
  return fields.some((f) => typeof f === 'string' && PUBLIC_HIDDEN_PATTERN.test(f));
}

export const BOARD_TIMEZONE = 'America/Mexico_City';

const zonedPartsFormatterCache = new Map<string, Intl.DateTimeFormat>();
const zonedTimestampCache = new Map<string, number>();
const MAX_ZONED_TS_CACHE = 512;

function getZonedPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = zonedPartsFormatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    zonedPartsFormatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function getZonedDateParts(
  date = new Date(),
  timeZone = BOARD_TIMEZONE
): { isoDate: string; hour: number; minute: number; second: number } {
  try {
    const parts = getZonedPartsFormatter(timeZone).formatToParts(date);
    let year = '0000';
    let month = '00';
    let day = '00';
    let hourRaw = '00';
    let minuteRaw = '00';
    let secondRaw = '00';
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.type === 'year') year = p.value;
      else if (p.type === 'month') month = p.value;
      else if (p.type === 'day') day = p.value;
      else if (p.type === 'hour') hourRaw = p.value;
      else if (p.type === 'minute') minuteRaw = p.value;
      else if (p.type === 'second') secondRaw = p.value;
    }
    const hour = Number(hourRaw) % 24;
    const minute = Number(minuteRaw);
    const second = Number(secondRaw);
    return { isoDate: `${year}-${month}-${day}`, hour, minute, second };
  } catch {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return {
      isoDate: `${y}-${m}-${d}`,
      hour: date.getHours(),
      minute: date.getMinutes(),
      second: date.getSeconds(),
    };
  }
}

export function getZonedTimestampMs(
  isoDate: string,
  hhmm: string,
  timeZone = BOARD_TIMEZONE
): number | null {
  const trimmedTime = (hhmm || '').trim();
  const cacheKey = `${timeZone}|${isoDate}|${trimmedTime}`;
  const cached = zonedTimestampCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  const tm = /^(\d{1,2}):(\d{2})$/.exec(trimmedTime);
  if (!dm || !tm) return null;
  const year = Number(dm[1]);
  const month = Number(dm[2]);
  const day = Number(dm[3]);
  const hour = Number(tm[1]);
  const minute = Number(tm[2]);
  const targetAsUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);

  let candidate = targetAsUtc;
  for (let i = 0; i < 2; i++) {
    const parts = getZonedDateParts(new Date(candidate), timeZone);
    const pdm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(parts.isoDate);
    if (!pdm) return candidate;
    const zonedAsUtc = Date.UTC(
      Number(pdm[1]),
      Number(pdm[2]) - 1,
      Number(pdm[3]),
      parts.hour,
      parts.minute,
      parts.second,
      0
    );
    const diff = targetAsUtc - zonedAsUtc;
    if (diff === 0) break;
    candidate += diff;
  }
  if (zonedTimestampCache.size >= MAX_ZONED_TS_CACHE) {
    const oldestKey = zonedTimestampCache.keys().next().value;
    if (oldestKey !== undefined) zonedTimestampCache.delete(oldestKey);
  }
  zonedTimestampCache.set(cacheKey, candidate);
  return candidate;
}

export const DELAY_MIN_ADVANCE_MS = 75 * 60 * 1000; // 1 hora con 15 minutos antes

export interface DelayCutoffInfo {
  deliveryMs: number | null;
  cutoffMs: number | null;
  cutoffTime24: string;
  cutoffLabel: string;
  allowed: boolean;
  remainingMs: number;
}

export function getDelayCutoffInfo(
  isoDate: string,
  slot: string,
  nowMs = Date.now(),
  timeZone = BOARD_TIMEZONE
): DelayCutoffInfo {
  const deliveryMs = getZonedTimestampMs(isoDate, slot, timeZone);
  if (!deliveryMs) {
    return {
      deliveryMs: null,
      cutoffMs: null,
      cutoffTime24: '',
      cutoffLabel: '',
      allowed: false,
      remainingMs: 0,
    };
  }
  const cutoffMs = deliveryMs - DELAY_MIN_ADVANCE_MS;
  const parts = getZonedDateParts(new Date(cutoffMs), timeZone);
  const cutoffTime24 = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
  return {
    deliveryMs,
    cutoffMs,
    cutoffTime24,
    cutoffLabel: formatSlotLabel(cutoffTime24),
    allowed: nowMs <= cutoffMs,
    remainingMs: Math.max(0, cutoffMs - nowMs),
  };
}

export function addDaysIso(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function todayIsoDate(date = new Date(), timeZone = BOARD_TIMEZONE): string {
  return getZonedDateParts(date, timeZone).isoDate;
}

export function getAutoPurgeCutoffDate(date = new Date(), timeZone = BOARD_TIMEZONE): string {
  const parts = getZonedDateParts(date, timeZone);
  if (parts.hour === 23 && parts.minute >= 59) {
    return addDaysIso(parts.isoDate, 1);
  }
  return parts.isoDate;
}

export interface PurgeResult {
  changed: boolean;
  dirty: boolean;
  cutoffDate: string;
  removedCitas: number;
  removedEntregas: number;
  removedReprog: number;
}

/**
 * Delivery cones are strictly protected from automatic deletion for at least 24 hours
 * after registration (never deleted on reload, restart, date change, midnight, or Excel import).
 * Only after 24 hours have passed may the system automatically clean up untouched cones.
 */
export function purgeExpiredBoardData(
  state: BoardState,
  now = new Date(),
  timeZone = BOARD_TIMEZONE
): PurgeResult {
  const nowMs = now.getTime();
  const cutoffDate = getAutoPurgeCutoffDate(now, timeZone);

  // Clean up only cones older than their retention window (24 h normal, 82 h exclusively for yellow AM cones)
  let removedEntregas = 0;
  if (state.entregas && typeof state.entregas === 'object') {
    for (const [dateKey, dayMap] of Object.entries(state.entregas)) {
      let keptAny = false;
      const nextDay: Record<string, ConeEntry[]> = {};
      for (const [slot, list] of Object.entries(dayMap || {})) {
        if (!Array.isArray(list)) continue;
        const kept = list.filter((cone) => {
          const cycleStart = getConeCycleStartMs(dateKey, cone, timeZone, nowMs);
          return nowMs - cycleStart < getConeRetentionMs(cone.color);
        });
        removedEntregas += list.length - kept.length;
        if (kept.length > 0) {
          nextDay[slot] = kept;
          keptAny = true;
        }
      }
      if (keptAny) {
        state.entregas[dateKey] = nextDay;
      } else {
        delete state.entregas[dateKey];
      }
    }
  }

  // Color-based notification retention:
  // - Non-yellow (blue, white, green, red): strictly 24 h max from createdAt
  // - Yellow (AM): preserved unconditionally while the corresponding AM cone remains open/active;
  //   once closed/released/deleted, kept up to 24 h after createdAt then auto-expired.
  let notificationsPruned = false;
  if (Array.isArray(state.notifications) && state.notifications.length > 0) {
    const activeYellowConeIds = getActiveYellowConeIds(state);
    const allConeIds = new Set<string>();
    for (const dayMap of Object.values(state.entregas || {})) {
      for (const list of Object.values(dayMap || {})) {
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          if (c?.id) allConeIds.add(c.id);
        }
      }
    }
    const prevLen = state.notifications.length;
    state.notifications = state.notifications.filter((n) => {
      if (!n?.id) return false;
      const cid = getNotificationConeId(n, allConeIds);
      if (cid && (activeYellowConeIds.has(cid) || allConeIds.has(cid))) {
        // Active/open cone still present in entregas: preserve its notifications permanently
        return true;
      }
      const createdAt = typeof n.createdAt === 'number' && n.createdAt > 0 ? n.createdAt : nowMs;
      return nowMs - createdAt < CONE_RETENTION_MS;
    });
    notificationsPruned = state.notifications.length !== prevLen;

    // Clean dismissed IDs pointing to expired notifications
    if (state.dismissedNotifications && typeof state.dismissedNotifications === 'object') {
      const liveIds = new Set(state.notifications.map((n) => n.id));
      for (const [actorKey, map] of Object.entries(state.dismissedNotifications)) {
        if (!map || typeof map !== 'object') {
          delete state.dismissedNotifications[actorKey];
          notificationsPruned = true;
          continue;
        }
        for (const nid of Object.keys(map)) {
          if (!liveIds.has(nid)) {
            delete map[nid];
            notificationsPruned = true;
          }
        }
        if (Object.keys(map).length === 0) {
          delete state.dismissedNotifications[actorKey];
        }
      }
    }
  } else if (state.dismissedNotifications && Object.keys(state.dismissedNotifications).length > 0) {
    state.dismissedNotifications = {};
    notificationsPruned = true;
  }

  // Prune old sentReminders & tombstones only after the maximum yellow retention window (82 h)
  let remindersPruned = false;
  if (state.sentReminders && typeof state.sentReminders === 'object') {
    for (const [key, sentAt] of Object.entries(state.sentReminders)) {
      if (typeof sentAt !== 'number' || nowMs - sentAt > YELLOW_CONE_RETENTION_MS) {
        delete state.sentReminders[key];
        remindersPruned = true;
      }
    }
  }

  let tombstonesPruned = false;
  if (state.removedCones && typeof state.removedCones === 'object') {
    for (const [key, deletedAt] of Object.entries(state.removedCones)) {
      if (typeof deletedAt !== 'number' || nowMs - deletedAt > TOMBSTONE_RETENTION_MS) {
        delete state.removedCones[key];
        tombstonesPruned = true;
      }
    }
  }
  if (state.removedCitas && typeof state.removedCitas === 'object') {
    for (const [key, deletedAt] of Object.entries(state.removedCitas)) {
      if (typeof deletedAt !== 'number' || nowMs - deletedAt > TOMBSTONE_RETENTION_MS) {
        delete state.removedCitas[key];
        tombstonesPruned = true;
      }
    }
  }
  // Prune very old daily order ledger dates only after 30 days (never affects active day or recent counts)
  let ordersPruned = false;
  if (state.dailyOrderLog && typeof state.dailyOrderLog === 'object') {
    const oldestKeepDate = addDaysIso(cutoffDate, -30);
    for (const dateKey of Object.keys(state.dailyOrderLog)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey) && dateKey < oldestKeepDate) {
        delete state.dailyOrderLog[dateKey];
        ordersPruned = true;
      }
    }
  }

  if (state.lastPurgeCutoff === cutoffDate) {
    if (removedEntregas > 0 || notificationsPruned) {
      state.updatedAt = nowMs;
    }
    return {
      changed: removedEntregas > 0 || notificationsPruned,
      dirty: removedEntregas > 0 || notificationsPruned || tombstonesPruned || remindersPruned || ordersPruned,
      cutoffDate,
      removedCitas: 0,
      removedEntregas,
      removedReprog: 0,
    };
  }

  const prevCitas = Array.isArray(state.citas) ? state.citas : [];
  const keptCitas = prevCitas.filter((c) => c && typeof c.fecha === 'string' && c.fecha >= cutoffDate);
  const removedCitas = prevCitas.length - keptCitas.length;
  const keptCitaIds = new Set(keptCitas.map((c) => c.id));

  const prevReprog = Array.isArray(state.reprog) ? state.reprog : [];
  const keptReprog = prevReprog.filter(
    (r) => r && r.fechaNueva >= cutoffDate && keptCitaIds.has(r.citaId)
  );
  const removedReprog = prevReprog.length - keptReprog.length;

  const dateAdvanced = state.fecha < cutoffDate;
  const changed = removedCitas > 0 || removedReprog > 0 || removedEntregas > 0 || dateAdvanced;

  state.citas = keptCitas;
  state.reprog = keptReprog;
  if (dateAdvanced) {
    state.fecha = cutoffDate;
  }
  state.lastPurgeCutoff = cutoffDate;
  if (changed) {
    state.updatedAt = nowMs;
  }

  return {
    changed,
    dirty: true,
    cutoffDate,
    removedCitas,
    removedEntregas,
    removedReprog,
  };
}

export function isSaturday(isoDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) return false;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return d.getDay() === 6;
}

export const SPECIAL_DEFAULT_START = '11:00';
export const SPECIAL_DEFAULT_END = '16:00';

export function buildHalfHourSlots(startHour: string, endHour: string): string[] {
  const start = sanitizeTime(startHour);
  const end = sanitizeTime(endHour);
  if (!start || !end) return [];
  const [sh, sm] = start.split(':').map(Number);
  const [eh, em] = end.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin < startMin) return [];
  const result: string[] = [];
  for (let m = startMin; m <= endMin; m += 30) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    if (h > 23) break;
    result.push(`${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`);
  }
  return result;
}

export interface ResolvedDaySchedule {
  mode: 'custom' | 'special' | 'regular';
  label: string;
  startHour: string;
  endHour: string;
  slots: string[];
  customEntry?: SpecialScheduleEntry;
}

/**
 * Strictly applies schedule priority:
 * 1. Custom special schedule ("Horario especial") configured for that exact date (opening/closing chosen by the user)
 * 2. Regular schedule (Mon-Fri 12:00 - 18:00, Saturday 10:00 - 14:00)
 * Registered cones outside the active window are always preserved and displayed.
 */
export function resolveScheduleForDate(
  isoDate: string,
  state?: Pick<BoardState, 'customSchedules' | 'specialDeliveriesDates'> | null
): ResolvedDaySchedule {
  const custom = state?.customSchedules?.[isoDate];
  if (custom && sanitizeTime(custom.startHour) && sanitizeTime(custom.endHour)) {
    const customSlots = buildHalfHourSlots(custom.startHour, custom.endHour);
    if (customSlots.length > 0) {
      return {
        mode: 'custom',
        label: `Horario especial · ${formatSlotLabel(custom.startHour)} – ${formatSlotLabel(custom.endHour)}`,
        startHour: custom.startHour,
        endHour: custom.endHour,
        slots: customSlots,
        customEntry: custom,
      };
    }
  }
  if (isSaturday(isoDate)) {
    return {
      mode: 'regular',
      label: '10:00 a. m. – 2:00 p. m.',
      startHour: '10:00',
      endHour: '14:00',
      slots: SATURDAY_SLOTS,
    };
  }
  return {
    mode: 'regular',
    label: '12:00 p. m. – 6:00 p. m.',
    startHour: '12:00',
    endHour: '18:00',
    slots: WEEKDAY_SLOTS,
  };
}

export function getSlotsForDate(
  isoDate: string,
  state?: Pick<BoardState, 'customSchedules' | 'specialDeliveriesDates'> | null
): string[] {
  return resolveScheduleForDate(isoDate, state).slots;
}

/**
 * A slot is open for placing or moving cones when it belongs to the active schedule
 * (regular or "Horario especial") OR when it already displays cones preserved from
 * an earlier/changed schedule so every APS can add cones there too.
 */
export function isSlotOpenForCones(
  isoDate: string,
  slot: string,
  state?: Pick<BoardState, 'customSchedules' | 'specialDeliveriesDates' | 'entregas'> | null
): boolean {
  if (getSlotsForDate(isoDate, state).includes(slot)) return true;
  const existing = state?.entregas?.[isoDate]?.[slot];
  return Array.isArray(existing) && existing.length > 0;
}

export function formatSlotLabel(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return hhmm;
  const suffix = h >= 12 ? 'p. m.' : 'a. m.';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

const PLACEHOLDER_PLATES = new Set([
  'SP',
  'SN',
  'SD',
  'NA',
  'ND',
  'SINPLACA',
  'SINPLACAS',
  'PENDIENTE',
  'NUEVO',
  'NUEVA',
  'TRAMITE',
  'ENTRAMITE',
  'NINGUNA',
  'NINGUNO',
  'NONE',
  'NULL',
  '0',
  '00',
  '000',
  'X',
  'XX',
  'XXX',
]);

export function appointmentKey(cita: Pick<Appointment, 'fecha' | 't' | 'placa' | 'cliente'>): string {
  const plate = normalizePlate(cita.placa);
  if (plate && !PLACEHOLDER_PLATES.has(plate)) return `${cita.fecha}|${plate}`;
  return `${cita.fecha}|${cita.t}|${normalizeText(cita.cliente)}`;
}

export function formatConesText(cones: ConeEntry[]): string {
  if (!Array.isArray(cones) || cones.length === 0) return '';
  return cones
    .map(
      (c) =>
        `${c.serviceTablet ? 'ST ' : ''}${c.washOnly ? 'L ' : ''}${c.takumi ? 'TK ' : ''}${CONE_META[c.color].shortCode}${c.number}`
    )
    .join(' ');
}

export interface ParsedConeItem {
  color: ConeColor;
  number: number;
  meta: ConeMeta;
  serviceTablet?: boolean;
  washOnly?: boolean;
  takumi?: boolean;
}

export interface ParseConesResult {
  cones: ParsedConeItem[];
  error: string | null;
  hasIncompleteTrailing: boolean;
}

function matchConeColorPrefix(prefix: string): ConeColor | null {
  for (const [pattern, candidate] of CONE_PATTERNS) {
    if (pattern.test(prefix)) {
      return candidate;
    }
  }
  return null;
}

export function parseConesInput(raw: string): ParseConesResult {
  const normalized = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .trim();

  if (!normalized) {
    return { cones: [], error: null, hasIncompleteTrailing: false };
  }

  const cones: ParsedConeItem[] = [];
  // Optional leading ST (Service Tablet), L (Solo lavado), and/or TK (Takumi) prefixes:
  // Supports both letter-first ("A6", "V9", "AM12", "ST B8", "L A3", "TK A5")
  // and number-first ("6A", "9V", "12AM", "ST 8B", "L 3A", "TK 5A").
  const regex =
    /(?:((?:ST|TK|L)(?:[\s\-:.#]*(?:ST|TK|L))*)(?:[\s\-:.#]+|(?=[A-Z0-9])))?(?:([A-Z]+)\s*[-:.#]?\s*(\d{1,2})|(\d{1,2})(?:[-:.#]?([A-Z]+)|\s+([A-Z]+)(?![A-Z0-9])))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(normalized)) !== null) {
    const gap = normalized.slice(lastIndex, match.index).replace(/[\s,;]+/g, '');
    if (gap.length > 0) {
      return {
        cones,
        error: `Texto no reconocido "${gap}". Usa inicial y número en cualquier orden (ej. A3, 3A, 9V, AM6, ST B8, L A3 o TK A5).`,
        hasIncompleteTrailing: false,
      };
    }

    const prefixTokens: string[] = (match[1] || '').match(/ST|TK|L/g) || [];
    let hasSt = prefixTokens.includes('ST');
    let hasWash = prefixTokens.includes('L');
    let hasTakumi = prefixTokens.includes('TK');
    const isLetterFirst = match[2] !== undefined;
    let prefix = isLetterFirst ? match[2] : match[5] || match[6];
    const numRaw = isLetterFirst ? match[3] : match[4];
    const num = Number(numRaw);
    let color = matchConeColorPrefix(prefix);

    // Handle tightly joined prefixes like "STB8", "LA3", "TKA5", "STTKA5", "TKLB8", "LSTKA3"
    let guard = 0;
    while (!color && guard < 3) {
      guard += 1;
      if (!hasSt && prefix.startsWith('ST') && prefix.length > 2) {
        hasSt = true;
        prefix = prefix.slice(2);
        color = matchConeColorPrefix(prefix);
      } else if (!hasTakumi && prefix.startsWith('TK') && prefix.length > 2) {
        hasTakumi = true;
        prefix = prefix.slice(2);
        color = matchConeColorPrefix(prefix);
      } else if (!hasWash && prefix.startsWith('L') && prefix.length > 1) {
        hasWash = true;
        prefix = prefix.slice(1);
        color = matchConeColorPrefix(prefix);
      } else {
        break;
      }
    }

    if (!color) {
      // Allow live typing of modifier + digits before the color letter (e.g. "ST6" -> "ST6A", "L9" -> "L9V")
      if (
        isLetterFirst &&
        regex.lastIndex === normalized.length &&
        /^(?:ST|TK|L)$/.test(prefix) &&
        !Number.isNaN(num)
      ) {
        return { cones, error: null, hasIncompleteTrailing: true };
      }
      return {
        cones,
        error: `Color "${prefix}" no válido. Usa A (Azul), AM (Amarillo), R (Rojo), V (Verde) o B (Blanco).`,
        hasIncompleteTrailing: false,
      };
    }
    if (Number.isNaN(num) || num < 1 || num > 99) {
      return {
        cones,
        error: `Número "${numRaw}" inválido. Usa del 1 al 99.`,
        hasIncompleteTrailing: false,
      };
    }
    if (cones.some((c) => c.color === color && c.number === num)) {
      return {
        cones,
        error: `Cono ${CONE_META[color].label} #${num} duplicado en este horario.`,
        hasIncompleteTrailing: false,
      };
    }
    if (color !== 'yellow' && countRegularCones(cones) >= MAX_CONES_PER_SLOT) {
      return {
        cones,
        error: `Máximo ${MAX_CONES_PER_SLOT} conos normales por horario.`,
        hasIncompleteTrailing: false,
      };
    }

    const item: ParsedConeItem = { color, number: num, meta: CONE_META[color] };
    if (hasSt) item.serviceTablet = true;
    if (hasWash) item.washOnly = true;
    if (hasTakumi) item.takumi = true;
    cones.push(item);
    lastIndex = regex.lastIndex;
  }

  const trailingRaw = normalized.slice(lastIndex).trim();
  const trailingNoSep = trailingRaw.replace(/[\s,;]+/g, '');
  if (trailingNoSep.length > 0) {
    // Allow partial typing of "S", "ST", "T", "TK", "L", "ST TK", "TK A", "TKA", "6", "12", "ST 6", etc.
    const prefixOnly = /^(?:S|ST|T|TK|L)(?:[\s\-:.#]*(?:S|ST|T|TK|L))*[\s\-:.#]*$/.test(trailingRaw);
    let afterPrefixes = trailingRaw.replace(/^(?:(?:ST|TK|L)[\s\-:.#]+)+/, '');
    for (let i = 0; i < 3; i += 1) {
      if (afterPrefixes.startsWith('ST') && afterPrefixes.length > 2) {
        afterPrefixes = afterPrefixes.slice(2);
      } else if (afterPrefixes.startsWith('TK') && afterPrefixes.length > 2) {
        afterPrefixes = afterPrefixes.slice(2);
      } else if (afterPrefixes.startsWith('L') && afterPrefixes.length > 1) {
        afterPrefixes = afterPrefixes.slice(1);
      } else {
        break;
      }
    }
    afterPrefixes = afterPrefixes.replace(/[\s,;:\-.#]+/g, '');
    const possiblePrefix = /^(A|AM|AMA|AMAR|AMARILL|AMARILLO|AZ|AZU|AZUL|R|RO|ROJ|ROJO|V|VE|VER|VERD|VERDE|B|BL|BLA|BLAN|BLANC|BLANCO)$/.test(
      afterPrefixes
    );
    const possibleNumberOnly = /^\d{1,2}$/.test(afterPrefixes);
    if (prefixOnly || (afterPrefixes.length > 0 && (possiblePrefix || possibleNumberOnly))) {
      return { cones, error: null, hasIncompleteTrailing: true };
    }
    return {
      cones,
      error: `Texto no reconocido "${trailingNoSep}". Usa inicial y número en cualquier orden (ej. A3, 3A, 9V, AM6, ST B8, L A3 o TK A5).`,
      hasIncompleteTrailing: false,
    };
  }

  return { cones, error: null, hasIncompleteTrailing: false };
}

export function sanitizeBoardId(raw: string): string {
  return (raw || 'principal').toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'principal';
}

export function sanitizeTime(hhmm: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

export function createSeedAppointments(fecha = todayIsoDate()): Appointment[] {
  const rows: Array<Omit<Appointment, 'id' | 'fecha'>> = [
    {
      t: '08:00',
      cliente: 'Valeria Perez Rojas',
      modelo: 'March Advance T/man',
      anio: '2025',
      placa: 'XUK891E',
      servicio: 'Servicio de 20 mil km',
      asesor: 'Feliciana Aguila Ordaz',
    },
    {
      t: '08:00',
      cliente: 'Ma. Guadalupe Sanchez Morales',
      modelo: 'Magnite 5 Puertas Excl',
      anio: '2025',
      placa: '238520',
      servicio: 'Revision',
      asesor: 'Uriel Michael Vargas Susano',
    },
    {
      t: '08:20',
      cliente: 'Ramon Rodrigo Hernandez Martinez',
      modelo: 'V-drive 4 Puertas T/m',
      anio: '2024',
      placa: 'XXL126D',
      servicio: 'Servicio de 40 mil km transparencia',
      asesor: 'Feliciana Aguila Ordaz',
    },
    {
      t: '08:40',
      cliente: 'Raul Yasir Xelano Castillo',
      modelo: 'Kicks 5 Puertas Play A',
      anio: '2025',
      placa: 'XTV498E',
      servicio: 'Servicio de mtto kicks 2025 40 mil km',
      asesor: 'Orlando Hernández Martinez',
    },
    {
      t: '09:00',
      cliente: 'Olga Martinez Osorno',
      modelo: 'Versa Sense Tm 1.6 Lts',
      anio: '2026',
      placa: '296340',
      servicio: 'Llamada de 3 meses kit inflallantas',
      asesor: 'Orlando Hernández Martinez',
    },
    {
      t: '09:00',
      cliente: 'Silvia Yaneth Benitez Olivares',
      modelo: 'Magnite 5 Puertas Adva',
      anio: '2025',
      placa: 'XTS716E',
      servicio: 'Servicio de mtto.40 mil kms. magnite 2025',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '09:20',
      cliente: 'Maria Leticia Ramos Gomez',
      modelo: 'Versa Sense T/m 1.6 Lt',
      anio: '2024',
      placa: 'XTZ896D',
      servicio: 'Servicio de mtto.60 mil kms. versa 2023',
      asesor: 'Uriel Michael Vargas Susano',
    },
    {
      t: '09:20',
      cliente: 'Salvador Herrerias Herrera',
      modelo: 'X-trail 5 Puertas Plat',
      anio: '2025',
      placa: 'XXJ748D',
      servicio: 'Diagnostico',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '09:40',
      cliente: 'Rodolfo Popoca Perez',
      modelo: 'Sentra Sense T/m 2.0 L',
      anio: '2025',
      placa: '279468',
      servicio: 'Servicio de 30 mil km',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '10:00',
      cliente: 'Fani Espinoza Tletlepantzi',
      modelo: 'Magnite 5 Puertas Adva',
      anio: '2025',
      placa: 'XTS944E',
      servicio: 'Revision',
      asesor: 'Orlando Hernández Martinez',
    },
    {
      t: '10:00',
      cliente: 'Gobierno Del Estado De Tlaxcala',
      modelo: 'Versa',
      anio: '2024',
      placa: 'XWF140D',
      servicio: 'Cambio de balatas',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '10:20',
      cliente: 'Juan Salvador Aguilar Silva',
      modelo: 'Frontier Le 2.5l 4 Cil',
      anio: '2026',
      placa: 'XA8287D',
      servicio: 'Servicio de mantenimiento 20,000 kms frontier',
      asesor: 'Feliciana Aguila Ordaz',
    },
    {
      t: '10:20',
      cliente: 'Gobierno Del Estado De Tlaxcala',
      modelo: 'March Advance T/man',
      anio: '2025',
      placa: 'XUC168E',
      servicio: 'Servicio de 20 mil km',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '10:40',
      cliente: 'Tutti Bocado Proveedora De Alimentos',
      modelo: 'March Sense T/man',
      anio: '2023',
      placa: 'XVT350D',
      servicio: 'Servicio de mtto march 2023 90 mil km',
      asesor: 'Floranyeli Jimenez Hernandez',
    },
    {
      t: '12:00',
      cliente: 'Maximo Luis Rios Davalos',
      modelo: 'X-trail E-power Eléctr',
      anio: '2025',
      placa: '33U521',
      servicio: 'Servicio de mantenimiento 30,000 kms x-trail',
      asesor: 'Orlando Hernández Martinez',
    },
    {
      t: '17:00',
      cliente: 'Alexander Hernandez Nazario',
      modelo: 'Sentra Sense T/m 2.0 L',
      anio: '2025',
      placa: '280982',
      servicio: 'Servicio de mtto sentra 2025 30 mil km',
      asesor: 'Orlando Hernández Martinez',
    },
  ];
  return rows.map((row, idx) => ({ ...row, fecha, id: `seed-${fecha}-${idx + 1}` }));
}

export function createInitialBoardState(boardId: string, fecha = todayIsoDate()): BoardState {
  const nowMs = Date.now();
  return {
    boardId,
    fecha,
    citas: createSeedAppointments(fecha),
    reprog: [],
    entregas: {},
    pub: [1, 1, 1, 1, 1, 1, 0],
    sound: 1,
    entW: 0.24,
    updatedAt: nowMs,
    lastPurgeCutoff: fecha,
    removedCones: {},
    removedCitas: {},
    notifications: [],
    sentReminders: {},
    dismissedNotifications: {},
    specialDeliveriesDates: {},
    customSchedules: {},
    whatsappDirectory: DEFAULT_WHATSAPP_DIRECTORY.map((c) => ({ ...c, updatedAt: nowMs })),
    dailyOrderLog: {},
  };
}

// =============================================================================
// Independent daily order registry (cargadas / trabajadas / pendientes)
// Deleting a cone NEVER reduces the day's loaded order count.
// =============================================================================

export function ensureDailyOrderLog(state: BoardState): Record<string, Record<string, DailyOrderRecord>> {
  if (!state.dailyOrderLog || typeof state.dailyOrderLog !== 'object') {
    state.dailyOrderLog = {};
  }
  return state.dailyOrderLog;
}

export function recordDailyOrderLoaded(
  state: BoardState,
  fecha: string,
  slot: string,
  cone: ConeEntry,
  nowMs = Date.now()
) {
  if (!cone?.id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
  const log = ensureDailyOrderLog(state);
  if (!log[fecha]) log[fecha] = {};
  const existing = log[fecha][cone.id];
  const worked = isConeWorkedOrReleased(cone);
  log[fecha][cone.id] = {
    coneId: cone.id,
    fecha,
    slot,
    ownerId: cone.ownerId || existing?.ownerId || 'projector',
    ownerLabel: cone.ownerLabel || existing?.ownerLabel || getEditorDisplayName(cone.ownerId),
    color: cone.color,
    number: Number(cone.number),
    addedAt:
      typeof cone.addedAt === 'number' && cone.addedAt > 0
        ? cone.addedAt
        : existing?.addedAt || nowMs,
    worked: existing ? Boolean(existing.worked || worked) : worked,
    workedAt: worked ? existing?.workedAt || nowMs : existing?.workedAt,
    updatedAt: nowMs,
  };
}

export function recordDailyOrderUpdated(
  state: BoardState,
  fecha: string,
  slot: string,
  cone: ConeEntry,
  nowMs = Date.now()
) {
  if (!cone?.id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
  const log = ensureDailyOrderLog(state);
  if (!log[fecha]) log[fecha] = {};
  const existing = log[fecha][cone.id];
  const worked = isConeWorkedOrReleased(cone);
  log[fecha][cone.id] = {
    coneId: cone.id,
    fecha,
    slot,
    ownerId: cone.ownerId || existing?.ownerId || 'projector',
    ownerLabel: cone.ownerLabel || existing?.ownerLabel || getEditorDisplayName(cone.ownerId),
    color: cone.color,
    number: Number(cone.number),
    addedAt:
      existing?.addedAt ||
      (typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs),
    worked,
    workedAt: worked ? existing?.workedAt || nowMs : undefined,
    deleted: existing?.deleted,
    deletedAt: existing?.deletedAt,
    updatedAt: nowMs,
  };
}

export function recordDailyOrderWorked(
  state: BoardState,
  fecha: string,
  slot: string,
  cone: ConeEntry,
  worked: boolean,
  nowMs = Date.now()
) {
  if (!cone?.id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
  const log = ensureDailyOrderLog(state);
  if (!log[fecha]) log[fecha] = {};
  const existing = log[fecha][cone.id];
  log[fecha][cone.id] = {
    coneId: cone.id,
    fecha,
    slot,
    ownerId: cone.ownerId || existing?.ownerId || 'projector',
    ownerLabel: cone.ownerLabel || existing?.ownerLabel || getEditorDisplayName(cone.ownerId),
    color: cone.color,
    number: Number(cone.number),
    addedAt:
      existing?.addedAt ||
      (typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs),
    worked,
    workedAt: worked ? existing?.workedAt || nowMs : undefined,
    deleted: existing?.deleted,
    deletedAt: existing?.deletedAt,
    updatedAt: nowMs,
  };
}

export function recordDailyOrderDeleted(
  state: BoardState,
  fecha: string,
  slot: string,
  cone: ConeEntry,
  nowMs = Date.now()
) {
  if (!cone?.id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
  const log = ensureDailyOrderLog(state);
  if (!log[fecha]) log[fecha] = {};
  const existing = log[fecha][cone.id];
  const worked = isConeWorkedOrReleased(cone);
  log[fecha][cone.id] = {
    coneId: cone.id,
    fecha,
    slot,
    ownerId: cone.ownerId || existing?.ownerId || 'projector',
    ownerLabel: cone.ownerLabel || existing?.ownerLabel || getEditorDisplayName(cone.ownerId),
    color: cone.color,
    number: Number(cone.number),
    addedAt:
      existing?.addedAt ||
      (typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs),
    worked: existing ? Boolean(existing.worked || worked) : worked,
    workedAt: worked ? existing?.workedAt || nowMs : existing?.workedAt,
    deleted: true,
    deletedAt: nowMs,
    updatedAt: nowMs,
  };
}

/**
 * Ensures every active cone in state.entregas has an entry in state.dailyOrderLog.
 * Returns true if any entry was added or updated.
 */
export function syncDailyOrderLogFromEntregas(state: BoardState, nowMs = Date.now()): boolean {
  let changed = false;
  const log = ensureDailyOrderLog(state);
  for (const [fecha, dayMap] of Object.entries(state.entregas || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !dayMap || typeof dayMap !== 'object') continue;
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (!cone?.id) continue;
        if (!log[fecha]) log[fecha] = {};
        const existing = log[fecha][cone.id];
        const worked = isConeWorkedOrReleased(cone);
        if (!existing) {
          log[fecha][cone.id] = {
            coneId: cone.id,
            fecha,
            slot,
            ownerId: cone.ownerId || 'projector',
            ownerLabel: cone.ownerLabel || getEditorDisplayName(cone.ownerId),
            color: cone.color,
            number: Number(cone.number),
            addedAt: typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs,
            worked,
            workedAt: worked ? cone.releasedToWashAt || cone.workedInShopAt || cone.releasedAt || nowMs : undefined,
            updatedAt: cone.updatedAt || cone.addedAt || nowMs,
          };
          changed = true;
        } else {
          const coneUpdatedAt = cone.updatedAt || cone.addedAt || 0;
          if (coneUpdatedAt > (existing.updatedAt || 0) || (worked && !existing.worked)) {
            log[fecha][cone.id] = {
              ...existing,
              slot,
              color: cone.color,
              number: Number(cone.number),
              ownerId: cone.ownerId || existing.ownerId,
              ownerLabel: cone.ownerLabel || existing.ownerLabel,
              worked,
              workedAt: worked ? existing.workedAt || cone.releasedToWashAt || cone.workedInShopAt || cone.releasedAt || nowMs : undefined,
              deleted: false,
              deletedAt: undefined,
              updatedAt: Math.max(coneUpdatedAt, existing.updatedAt || 0),
            };
            changed = true;
          }
        }
      }
    }
  }
  return changed;
}

/**
 * Merges a persisted dailyOrderLog backup into target without losing any loaded orders.
 */
export function mergeDailyOrderLogs(
  target: Record<string, Record<string, DailyOrderRecord>>,
  source: Record<string, Record<string, DailyOrderRecord>> | undefined
): boolean {
  if (!source || typeof source !== 'object') return false;
  let changed = false;
  for (const [fecha, dayRecs] of Object.entries(source)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !dayRecs || typeof dayRecs !== 'object') continue;
    if (!target[fecha]) target[fecha] = {};
    for (const [coneId, rec] of Object.entries(dayRecs)) {
      if (!rec || typeof rec !== 'object' || !coneId) continue;
      const existing = target[fecha][coneId];
      if (!existing) {
        target[fecha][coneId] = { ...rec, coneId, fecha };
        changed = true;
      } else {
        const srcTs = rec.updatedAt || rec.deletedAt || rec.workedAt || rec.addedAt || 0;
        const dstTs = existing.updatedAt || existing.deletedAt || existing.workedAt || existing.addedAt || 0;
        if (srcTs > dstTs) {
          target[fecha][coneId] = {
            ...existing,
            ...rec,
            coneId,
            fecha,
            addedAt: Math.min(existing.addedAt || rec.addedAt || Date.now(), rec.addedAt || existing.addedAt || Date.now()),
          };
          changed = true;
        }
      }
    }
  }
  return changed;
}

export interface ActionContext {
  editorNames?: Record<string, string>;
  editorExcelFlags?: Record<string, boolean>;
  editorSpecialFlags?: Record<string, boolean>;
  projectorCanUploadExcel?: boolean;
  controlistaCanManageSchedules?: boolean;
  canPlaceCones?: boolean;
}

export interface ActionResult {
  changed: boolean;
  error?: string;
  notifications?: DeliveryNotification[];
  entregasChanged?: boolean;
}

function makeDeliveryNotification(
  boardId: string,
  fecha: string,
  slot: string,
  cone: ConeEntry,
  editorId: string,
  editorName: string,
  nowMs: number,
  kind: DeliveryNotificationKind = 'added',
  options?: {
    actorName?: string;
    targetEditorId?: string;
    comment?: string;
    dayTag?: string;
    replyToId?: string;
    replyFromRole?: ClientRole;
    replyToRole?: ClientRole;
    replySnippet?: string;
  }
): DeliveryNotification {
  const meta = CONE_META[cone.color];
  const id =
    kind === 'reminder_75m'
      ? `notif-rem75-${cone.id}-${fecha}-${slot}`
      : kind === 'reminder_60m'
      ? `notif-rem60-${cone.id}-${fecha}-${slot}`
      : kind === 'worked_check'
      ? `notif-wrkchk-${cone.id}-${options?.dayTag || nowMs}`
      : kind === 'delayed'
      ? `notif-delay-${cone.id}-${nowMs}`
      : kind === 'worked_in_shop'
      ? `notif-shop-${cone.id}-${nowMs}`
      : kind === 'worked_no_wash'
      ? `notif-nowash-${cone.id}-${nowMs}`
      : kind === 'released_to_wash'
      ? `notif-wash-${cone.id}-${nowMs}`
      : kind === 'delivery_check'
      ? `notif-chk-${cone.id}-${options?.dayTag || nowMs}`
      : kind === 'yellow_status_due'
      ? `notif-am-status-${cone.id}-${options?.dayTag || fecha}`
      : kind === 'yellow_status_comment'
      ? `notif-am-cmt-${cone.id}-${nowMs}`
      : kind === 'released'
      ? `notif-rel-${cone.id}-${nowMs}`
      : kind === 'cone_updated'
      ? `notif-upd-${cone.id}-${nowMs}`
      : kind === 'status_reverted'
      ? `notif-rev-${cone.id}-${nowMs}`
      : kind === 'reply'
      ? `notif-rep-${cone.id}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`
      : `notif-${cone.id}-${nowMs}`;
  const notif: DeliveryNotification = {
    id,
    boardId,
    fecha,
    slot,
    slotLabel: formatSlotLabel(slot),
    color: cone.color,
    colorLabel: meta.label,
    shortCode: meta.shortCode,
    number: Number(cone.number),
    editorId,
    editorName,
    createdAt: nowMs,
    kind,
    coneId: cone.id,
  };
  if (cone.serviceTablet) {
    notif.serviceTablet = true;
  }
  if (cone.washOnly) {
    notif.washOnly = true;
  }
  if (cone.takumi) {
    notif.takumi = true;
  }
  if (options?.actorName) {
    notif.actorName = options.actorName;
  }
  if (options?.targetEditorId) {
    notif.targetEditorId = options.targetEditorId;
  }
  if (options?.comment) {
    notif.comment = options.comment;
  }
  if (options?.replyToId) {
    notif.replyToId = options.replyToId;
  }
  if (options?.replyFromRole) {
    notif.replyFromRole = options.replyFromRole;
  }
  if (options?.replyToRole) {
    notif.replyToRole = options.replyToRole;
  }
  if (options?.replySnippet) {
    notif.replySnippet = options.replySnippet;
  }
  if (cone.color === 'yellow' && cone.customName) {
    notif.customName = cone.customName;
  }
  return notif;
}

/**
 * Returns a deterministic topic key for repeating prompt notifications so each
 * unit + topic keeps only its latest active alert (with updated timestamp)
 * instead of stacking duplicate notifications.
 * Returns null for distinct one-off events (replies, comments, releases, etc.).
 */
export function getRepeatingNotificationTopicKey(
  notif: Pick<DeliveryNotification, 'kind' | 'coneId' | 'fecha' | 'slot' | 'shortCode' | 'number'>
): string | null {
  const coneKey =
    notif.coneId || `${notif.fecha}|${notif.slot}|${notif.shortCode}${notif.number}`;
  switch (notif.kind) {
    case 'worked_check':
      return `notif-wrkchk-${coneKey}`;
    case 'delivery_check':
      return `notif-delchk-${coneKey}`;
    case 'reminder_75m':
    case 'reminder_60m':
      return `notif-rem-${coneKey}`;
    case 'yellow_status_due':
      return `notif-amstat-${coneKey}`;
    default:
      return null;
  }
}

const MAX_CONE_HISTORY_ENTRIES = 200;

function findConeByIdInBoard(state: BoardState, coneId: string): ConeEntry | null {
  if (!coneId || !state.entregas) return null;
  for (const dayMap of Object.values(state.entregas)) {
    if (!dayMap) continue;
    for (const list of Object.values(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (cone?.id === coneId) return cone;
      }
    }
  }
  return null;
}

function appendConeHistoryEntry(
  state: BoardState,
  notif: DeliveryNotification,
  targetCone?: ConeEntry | null
) {
  const cone = targetCone || (notif.coneId ? findConeByIdInBoard(state, notif.coneId) : null);
  if (!cone) return;
  if (!Array.isArray(cone.history)) cone.history = [];
  for (let i = cone.history.length - 1; i >= 0; i--) {
    if (cone.history[i].id === notif.id) return;
  }
  const entry: ConeHistoryEntry = {
    id: notif.id,
    kind: notif.kind || 'added',
    createdAt: typeof notif.createdAt === 'number' ? notif.createdAt : Date.now(),
    ...(notif.actorName ? { actorName: notif.actorName } : {}),
    ...(notif.editorName ? { editorName: notif.editorName } : {}),
    ...(notif.comment ? { comment: notif.comment } : {}),
    ...(notif.replySnippet ? { replySnippet: notif.replySnippet } : {}),
    ...(notif.replyFromRole ? { replyFromRole: notif.replyFromRole } : {}),
    ...(notif.slotLabel ? { slotLabel: notif.slotLabel } : {}),
  };
  cone.history.push(entry);
  if (cone.history.length > MAX_CONE_HISTORY_ENTRIES) {
    cone.history.splice(0, cone.history.length - MAX_CONE_HISTORY_ENTRIES);
  }
}

function pushNotification(
  state: BoardState,
  notif: DeliveryNotification,
  targetCone?: ConeEntry | null
) {
  // Always append to permanent per-cone chronological history BEFORE inbox deduplication or pruning
  appendConeHistoryEntry(state, notif, targetCone);
  if (!Array.isArray(state.notifications)) state.notifications = [];
  for (let i = 0; i < state.notifications.length; i++) {
    if (state.notifications[i].id === notif.id) return;
  }
  const topicKey = getRepeatingNotificationTopicKey(notif);
  if (topicKey) {
    const nextList: DeliveryNotification[] = [];
    for (let i = 0; i < state.notifications.length; i++) {
      const existing = state.notifications[i];
      if (getRepeatingNotificationTopicKey(existing) !== topicKey) {
        nextList.push(existing);
      }
    }
    state.notifications = nextList;
  }
  state.notifications.unshift(notif);
  if (state.notifications.length > MAX_STORED_NOTIFICATIONS) {
    // Never evict notifications linked to active/open yellow (AM) cones
    const activeYellowIds = getActiveYellowConeIds(state);
    const keepYellowCount = state.notifications.reduce(
      (acc, item) => acc + (item.color === 'yellow' && item.coneId && activeYellowIds.has(item.coneId) ? 1 : 0),
      0
    );
    const maxOthers = Math.max(20, MAX_STORED_NOTIFICATIONS - keepYellowCount);
    const pruned: DeliveryNotification[] = [];
    let otherCount = 0;
    for (let i = 0; i < state.notifications.length; i++) {
      const item = state.notifications[i];
      const isActiveYellow = Boolean(item.color === 'yellow' && item.coneId && activeYellowIds.has(item.coneId));
      if (isActiveYellow) {
        pruned.push(item);
      } else if (otherCount < maxOthers) {
        pruned.push(item);
        otherCount++;
      }
    }
    state.notifications = pruned;
  }
}

function removeNotificationsForConeId(state: BoardState, coneId: string) {
  if (!coneId) return;
  if (Array.isArray(state.notifications)) {
    const addedPrefix = `notif-${coneId}-`;
    const rem75Prefix = `notif-rem75-${coneId}-`;
    const rem60Prefix = `notif-rem60-${coneId}-`;
    const delayPrefix = `notif-delay-${coneId}-`;
    const shopPrefix = `notif-shop-${coneId}-`;
    const noWashPrefix = `notif-nowash-${coneId}-`;
    const washPrefix = `notif-wash-${coneId}-`;
    const chkPrefix = `notif-chk-${coneId}-`;
    const wrkChkPrefix = `notif-wrkchk-${coneId}-`;
    const amStatusPrefix = `notif-am-status-${coneId}-`;
    const amCmtPrefix = `notif-am-cmt-${coneId}-`;
    const relPrefix = `notif-rel-${coneId}-`;
    const updPrefix = `notif-upd-${coneId}-`;
    const revPrefix = `notif-rev-${coneId}-`;
    const repPrefix = `notif-rep-${coneId}-`;
    state.notifications = state.notifications.filter(
      (n) =>
        n?.coneId !== coneId &&
        !n?.id?.startsWith(addedPrefix) &&
        !n?.id?.startsWith(rem75Prefix) &&
        !n?.id?.startsWith(rem60Prefix) &&
        !n?.id?.startsWith(chkPrefix) &&
        !n?.id?.startsWith(wrkChkPrefix) &&
        !n?.id?.startsWith(delayPrefix) &&
        !n?.id?.startsWith(shopPrefix) &&
        !n?.id?.startsWith(noWashPrefix) &&
        !n?.id?.startsWith(washPrefix) &&
        !n?.id?.startsWith(amStatusPrefix) &&
        !n?.id?.startsWith(amCmtPrefix) &&
        !n?.id?.startsWith(relPrefix) &&
        !n?.id?.startsWith(updPrefix) &&
        !n?.id?.startsWith(revPrefix) &&
        !n?.id?.startsWith(repPrefix)
    );
  }
  if (state.sentReminders && typeof state.sentReminders === 'object') {
    for (const key of Object.keys(state.sentReminders)) {
      if (key.includes(`|${coneId}|`)) {
        delete state.sentReminders[key];
      }
    }
  }
}

function clearWorkedCheckNotifications(state: BoardState, coneId: string) {
  if (!coneId) return;
  if (Array.isArray(state.notifications)) {
    const wrkPrefix = `notif-wrkchk-${coneId}-`;
    const rem75Prefix = `notif-rem75-${coneId}-`;
    const rem60Prefix = `notif-rem60-${coneId}-`;
    state.notifications = state.notifications.filter(
      (n) =>
        !(
          (n?.kind === 'worked_check' ||
            n?.kind === 'reminder_75m' ||
            n?.kind === 'reminder_60m' ||
            n?.kind === 'yellow_status_due') &&
          (n.coneId === coneId ||
            n.id.startsWith(wrkPrefix) ||
            n.id.startsWith(rem75Prefix) ||
            n.id.startsWith(rem60Prefix) ||
            n.id.startsWith(`notif-am-status-${coneId}-`))
        )
    );
  }
}

function syncNotificationForEditedCone(
  state: BoardState,
  fecha: string,
  targetSlot: string,
  updatedCone: ConeEntry,
  movingSlot: boolean
) {
  if (!Array.isArray(state.notifications)) state.notifications = [];
  const prefix = `notif-${updatedCone.id}-`;
  const rem75Prefix = `notif-rem75-${updatedCone.id}-`;
  const rem60Prefix = `notif-rem60-${updatedCone.id}-`;
  const wrkChkPrefix = `notif-wrkchk-${updatedCone.id}-`;
  const meta = CONE_META[updatedCone.color];
  let matched = false;

  // If moved to a new slot, clear old slot's sent reminders so new slot reminds cleanly
  if (movingSlot) {
    state.notifications = state.notifications.filter(
      (n) =>
        !(
          (n?.kind === 'reminder_75m' ||
            n?.kind === 'reminder_60m' ||
            n?.kind === 'worked_check') &&
          (n.coneId === updatedCone.id ||
            n.id.startsWith(rem75Prefix) ||
            n.id.startsWith(rem60Prefix) ||
            n.id.startsWith(wrkChkPrefix))
        )
    );
    if (state.sentReminders && typeof state.sentReminders === 'object') {
      for (const key of Object.keys(state.sentReminders)) {
        if (key.includes(`|${updatedCone.id}|`)) {
          delete state.sentReminders[key];
        }
      }
    }
  }

  state.notifications = state.notifications.map((n) => {
    const isAddedForCone =
      (n?.kind === undefined || n.kind === 'added') &&
      (n?.coneId === updatedCone.id || n?.id?.startsWith(prefix));
    const isRemForCone =
      (n?.kind === 'reminder_75m' ||
        n?.kind === 'reminder_60m' ||
        n?.kind === 'worked_check') &&
      (n.coneId === updatedCone.id ||
        n.id.startsWith(rem75Prefix) ||
        n.id.startsWith(rem60Prefix) ||
        n.id.startsWith(wrkChkPrefix));
    if (!isAddedForCone && !isRemForCone) return n;
    if (isAddedForCone) matched = true;
    const next: DeliveryNotification = {
      ...n,
      fecha,
      slot: targetSlot,
      slotLabel: formatSlotLabel(targetSlot),
      color: updatedCone.color,
      colorLabel: meta.label,
      shortCode: meta.shortCode,
      number: Number(updatedCone.number),
      coneId: updatedCone.id,
    };
    if (updatedCone.serviceTablet) {
      next.serviceTablet = true;
    } else {
      delete next.serviceTablet;
    }
    if (updatedCone.washOnly) {
      next.washOnly = true;
    } else {
      delete next.washOnly;
    }
    if (updatedCone.takumi) {
      next.takumi = true;
    } else {
      delete next.takumi;
    }
    if (updatedCone.color === 'yellow' && updatedCone.customName) {
      next.customName = updatedCone.customName;
    } else {
      delete next.customName;
    }
    if (isAddedForCone) {
      if (updatedCone.description) {
        next.comment = updatedCone.description;
      } else {
        delete next.comment;
      }
    }
    return next;
  });
  if (!matched) {
    pushNotification(
      state,
      makeDeliveryNotification(
        state.boardId,
        fecha,
        targetSlot,
        updatedCone,
        updatedCone.ownerId || 'projector',
        updatedCone.ownerLabel || getEditorDisplayName(updatedCone.ownerId),
        typeof updatedCone.addedAt === 'number' && updatedCone.addedAt > 0
          ? updatedCone.addedAt
          : Date.now(),
        'added'
      )
    );
  }
}

/**
 * Checks all active delivery cones and emits scheduled notifications:
 * - Future cones registered on an earlier day do NOT start timers or alerts until 08:00 a. m. of their scheduled date.
 * - Controlista pending reminders:
 *   - NEVER sent once a unit is marked worked, released to wash, no-wash, or released.
 *   - First reminder fires at 1 h 15 min delay past the established delivery slot time.
 *   - Subsequent reminders repeat every 1 hour while the unit remains pending and unworked.
 * - APS post-delivery check-ins (delivery_check) remain unchanged (every 30 min after delivery).
 */
export function checkAndEmitDeliveryReminders(
  state: BoardState,
  now = new Date(),
  timeZone = BOARD_TIMEZONE,
  editorNames?: Record<string, string>
): DeliveryNotification[] {
  const nowMs = now.getTime();
  const nowParts = getZonedDateParts(now, timeZone);
  const todayIso = nowParts.isoDate;
  if (!state.sentReminders || typeof state.sentReminders !== 'object') {
    state.sentReminders = {};
  }
  const emitted: DeliveryNotification[] = [];
  let clearedStale = false;

  for (const [fecha, dayMap] of Object.entries(state.entregas || {})) {
    for (const [slot, list] of Object.entries(dayMap || {})) {
      if (!Array.isArray(list) || list.length === 0) continue;
      const deliveryMs = getZonedTimestampMs(fecha, slot, timeZone);

      for (const cone of list) {
        if (!cone?.id) continue;

        // Future scheduled cones remain dormant until 08:00 a. m. of their scheduled date
        if (!isConeActivatedForControlista(cone, fecha, nowMs, timeZone)) {
          continue;
        }

        const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : 0;
        const ownerId = cone.ownerId || 'projector';
        const ownerName = cone.ownerLabel || getEditorDisplayName(ownerId, editorNames);
        const isWorkedOrReleased = isConeWorkedOrReleased(cone);

        // Rule: once Controlista has worked, sent to wash, or released a unit, clear any pending Controlista reminders
        // and NEVER send another reminder for that unit.
        if (isWorkedOrReleased) {
          const beforeLen = Array.isArray(state.notifications) ? state.notifications.length : 0;
          clearWorkedCheckNotifications(state, cone.id);
          const afterLen = Array.isArray(state.notifications) ? state.notifications.length : 0;
          if (afterLen !== beforeLen) {
            clearedStale = true;
          }
        }

        // Daily 2:00 p. m. (14:00) status comment prompt exclusively for active (unworked/unreleased) yellow (AM) cones
        if (!isWorkedOrReleased && isActiveYellowCone(cone) && nowParts.hour >= YELLOW_STATUS_HOUR) {
          const addedParts = addedAt > 0 ? getZonedDateParts(new Date(addedAt), timeZone) : null;
          const addedAfterPromptToday =
            Boolean(addedParts && addedParts.isoDate === todayIso && addedParts.hour >= YELLOW_STATUS_HOUR);
          const hasAfternoonCommentToday = Array.isArray(cone.statusComments)
            ? cone.statusComments.some((c) => {
                if (c.fecha !== todayIso) return false;
                const cp = getZonedDateParts(new Date(c.createdAt), timeZone);
                return cp.hour >= YELLOW_STATUS_HOUR;
              })
            : false;
          const keyAm = `amstat|${cone.id}|${todayIso}`;
          if (!addedAfterPromptToday && !hasAfternoonCommentToday && !state.sentReminders[keyAm]) {
            const notif = makeDeliveryNotification(
              state.boardId,
              fecha,
              slot,
              cone,
              ownerId,
              ownerName,
              nowMs,
              'yellow_status_due',
              { dayTag: todayIso }
            );
            state.sentReminders[keyAm] = nowMs;
            pushNotification(state, notif, cone);
            emitted.push(notif);
          }
        }

        // Controlista pending-unit reminder rule:
        // - Only for unworked / unreleased active cones (checked against live cone state right here)
        // - First notification: 1 h 15 min delay past established delivery time (deliveryMs + 75 min)
        // - Subsequent notifications: every 1 hour while still pending and not worked
        if (deliveryMs && fecha === todayIso && !isActiveYellowCone(cone) && !isWorkedOrReleased) {
          const firstCheckMs = deliveryMs + CONTROLISTA_FIRST_DELAY_REMINDER_MS;
          if (nowMs >= firstCheckMs) {
            const elapsedMs = nowMs - firstCheckMs;
            const step = Math.floor(elapsedMs / CONTROLISTA_REPEAT_REMINDER_MS);
            if (step >= 0 && step <= 24) {
              const triggerMs = firstCheckMs + step * CONTROLISTA_REPEAT_REMINDER_MS;
              const keyWorked = `wrkchk75|${cone.id}|${fecha}|${slot}|${step}`;
              if (!state.sentReminders[keyWorked] && addedAt <= triggerMs) {
                const meta = CONE_META[cone.color] || CONE_META.blue;
                const delayNote = cone.delayed ? ' (con retardo)' : '';
                const notif = makeDeliveryNotification(
                  state.boardId,
                  fecha,
                  slot,
                  cone,
                  ownerId,
                  ownerName,
                  nowMs,
                  'worked_check',
                  {
                    actorName: 'Entregas',
                    dayTag: `${fecha}-${slot}-d75-${step}`,
                    comment: `Unidad ${meta.shortCode}${cone.number}${delayNote} pendiente con retraso respecto a las ${formatSlotLabel(slot)}. Indica si ya pasó a lavado o no lleva lavado.`,
                  }
                );
                state.sentReminders[keyWorked] = nowMs;
                pushNotification(state, notif, cone);
                emitted.push(notif);
              }
            }
          }
        }

        // Automatic 30-minute post-delivery check-in to the APS owner so delivered cones get removed
        // (Unchanged: applies solely to APS owner, never Controlista)
        if (deliveryMs && fecha === todayIso && !isActiveYellowCone(cone)) {
          const checkIntervalMs = 30 * 60 * 1000;
          const elapsedMs = nowMs - deliveryMs;
          const step = Math.floor(elapsedMs / checkIntervalMs);
          if (step >= 1 && step <= 24) {
            const triggerMs = deliveryMs + step * checkIntervalMs;
            const keyCheck = `chk|${cone.id}|${fecha}|${slot}|${step}`;
            if (!state.sentReminders[keyCheck] && addedAt <= triggerMs) {
              const meta = CONE_META[cone.color] || CONE_META.blue;
              const notif = makeDeliveryNotification(
                state.boardId,
                fecha,
                slot,
                cone,
                ownerId,
                ownerName,
                nowMs,
                'delivery_check',
                {
                  actorName: 'Entregas',
                  targetEditorId: ownerId,
                  dayTag: `${fecha}-${slot}-${step}`,
                  comment: `¿Ya se entregó la unidad (${meta.shortCode}${cone.number} · ${formatSlotLabel(slot)})? Si ya se entregó, elimina el cono de la barra de entregas.`,
                }
              );
              state.sentReminders[keyCheck] = nowMs;
              pushNotification(state, notif, cone);
              emitted.push(notif);
            }
          }
        }
      }
    }
  }

  if (emitted.length > 0 || clearedStale) {
    state.updatedAt = nowMs;
  }
  return emitted;
}

export function applyBoardAction(
  state: BoardState,
  action: BoardAction,
  actorLabel: string,
  role: ClientRole,
  actorEditorId?: string | null,
  context: ActionContext = {}
): ActionResult {
  if (role === 'public') {
    return {
      changed: false,
      error: 'La pantalla pública es solo de lectura.',
    };
  }
  if (role === 'gerente') {
    return {
      changed: false,
      error: 'El perfil de Gerente es exclusivamente de lectura y no puede realizar modificaciones.',
    };
  }
  const isControlistaExclusiveAction =
    action.type === 'entrega:setDelayed' ||
    action.type === 'entrega:setDelayedFromSlot' ||
    action.type === 'entrega:markWorkedInShop' ||
    action.type === 'entrega:unmarkWorkedInShop' ||
    action.type === 'entrega:markReleasedToWash' ||
    action.type === 'entrega:unmarkReleasedToWash' ||
    action.type === 'entrega:addConeStatusComment' ||
    action.type === 'entrega:releaseYellowCone';
  const isControlistaAllowed =
    isControlistaExclusiveAction ||
    action.type === 'entrega:setYellowConeName' ||
    action.type === 'notification:deleteForMe' ||
    action.type === 'notification:reply' ||
    action.type === 'schedule:setCustom' ||
    action.type === 'schedule:removeCustom';
  if (role === 'controlista' && !isControlistaAllowed) {
    return {
      changed: false,
      error: 'El enlace de Sabrina (Controlista) solo permite gestionar retardos, nombres/comentarios/liberación de órdenes, lavado, trabajada en taller, horarios especiales y ver notificaciones.',
    };
  }
  if (isControlistaExclusiveAction && role !== 'controlista') {
    return {
      changed: false,
      error: 'Esta función es exclusiva de Sabrina (Controlista).',
    };
  }

  const effectiveOwnerId =
    actorEditorId ||
    (role === 'admin' ? 'admin' : role === 'projector' ? 'projector' : 'editor-general');
  const ownerBadge = getEditorDisplayName(effectiveOwnerId, context.editorNames);
  const excelAllowed = canRoleUploadExcel(
    role,
    effectiveOwnerId,
    context.editorExcelFlags,
    context.projectorCanUploadExcel
  );

  switch (action.type) {
    case 'board:setDate': {
      if (role !== 'admin') {
        return {
          changed: false,
          error:
            'Actualiza la página: la fecha del calendario es individual por usuario y no cambia el tablero de los demás.',
        };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha)) {
        return { changed: false, error: 'Fecha inválida.' };
      }
      if (state.fecha === action.fecha) return { changed: false };
      state.fecha = action.fecha;
      state.updatedAt = Date.now();
      return { changed: true };
    }

    case 'board:setPub': {
      if (role !== 'admin' && role !== 'projector') {
        return {
          changed: false,
          error: 'Solo el Administrador o la PC principal pueden configurar las columnas de pantalla pública.',
        };
      }
      if (!Array.isArray(action.pub) || (action.pub.length !== 6 && action.pub.length !== 7)) {
        return { changed: false, error: 'Configuración de columnas inválida.' };
      }
      state.pub = normalizePubColumns(action.pub);
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
      return { changed: true };
    }

    case 'board:setSound': {
      if (role !== 'admin' && role !== 'projector') {
        return {
          changed: false,
          error: 'Solo el Administrador o la PC principal pueden controlar el sonido de proyección.',
        };
      }
      state.sound = action.sound ? 1 : 0;
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
      return { changed: true };
    }

    case 'board:setEntW': {
      if (typeof action.entW !== 'number' || action.entW < 0.15 || action.entW > 0.75) {
        return { changed: false };
      }
      state.entW = Math.round(action.entW * 1000) / 1000;
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
      return { changed: true };
    }

    case 'citas:import': {
      if (!excelAllowed) {
        return {
          changed: false,
          error:
            'No tienes permiso para subir archivos Excel. Solo Feliciana, Beatriz y el Administrador están autorizados.',
        };
      }
      if (!state.removedCitas || typeof state.removedCitas !== 'object') {
        state.removedCitas = {};
      }
      const incoming = Array.isArray(action.citas) ? action.citas : [];
      const byKey = new Map<string, Appointment>();
      const byOriginal = new Map<string, Appointment>();
      for (const existing of state.citas) {
        byKey.set(appointmentKey(existing), existing);
        if (existing.originalKey) byOriginal.set(existing.originalKey, existing);
      }

      const fields: Array<
        keyof Pick<
          Appointment,
          | 't'
          | 'cliente'
          | 'modelo'
          | 'anio'
          | 'color'
          | 'placa'
          | 'referencia'
          | 'servicio'
          | 'asesor'
          | 'tel'
        >
      > = ['t', 'cliente', 'modelo', 'anio', 'color', 'placa', 'referencia', 'servicio', 'asesor', 'tel'];
      const nowMs = Date.now();
      let changed = false;

      for (const item of incoming) {
        if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(item.fecha) || !sanitizeTime(item.t)) continue;
        const key = appointmentKey(item);
        delete state.removedCitas[key];
        if (item.id) delete state.removedCitas[`id:${item.id}`];
        const existing = byKey.get(key) || byOriginal.get(key);
        if (existing) {
          const isRescheduledMatch = existing.originalKey === key && appointmentKey(existing) !== key;
          let rowChanged = false;
          for (const f of fields) {
            if (isRescheduledMatch && f === 't') continue;
            const rawVal = (item[f] || '').toString().replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').trim();
            const nextVal =
              f === 'modelo'
                ? formatVehicleModel(rawVal)
                : f === 'referencia'
                ? /^\d+\.0+$/.test(rawVal)
                  ? rawVal.replace(/\.0+$/, '')
                  : rawVal.toUpperCase()
                : rawVal;
            if (nextVal && nextVal !== (existing[f] || '')) {
              existing[f] = nextVal;
              rowChanged = true;
            }
          }
          if (rowChanged) {
            existing.updatedAt = nowMs;
            changed = true;
          }
          if (existing.id) delete state.removedCitas[`id:${existing.id}`];
        } else {
          const newAppt: Appointment = {
            id: item.id || `imp-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
            fecha: item.fecha,
            t: sanitizeTime(item.t)!,
            cliente: (item.cliente || '').toString().trim(),
            modelo: formatVehicleModel((item.modelo || '').toString().trim()),
            anio: (item.anio || '').toString().trim(),
            color: (item.color || '').toString().trim() || undefined,
            placa: (item.placa || '').toString().trim().toUpperCase(),
            referencia: (item.referencia || '').toString().trim().toUpperCase() || undefined,
            servicio: (item.servicio || '').toString().trim(),
            asesor: (item.asesor || '').toString().trim(),
            tel: (item.tel || '').toString().trim() || undefined,
            createdBy: effectiveOwnerId,
            createdByLabel: ownerBadge,
            addedAt: nowMs,
            updatedAt: nowMs,
          };
          state.citas.push(newAppt);
          byKey.set(key, newAppt);
          changed = true;
        }
      }

      // IMPORTANT: state.entregas is NEVER modified or reset during Excel import!
      if (changed) state.updatedAt = nowMs;
      return { changed, entregasChanged: false };
    }

    case 'citas:restoreCitas': {
      // Additive-only recovery of non-expired, non-tombstoned appointments (e.g. after server restart)
      const incoming = Array.isArray(action.citas) ? action.citas : [];
      if (incoming.length === 0) return { changed: false };
      const nowMs = Date.now();
      const cutoffDate = getAutoPurgeCutoffDate(new Date(nowMs), BOARD_TIMEZONE);
      const tombstones = state.removedCitas || {};
      const byKey = new Set(state.citas.map((c) => appointmentKey(c)));
      const byId = new Set(state.citas.map((c) => c.id));
      let changed = false;

      for (const item of incoming) {
        if (!item || !/^\d{4}-\d{2}-\d{2}$/.test(item.fecha) || !sanitizeTime(item.t)) continue;
        if (item.fecha < cutoffDate) continue;
        const key = appointmentKey(item);
        const itemTs =
          typeof item.updatedAt === 'number' && item.updatedAt > 0
            ? item.updatedAt
            : typeof item.addedAt === 'number' && item.addedAt > 0
            ? item.addedAt
            : 0;
        const delByKey = tombstones[key];
        if (typeof delByKey === 'number' && delByKey >= itemTs) continue;
        if (item.id) {
          const delById = tombstones[`id:${item.id}`];
          if (typeof delById === 'number' && delById >= itemTs) continue;
        }
        if (byKey.has(key) || (item.id && byId.has(item.id))) continue;

        const restored: Appointment = {
          id: item.id || `imp-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          fecha: item.fecha,
          t: sanitizeTime(item.t)!,
          cliente: (item.cliente || '').toString().trim(),
          modelo: formatVehicleModel((item.modelo || '').toString().trim()),
          anio: (item.anio || '').toString().trim(),
          color: (item.color || '').toString().trim() || undefined,
          placa: (item.placa || '').toString().trim().toUpperCase(),
          referencia: (item.referencia || '').toString().trim().toUpperCase() || undefined,
          servicio: (item.servicio || '').toString().trim(),
          asesor: (item.asesor || '').toString().trim(),
          tel: (item.tel || '').toString().trim() || undefined,
          originalKey: item.originalKey,
          reprogramada: item.reprogramada,
          createdBy: item.createdBy || effectiveOwnerId,
          createdByLabel: item.createdByLabel || ownerBadge,
          addedAt: typeof item.addedAt === 'number' && item.addedAt > 0 ? item.addedAt : nowMs,
          updatedAt: itemTs > 0 ? itemTs : nowMs,
        };
        state.citas.push(restored);
        byKey.add(key);
        byId.add(restored.id);
        changed = true;
      }

      if (changed) state.updatedAt = nowMs;
      return { changed, entregasChanged: false };
    }

    case 'citas:restoreSnapshot': {
      if (!excelAllowed) {
        return {
          changed: false,
          error: 'No tienes permiso para deshacer una importación de Excel.',
        };
      }
      if (!Array.isArray(action.citas)) return { changed: false };
      if (!state.removedCitas || typeof state.removedCitas !== 'object') {
        state.removedCitas = {};
      }
      const nowMs = Date.now();
      const restoredIds = new Set(action.citas.map((c) => c.id));
      const restoredKeys = new Set(action.citas.map((c) => appointmentKey(c)));
      for (const prev of state.citas) {
        if (!restoredIds.has(prev.id) && !restoredKeys.has(appointmentKey(prev))) {
          state.removedCitas[appointmentKey(prev)] = nowMs;
          if (prev.id) state.removedCitas[`id:${prev.id}`] = nowMs;
        }
      }
      for (const item of action.citas) {
        delete state.removedCitas[appointmentKey(item)];
        if (item.id) delete state.removedCitas[`id:${item.id}`];
      }
      state.citas = action.citas.map((c) => ({ ...c }));
      state.updatedAt = nowMs;
      // IMPORTANT: state.entregas is strictly untouched!
      return { changed: true, entregasChanged: false };
    }

    case 'cita:add': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede añadir citas manualmente.',
        };
      }
      const c = action.cita;
      if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(c.fecha)) {
        return { changed: false, error: 'Fecha de cita inválida.' };
      }
      const validTime = sanitizeTime(c.t);
      if (!validTime) {
        return { changed: false, error: 'Hora de cita inválida (usa HH:MM).' };
      }
      if (!c.cliente?.trim()) {
        return { changed: false, error: 'El nombre del cliente es obligatorio.' };
      }
      if (state.citas.some((item) => item.id === c.id)) {
        return { changed: false };
      }
      const nowMs = Date.now();
      const newCita: Appointment = {
        id: c.id || `c-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
        fecha: c.fecha,
        t: validTime,
        cliente: c.cliente.trim(),
        modelo: formatVehicleModel((c.modelo || '').trim()),
        anio: (c.anio || '').trim(),
        color: (c.color || '').trim() || undefined,
        placa: (c.placa || '').trim().toUpperCase(),
        referencia: (c.referencia || '').toString().replace(/[\u200b-\u200d\ufeff\u00ad]/g, '').trim().toUpperCase() || undefined,
        servicio: (c.servicio || '').trim(),
        asesor: (c.asesor || '').trim(),
        tel: c.tel?.trim() || undefined,
        createdBy: effectiveOwnerId,
        createdByLabel: ownerBadge,
        addedAt: nowMs,
        updatedAt: nowMs,
      };
      if (!state.removedCitas || typeof state.removedCitas !== 'object') {
        state.removedCitas = {};
      }
      delete state.removedCitas[appointmentKey(newCita)];
      delete state.removedCitas[`id:${newCita.id}`];
      state.citas.push(newCita);
      state.updatedAt = nowMs;
      return { changed: true };
    }

    case 'cita:deleteDay': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede borrar citas del día.',
        };
      }
      const before = state.citas.length;
      const toRemove = state.citas.filter((c) => c.fecha === action.fecha);
      if (toRemove.length === 0) return { changed: false };
      const nowMs = Date.now();
      if (!state.removedCitas || typeof state.removedCitas !== 'object') {
        state.removedCitas = {};
      }
      for (const c of toRemove) {
        state.removedCitas[appointmentKey(c)] = nowMs;
        if (c.id) state.removedCitas[`id:${c.id}`] = nowMs;
      }
      state.citas = state.citas.filter((c) => c.fecha !== action.fecha);
      if (state.citas.length === before) return { changed: false };
      state.updatedAt = nowMs;
      // IMPORTANT: Deleting appointments NEVER deletes delivery cones!
      return { changed: true, entregasChanged: false };
    }

    case 'cita:reschedule': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede modificar o reprogramar citas.',
        };
      }
      const cita = state.citas.find((c) => c.id === action.citaId);
      if (!cita) {
        return { changed: false, error: 'La cita seleccionada ya no existe.' };
      }
      const validTime = sanitizeTime(action.targetTime);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.targetFecha) || !validTime) {
        return { changed: false, error: 'Fecha u hora destino inválida.' };
      }

      const normPlate = normalizePlate(cita.placa);
      if (normPlate) {
        const conflict = state.citas.find(
          (other) =>
            other.id !== cita.id &&
            other.fecha === action.targetFecha &&
            normalizePlate(other.placa) === normPlate
        );
        if (conflict) {
          return {
            changed: false,
            error: `Ya existe una cita para la placa ${cita.placa} el ${action.targetFecha} (${conflict.t}).`,
          };
        }
      }

      const prevFecha = cita.fecha;
      const prevHora = cita.t;
      if (!cita.originalKey) {
        cita.originalKey = appointmentKey(cita);
      }
      cita.fecha = action.targetFecha;
      cita.t = validTime;
      cita.reprogramada = true;

      state.reprog.unshift({
        id: `rep-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        citaId: cita.id,
        cliente: cita.cliente,
        vehiculo: [cita.modelo, cita.anio].filter(Boolean).join(' '),
        placa: cita.placa,
        asesor: cita.asesor,
        fechaAnterior: prevFecha,
        horaAnterior: prevHora,
        fechaNueva: action.targetFecha,
        horaNueva: validTime,
        reprogramadaEn: Date.now(),
        por: actorLabel,
        createdBy: getAppointmentOwnerId(cita),
      });
      state.updatedAt = Date.now();
      return { changed: true };
    }

    case 'reprog:revert': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede revertir reprogramaciones.',
        };
      }
      const recIdx = state.reprog.findIndex((r) => r.id === action.reprogId);
      if (recIdx === -1) return { changed: false };
      const rec = state.reprog[recIdx];
      const cita = state.citas.find((c) => c.id === rec.citaId);
      if (cita) {
        cita.fecha = rec.fechaAnterior;
        cita.t = rec.horaAnterior;
        cita.reprogramada = false;
      }
      state.reprog.splice(recIdx, 1);
      state.updatedAt = Date.now();
      return { changed: true };
    }

    case 'reprog:clearRecords': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede limpiar el historial de reprogramaciones.',
        };
      }
      if (state.reprog.length === 0) return { changed: false };
      state.reprog = [];
      state.updatedAt = Date.now();
      return { changed: true };
    }

    case 'reprog:deleteAppointments': {
      if (!canRoleManageAppointments(role)) {
        return {
          changed: false,
          error: 'Solo el Administrador puede eliminar citas.',
        };
      }
      const targetIds = Array.isArray(action.ids) ? action.ids : [];
      const idSet = new Set(targetIds);
      const removed = state.citas.filter((c) => idSet.has(c.id));
      if (removed.length === 0) return { changed: false };
      const nowMs = Date.now();
      if (!state.removedCitas || typeof state.removedCitas !== 'object') {
        state.removedCitas = {};
      }
      for (const c of removed) {
        state.removedCitas[appointmentKey(c)] = nowMs;
        if (c.id) state.removedCitas[`id:${c.id}`] = nowMs;
      }
      state.citas = state.citas.filter((c) => !idSet.has(c.id));
      state.reprog = state.reprog.filter((r) => !idSet.has(r.citaId));
      state.updatedAt = nowMs;
      return { changed: true };
    }

    case 'entrega:addCones': {
      if (context.canPlaceCones === false && role !== 'admin') {
        return {
          changed: false,
          error: 'Tu cuenta no tiene permiso para colocar conos.',
        };
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario de entrega inválido.' };
      }
      if (!isSlotOpenForCones(action.fecha, action.slot, state)) {
        return {
          changed: false,
          error: `El horario ${formatSlotLabel(action.slot)} está fuera del horario habilitado para esta fecha.`,
        };
      }
      const incoming = Array.isArray(action.cones) ? action.cones : [];
      if (incoming.length === 0) return { changed: false };

      if (!state.entregas[action.fecha]) state.entregas[action.fecha] = {};
      if (!state.removedCones || typeof state.removedCones !== 'object') state.removedCones = {};

      const dayMap = state.entregas[action.fecha];
      const existingSlotList = Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : [];
      const incomingRegular = countRegularCones(incoming);
      if (incomingRegular > 0 && countRegularCones(existingSlotList) + incomingRegular > MAX_CONES_PER_SLOT) {
        return {
          changed: false,
          error: `Máximo ${MAX_CONES_PER_SLOT} conos normales por horario (los AM fijos no ocupan lugar).`,
        };
      }

      const allDayCones = Object.entries(dayMap).flatMap(([s, list]) =>
        (Array.isArray(list) ? list : []).map((c) => ({ slot: s, cone: c }))
      );

      const nowMs = Date.now();
      const notifications: DeliveryNotification[] = [];
      const toAdd: ConeEntry[] = [];
      const seenBatch = new Set<string>();

      for (const cone of incoming) {
        if (!cone || !CONE_META[cone.color]) {
          return { changed: false, error: 'Color de cono no válido.' };
        }
        const num = Number(cone.number);
        if (Number.isNaN(num) || num < 1 || num > 99) {
          return { changed: false, error: 'Número de cono inválido (1–99).' };
        }
        const pairKey = `${cone.color}:${num}`;
        if (seenBatch.has(pairKey)) {
          return {
            changed: false,
            error: `Cono ${CONE_META[cone.color].label} #${num} duplicado en esta acción.`,
          };
        }
        const duplicateInDay = allDayCones.find(
          (item) => item.cone.color === cone.color && Number(item.cone.number) === num
        );
        if (duplicateInDay) {
          return {
            changed: false,
            error:
              duplicateInDay.slot === action.slot
                ? `El cono ${CONE_META[cone.color].shortCode}${num} ya está en este horario.`
                : `El cono ${CONE_META[cone.color].label} #${num} ya está asignado en las ${formatSlotLabel(duplicateInDay.slot)}.`,
          };
        }
        seenBatch.add(pairKey);

        delete state.removedCones[makeConeKey(action.fecha, action.slot, cone.color, num)];

        const cleanCustomName =
          cone.color === 'yellow' ? sanitizeYellowConeName(cone.customName) : '';
        const cleanDescription = sanitizeConeDescription(cone.description);
        const entry: ConeEntry = {
          id: `cone-${action.fecha}-${action.slot}-${cone.color}-${num}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          color: cone.color,
          number: num,
          addedBy: actorLabel,
          ownerId: effectiveOwnerId,
          ownerLabel: ownerBadge,
          addedAt: nowMs,
          ...(cone.serviceTablet ? { serviceTablet: true } : {}),
          ...(cone.washOnly ? { washOnly: true } : {}),
          ...(cone.takumi ? { takumi: true } : {}),
          ...(cleanCustomName ? { customName: cleanCustomName } : {}),
          ...(cleanDescription ? { description: cleanDescription } : {}),
        };
        toAdd.push(entry);

        const notif = makeDeliveryNotification(
          state.boardId,
          action.fecha,
          action.slot,
          entry,
          effectiveOwnerId,
          ownerBadge,
          nowMs,
          'added',
          cleanDescription ? { comment: cleanDescription } : undefined
        );
        notifications.push(notif);
        pushNotification(state, notif, entry);
      }

      for (const addedEntry of toAdd) {
        recordDailyOrderLoaded(state, action.fecha, action.slot, addedEntry, nowMs);
      }
      dayMap[action.slot] = [...existingSlotList, ...toAdd];
      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true, notifications };
    }

    case 'entrega:editCone': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.sourceSlot) || !sanitizeTime(action.targetSlot)) {
        return { changed: false, error: 'Horario de entrega inválido.' };
      }
      if (
        action.targetSlot !== action.sourceSlot &&
        !isSlotOpenForCones(action.fecha, action.targetSlot, state)
      ) {
        return {
          changed: false,
          error: `El horario destino ${formatSlotLabel(action.targetSlot)} está fuera del horario habilitado para esta fecha.`,
        };
      }
      if (!CONE_META[action.color]) {
        return { changed: false, error: 'Color de cono no válido.' };
      }
      const nextNum = Number(action.number);
      if (Number.isNaN(nextNum) || nextNum < 1 || nextNum > 99) {
        return { changed: false, error: 'Número de cono inválido (1–99).' };
      }

      const dayMap = state.entregas[action.fecha];
      if (!dayMap || !Array.isArray(dayMap[action.sourceSlot])) {
        return { changed: false, error: 'El cono seleccionado ya no existe.' };
      }

      const sourceList = dayMap[action.sourceSlot];
      const idx = sourceList.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'El cono seleccionado ya no existe.' };
      }
      const targetCone = sourceList[idx];

      if (!canEditCone(targetCone, effectiveOwnerId, role)) {
        const owner = targetCone.ownerLabel || getEditorDisplayName(targetCone.ownerId, context.editorNames);
        return {
          changed: false,
          error: `No puedes editar el cono ${CONE_META[targetCone.color].shortCode}${targetCone.number} porque pertenece a ${owner}.`,
        };
      }

      // Check for duplicate color+number across all other cones that day
      for (const [slotKey, list] of Object.entries(dayMap)) {
        if (!Array.isArray(list)) continue;
        const dup = list.find(
          (other) =>
            other.id !== targetCone.id &&
            other.color === action.color &&
            Number(other.number) === nextNum
        );
        if (dup) {
          return {
            changed: false,
            error: `El cono ${CONE_META[action.color].label} #${nextNum} ya está asignado en las ${formatSlotLabel(slotKey)}.`,
          };
        }
      }

      const movingSlot = action.sourceSlot !== action.targetSlot;
      const changingYellowToRegular = targetCone.color === 'yellow' && action.color !== 'yellow';
      if (action.color !== 'yellow' && (movingSlot || changingYellowToRegular)) {
        const destList = Array.isArray(dayMap[action.targetSlot]) ? dayMap[action.targetSlot] : [];
        const otherDestRegular = destList.filter(
          (c) => c.id !== targetCone.id && c.color !== 'yellow'
        ).length;
        if (otherDestRegular >= MAX_CONES_PER_SLOT) {
          return {
            changed: false,
            error: `El horario ${formatSlotLabel(action.targetSlot)} ya tiene el máximo de ${MAX_CONES_PER_SLOT} conos normales.`,
          };
        }
      }

      const nextServiceTablet =
        typeof action.serviceTablet === 'boolean' ? action.serviceTablet : Boolean(targetCone.serviceTablet);
      const nextWashOnly =
        typeof action.washOnly === 'boolean' ? action.washOnly : Boolean(targetCone.washOnly);
      const nextTakumi =
        typeof action.takumi === 'boolean' ? action.takumi : Boolean(targetCone.takumi);
      const nextCustomName =
        action.color === 'yellow'
          ? typeof action.customName === 'string'
            ? sanitizeYellowConeName(action.customName)
            : sanitizeYellowConeName(targetCone.customName)
          : '';
      const prevCustomName = sanitizeYellowConeName(targetCone.customName);
      const nextDescription =
        typeof action.description === 'string'
          ? sanitizeConeDescription(action.description)
          : sanitizeConeDescription(targetCone.description);
      const prevDescription = sanitizeConeDescription(targetCone.description);
      const nowMs = Date.now();
      const unchanged =
        !movingSlot &&
        targetCone.color === action.color &&
        Number(targetCone.number) === nextNum &&
        Boolean(targetCone.serviceTablet) === nextServiceTablet &&
        Boolean(targetCone.washOnly) === nextWashOnly &&
        Boolean(targetCone.takumi) === nextTakumi &&
        prevCustomName === nextCustomName &&
        prevDescription === nextDescription;
      if (unchanged) return { changed: false };

      if (!state.removedCones || typeof state.removedCones !== 'object') state.removedCones = {};
      // Record old key tombstone so backup ledger doesn't resurrect the pre-edit position/label
      state.removedCones[
        makeConeKey(action.fecha, action.sourceSlot, targetCone.color, Number(targetCone.number))
      ] = nowMs;
      delete state.removedCones[makeConeKey(action.fecha, action.targetSlot, action.color, nextNum)];

      // Preserve original ownership, addedAt, delay, and shop status so editing never loses them!
      const updatedCone: ConeEntry = {
        ...targetCone,
        color: action.color,
        number: nextNum,
        updatedAt: nowMs,
        updatedBy: ownerBadge,
      };
      if (nextServiceTablet) {
        updatedCone.serviceTablet = true;
      } else {
        delete updatedCone.serviceTablet;
      }
      if (nextWashOnly) {
        updatedCone.washOnly = true;
      } else {
        delete updatedCone.washOnly;
      }
      if (nextTakumi) {
        updatedCone.takumi = true;
      } else {
        delete updatedCone.takumi;
      }
      if (nextCustomName) {
        updatedCone.customName = nextCustomName;
      } else {
        delete updatedCone.customName;
      }
      if (nextDescription) {
        updatedCone.description = nextDescription;
      } else {
        delete updatedCone.description;
      }

      if (movingSlot) {
        const nextSource = sourceList.filter((c) => c.id !== targetCone.id);
        if (nextSource.length === 0) delete dayMap[action.sourceSlot];
        else dayMap[action.sourceSlot] = nextSource;

        const destList = Array.isArray(dayMap[action.targetSlot]) ? dayMap[action.targetSlot] : [];
        dayMap[action.targetSlot] = [...destList, updatedCone];
      } else {
        dayMap[action.sourceSlot] = sourceList.map((c) => (c.id === targetCone.id ? updatedCone : c));
      }
      recordDailyOrderUpdated(state, action.fecha, action.targetSlot, updatedCone, nowMs);

      // Keep Controlista & APS notifications strictly aligned with edited cone hour/color/number/name
      syncNotificationForEditedCone(state, action.fecha, action.targetSlot, updatedCone, movingSlot);
      if (prevCustomName !== nextCustomName && Array.isArray(state.notifications)) {
        state.notifications = state.notifications.map((n) => {
          if (n.coneId !== updatedCone.id) return n;
          const nextNotif = { ...n };
          if (nextCustomName) nextNotif.customName = nextCustomName;
          else delete nextNotif.customName;
          return nextNotif;
        });
      }

      // Build concise summary of what changed and notify Controlista/Admin in real time
      const changeParts: string[] = [];
      if (movingSlot) {
        changeParts.push(`Hora: ${formatSlotLabel(action.sourceSlot)} → ${formatSlotLabel(action.targetSlot)}`);
      }
      if (targetCone.color !== action.color || Number(targetCone.number) !== nextNum) {
        const prevCode = `${CONE_META[targetCone.color].shortCode}${targetCone.number}`;
        const nextCode = `${CONE_META[action.color].shortCode}${nextNum}`;
        changeParts.push(`Cono: ${prevCode} → ${nextCode}`);
      }
      if (Boolean(targetCone.serviceTablet) !== nextServiceTablet) {
        changeParts.push(nextServiceTablet ? 'Lleva Service Tablet (ST)' : 'Ya no lleva Service Tablet');
      }
      if (Boolean(targetCone.washOnly) !== nextWashOnly) {
        changeParts.push(nextWashOnly ? 'Marcada como Solo lavado' : 'Ya no es Solo lavado');
      }
      if (Boolean(targetCone.takumi) !== nextTakumi) {
        changeParts.push(nextTakumi ? 'Lleva Takumi (TK)' : 'Ya no lleva Takumi');
      }
      if (prevDescription !== nextDescription) {
        changeParts.push(nextDescription ? `Nota: ${nextDescription}` : 'Se quitó la nota');
      }

      const editNotifications: DeliveryNotification[] = [];
      if (changeParts.length > 0) {
        const ownerId = updatedCone.ownerId || effectiveOwnerId;
        const ownerName = updatedCone.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
        const updNotif = makeDeliveryNotification(
          state.boardId,
          action.fecha,
          action.targetSlot,
          updatedCone,
          ownerId,
          ownerName,
          nowMs,
          'cone_updated',
          {
            actorName: ownerBadge,
            targetEditorId: ownerId,
            comment: changeParts.join(' · '),
          }
        );
        pushNotification(state, updNotif);
        editNotifications.push(updNotif);
      }

      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true, notifications: editNotifications };
    }

    case 'entrega:deleteCone': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'El cono seleccionado ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'El cono seleccionado ya no existe.' };
      }
      const cone = list[idx];
      const nowMs = Date.now();
      const check = canDeleteCone(cone, effectiveOwnerId, role, nowMs, Boolean(action.adminOverrideLock));
      if (!check.allowed) {
        const meta = CONE_META[cone.color];
        const owner = cone.ownerLabel || getEditorDisplayName(cone.ownerId, context.editorNames);
        if (check.locked && role !== 'admin') {
          return { changed: false, error: check.reason };
        }
        return {
          changed: false,
          error:
            check.reason ||
            `No puedes borrar el cono ${meta.shortCode}${cone.number} porque pertenece a ${owner}.`,
        };
      }

      if (!state.removedCones || typeof state.removedCones !== 'object') state.removedCones = {};
      state.removedCones[makeConeKey(action.fecha, action.slot, cone.color, Number(cone.number))] = nowMs;
      state.removedCones[`id:${cone.id}`] = nowMs;
      // Preserve this order in the independent daily order ledger (Cargadas NEVER decreases on delete)
      recordDailyOrderDeleted(state, action.fecha, action.slot, cone, nowMs);

      const nextList = list.filter((c) => c.id !== cone.id);
      if (nextList.length === 0) {
        delete dayMap[action.slot];
      } else {
        dayMap[action.slot] = nextList;
      }
      removeNotificationsForConeId(state, cone.id);
      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true };
    }

    case 'entrega:setSlot': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario de entrega inválido.' };
      }
      const incoming = Array.isArray(action.cones) ? action.cones : [];
      if (countRegularCones(incoming) > MAX_CONES_PER_SLOT) {
        return {
          changed: false,
          error: `Máximo ${MAX_CONES_PER_SLOT} conos normales por horario (los AM fijos no ocupan lugar).`,
        };
      }

      const nowMs = Date.now();
      const dayMap = state.entregas[action.fecha] || {};
      const existingSlotList = Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : [];
      const existingByKey = new Map<string, ConeEntry>();
      for (const existing of existingSlotList) {
        existingByKey.set(`${existing.color}:${Number(existing.number)}`, existing);
      }

      const otherCones = Object.entries(dayMap)
        .filter(([slot]) => slot !== action.slot)
        .flatMap(([, list]) => (Array.isArray(list) ? list : []));

      if (!state.removedCones || typeof state.removedCones !== 'object') {
        state.removedCones = {};
      }

      const seenLocal = new Set<string>();
      const cleaned: ConeEntry[] = [];
      const notifications: DeliveryNotification[] = [];

      for (const cone of incoming) {
        if (!cone || !CONE_META[cone.color]) {
          return { changed: false, error: 'Color de cono no válido.' };
        }
        const num = Number(cone.number);
        if (Number.isNaN(num) || num < 1 || num > 99) {
          return { changed: false, error: 'Número de cono inválido (1–99).' };
        }
        const key = `${cone.color}:${num}`;
        if (seenLocal.has(key)) {
          return {
            changed: false,
            error: `Cono ${CONE_META[cone.color].label} #${num} duplicado en el mismo horario.`,
          };
        }
        if (otherCones.some((other) => other.color === cone.color && Number(other.number) === num)) {
          return {
            changed: false,
            error: `El cono ${CONE_META[cone.color].label} #${num} ya está asignado en otro horario.`,
          };
        }
        seenLocal.add(key);

        const prevCone = existingByKey.get(key);
        if (prevCone) {
          cleaned.push({
            ...prevCone,
            addedAt: typeof prevCone.addedAt === 'number' ? prevCone.addedAt : nowMs,
          });
        } else {
          if (context.canPlaceCones === false && role !== 'admin') {
            return { changed: false, error: 'Tu cuenta no tiene permiso para colocar conos.' };
          }
          delete state.removedCones[makeConeKey(action.fecha, action.slot, cone.color, num)];
          const newEntry: ConeEntry = {
            id: `cone-${action.fecha}-${action.slot}-${cone.color}-${num}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
            color: cone.color,
            number: num,
            addedBy: actorLabel,
            ownerId: effectiveOwnerId,
            ownerLabel: ownerBadge,
            addedAt: nowMs,
            ...(cone.serviceTablet ? { serviceTablet: true } : {}),
            ...(cone.washOnly ? { washOnly: true } : {}),
            ...(cone.takumi ? { takumi: true } : {}),
          };
          cleaned.push(newEntry);
          const notif = makeDeliveryNotification(
            state.boardId,
            action.fecha,
            action.slot,
            newEntry,
            effectiveOwnerId,
            ownerBadge,
            nowMs
          );
          notifications.push(notif);
          pushNotification(state, notif, newEntry);
          recordDailyOrderLoaded(state, action.fecha, action.slot, newEntry, nowMs);
        }
      }

      // Check ownership + 24h lock for any removed cones
      for (const existing of existingSlotList) {
        const key = `${existing.color}:${Number(existing.number)}`;
        if (!seenLocal.has(key)) {
          const check = canDeleteCone(existing, effectiveOwnerId, role, nowMs, role === 'admin');
          if (!check.allowed) {
            return { changed: false, error: check.reason };
          }
        }
      }

      for (const existing of existingSlotList) {
        const key = `${existing.color}:${Number(existing.number)}`;
        if (!seenLocal.has(key)) {
          state.removedCones[
            makeConeKey(action.fecha, action.slot, existing.color, Number(existing.number))
          ] = nowMs;
          state.removedCones[`id:${existing.id}`] = nowMs;
          recordDailyOrderDeleted(state, action.fecha, action.slot, existing, nowMs);
          removeNotificationsForConeId(state, existing.id);
        }
      }

      if (!state.entregas[action.fecha]) {
        state.entregas[action.fecha] = {};
      }
      if (cleaned.length === 0) {
        delete state.entregas[action.fecha][action.slot];
      } else {
        state.entregas[action.fecha][action.slot] = cleaned;
      }
      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true, notifications };
    }

    case 'entrega:clearDay': {
      return {
        changed: false,
        error: 'No está permitido borrar todas las entregas del día. Los conos se protegen permanentemente y solo pueden quitarse de forma manual e individual.',
      };
    }

    case 'entrega:restoreCones': {
      // Restore any non-tombstoned cones still within retention (24 h normal, 82 h yellow AM)
      const entries: ConeBackupEntry[] = Array.isArray(action.entries) ? action.entries : [];
      if (entries.length === 0) return { changed: false };
      const nowMs = Date.now();
      const tombstones = state.removedCones || {};
      let changed = false;

      for (const entry of entries) {
        if (!entry || !entry.cone) continue;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.fecha) || !sanitizeTime(entry.slot)) continue;
        const cone = entry.cone;
        if (!CONE_META[cone.color]) continue;
        const num = Number(cone.number);
        if (Number.isNaN(num) || num < 1 || num > 99) continue;

        const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : nowMs;
        const cycleStart = getConeCycleStartMs(entry.fecha, cone, BOARD_TIMEZONE, nowMs);
        if (nowMs - cycleStart >= getConeRetentionMs(cone.color)) continue;
        const tombKey = makeConeKey(entry.fecha, entry.slot, cone.color, num);
        const deletedAt = tombstones[tombKey];
        if (typeof deletedAt === 'number' && deletedAt >= addedAt - 1000) continue;
        if (
          cone.id &&
          typeof tombstones[`id:${cone.id}`] === 'number' &&
          tombstones[`id:${cone.id}`] >= addedAt - 1000
        ) {
          continue;
        }

        if (!state.entregas[entry.fecha]) {
          state.entregas[entry.fecha] = {};
        }
        const dayMap = state.entregas[entry.fecha];
        const alreadyExists = Object.values(dayMap).some(
          (list) =>
            Array.isArray(list) &&
            list.some(
              (c) =>
                (cone.id && c.id === cone.id) ||
                (c.color === cone.color && Number(c.number) === num)
            )
        );
        if (alreadyExists) continue;

        const slotList = Array.isArray(dayMap[entry.slot]) ? dayMap[entry.slot] : [];
        if (cone.color !== 'yellow' && countRegularCones(slotList) >= MAX_CONES_PER_SLOT) continue;

        slotList.push({
          id: cone.id || `cone-${entry.fecha}-${entry.slot}-${cone.color}-${num}-${addedAt}`,
          color: cone.color,
          number: num,
          addedBy: cone.addedBy || actorLabel,
          ownerId: sanitizeEditorId(cone.ownerId) || cone.ownerId || 'projector',
          ownerLabel:
            cone.ownerLabel || getEditorDisplayName(cone.ownerId, context.editorNames),
          addedAt,
          updatedAt: cone.updatedAt,
          updatedBy: cone.updatedBy,
          ...(cone.serviceTablet ? { serviceTablet: true } : {}),
          ...(cone.washOnly ? { washOnly: true } : {}),
          ...(cone.takumi ? { takumi: true } : {}),
          ...(cone.customName ? { customName: cone.customName } : {}),
          ...(cone.description ? { description: cone.description } : {}),
          ...(cone.delayed ? { delayed: true, delayedAt: cone.delayedAt, delayedBy: cone.delayedBy } : {}),
          ...(cone.workedInShop
            ? {
                workedInShop: true,
                workedInShopAt: cone.workedInShopAt,
                workedInShopBy: cone.workedInShopBy,
              }
            : {}),
          ...(cone.noWash
            ? {
                noWash: true,
                noWashAt: cone.noWashAt,
                noWashBy: cone.noWashBy,
              }
            : {}),
          ...(cone.releasedToWash
            ? {
                releasedToWash: true,
                releasedToWashAt: cone.releasedToWashAt,
                releasedToWashBy: cone.releasedToWashBy,
              }
            : {}),
          ...(Array.isArray(cone.statusComments) && cone.statusComments.length > 0
            ? { statusComments: cone.statusComments }
            : {}),
          ...(Array.isArray(cone.history) && cone.history.length > 0
            ? { history: cone.history }
            : {}),
          ...(cone.released
            ? {
                released: true,
                releasedAt: cone.releasedAt,
                releasedBy: cone.releasedBy,
                releaseComment: cone.releaseComment,
              }
            : {}),
        });
        dayMap[entry.slot] = slotList;
        recordDailyOrderLoaded(state, entry.fecha, entry.slot, slotList[slotList.length - 1], nowMs);
        changed = true;
      }

      if (changed) {
        state.updatedAt = nowMs;
      }
      return { changed, entregasChanged: changed };
    }

    case 'entrega:setDelayed': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      const nowMs = Date.now();

      if (action.delayed) {
        const cutoff = getDelayCutoffInfo(action.fecha, action.slot, nowMs, BOARD_TIMEZONE);
        if (!cutoff.allowed) {
          return {
            changed: false,
            error: `El retraso para las ${formatSlotLabel(action.slot)} solo podía registrarse hasta las ${cutoff.cutoffLabel} (1 h 15 min antes de la entrega).`,
          };
        }
        if (cone.delayed) return { changed: false };
      } else if (!cone.delayed) {
        return { changed: false };
      }

      const updated: ConeEntry = {
        ...cone,
        updatedAt: nowMs,
        updatedBy: 'Sabrina',
      };
      if (action.delayed) {
        updated.delayed = true;
        updated.delayedAt = nowMs;
        updated.delayedBy = 'Sabrina';
      } else {
        delete updated.delayed;
        delete updated.delayedAt;
        delete updated.delayedBy;
      }
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;

      // Reset workshop-check alerts when delay status changes so the new cadence applies immediately
      if (Array.isArray(state.notifications)) {
        const wrkPrefix = `notif-wrkchk-${updated.id}-`;
        state.notifications = state.notifications.filter(
          (n) => !(n?.kind === 'worked_check' && (n.coneId === updated.id || n.id.startsWith(wrkPrefix)))
        );
      }
      if (state.sentReminders && typeof state.sentReminders === 'object') {
        const wrkKeyPrefix = `wrkchk|${updated.id}|`;
        for (const key of Object.keys(state.sentReminders)) {
          if (key.startsWith(wrkKeyPrefix)) {
            delete state.sentReminders[key];
          }
        }
      }

      const notifications: DeliveryNotification[] = [];
      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      if (action.delayed) {
        const notif = makeDeliveryNotification(
          state.boardId,
          action.fecha,
          action.slot,
          updated,
          ownerId,
          ownerName,
          nowMs,
          'delayed',
          {
            actorName: 'Sabrina',
            targetEditorId: ownerId,
            comment: 'Entrega con retardo en taller. Avísale a tu cliente.',
          }
        );
        pushNotification(state, notif);
        notifications.push(notif);
      } else {
        const notif = makeDeliveryNotification(
          state.boardId,
          action.fecha,
          action.slot,
          updated,
          ownerId,
          ownerName,
          nowMs,
          'status_reverted',
          {
            actorName: 'Sabrina',
            targetEditorId: ownerId,
            comment: 'Se quitó el retardo. La unidad vuelve a su horario programado.',
          }
        );
        pushNotification(state, notif);
        notifications.push(notif);
      }

      return { changed: true, entregasChanged: true, notifications };
    }

    case 'entrega:setDelayedFromSlot': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.fromSlot)) {
        return { changed: false, error: 'Horario de referencia inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      if (!dayMap) {
        return { changed: false, error: 'No hay entregas registradas para esta fecha.' };
      }
      const nowMs = Date.now();
      const notifications: DeliveryNotification[] = [];
      let updatedCount = 0;
      let skippedCutoff = 0;

      const sortedSlots = Object.keys(dayMap)
        .filter((s) => s >= action.fromSlot)
        .sort();

      for (const slot of sortedSlots) {
        const list = dayMap[slot];
        if (!Array.isArray(list) || list.length === 0) continue;
        const cutoff = getDelayCutoffInfo(action.fecha, slot, nowMs, BOARD_TIMEZONE);
        if (!cutoff.allowed) {
          skippedCutoff += list.length;
          continue;
        }
        const nextList = list.map((cone) => {
          if (cone.delayed || cone.color === 'yellow') return cone;
          const updated: ConeEntry = {
            ...cone,
            delayed: true,
            delayedAt: nowMs,
            delayedBy: 'Sabrina',
            updatedAt: nowMs,
            updatedBy: 'Sabrina',
          };
          updatedCount += 1;
          const ownerId = updated.ownerId || 'projector';
          const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
          const notif = makeDeliveryNotification(
            state.boardId,
            action.fecha,
            slot,
            updated,
            ownerId,
            ownerName,
            nowMs,
            'delayed',
            {
              actorName: 'Sabrina',
              targetEditorId: ownerId,
              comment: 'Entrega con retardo en taller. Avísale a tu cliente.',
            }
          );
          // Clear any pre-delivery workshop checks so delayed cadence restarts at +30 min post-delivery
          if (Array.isArray(state.notifications)) {
            const wrkPrefix = `notif-wrkchk-${updated.id}-`;
            state.notifications = state.notifications.filter(
              (n) => !(n?.kind === 'worked_check' && (n.coneId === updated.id || n.id.startsWith(wrkPrefix)))
            );
          }
          if (state.sentReminders && typeof state.sentReminders === 'object') {
            const wrkKeyPrefix = `wrkchk|${updated.id}|`;
            for (const key of Object.keys(state.sentReminders)) {
              if (key.startsWith(wrkKeyPrefix)) {
                delete state.sentReminders[key];
              }
            }
          }
          pushNotification(state, notif);
          notifications.push(notif);
          return updated;
        });
        dayMap[slot] = nextList;
      }

      if (updatedCount === 0) {
        return {
          changed: false,
          error:
            skippedCutoff > 0
              ? 'Las órdenes desde esa hora ya superaron el límite de 1 h 15 min antes de la entrega.'
              : 'No hay órdenes pendientes de retraso a partir de esa hora.',
        };
      }

      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true, notifications };
    }

    case 'entrega:markWorkedInShop': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      if (cone.washOnly) {
        return {
          changed: false,
          error: 'Esta unidad es solo lavado (no lleva mano de obra). Usa "Liberada en taller · Pasó a lavado".',
        };
      }
      const markNoWash = Boolean(action.noWash);
      if (cone.workedInShop && Boolean(cone.noWash) === markNoWash) return { changed: false };
      const cleanComment = (action.comment || '').trim().slice(0, 400);
      if (cone.color === 'yellow' && !cleanComment) {
        return {
          changed: false,
          error: 'Para el cono amarillo (AM) debes escribir un comentario antes de marcarlo como trabajada en taller.',
        };
      }
      const nowMs = Date.now();
      const todayIso = todayIsoDate(new Date(nowMs), BOARD_TIMEZONE);
      const ctrlName = actorLabel?.trim() || 'Sabrina';
      const nextComments = Array.isArray(cone.statusComments) ? [...cone.statusComments] : [];
      if (cleanComment) {
        nextComments.push({
          id: `cmt-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          fecha: todayIso,
          text: cleanComment,
          createdAt: nowMs,
          author: ctrlName,
        });
      }
      const updated: ConeEntry = {
        ...cone,
        workedInShop: true,
        workedInShopAt: nowMs,
        workedInShopBy: ctrlName,
        updatedAt: nowMs,
        updatedBy: ctrlName,
        ...(nextComments.length > 0 ? { statusComments: nextComments } : {}),
        ...(cleanComment ? { releaseComment: cleanComment } : {}),
      };
      if (markNoWash) {
        updated.noWash = true;
        updated.noWashAt = nowMs;
        updated.noWashBy = ctrlName;
        delete updated.releasedToWash;
        delete updated.releasedToWashAt;
        delete updated.releasedToWashBy;
      } else {
        delete updated.noWash;
        delete updated.noWashAt;
        delete updated.noWashBy;
      }
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;

      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const notif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        markNoWash ? 'worked_no_wash' : 'worked_in_shop',
        {
          actorName: ctrlName,
          targetEditorId: ownerId,
          comment:
            cleanComment ||
            (markNoWash ? 'Unidad trabajada en taller, no lleva lavado.' : undefined),
        }
      );
      clearWorkedCheckNotifications(state, cone.id);
      pushNotification(state, notif);
      recordDailyOrderWorked(state, action.fecha, action.slot, updated, true, nowMs);

      return { changed: true, entregasChanged: true, notifications: [notif] };
    }

    case 'entrega:unmarkWorkedInShop': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      if (!cone.workedInShop && !cone.noWash) return { changed: false };
      const nowMs = Date.now();
      const updated: ConeEntry = {
        ...cone,
        updatedAt: nowMs,
        updatedBy: 'Sabrina',
      };
      delete updated.workedInShop;
      delete updated.workedInShopAt;
      delete updated.workedInShopBy;
      delete updated.noWash;
      delete updated.noWashAt;
      delete updated.noWashBy;
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;
      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const revNotif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        'status_reverted',
        {
          actorName: 'Sabrina',
          targetEditorId: ownerId,
          comment: cone.noWash
            ? 'Se revirtió el estado "Trabajada en taller · No lleva lavado".'
            : 'Se revirtió el estado "Trabajada en taller".',
        }
      );
      pushNotification(state, revNotif);
      recordDailyOrderWorked(state, action.fecha, action.slot, updated, isConeWorkedOrReleased(updated), nowMs);
      return { changed: true, entregasChanged: true, notifications: [revNotif] };
    }

    case 'entrega:markReleasedToWash': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      if (cone.releasedToWash) return { changed: false };
      const cleanComment = (action.comment || '').trim().slice(0, 400);
      if (cone.color === 'yellow' && !cleanComment) {
        return {
          changed: false,
          error: 'Debes escribir un comentario obligatorio para liberar el cono amarillo (AM).',
        };
      }
      const nowMs = Date.now();
      const todayIso = todayIsoDate(new Date(nowMs), BOARD_TIMEZONE);
      const ctrlName = actorLabel?.trim() || 'Sabrina';
      const nextComments = Array.isArray(cone.statusComments) ? [...cone.statusComments] : [];
      if (cleanComment) {
        nextComments.push({
          id: `cmt-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          fecha: todayIso,
          text: cleanComment,
          createdAt: nowMs,
          author: ctrlName,
        });
      }
      const updated: ConeEntry = {
        ...cone,
        released: true,
        releasedAt: cone.releasedAt || nowMs,
        releasedBy: cone.releasedBy || ctrlName,
        releasedToWash: true,
        releasedToWashAt: nowMs,
        releasedToWashBy: ctrlName,
        updatedAt: nowMs,
        updatedBy: ctrlName,
        ...(nextComments.length > 0 ? { statusComments: nextComments } : {}),
        ...(cleanComment ? { releaseComment: cleanComment } : {}),
      };
      delete updated.noWash;
      delete updated.noWashAt;
      delete updated.noWashBy;
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;

      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const notif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        'released_to_wash',
        {
          actorName: ctrlName,
          targetEditorId: ownerId,
          comment: cleanComment
            ? `Unidad liberada en taller, se pasa a lavado. ${cleanComment}`
            : 'Unidad liberada en taller, se pasa a lavado.',
        }
      );
      clearWorkedCheckNotifications(state, cone.id);
      pushNotification(state, notif);
      recordDailyOrderWorked(state, action.fecha, action.slot, updated, true, nowMs);

      return { changed: true, entregasChanged: true, notifications: [notif] };
    }

    case 'entrega:unmarkReleasedToWash': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      if (!cone.releasedToWash) return { changed: false };
      const nowMs = Date.now();
      const updated: ConeEntry = {
        ...cone,
        updatedAt: nowMs,
        updatedBy: 'Sabrina',
      };
      delete updated.releasedToWash;
      delete updated.releasedToWashAt;
      delete updated.releasedToWashBy;
      if (cone.color !== 'yellow') {
        delete updated.released;
        delete updated.releasedAt;
        delete updated.releasedBy;
      }
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;
      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const revNotif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        'status_reverted',
        {
          actorName: 'Sabrina',
          targetEditorId: ownerId,
          comment: 'Se revirtió el estado "Liberada a lavado".',
        }
      );
      pushNotification(state, revNotif);
      recordDailyOrderWorked(state, action.fecha, action.slot, updated, isConeWorkedOrReleased(updated), nowMs);
      return { changed: true, entregasChanged: true, notifications: [revNotif] };
    }

    case 'entrega:addConeStatusComment': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const cleanComment = (action.comment || '').trim().slice(0, 400);
      if (!cleanComment) {
        return { changed: false, error: 'Escribe un comentario o estatus para la orden.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      const nowMs = Date.now();
      const nowParts = getZonedDateParts(new Date(nowMs), BOARD_TIMEZONE);
      const todayIso = nowParts.isoDate;
      const nextComments = Array.isArray(cone.statusComments) ? [...cone.statusComments] : [];
      nextComments.push({
        id: `cmt-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        fecha: todayIso,
        text: cleanComment,
        createdAt: nowMs,
        author: 'Sabrina',
      });
      const updated: ConeEntry = {
        ...cone,
        statusComments: nextComments,
        updatedAt: nowMs,
        updatedBy: 'Sabrina',
      };
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      // Only mark today's fixed 2:00 p. m. AM reminder answered when commented at/after 14:00 on yellow cones
      if (cone.color === 'yellow' && nowParts.hour >= YELLOW_STATUS_HOUR) {
        if (!state.sentReminders || typeof state.sentReminders !== 'object') {
          state.sentReminders = {};
        }
        state.sentReminders[`amstat|${cone.id}|${todayIso}`] = nowMs;
      }
      state.updatedAt = nowMs;

      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const notif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        'yellow_status_comment',
        { actorName: 'Sabrina', targetEditorId: ownerId, comment: cleanComment }
      );
      pushNotification(state, notif);

      return { changed: true, entregasChanged: true, notifications: [notif] };
    }

    case 'entrega:releaseYellowCone': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const cleanComment = (action.comment || '').trim().slice(0, 400);
      if (!cleanComment) {
        return {
          changed: false,
          error: 'Debes escribir un comentario obligatorio para liberar el cono amarillo (AM).',
        };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'La orden seleccionada ya no existe.' };
      }
      const cone = list[idx];
      if (cone.color !== 'yellow') {
        return { changed: false, error: 'Esta liberación con comentario aplica solo a conos amarillos (AM).' };
      }
      if (cone.released) return { changed: false };
      const nowMs = Date.now();
      const todayIso = todayIsoDate(new Date(nowMs), BOARD_TIMEZONE);
      const nextComments = Array.isArray(cone.statusComments) ? [...cone.statusComments] : [];
      nextComments.push({
        id: `cmt-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        fecha: todayIso,
        text: cleanComment,
        createdAt: nowMs,
        author: 'Sabrina',
      });
      const updated: ConeEntry = {
        ...cone,
        released: true,
        releasedAt: nowMs,
        releasedBy: 'Sabrina',
        releaseComment: cleanComment,
        statusComments: nextComments,
        updatedAt: nowMs,
        updatedBy: 'Sabrina',
      };
      let notifKind: DeliveryNotificationKind = 'released';
      let notifComment = cleanComment;
      if (action.washStatus === 'to_wash') {
        updated.releasedToWash = true;
        updated.releasedToWashAt = nowMs;
        updated.releasedToWashBy = 'Sabrina';
        delete updated.noWash;
        delete updated.noWashAt;
        delete updated.noWashBy;
        notifKind = 'released_to_wash';
        notifComment = `Unidad liberada en taller, se pasa a lavado. ${cleanComment}`;
      } else if (action.washStatus === 'no_wash') {
        updated.workedInShop = true;
        updated.workedInShopAt = nowMs;
        updated.workedInShopBy = 'Sabrina';
        updated.noWash = true;
        updated.noWashAt = nowMs;
        updated.noWashBy = 'Sabrina';
        delete updated.releasedToWash;
        delete updated.releasedToWashAt;
        delete updated.releasedToWashBy;
        notifKind = 'worked_no_wash';
        notifComment = `Unidad trabajada en taller, no lleva lavado. ${cleanComment}`;
      }
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      state.updatedAt = nowMs;

      const ownerId = updated.ownerId || 'projector';
      const ownerName = updated.ownerLabel || getEditorDisplayName(ownerId, context.editorNames);
      const notif = makeDeliveryNotification(
        state.boardId,
        action.fecha,
        action.slot,
        updated,
        ownerId,
        ownerName,
        nowMs,
        notifKind,
        { actorName: 'Sabrina', targetEditorId: ownerId, comment: notifComment }
      );
      clearWorkedCheckNotifications(state, cone.id);
      pushNotification(state, notif);
      recordDailyOrderWorked(state, action.fecha, action.slot, updated, true, nowMs);

      return { changed: true, entregasChanged: true, notifications: [notif] };
    }

    case 'entrega:setYellowConeName': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha) || !sanitizeTime(action.slot)) {
        return { changed: false, error: 'Horario inválido.' };
      }
      const dayMap = state.entregas[action.fecha];
      const list = dayMap && Array.isArray(dayMap[action.slot]) ? dayMap[action.slot] : null;
      if (!list) {
        return { changed: false, error: 'El cono AM seleccionado ya no existe.' };
      }
      const idx = list.findIndex((c) => c.id === action.coneId);
      if (idx === -1) {
        return { changed: false, error: 'El cono AM seleccionado ya no existe.' };
      }
      const cone = list[idx];
      if (cone.color !== 'yellow') {
        return { changed: false, error: 'El nombre editable aplica solo a conos amarillos (AM).' };
      }
      // Controlista, Admin, Projector, and owning APS may edit yellow AM names directly
      if (role !== 'controlista' && !canEditCone(cone, effectiveOwnerId, role)) {
        const owner = cone.ownerLabel || getEditorDisplayName(cone.ownerId, context.editorNames);
        return {
          changed: false,
          error: `No puedes editar el nombre del cono AM #${cone.number} porque pertenece a ${owner}.`,
        };
      }
      const cleanName = sanitizeYellowConeName(action.customName);
      if (sanitizeYellowConeName(cone.customName) === cleanName) {
        return { changed: false };
      }
      const nowMs = Date.now();
      const updated: ConeEntry = {
        ...cone,
        updatedAt: nowMs,
        updatedBy: role === 'controlista' ? 'Sabrina' : ownerBadge,
      };
      if (cleanName) {
        updated.customName = cleanName;
      } else {
        delete updated.customName;
      }
      dayMap[action.slot] = list.map((c) => (c.id === cone.id ? updated : c));
      if (Array.isArray(state.notifications)) {
        state.notifications = state.notifications.map((n) => {
          if (n.coneId !== cone.id) return n;
          const nextNotif = { ...n };
          if (cleanName) nextNotif.customName = cleanName;
          else delete nextNotif.customName;
          return nextNotif;
        });
      }
      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: true };
    }

    case 'notification:deleteForMe': {
      const notifId = typeof action.notificationId === 'string' ? action.notificationId.trim() : '';
      if (!notifId) return { changed: false };
      const notif = Array.isArray(state.notifications)
        ? state.notifications.find((n) => n.id === notifId)
        : null;
      if (!notif) return { changed: false };

      const actorKey =
        role === 'editor'
          ? effectiveOwnerId
          : role === 'controlista'
          ? 'controlista'
          : role === 'admin'
          ? 'admin'
          : effectiveOwnerId;

      if (role === 'editor' || role === 'projector') {
        const target = notif.targetEditorId || notif.editorId;
        const isOwnDirected =
          notif.kind === 'worked_in_shop' ||
          notif.kind === 'worked_no_wash' ||
          notif.kind === 'released_to_wash' ||
          notif.kind === 'delivery_check' ||
          notif.kind === 'delayed' ||
          notif.kind === 'yellow_status_comment' ||
          notif.kind === 'released' ||
          notif.kind === 'status_reverted' ||
          notif.kind === 'reply';
        if (!isOwnDirected || target !== effectiveOwnerId) {
          return {
            changed: false,
            error: 'Solo puedes eliminar tus propias notificaciones.',
          };
        }
      }

      if (!state.dismissedNotifications || typeof state.dismissedNotifications !== 'object') {
        state.dismissedNotifications = {};
      }
      if (!state.dismissedNotifications[actorKey]) {
        state.dismissedNotifications[actorKey] = {};
      }
      if (state.dismissedNotifications[actorKey][notifId]) {
        return { changed: false };
      }
      state.dismissedNotifications[actorKey][notifId] = Date.now();
      state.updatedAt = Date.now();
      // Strictly never modifies cones, appointments, deliveries, or orders
      return { changed: true };
    }

    case 'notification:reply': {
      const notifId = typeof action.notificationId === 'string' ? action.notificationId.trim() : '';
      const cleanMessage = (action.message || '').trim().slice(0, 300);
      if (!notifId) {
        return { changed: false, error: 'Notificación inválida.' };
      }
      if (!cleanMessage) {
        return { changed: false, error: 'Escribe una respuesta antes de enviar.' };
      }
      const orig = Array.isArray(state.notifications)
        ? state.notifications.find((n) => n.id === notifId)
        : null;
      if (!orig) {
        return { changed: false, error: 'La notificación ya no está disponible.' };
      }

      const coneOwnerId = orig.targetEditorId || orig.editorId || 'projector';
      if ((role === 'editor' || role === 'projector') && coneOwnerId !== effectiveOwnerId) {
        return { changed: false, error: 'Solo puedes responder notificaciones de tus propias unidades.' };
      }

      const nowMs = Date.now();
      const todayIso = todayIsoDate(new Date(nowMs), BOARD_TIMEZONE);
      const senderName =
        role === 'controlista'
          ? actorLabel?.trim() || 'Sabrina'
          : role === 'admin'
          ? 'Administrador'
          : ownerBadge;
      const replyToRole: ClientRole =
        role === 'editor' || role === 'projector'
          ? 'controlista'
          : role === 'controlista'
          ? 'editor'
          : orig.replyFromRole === 'controlista'
          ? 'controlista'
          : 'editor';

      // Locate live cone if still present so conversation history stays attached to the order
      let liveCone: ConeEntry | null = null;
      const dayMap = state.entregas[orig.fecha];
      if (dayMap && Array.isArray(dayMap[orig.slot])) {
        const idx = dayMap[orig.slot].findIndex((c) => c.id === orig.coneId);
        if (idx !== -1) {
          liveCone = dayMap[orig.slot][idx];
          const nextComments = Array.isArray(liveCone.statusComments) ? [...liveCone.statusComments] : [];
          nextComments.push({
            id: `rep-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
            fecha: todayIso,
            text: cleanMessage,
            createdAt: nowMs,
            author: senderName,
          });
          const updatedCone: ConeEntry = {
            ...liveCone,
            statusComments: nextComments,
            updatedAt: nowMs,
            updatedBy: senderName,
          };
          dayMap[orig.slot][idx] = updatedCone;
          liveCone = updatedCone;
        }
      }

      const fallbackCone: ConeEntry = liveCone || {
        id: orig.coneId || `cone-${orig.fecha}-${orig.slot}-${orig.color}-${orig.number}`,
        color: orig.color,
        number: orig.number,
        addedAt: orig.createdAt || nowMs,
        ownerId: coneOwnerId,
        ownerLabel: orig.editorName,
        ...(orig.serviceTablet ? { serviceTablet: true } : {}),
        ...(orig.washOnly ? { washOnly: true } : {}),
        ...(orig.takumi ? { takumi: true } : {}),
      };

      const snippetSource =
        orig.comment ||
        (orig.kind === 'delayed'
          ? 'Entrega con retardo'
          : orig.kind === 'released_to_wash'
          ? 'Liberada a lavado'
          : orig.kind === 'worked_no_wash'
          ? 'Trabajada · No lleva lavado'
          : orig.kind === 'worked_in_shop'
          ? 'Trabajada en taller'
          : orig.kind === 'released'
          ? 'Cono AM liberado'
          : orig.kind === 'cone_updated'
          ? 'Entrega actualizada'
          : orig.kind === 'delivery_check'
          ? '¿Ya se entregó?'
          : orig.kind === 'status_reverted'
          ? 'Estatus actualizado'
          : `Entrega ${orig.slotLabel}`);
      const replySnippet = snippetSource.trim().slice(0, 90);

      const ownerName =
        fallbackCone.ownerLabel || orig.editorName || getEditorDisplayName(coneOwnerId, context.editorNames);
      const replyNotif = makeDeliveryNotification(
        state.boardId,
        orig.fecha,
        orig.slot,
        fallbackCone,
        coneOwnerId,
        ownerName,
        nowMs,
        'reply',
        {
          actorName: senderName,
          targetEditorId: coneOwnerId,
          comment: cleanMessage,
          replyToId: orig.id,
          replyFromRole: role,
          replyToRole,
          replySnippet,
        }
      );

      pushNotification(state, replyNotif);
      state.updatedAt = nowMs;
      return { changed: true, entregasChanged: Boolean(liveCone), notifications: [replyNotif] };
    }

    case 'schedule:toggleSpecialDeliveries': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha)) {
        return { changed: false, error: 'Fecha inválida.' };
      }
      if (!canRoleToggleSpecialDeliveries(role, effectiveOwnerId, context.editorSpecialFlags)) {
        return {
          changed: false,
          error: 'No tienes permiso para activar Entregas especiales.',
        };
      }
      if (!state.specialDeliveriesDates || typeof state.specialDeliveriesDates !== 'object') {
        state.specialDeliveriesDates = {};
      }
      const nextEnabled = Boolean(action.enabled);
      const current = state.specialDeliveriesDates[action.fecha];
      if (Boolean(current?.enabled) === nextEnabled) return { changed: false };
      const nowMs = Date.now();
      if (nextEnabled) {
        state.specialDeliveriesDates[action.fecha] = {
          enabled: true,
          by: ownerBadge,
          updatedAt: nowMs,
        };
      } else {
        delete state.specialDeliveriesDates[action.fecha];
      }
      state.updatedAt = nowMs;
      return { changed: true };
    }

    case 'schedule:setCustom': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha)) {
        return { changed: false, error: 'Fecha inválida.' };
      }
      if (
        !canRoleManageSpecialSchedules(
          role,
          context.controlistaCanManageSchedules !== false,
          effectiveOwnerId,
          context.editorSpecialFlags
        )
      ) {
        return {
          changed: false,
          error: 'No tienes permiso para configurar horarios especiales.',
        };
      }
      const startHour = sanitizeTime(action.startHour);
      const endHour = sanitizeTime(action.endHour);
      if (!startHour || !endHour) {
        return { changed: false, error: 'Hora de apertura o cierre inválida.' };
      }
      const built = buildHalfHourSlots(startHour, endHour);
      if (built.length === 0) {
        return {
          changed: false,
          error: 'La última hora debe ser igual o posterior a la hora de apertura.',
        };
      }
      if (!state.customSchedules || typeof state.customSchedules !== 'object') {
        state.customSchedules = {};
      }
      const nowMs = Date.now();
      state.customSchedules[action.fecha] = {
        date: action.fecha,
        startHour,
        endHour,
        updatedAt: nowMs,
        updatedBy: role === 'controlista' ? 'Sabrina' : ownerBadge,
      };
      state.updatedAt = nowMs;
      return { changed: true };
    }

    case 'schedule:removeCustom': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(action.fecha)) {
        return { changed: false, error: 'Fecha inválida.' };
      }
      if (
        !canRoleManageSpecialSchedules(
          role,
          context.controlistaCanManageSchedules !== false,
          effectiveOwnerId,
          context.editorSpecialFlags
        )
      ) {
        return {
          changed: false,
          error: 'No tienes permiso para cancelar horarios especiales.',
        };
      }
      if (!state.customSchedules || !state.customSchedules[action.fecha]) {
        return { changed: false };
      }
      delete state.customSchedules[action.fecha];
      state.updatedAt = Date.now();
      return { changed: true };
    }

    case 'whatsapp:upsertContact': {
      if (role !== 'admin') {
        return {
          changed: false,
          error: 'Solo el Administrador puede editar el directorio general de WhatsApp.',
        };
      }
      const cleanName = String(action.name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
      if (!cleanName) {
        return { changed: false, error: 'El nombre del contacto es obligatorio.' };
      }
      const cleanPhone = normalizeMxPhone(action.phone);
      if (!cleanPhone) {
        return {
          changed: false,
          error: 'Ingresa un número de WhatsApp válido de 10 dígitos.',
        };
      }
      ensureDefaultWhatsappDirectory(state);
      const list = state.whatsappDirectory!;
      const normName = normalizeText(cleanName);
      const incomingId = typeof action.id === 'string' && action.id.trim() ? action.id.trim() : '';
      const existingIdx = incomingId ? list.findIndex((c) => c.id === incomingId) : -1;

      const dupName = list.find(
        (c, i) => i !== existingIdx && normalizeText(c.name) === normName
      );
      if (dupName) {
        return {
          changed: false,
          error: `Ya existe un contacto registrado con el nombre "${dupName.name}".`,
        };
      }
      const dupPhone = list.find((c, i) => i !== existingIdx && c.phone === cleanPhone);
      if (dupPhone) {
        return {
          changed: false,
          error: `El número ${cleanPhone} ya está asignado a "${dupPhone.name}".`,
        };
      }

      const nowMs = Date.now();
      const linkedEditorId = sanitizeEditorId(action.editorId || null);
      const hasDefaultMsg = typeof action.defaultMessage === 'string';
      const cleanDefaultMsg = hasDefaultMsg
        ? action.defaultMessage!.replace(/\r\n/g, '\n').trim().slice(0, 500)
        : undefined;
      if (existingIdx >= 0) {
        const nextMsg = hasDefaultMsg
          ? cleanDefaultMsg || undefined
          : list[existingIdx].defaultMessage;
        list[existingIdx] = {
          ...list[existingIdx],
          name: cleanName,
          phone: cleanPhone,
          editorId: linkedEditorId ?? list[existingIdx].editorId ?? null,
          ...(nextMsg ? { defaultMessage: nextMsg } : {}),
          updatedAt: nowMs,
        };
        if (hasDefaultMsg && !cleanDefaultMsg) {
          delete list[existingIdx].defaultMessage;
        }
      } else {
        list.push({
          id: `wa-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName,
          phone: cleanPhone,
          editorId: linkedEditorId,
          ...(cleanDefaultMsg ? { defaultMessage: cleanDefaultMsg } : {}),
          updatedAt: nowMs,
        });
      }
      state.updatedAt = nowMs;
      return { changed: true };
    }

    case 'whatsapp:deleteContact': {
      if (role !== 'admin') {
        return {
          changed: false,
          error: 'Solo el Administrador puede eliminar contactos del directorio.',
        };
      }
      if (!Array.isArray(state.whatsappDirectory)) return { changed: false };
      const targetId = String(action.id || '').trim();
      const next = state.whatsappDirectory.filter((c) => c.id !== targetId);
      if (next.length === state.whatsappDirectory.length) return { changed: false };
      state.whatsappDirectory = next;
      state.updatedAt = Date.now();
      return { changed: true };
    }

    default:
      return { changed: false };
  }
}
