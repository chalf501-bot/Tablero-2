export type ConeColor = 'blue' | 'yellow' | 'red' | 'green' | 'white';

export type ClientRole = 'admin' | 'projector' | 'editor' | 'controlista' | 'gerente' | 'public';

export type ViewMode = 'board' | 'public' | 'controlista';

export interface ConeMeta {
  color: ConeColor;
  label: string;
  shortCode: string;
  advisor: string;
  bgHex: string;
  textHex: string;
  borderHex: string;
}

export interface ConeStatusComment {
  id: string;
  /** YYYY-MM-DD in board timezone when comment was recorded */
  fecha: string;
  text: string;
  createdAt: number;
  author: string;
}

export interface ConeHistoryEntry {
  id: string;
  kind: DeliveryNotificationKind;
  createdAt: number;
  actorName?: string;
  editorName?: string;
  comment?: string;
  replySnippet?: string;
  replyFromRole?: ClientRole;
  slotLabel?: string;
}

export interface ConeEntry {
  id: string;
  color: ConeColor;
  number: number;
  addedBy?: string;
  ownerId?: string;
  ownerLabel?: string;
  addedAt: number;
  updatedAt?: number;
  updatedBy?: string;
  /** True when the APS registered the cone with the ST (Service Tablet) prefix */
  serviceTablet?: boolean;
  /** True when the vehicle is wash-only (L prefix) */
  washOnly?: boolean;
  /** True when the APS registered the cone with the TK (Takumi) prefix */
  takumi?: boolean;
  /** Marked delayed by Sabrina (Controlista) at least 1 h 15 min before delivery */
  delayed?: boolean;
  delayedAt?: number;
  delayedBy?: string;
  /** Marked worked in shop by Sabrina (Controlista) */
  workedInShop?: boolean;
  workedInShopAt?: number;
  workedInShopBy?: string;
  /** Daily status descriptions/comments added by Sabrina (available for all cone colors) */
  statusComments?: ConeStatusComment[];
  /** Permanent chronological log of notifications, reminders, replies, and status changes while the cone exists */
  history?: ConeHistoryEntry[];
  /** Released by Sabrina (mandatory comment for yellow AM cones; optional for other colors) */
  released?: boolean;
  releasedAt?: number;
  releasedBy?: string;
  releaseComment?: string;
  /** Marked released from workshop and sent to wash by Sabrina */
  releasedToWash?: boolean;
  releasedToWashAt?: number;
  releasedToWashBy?: string;
  /** Marked worked in shop with NO wash needed by Sabrina */
  noWash?: boolean;
  noWashAt?: number;
  noWashBy?: string;
  /** Optional editable display name exclusively for yellow (AM) cones */
  customName?: string;
  /** Optional annotation/description added by the APS when editing their cone, shown to Controlista */
  description?: string;
}

export interface ConeBackupEntry {
  fecha: string;
  slot: string;
  cone: ConeEntry;
}

export type DeliveryNotificationKind =
  | 'added'
  | 'reminder_75m'
  | 'reminder_60m'
  | 'worked_check'
  | 'delayed'
  | 'worked_in_shop'
  | 'worked_no_wash'
  | 'released_to_wash'
  | 'delivery_check'
  | 'yellow_status_due'
  | 'yellow_status_comment'
  | 'released'
  | 'cone_updated'
  | 'status_reverted'
  | 'reply';

export interface DeliveryNotification {
  id: string;
  boardId: string;
  fecha: string;
  slot: string;
  slotLabel: string;
  color: ConeColor;
  colorLabel: string;
  shortCode: string;
  number: number;
  editorId: string;
  editorName: string;
  createdAt: number;
  kind?: DeliveryNotificationKind;
  coneId?: string;
  /** True when the delivery unit requires a Service Tablet (ST prefix) */
  serviceTablet?: boolean;
  /** True when the vehicle is wash-only (L prefix) */
  washOnly?: boolean;
  /** True when the delivery unit includes Takumi (TK prefix) */
  takumi?: boolean;
  /** Target APS ID when a notification is directed to a specific APS (e.g. worked_in_shop, released) */
  targetEditorId?: string;
  /** Name of the actor who triggered a status change (e.g. Sabrina) */
  actorName?: string;
  /** Optional status or release comment (used for yellow AM cones) */
  comment?: string;
  /** Optional editable display name for yellow (AM) cones */
  customName?: string;
  /** Optional reply metadata for 2-way communication between APS and Controlista */
  replyToId?: string;
  replyFromRole?: ClientRole;
  replyToRole?: ClientRole;
  replySnippet?: string;
}

export interface Appointment {
  id: string;
  fecha: string;
  t: string;
  cliente: string;
  modelo: string;
  anio: string;
  color?: string;
  placa: string;
  referencia?: string;
  servicio: string;
  asesor: string;
  tel?: string;
  originalKey?: string;
  reprogramada?: boolean;
  createdBy?: string;
  createdByLabel?: string;
  addedAt?: number;
  updatedAt?: number;
}

export interface RescheduleRecord {
  id: string;
  citaId: string;
  cliente: string;
  vehiculo: string;
  placa: string;
  asesor: string;
  fechaAnterior: string;
  horaAnterior: string;
  fechaNueva: string;
  horaNueva: string;
  reprogramadaEn: number;
  por?: string;
  createdBy?: string;
}

export interface SpecialScheduleEntry {
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM 24h opening time */
  startHour: string;
  /** HH:MM 24h last allowed delivery slot */
  endHour: string;
  updatedAt: number;
  updatedBy?: string;
}

export interface SpecialDeliveryDayFlag {
  enabled: boolean;
  by?: string;
  updatedAt: number;
}

export interface WhatsappContact {
  id: string;
  name: string;
  /** Normalized 10-digit Mexican phone number */
  phone: string;
  /** Optional linked editor slot (e.g. editor-1..editor-4) */
  editorId?: string | null;
  /** Optional prefilled WhatsApp message template */
  defaultMessage?: string;
  updatedAt: number;
}

export interface DailyOrderRecord {
  coneId: string;
  fecha: string;
  slot: string;
  ownerId: string;
  ownerLabel: string;
  color: ConeColor;
  number: number;
  addedAt: number;
  worked: boolean;
  workedAt?: number;
  deleted?: boolean;
  deletedAt?: number;
  updatedAt?: number;
}

export interface BoardState {
  boardId: string;
  fecha: string;
  citas: Appointment[];
  reprog: RescheduleRecord[];
  /** Permanent storage: cones are NEVER auto-deleted */
  entregas: Record<string, Record<string, ConeEntry[]>>;
  pub: number[];
  sound: number;
  entW: number;
  updatedAt: number;
  lastPurgeCutoff?: string;
  /** Permanent tombstones for explicitly deleted cones (${fecha}|${slot}|${color}:${number} -> deletedAt ms) */
  removedCones?: Record<string, number>;
  /** Tombstones for explicitly deleted appointments (id:${id} or appointmentKey -> deletedAt ms) */
  removedCitas?: Record<string, number>;
  /** Recent delivery notifications persisted so Controlista never misses alerts on brief reconnect */
  notifications?: DeliveryNotification[];
  /** Tracks already-dispatched scheduled reminders (rem75|coneId|fecha|slot -> sentAt ms) */
  sentReminders?: Record<string, number>;
  /** Per-actor manually dismissed/deleted notification IDs (actorKey -> notifId -> deletedAt ms) */
  dismissedNotifications?: Record<string, Record<string, number>>;
  /** Per-date "Entregas especiales" toggle (11:00 a. m. - 4:00 p. m.) enabled by Feliciana/Beatriz */
  specialDeliveriesDates?: Record<string, SpecialDeliveryDayFlag>;
  /** Per-date custom delivery schedules configured by Admin or Controlista (highest priority) */
  customSchedules?: Record<string, SpecialScheduleEntry>;
  /** Central general WhatsApp directory for APS contacts (single source of truth) */
  whatsappDirectory?: WhatsappContact[];
  /** Independent daily order ledger (fecha -> coneId -> DailyOrderRecord). Loaded count never shrinks on delete. */
  dailyOrderLog?: Record<string, Record<string, DailyOrderRecord>>;
}

export interface EditorPermissionConfig {
  id: string;
  name: string;
  canPlaceCones: boolean;
  canUploadExcel: boolean;
  canToggleSpecialDeliveries?: boolean;
  notificationsEnabled?: boolean;
  enabled: boolean;
}

export interface ControlistaPermissionConfig {
  id: string;
  name: string;
  canManageSchedules: boolean;
  notificationsEnabled: boolean;
  enabled: boolean;
  createdAt?: number;
}

export interface GerentePermissionConfig {
  id: string;
  name: string;
  notificationsEnabled: boolean;
  enabled: boolean;
  createdAt?: number;
}

export interface AccessConfigPublicView {
  adminConfigured: boolean;
  editors: EditorPermissionConfig[];
  extraControlistas?: ControlistaPermissionConfig[];
  extraGerentes?: GerentePermissionConfig[];
  projectorCanUploadExcel: boolean;
  controlistaCanManageSchedules?: boolean;
  controlistaNotificationsEnabled?: boolean;
  gerenteNotificationsEnabled?: boolean;
  projectorNotificationsEnabled?: boolean;
  links: {
    adminUrl: string;
    projectorUrl: string;
    controlistaUrl: string;
    gerenteUrl: string;
    publicUrl: string;
    editorLinks: Array<{
      id: string;
      name: string;
      url: string;
      canUploadExcel: boolean;
      canToggleSpecialDeliveries?: boolean;
      notificationsEnabled?: boolean;
      enabled: boolean;
      locked?: boolean;
    }>;
    extraControlistaLinks?: Array<{
      id: string;
      name: string;
      url: string;
      canManageSchedules: boolean;
      notificationsEnabled: boolean;
      enabled: boolean;
    }>;
    extraGerenteLinks?: Array<{
      id: string;
      name: string;
      url: string;
      notificationsEnabled: boolean;
      enabled: boolean;
    }>;
  };
}

export interface ConnectedUser {
  clientId: string;
  label: string;
  role: ClientRole;
  editorId: string | null;
  viewMode: ViewMode;
  connectedAt: number;
}

export interface PresenceInfo {
  projectorClientId: string | null;
  projectorLabel: string | null;
  users: ConnectedUser[];
  editorCount: number;
  controlistaCount: number;
  gerenteCount?: number;
  publicCount: number;
  myRole: ClientRole;
  myEditorId: string | null;
  myDisplayName: string;
  isReadOnly?: boolean;
  canUploadExcel: boolean;
  canManageAppointments: boolean;
  canManageUsers: boolean;
  canReceiveNotifications: boolean;
  notificationsDisabledByAdmin?: boolean;
  canToggleSpecialDeliveries?: boolean;
  canManageSpecialSchedules?: boolean;
  accessDeniedReason?: string | null;
}

export interface ImportSummary {
  fileName: string;
  added: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  rejected: number;
  warnings: string[];
  recognizedColumns: string[];
  missingColumns: string[];
  snapshot: Appointment[];
  importedDates?: string[];
  switchedDate?: string | null;
  pastDateCount?: number;
  excludedAdvisorCount?: number;
}

export type BoardAction =
  | { type: 'board:setDate'; fecha: string }
  | { type: 'board:setPub'; pub: number[] }
  | { type: 'board:setSound'; sound: number }
  | { type: 'board:setEntW'; entW: number }
  | { type: 'citas:import'; citas: Appointment[] }
  | { type: 'citas:restoreCitas'; citas: Appointment[] }
  | { type: 'citas:restoreSnapshot'; citas: Appointment[] }
  | { type: 'cita:add'; cita: Appointment }
  | { type: 'cita:deleteDay'; fecha: string }
  | { type: 'cita:reschedule'; citaId: string; targetFecha: string; targetTime: string }
  | { type: 'reprog:revert'; reprogId: string }
  | { type: 'reprog:clearRecords' }
  | { type: 'reprog:deleteAppointments'; ids: string[] }
  | {
      type: 'entrega:setSlot';
      fecha: string;
      slot: string;
      cones: Array<{
        color: ConeColor;
        number: number;
        serviceTablet?: boolean;
        washOnly?: boolean;
        takumi?: boolean;
      }>;
    }
  | {
      type: 'entrega:addCones';
      fecha: string;
      slot: string;
      cones: Array<{
        color: ConeColor;
        number: number;
        serviceTablet?: boolean;
        washOnly?: boolean;
        takumi?: boolean;
        customName?: string;
        description?: string;
      }>;
    }
  | {
      type: 'entrega:editCone';
      fecha: string;
      sourceSlot: string;
      coneId: string;
      targetSlot: string;
      color: ConeColor;
      number: number;
      serviceTablet?: boolean;
      washOnly?: boolean;
      takumi?: boolean;
      customName?: string;
      description?: string;
    }
  | {
      type: 'entrega:deleteCone';
      fecha: string;
      slot: string;
      coneId: string;
      adminOverrideLock?: boolean;
    }
  | {
      type: 'entrega:setDelayed';
      fecha: string;
      slot: string;
      coneId: string;
      delayed: boolean;
    }
  | {
      type: 'entrega:setDelayedFromSlot';
      fecha: string;
      fromSlot: string;
    }
  | {
      type: 'entrega:markWorkedInShop';
      fecha: string;
      slot: string;
      coneId: string;
      comment?: string;
      noWash?: boolean;
    }
  | {
      type: 'entrega:unmarkWorkedInShop';
      fecha: string;
      slot: string;
      coneId: string;
    }
  | {
      type: 'entrega:markReleasedToWash';
      fecha: string;
      slot: string;
      coneId: string;
      comment?: string;
    }
  | {
      type: 'entrega:unmarkReleasedToWash';
      fecha: string;
      slot: string;
      coneId: string;
    }
  | {
      type: 'entrega:addConeStatusComment';
      fecha: string;
      slot: string;
      coneId: string;
      comment: string;
    }
  | {
      type: 'entrega:releaseYellowCone';
      fecha: string;
      slot: string;
      coneId: string;
      comment: string;
      washStatus?: 'to_wash' | 'no_wash';
    }
  | {
      type: 'entrega:setYellowConeName';
      fecha: string;
      slot: string;
      coneId: string;
      customName: string;
    }
  | {
      type: 'notification:deleteForMe';
      notificationId: string;
    }
  | {
      type: 'notification:reply';
      notificationId: string;
      message: string;
    }
  | {
      type: 'schedule:toggleSpecialDeliveries';
      fecha: string;
      enabled: boolean;
    }
  | {
      type: 'schedule:setCustom';
      fecha: string;
      startHour: string;
      endHour: string;
    }
  | {
      type: 'schedule:removeCustom';
      fecha: string;
    }
  | {
      type: 'whatsapp:upsertContact';
      id?: string;
      name: string;
      phone: string;
      editorId?: string | null;
      defaultMessage?: string;
    }
  | {
      type: 'whatsapp:deleteContact';
      id: string;
    }
  | { type: 'entrega:clearDay'; fecha: string }
  | { type: 'entrega:restoreCones'; entries: ConeBackupEntry[] };

export type WsClientMessage =
  | {
      type: 'join';
      boardId: string;
      clientId: string;
      label: string;
      viewMode: ViewMode;
      requestedRole?: 'admin' | 'projector' | 'editor' | 'controlista' | 'gerente' | null;
      requestedEditorId?: string | null;
      accessToken?: string | null;
      adminSessionToken?: string | null;
    }
  | { type: 'action'; action: BoardAction }
  | { type: 'role:claimProjector' }
  | { type: 'role:releaseProjector' }
  | { type: 'presence:setLabel'; label: string }
  | { type: 'ping' };

export type WsServerMessage =
  | {
      type: 'sync';
      state: BoardState;
      presence: PresenceInfo;
      notice?: string;
      notifications?: DeliveryNotification[];
      serverVersion?: string;
    }
  | { type: 'presence'; presence: PresenceInfo }
  | { type: 'notification'; notification: DeliveryNotification }
  | { type: 'error'; message: string }
  | { type: 'pong' };
