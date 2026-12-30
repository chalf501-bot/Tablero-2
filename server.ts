import crypto from 'crypto';
import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import * as webpush from 'web-push';
import { WebSocket, WebSocketServer } from 'ws';
import { buildNotificationDisplayPayload } from './shared/notificationPayload.ts';
import {
  DEFAULT_EDITORS,
  EDITOR_SLOTS,
  applyBoardAction,
  appointmentKey,
  BOARD_TIMEZONE,
  canRoleManageAppointments,
  canRoleManageSpecialSchedules,
  canRoleManageUsersAndLinks,
  canRoleReceiveNotifications,
  canRoleToggleSpecialDeliveries,
  canRoleUploadExcel,
  checkAndEmitDeliveryReminders,
  createInitialBoardState,
  ensureDefaultWhatsappDirectory,
  filterEntregasForRole,
  getAutoPurgeCutoffDate,
  getEditorDisplayName,
  isConeWorkedOrReleased,
  makeConeKey,
  mergeDailyOrderLogs,
  normalizePubColumns,
  purgeExpiredBoardData,
  sanitizeBoardId,
  sanitizeControlistaId,
  sanitizeEditorId,
  sanitizeGerenteId,
  sanitizeTime,
  syncDailyOrderLogFromEntregas,
  todayIsoDate,
} from './shared/boardLogic.ts';
import type {
  AccessConfigPublicView,
  BoardState,
  ClientRole,
  ConeBackupEntry,
  ConeEntry,
  ConnectedUser,
  ControlistaPermissionConfig,
  DailyOrderRecord,
  DeliveryNotification,
  EditorPermissionConfig,
  GerentePermissionConfig,
  PresenceInfo,
  ViewMode,
  WsClientMessage,
  WsServerMessage,
} from './shared/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const DIST_PATH = path.resolve(__dirname, 'dist');
const IS_PROD =
  process.env.NODE_ENV === 'production' ||
  (process.env.NODE_ENV !== 'development' && fs.existsSync(path.join(DIST_PATH, 'index.html')));

const DATA_DIR = path.resolve(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'boards.json');
const ENTREGAS_PERMANENT_FILE = path.join(DATA_DIR, 'entregas-permanent.json');
const CITAS_PERMANENT_FILE = path.join(DATA_DIR, 'citas-permanent.json');
const NOTIFICATIONS_PERMANENT_FILE = path.join(DATA_DIR, 'notifications-permanent.json');
const REMOVED_CONES_PERMANENT_FILE = path.join(DATA_DIR, 'removed-cones-permanent.json');
const ORDERS_PERMANENT_FILE = path.join(DATA_DIR, 'orders-permanent.json');
const BOARD_CONFIG_PERMANENT_FILE = path.join(DATA_DIR, 'board-config-permanent.json');
const LEGACY_BACKUP_FILE = path.join(DATA_DIR, 'entregas-backup.json');
const ACCESS_CONFIG_FILE = path.join(DATA_DIR, 'access-config.json');
const ACCESS_CONFIG_PERMANENT_FILE = path.join(DATA_DIR, 'access-config-permanent.json');
const VAPID_KEYS_FILE = path.join(DATA_DIR, 'vapid-keys.json');
const PUSH_SUBS_FILE = path.join(DATA_DIR, 'push-subscriptions.json');
const PUSH_SUBS_PERMANENT_FILE = path.join(DATA_DIR, 'push-subscriptions-permanent.json');
const SNAPSHOTS_DIR = path.join(DATA_DIR, 'backups');

const PROJECTOR_GRACE_MS = 6000;
const BOARD_TZ = process.env.BOARD_TZ || BOARD_TIMEZONE;
const AUTO_PURGE_INTERVAL_MS = 15000;
const MAX_ADMIN_SESSIONS = 50;
const ADMIN_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SNAPSHOTS = 40;

function computeAppVersion(): string {
  const envVer = (process.env.BUILD_VERSION || process.env.K_REVISION || '').trim();
  if (envVer) return envVer;
  const hash = crypto.createHash('sha256');
  const candidates = [
    path.join(DIST_PATH, 'index.html'),
    path.resolve(__dirname, 'src', 'App.tsx'),
    path.resolve(__dirname, 'shared', 'boardLogic.ts'),
    path.resolve(__dirname, 'server.ts'),
  ];
  let readAny = false;
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        hash.update(fs.readFileSync(file));
        readAny = true;
      }
    } catch {
      // Ignore unreadable candidates
    }
  }
  if (!readAny) return `boot-${Date.now()}`;
  return hash.digest('hex').slice(0, 16);
}

const APP_VERSION = computeAppVersion();

interface BoardAccessConfig {
  adminToken: string;
  projectorToken: string;
  controlistaToken: string;
  gerenteToken?: string;
  editorTokens: Record<string, string>;
  editors: Record<string, EditorPermissionConfig>;
  extraControlistaTokens?: Record<string, string>;
  extraControlistas?: Record<string, ControlistaPermissionConfig>;
  extraGerenteTokens?: Record<string, string>;
  extraGerentes?: Record<string, GerentePermissionConfig>;
  projectorCanUploadExcel: boolean;
  controlistaCanManageSchedules?: boolean;
  controlistaNotificationsEnabled?: boolean;
  gerenteNotificationsEnabled?: boolean;
  projectorNotificationsEnabled?: boolean;
}

interface GlobalAccessConfig {
  adminPasswordSalt?: string;
  adminPasswordHash?: string;
  boards: Record<string, BoardAccessConfig>;
}

interface AdminSession {
  token: string;
  boardId: string;
  createdAt: number;
  expiresAt: number;
}

interface ClientSession {
  ws: WebSocket;
  boardId: string;
  clientId: string;
  label: string;
  viewMode: ViewMode;
  role: ClientRole;
  editorId: string | null;
  tokenUsed: string | null;
  connectedAt: number;
  isAlive: boolean;
}

interface ProjectorSeat {
  clientId: string;
  label: string;
}

const boards = new Map<string, BoardState>();
const roomClients = new Map<string, Set<ClientSession>>();
const projectorSeats = new Map<string, ProjectorSeat | null>();
const projectorReleaseTimers = new Map<string, ReturnType<typeof setTimeout>>();
const adminSessions = new Map<string, AdminSession>();

let accessConfig: GlobalAccessConfig = { boards: {} };
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function generateToken(bytes = 20): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function writeFileAtomic(filePath: string, content: string) {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmp = `${filePath}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, content, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
}

/**
 * Fixed, immutable access tokens for the team's active WhatsApp links on board "principal".
 * By rule these tokens must stay constant across restarts, deploys, and publishes.
 */
const LOCKED_PRINCIPAL_TOKENS = {
  controlista: 'S8CWKjm1fTv5c2riYtwH8kc57j4',
  editors: {
    'editor-1': 'wM8dq7lnFROzlewX_oSPW9QXgdA', // Feliciana
    'editor-2': 'b5nC_tPlhzhSfsiRFEQdbAyk6KQ', // Orlando
    'editor-3': 'OYXGmeDt2we8uvxpGApFxWX-IMs', // Beatriz (Betty)
    'editor-4': 'uBe1FBUKYOCugIxF8Zu9yyxBlhM', // Bryan
  } as Record<string, string>,
} as const;

function applyLockedPrincipalTokens(safeId: string, cfg: BoardAccessConfig): boolean {
  if (safeId !== 'principal') return false;
  let dirty = false;
  if (cfg.controlistaToken !== LOCKED_PRINCIPAL_TOKENS.controlista) {
    cfg.controlistaToken = LOCKED_PRINCIPAL_TOKENS.controlista;
    dirty = true;
  }
  if (!cfg.editorTokens || typeof cfg.editorTokens !== 'object') {
    cfg.editorTokens = {};
    dirty = true;
  }
  for (const [slot, fixedToken] of Object.entries(LOCKED_PRINCIPAL_TOKENS.editors)) {
    if (cfg.editorTokens[slot] !== fixedToken) {
      cfg.editorTokens[slot] = fixedToken;
      dirty = true;
    }
  }
  return dirty;
}

function createDefaultBoardAccess(safeId = 'principal'): BoardAccessConfig {
  const editorTokens: Record<string, string> = {};
  const editors: Record<string, EditorPermissionConfig> = {};
  for (const def of DEFAULT_EDITORS) {
    editorTokens[def.id] =
      safeId === 'principal' && LOCKED_PRINCIPAL_TOKENS.editors[def.id]
        ? LOCKED_PRINCIPAL_TOKENS.editors[def.id]
        : generateToken();
    editors[def.id] = {
      id: def.id,
      name: def.name,
      canPlaceCones: true,
      canUploadExcel: def.canUploadExcel,
      canToggleSpecialDeliveries: def.id === 'editor-1' || def.id === 'editor-3',
      notificationsEnabled: true,
      enabled: true,
    };
  }
  return {
    adminToken: generateToken(24),
    projectorToken: generateToken(),
    controlistaToken:
      safeId === 'principal' ? LOCKED_PRINCIPAL_TOKENS.controlista : generateToken(),
    gerenteToken: generateToken(),
    editorTokens,
    editors,
    projectorCanUploadExcel: false,
    controlistaCanManageSchedules: true,
    controlistaNotificationsEnabled: true,
    gerenteNotificationsEnabled: true,
    projectorNotificationsEnabled: true,
  };
}

function saveAccessConfig() {
  try {
    const serialized = JSON.stringify(accessConfig, null, 2);
    writeFileAtomic(ACCESS_CONFIG_FILE, serialized);
    // Secondary permanent backup so user links, tokens, and permissions survive updates/migrations
    writeFileAtomic(ACCESS_CONFIG_PERMANENT_FILE, serialized);
  } catch (err) {
    console.warn('Could not persist access config:', err);
  }
}

function mergeMissingAccessConfig(source: GlobalAccessConfig) {
  if (!source || typeof source !== 'object') return;
  if (!accessConfig.adminPasswordSalt && source.adminPasswordSalt) {
    accessConfig.adminPasswordSalt = source.adminPasswordSalt;
  }
  if (!accessConfig.adminPasswordHash && source.adminPasswordHash) {
    accessConfig.adminPasswordHash = source.adminPasswordHash;
  }
  if (!source.boards || typeof source.boards !== 'object') return;
  for (const [boardId, srcBoard] of Object.entries(source.boards)) {
    if (!srcBoard || typeof srcBoard !== 'object') continue;
    if (!accessConfig.boards[boardId]) {
      accessConfig.boards[boardId] = srcBoard;
      continue;
    }
    const dst = accessConfig.boards[boardId];
    if (!dst.adminToken && srcBoard.adminToken) dst.adminToken = srcBoard.adminToken;
    if (!dst.projectorToken && srcBoard.projectorToken) dst.projectorToken = srcBoard.projectorToken;
    if (!dst.controlistaToken && srcBoard.controlistaToken) {
      dst.controlistaToken = srcBoard.controlistaToken;
    }
    if (!dst.gerenteToken && srcBoard.gerenteToken) {
      dst.gerenteToken = srcBoard.gerenteToken;
    }
    if (srcBoard.editorTokens && typeof srcBoard.editorTokens === 'object') {
      if (!dst.editorTokens) dst.editorTokens = {};
      for (const [edId, tok] of Object.entries(srcBoard.editorTokens)) {
        if (!dst.editorTokens[edId] && tok) dst.editorTokens[edId] = tok;
      }
    }
    if (srcBoard.editors && typeof srcBoard.editors === 'object') {
      if (!dst.editors) dst.editors = {};
      for (const [edId, edCfg] of Object.entries(srcBoard.editors)) {
        if (!dst.editors[edId] && edCfg) dst.editors[edId] = edCfg;
      }
    }
    if (srcBoard.extraControlistaTokens && typeof srcBoard.extraControlistaTokens === 'object') {
      if (!dst.extraControlistaTokens) dst.extraControlistaTokens = {};
      for (const [cId, tok] of Object.entries(srcBoard.extraControlistaTokens)) {
        if (!dst.extraControlistaTokens[cId] && tok) dst.extraControlistaTokens[cId] = tok;
      }
    }
    if (srcBoard.extraControlistas && typeof srcBoard.extraControlistas === 'object') {
      if (!dst.extraControlistas) dst.extraControlistas = {};
      for (const [cId, cCfg] of Object.entries(srcBoard.extraControlistas)) {
        if (!dst.extraControlistas[cId] && cCfg) dst.extraControlistas[cId] = cCfg;
      }
    }
    if (srcBoard.extraGerenteTokens && typeof srcBoard.extraGerenteTokens === 'object') {
      if (!dst.extraGerenteTokens) dst.extraGerenteTokens = {};
      for (const [gId, tok] of Object.entries(srcBoard.extraGerenteTokens)) {
        if (!dst.extraGerenteTokens[gId] && tok) dst.extraGerenteTokens[gId] = tok;
      }
    }
    if (srcBoard.extraGerentes && typeof srcBoard.extraGerentes === 'object') {
      if (!dst.extraGerentes) dst.extraGerentes = {};
      for (const [gId, gCfg] of Object.entries(srcBoard.extraGerentes)) {
        if (!dst.extraGerentes[gId] && gCfg) dst.extraGerentes[gId] = gCfg;
      }
    }
  }
}

function loadAccessConfig() {
  try {
    if (fs.existsSync(ACCESS_CONFIG_FILE)) {
      const raw = fs.readFileSync(ACCESS_CONFIG_FILE, 'utf8');
      const parsed = JSON.parse(raw) as GlobalAccessConfig;
      if (parsed && typeof parsed === 'object') {
        accessConfig = {
          adminPasswordSalt: parsed.adminPasswordSalt,
          adminPasswordHash: parsed.adminPasswordHash,
          boards: parsed.boards && typeof parsed.boards === 'object' ? parsed.boards : {},
        };
      }
    }
  } catch (err) {
    console.warn('Could not load access config:', err);
  }
  // Safe idempotent recovery of any missing boards/users/tokens from permanent backup
  try {
    if (fs.existsSync(ACCESS_CONFIG_PERMANENT_FILE)) {
      const rawBackup = fs.readFileSync(ACCESS_CONFIG_PERMANENT_FILE, 'utf8');
      const parsedBackup = JSON.parse(rawBackup) as GlobalAccessConfig;
      mergeMissingAccessConfig(parsedBackup);
    }
  } catch (err) {
    console.warn('Could not recover access config backup:', err);
  }
  // Ensure principal board access config exists
  getOrCreateBoardAccess('principal');
}

function getOrCreateBoardAccess(boardId: string): BoardAccessConfig {
  const safeId = sanitizeBoardId(boardId);
  let cfg = accessConfig.boards[safeId];
  let dirty = false;
  if (!cfg) {
    cfg = createDefaultBoardAccess(safeId);
    accessConfig.boards[safeId] = cfg;
    dirty = true;
  } else {
    if (!cfg.adminToken) {
      cfg.adminToken = generateToken(24);
      dirty = true;
    }
    if (!cfg.projectorToken) {
      cfg.projectorToken = generateToken();
      dirty = true;
    }
    if (!cfg.controlistaToken) {
      cfg.controlistaToken = generateToken();
      dirty = true;
    }
    if (!cfg.gerenteToken) {
      cfg.gerenteToken = generateToken();
      dirty = true;
    }
    if (!cfg.editorTokens || typeof cfg.editorTokens !== 'object') {
      cfg.editorTokens = {};
      dirty = true;
    }
    if (!cfg.editors || typeof cfg.editors !== 'object') {
      cfg.editors = {};
      dirty = true;
    }
    if (typeof cfg.projectorCanUploadExcel !== 'boolean') {
      cfg.projectorCanUploadExcel = false;
      dirty = true;
    }
    if (typeof cfg.controlistaCanManageSchedules !== 'boolean') {
      cfg.controlistaCanManageSchedules = true;
      dirty = true;
    }
    if (typeof cfg.gerenteNotificationsEnabled !== 'boolean') {
      cfg.gerenteNotificationsEnabled = true;
      dirty = true;
    }
    for (const def of DEFAULT_EDITORS) {
      if (!cfg.editorTokens[def.id]) {
        cfg.editorTokens[def.id] = generateToken();
        dirty = true;
      }
      if (!cfg.editors[def.id]) {
        cfg.editors[def.id] = {
          id: def.id,
          name: def.name,
          canPlaceCones: true,
          canUploadExcel: def.canUploadExcel,
          canToggleSpecialDeliveries: def.id === 'editor-1' || def.id === 'editor-3',
          enabled: true,
        };
        dirty = true;
      } else if (typeof cfg.editors[def.id].canToggleSpecialDeliveries !== 'boolean') {
        cfg.editors[def.id].canToggleSpecialDeliveries =
          def.id === 'editor-1' || def.id === 'editor-3';
        dirty = true;
      }
    }
  }
  if (applyLockedPrincipalTokens(safeId, cfg)) {
    dirty = true;
  }
  if (dirty) saveAccessConfig();
  return cfg;
}

function getAllEditorIds(cfg: BoardAccessConfig): string[] {
  const seen = new Set<string>(EDITOR_SLOTS);
  const extras: string[] = [];
  for (const key of Object.keys(cfg.editors || {})) {
    const clean = sanitizeEditorId(key);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      extras.push(clean);
    }
  }
  extras.sort((a, b) => Number(a.slice(7)) - Number(b.slice(7)));
  return [...EDITOR_SLOTS, ...extras];
}

function getAllExtraControlistaIds(cfg: BoardAccessConfig): string[] {
  const ids: string[] = [];
  for (const key of Object.keys(cfg.extraControlistas || {})) {
    const clean = sanitizeControlistaId(key);
    if (clean && clean !== 'controlista' && !ids.includes(clean)) {
      ids.push(clean);
    }
  }
  ids.sort((a, b) => Number(a.slice(12)) - Number(b.slice(12)));
  return ids;
}

function getAllExtraGerenteIds(cfg: BoardAccessConfig): string[] {
  const ids: string[] = [];
  for (const key of Object.keys(cfg.extraGerentes || {})) {
    const clean = sanitizeGerenteId(key);
    if (clean && clean !== 'gerente' && !ids.includes(clean)) {
      ids.push(clean);
    }
  }
  ids.sort((a, b) => Number(a.slice(8)) - Number(b.slice(8)));
  return ids;
}

function getEditorMaps(boardId: string) {
  const cfg = getOrCreateBoardAccess(boardId);
  const editorNames: Record<string, string> = {};
  const editorExcelFlags: Record<string, boolean> = {};
  const editorSpecialFlags: Record<string, boolean> = {};
  for (const id of getAllEditorIds(cfg)) {
    const e = cfg.editors[id];
    if (e) {
      editorNames[id] = e.name;
      editorExcelFlags[id] = Boolean(e.canUploadExcel);
      editorSpecialFlags[id] =
        typeof e.canToggleSpecialDeliveries === 'boolean'
          ? e.canToggleSpecialDeliveries
          : id === 'editor-1' || id === 'editor-3';
    }
  }
  return { cfg, editorNames, editorExcelFlags, editorSpecialFlags };
}

function isEnvAdminPasscodeActive(): boolean {
  return Boolean(process.env.ADMIN_PASSCODE && process.env.ADMIN_PASSCODE.trim().length > 0);
}

function isAdminCredentialConfigured(): boolean {
  return (
    isEnvAdminPasscodeActive() ||
    Boolean(accessConfig.adminPasswordSalt && accessConfig.adminPasswordHash)
  );
}

function verifyAdminPassword(candidate: string): boolean {
  const trimmed = candidate || '';
  if (!trimmed) return false;
  if (isEnvAdminPasscodeActive()) {
    return safeEqual(trimmed, process.env.ADMIN_PASSCODE!.trim());
  }
  if (accessConfig.adminPasswordSalt && accessConfig.adminPasswordHash) {
    const { hash } = hashPassword(trimmed, accessConfig.adminPasswordSalt);
    return safeEqual(hash, accessConfig.adminPasswordHash);
  }
  return false;
}

function createAdminSession(boardId: string): AdminSession {
  const now = Date.now();
  // Prune expired sessions
  for (const [k, s] of adminSessions.entries()) {
    if (s.expiresAt <= now) adminSessions.delete(k);
  }
  if (adminSessions.size >= MAX_ADMIN_SESSIONS) {
    const oldestKey = adminSessions.keys().next().value;
    if (oldestKey) adminSessions.delete(oldestKey);
  }
  const session: AdminSession = {
    token: generateToken(24),
    boardId: sanitizeBoardId(boardId),
    createdAt: now,
    expiresAt: now + ADMIN_SESSION_TTL_MS,
  };
  adminSessions.set(session.token, session);
  return session;
}

function isValidAdminSessionToken(
  token: string | null | undefined,
  expectedBoardId?: string
): boolean {
  if (!token) return false;
  const s = adminSessions.get(token);
  if (!s) return false;
  if (s.expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return false;
  }
  if (expectedBoardId && s.boardId !== sanitizeBoardId(expectedBoardId)) {
    return false;
  }
  return true;
}

function getBaseShareOrigin(req: express.Request): string {
  const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envAppUrl) {
    return envAppUrl.replace('://ais-dev-', '://ais-pre-');
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`).split(',')[0].trim();
  return `${proto}://${host}`.replace('://ais-dev-', '://ais-pre-');
}

function buildPublicAccessView(boardId: string, baseOrigin: string): AccessConfigPublicView {
  const safeId = sanitizeBoardId(boardId);
  const encodedBoard = encodeURIComponent(safeId);
  const cfg = getOrCreateBoardAccess(safeId);
  const base = `${baseOrigin}/`;
  const allEditorIds = getAllEditorIds(cfg);
  const extraCtrlIds = getAllExtraControlistaIds(cfg);
  const extraGerenteIds = getAllExtraGerenteIds(cfg);
  return {
    adminConfigured: isAdminCredentialConfigured(),
    projectorCanUploadExcel: Boolean(cfg.projectorCanUploadExcel),
    controlistaCanManageSchedules: cfg.controlistaCanManageSchedules !== false,
    controlistaNotificationsEnabled: cfg.controlistaNotificationsEnabled !== false,
    gerenteNotificationsEnabled: cfg.gerenteNotificationsEnabled !== false,
    projectorNotificationsEnabled: cfg.projectorNotificationsEnabled !== false,
    editors: allEditorIds.map((id) => ({
      ...cfg.editors[id],
      notificationsEnabled: cfg.editors[id]?.notificationsEnabled !== false,
    })),
    extraControlistas: extraCtrlIds.map((id) => ({
      ...cfg.extraControlistas![id],
      canManageSchedules: cfg.extraControlistas![id]?.canManageSchedules !== false,
      notificationsEnabled: cfg.extraControlistas![id]?.notificationsEnabled !== false,
      enabled: cfg.extraControlistas![id]?.enabled !== false,
    })),
    extraGerentes: extraGerenteIds.map((id) => ({
      ...cfg.extraGerentes![id],
      notificationsEnabled: cfg.extraGerentes![id]?.notificationsEnabled !== false,
      enabled: cfg.extraGerentes![id]?.enabled !== false,
    })),
    links: {
      adminUrl: `${base}?tablero=${encodedBoard}&rol=admin&token=${encodeURIComponent(cfg.adminToken)}`,
      projectorUrl: `${base}?tablero=${encodedBoard}&rol=proyector&token=${encodeURIComponent(cfg.projectorToken)}`,
      controlistaUrl: `${base}?tablero=${encodedBoard}&rol=controlista&token=${encodeURIComponent(cfg.controlistaToken)}`,
      gerenteUrl: `${base}?tablero=${encodedBoard}&rol=gerente&token=${encodeURIComponent(cfg.gerenteToken || '')}`,
      publicUrl: `${base}?tablero=${encodedBoard}&modo=publico#publico`,
      editorLinks: allEditorIds.map((id) => {
        const slotNum = id.replace('editor-', '');
        const locked = safeId === 'principal' && Boolean(LOCKED_PRINCIPAL_TOKENS.editors[id]);
        return {
          id,
          name: cfg.editors[id]?.name || getEditorDisplayName(id),
          url: `${base}?tablero=${encodedBoard}&rol=editor&editor=${slotNum}&token=${encodeURIComponent(cfg.editorTokens[id])}`,
          canUploadExcel: Boolean(cfg.editors[id]?.canUploadExcel),
          canToggleSpecialDeliveries: Boolean(cfg.editors[id]?.canToggleSpecialDeliveries),
          notificationsEnabled: cfg.editors[id]?.notificationsEnabled !== false,
          enabled: cfg.editors[id]?.enabled !== false,
          locked,
        };
      }),
      extraControlistaLinks: extraCtrlIds.map((id) => ({
        id,
        name: cfg.extraControlistas![id]?.name || 'Controlista',
        url: `${base}?tablero=${encodedBoard}&rol=controlista&token=${encodeURIComponent(cfg.extraControlistaTokens?.[id] || '')}`,
        canManageSchedules: cfg.extraControlistas![id]?.canManageSchedules !== false,
        notificationsEnabled: cfg.extraControlistas![id]?.notificationsEnabled !== false,
        enabled: cfg.extraControlistas![id]?.enabled !== false,
      })),
      extraGerenteLinks: extraGerenteIds.map((id) => ({
        id,
        name: cfg.extraGerentes![id]?.name || 'Gerente',
        url: `${base}?tablero=${encodedBoard}&rol=gerente&token=${encodeURIComponent(cfg.extraGerenteTokens?.[id] || '')}`,
        notificationsEnabled: cfg.extraGerentes![id]?.notificationsEnabled !== false,
        enabled: cfg.extraGerentes![id]?.enabled !== false,
      })),
    },
  };
}

function isClientNotificationsEnabled(
  boardId: string,
  role: ClientRole,
  editorId: string | null
): boolean {
  if (role === 'public') return false;
  if (role === 'admin') return true;
  const cfg = getOrCreateBoardAccess(boardId);
  if (role === 'controlista') {
    if (editorId && editorId !== 'controlista' && cfg.extraControlistas?.[editorId]) {
      return cfg.extraControlistas[editorId].notificationsEnabled !== false;
    }
    return cfg.controlistaNotificationsEnabled !== false;
  }
  if (role === 'gerente') {
    if (editorId && editorId !== 'gerente' && cfg.extraGerentes?.[editorId]) {
      return cfg.extraGerentes[editorId].notificationsEnabled !== false;
    }
    return cfg.gerenteNotificationsEnabled !== false;
  }
  if (role === 'projector') return cfg.projectorNotificationsEnabled !== false;
  if (role === 'editor') {
    if (!editorId) return false;
    return cfg.editors[editorId]?.notificationsEnabled !== false;
  }
  return false;
}

function isAdminAuthorized(req: express.Request, boardId: string): boolean {
  const authHeader = String(req.headers.authorization || '');
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (isValidAdminSessionToken(bearer, boardId)) return true;
  }
  const adminTokenHeader = String(req.headers['x-admin-token'] || '').trim();
  if (adminTokenHeader) {
    const cfg = getOrCreateBoardAccess(boardId);
    if (safeEqual(adminTokenHeader, cfg.adminToken)) return true;
  }
  return false;
}

function buildPermanentLedger(): Record<string, ConeBackupEntry[]> {
  const ledger: Record<string, ConeBackupEntry[]> = {};
  const nowMs = Date.now();
  for (const [id, st] of boards.entries()) {
    const entries: ConeBackupEntry[] = [];
    for (const [fecha, dayMap] of Object.entries(st.entregas || {})) {
      for (const [slot, list] of Object.entries(dayMap || {})) {
        if (!Array.isArray(list)) continue;
        for (const cone of list) {
          const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : st.updatedAt || nowMs;
          entries.push({ fecha, slot, cone: { ...cone, addedAt } });
        }
      }
    }
    ledger[id] = entries;
  }
  return ledger;
}

function buildPermanentCitasLedger(): Record<
  string,
  {
    fecha: string;
    citas: BoardState['citas'];
    reprog: BoardState['reprog'];
    removedCitas: Record<string, number>;
    updatedAt: number;
  }
> {
  const ledger: Record<
    string,
    {
      fecha: string;
      citas: BoardState['citas'];
      reprog: BoardState['reprog'];
      removedCitas: Record<string, number>;
      updatedAt: number;
    }
  > = {};
  for (const [id, st] of boards.entries()) {
    ledger[id] = {
      fecha: st.fecha,
      citas: Array.isArray(st.citas) ? st.citas : [],
      reprog: Array.isArray(st.reprog) ? st.reprog : [],
      removedCitas: st.removedCitas && typeof st.removedCitas === 'object' ? st.removedCitas : {},
      updatedAt: st.updatedAt || Date.now(),
    };
  }
  return ledger;
}

function buildPermanentNotificationsLedger() {
  const ledger: Record<
    string,
    {
      notifications: DeliveryNotification[];
      sentReminders: Record<string, number>;
      dismissedNotifications: Record<string, Record<string, number>>;
      updatedAt: number;
    }
  > = {};
  for (const [id, st] of boards.entries()) {
    ledger[id] = {
      notifications: Array.isArray(st.notifications) ? st.notifications : [],
      sentReminders: st.sentReminders && typeof st.sentReminders === 'object' ? st.sentReminders : {},
      dismissedNotifications:
        st.dismissedNotifications && typeof st.dismissedNotifications === 'object'
          ? st.dismissedNotifications
          : {},
      updatedAt: st.updatedAt || Date.now(),
    };
  }
  return ledger;
}

function buildPermanentRemovedConesLedger(): Record<string, Record<string, number>> {
  const ledger: Record<string, Record<string, number>> = {};
  for (const [id, st] of boards.entries()) {
    ledger[id] = st.removedCones && typeof st.removedCones === 'object' ? st.removedCones : {};
  }
  return ledger;
}

function buildPermanentOrdersLedger(): Record<string, Record<string, Record<string, DailyOrderRecord>>> {
  const ledger: Record<string, Record<string, Record<string, DailyOrderRecord>>> = {};
  for (const [id, st] of boards.entries()) {
    ledger[id] = st.dailyOrderLog && typeof st.dailyOrderLog === 'object' ? st.dailyOrderLog : {};
  }
  return ledger;
}

interface PermanentBoardConfigEntry {
  pub: number[];
  sound: number;
  entW: number;
  customSchedules: BoardState['customSchedules'];
  specialDeliveriesDates: BoardState['specialDeliveriesDates'];
  whatsappDirectory: BoardState['whatsappDirectory'];
  updatedAt: number;
}

function buildPermanentBoardConfigLedger(): Record<string, PermanentBoardConfigEntry> {
  const ledger: Record<string, PermanentBoardConfigEntry> = {};
  for (const [id, st] of boards.entries()) {
    ledger[id] = {
      pub: normalizePubColumns(st.pub),
      sound: st.sound ? 1 : 0,
      entW: typeof st.entW === 'number' ? st.entW : 0.24,
      customSchedules:
        st.customSchedules && typeof st.customSchedules === 'object' ? st.customSchedules : {},
      specialDeliveriesDates:
        st.specialDeliveriesDates && typeof st.specialDeliveriesDates === 'object'
          ? st.specialDeliveriesDates
          : {},
      whatsappDirectory: Array.isArray(st.whatsappDirectory) ? st.whatsappDirectory : [],
      updatedAt: st.updatedAt || Date.now(),
    };
  }
  return ledger;
}

function saveBoardsNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    const obj: Record<string, BoardState> = {};
    for (const [id, st] of boards.entries()) {
      st.pub = normalizePubColumns(st.pub);
      obj[id] = st;
    }
    // 1. Atomic write full board state
    writeFileAtomic(DATA_FILE, JSON.stringify(obj, null, 2));
    // 2. Atomic write permanent entregas ledger
    writeFileAtomic(ENTREGAS_PERMANENT_FILE, JSON.stringify(buildPermanentLedger(), null, 2));
    // 3. Atomic write permanent citas ledger
    writeFileAtomic(CITAS_PERMANENT_FILE, JSON.stringify(buildPermanentCitasLedger(), null, 2));
    // 4. Atomic write permanent notifications ledger
    writeFileAtomic(
      NOTIFICATIONS_PERMANENT_FILE,
      JSON.stringify(buildPermanentNotificationsLedger(), null, 2)
    );
    // 5. Atomic write permanent deleted-cone tombstones so deleted cones never resurrect
    writeFileAtomic(
      REMOVED_CONES_PERMANENT_FILE,
      JSON.stringify(buildPermanentRemovedConesLedger(), null, 2)
    );
    // 6. Atomic write independent daily order ledger (Cargadas never decreases on delete)
    writeFileAtomic(ORDERS_PERMANENT_FILE, JSON.stringify(buildPermanentOrdersLedger(), null, 2));
    // 7. Atomic write permanent board config (pub/O.R., sound, schedules, WhatsApp directory)
    writeFileAtomic(
      BOARD_CONFIG_PERMANENT_FILE,
      JSON.stringify(buildPermanentBoardConfigLedger(), null, 2)
    );
  } catch (err) {
    console.warn('Could not persist boards:', err);
  }
}

function writeEntregasSnapshot(boardId: string, reason: string) {
  try {
    const st = boards.get(boardId);
    if (!st) return;
    if (!fs.existsSync(SNAPSHOTS_DIR)) {
      fs.mkdirSync(SNAPSHOTS_DIR, { recursive: true });
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeReason = reason.replace(/[^a-z0-9_-]/gi, '').slice(0, 24) || 'snap';
    const file = path.join(SNAPSHOTS_DIR, `${sanitizeBoardId(boardId)}-${stamp}-${safeReason}.json`);
    writeFileAtomic(
      file,
      JSON.stringify({ boardId, reason, savedAt: Date.now(), entregas: st.entregas, removedCones: st.removedCones || {} }, null, 2)
    );
    const files = fs
      .readdirSync(SNAPSHOTS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    while (files.length > MAX_SNAPSHOTS) {
      const oldest = files.shift();
      if (oldest) {
        try {
          fs.unlinkSync(path.join(SNAPSHOTS_DIR, oldest));
        } catch {
          // Ignore cleanup errors
        }
      }
    }
  } catch (err) {
    console.warn('Could not write entregas snapshot:', err);
  }
}

function restoreFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const rawBackup = fs.readFileSync(filePath, 'utf8');
    const backup = JSON.parse(rawBackup) as Record<string, ConeBackupEntry[]>;
    for (const [boardId, entries] of Object.entries(backup)) {
      if (!Array.isArray(entries) || entries.length === 0) continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      applyBoardAction(
        state,
        { type: 'entrega:restoreCones', entries },
        'Respaldo Permanente',
        'admin',
        'admin'
      );
    }
  } catch (err) {
    console.warn(`Could not restore entregas from ${path.basename(filePath)}:`, err);
  }
}

function restoreRemovedConesFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, Record<string, number>>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [boardId, map] of Object.entries(parsed)) {
      if (!map || typeof map !== 'object') continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      if (!state.removedCones || typeof state.removedCones !== 'object') {
        state.removedCones = {};
      }
      for (const [key, deletedAt] of Object.entries(map)) {
        if (typeof deletedAt === 'number' && deletedAt > (state.removedCones[key] || 0)) {
          state.removedCones[key] = deletedAt;
        }
      }
    }
  } catch (err) {
    console.warn(`Could not restore removedCones from ${path.basename(filePath)}:`, err);
  }
}

function purgeTombstonedConesFromMemory(state: BoardState) {
  const tombstones = state.removedCones;
  if (!tombstones || typeof tombstones !== 'object' || !state.entregas) return;
  for (const [fecha, dayMap] of Object.entries(state.entregas)) {
    if (!dayMap || typeof dayMap !== 'object') continue;
    let hasAnySlot = false;
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter((cone) => {
        if (!cone) return false;
        const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : 0;
        const idDel = cone.id ? tombstones[`id:${cone.id}`] : undefined;
        if (typeof idDel === 'number' && idDel >= addedAt - 1000) return false;
        const keyDel = tombstones[makeConeKey(fecha, slot, cone.color, Number(cone.number))];
        if (typeof keyDel === 'number' && keyDel >= addedAt - 1000) return false;
        return true;
      });
      if (kept.length > 0) {
        dayMap[slot] = kept;
        hasAnySlot = true;
      } else {
        delete dayMap[slot];
      }
    }
    if (!hasAnySlot) delete state.entregas[fecha];
  }
}

function restoreBoardConfigFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, PermanentBoardConfigEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [boardId, cfg] of Object.entries(parsed)) {
      if (!cfg || typeof cfg !== 'object') continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      const cfgTs = typeof cfg.updatedAt === 'number' ? cfg.updatedAt : 0;
      const stateTs = typeof state.updatedAt === 'number' ? state.updatedAt : 0;
      // Only let backup win for pub/sound/entW when backup is newer or current pub is malformed (< 7 entries)
      if (Array.isArray(cfg.pub) && (cfgTs >= stateTs || !Array.isArray(state.pub) || state.pub.length < 7)) {
        state.pub = normalizePubColumns(cfg.pub);
      }
      if (cfgTs > stateTs) {
        if (typeof cfg.sound === 'number') state.sound = cfg.sound ? 1 : 0;
        if (typeof cfg.entW === 'number' && cfg.entW >= 0.15 && cfg.entW <= 0.75) state.entW = cfg.entW;
      }
      // Always merge custom schedules keeping newest updatedAt per date
      if (cfg.customSchedules && typeof cfg.customSchedules === 'object') {
        if (!state.customSchedules || typeof state.customSchedules !== 'object') {
          state.customSchedules = {};
        }
        for (const [dateKey, entry] of Object.entries(cfg.customSchedules)) {
          if (!entry || typeof entry !== 'object') continue;
          const existing = state.customSchedules[dateKey];
          if (!existing || (entry.updatedAt || 0) > (existing.updatedAt || 0)) {
            state.customSchedules[dateKey] = entry;
          }
        }
      }
      if (cfg.specialDeliveriesDates && typeof cfg.specialDeliveriesDates === 'object') {
        if (!state.specialDeliveriesDates || typeof state.specialDeliveriesDates !== 'object') {
          state.specialDeliveriesDates = {};
        }
        for (const [dateKey, entry] of Object.entries(cfg.specialDeliveriesDates)) {
          if (!entry || typeof entry !== 'object') continue;
          const existing = state.specialDeliveriesDates[dateKey];
          if (!existing || (entry.updatedAt || 0) > (existing.updatedAt || 0)) {
            state.specialDeliveriesDates[dateKey] = entry;
          }
        }
      }
      if (Array.isArray(cfg.whatsappDirectory) && cfg.whatsappDirectory.length > 0) {
        if (!Array.isArray(state.whatsappDirectory) || state.whatsappDirectory.length === 0) {
          state.whatsappDirectory = cfg.whatsappDirectory;
        }
      }
    }
  } catch (err) {
    console.warn(`Could not restore board config from ${path.basename(filePath)}:`, err);
  }
}

function restoreOrdersFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<
      string,
      Record<string, Record<string, DailyOrderRecord>>
    >;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [boardId, log] of Object.entries(parsed)) {
      if (!log || typeof log !== 'object') continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      if (!state.dailyOrderLog || typeof state.dailyOrderLog !== 'object') {
        state.dailyOrderLog = {};
      }
      mergeDailyOrderLogs(state.dailyOrderLog, log);
    }
  } catch (err) {
    console.warn(`Could not restore dailyOrderLog from ${path.basename(filePath)}:`, err);
  }
}

function loadBoardsFromDisk() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      const raw = fs.readFileSync(DATA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, BoardState>;
      for (const [boardId, state] of Object.entries(parsed)) {
        if (state && typeof state === 'object' && Array.isArray(state.citas)) {
          const normalizedEntregas: BoardState['entregas'] = {};
          for (const [fecha, dayMap] of Object.entries(state.entregas || {})) {
            normalizedEntregas[fecha] = {};
            for (const [slot, list] of Object.entries(dayMap || {})) {
              if (!Array.isArray(list)) continue;
              normalizedEntregas[fecha][slot] = list.map((cone) => ({
                ...cone,
                addedAt:
                  typeof cone.addedAt === 'number' && cone.addedAt > 0
                    ? cone.addedAt
                    : state.updatedAt || Date.now(),
              }));
            }
          }
          const merged: BoardState = {
            ...createInitialBoardState(boardId),
            ...state,
            boardId,
            pub: normalizePubColumns(state.pub),
            entregas: normalizedEntregas,
            lastPurgeCutoff: state.lastPurgeCutoff,
            removedCones:
              state.removedCones && typeof state.removedCones === 'object' ? state.removedCones : {},
            removedCitas:
              state.removedCitas && typeof state.removedCitas === 'object' ? state.removedCitas : {},
            notifications: Array.isArray(state.notifications) ? state.notifications : [],
            sentReminders:
              state.sentReminders && typeof state.sentReminders === 'object'
                ? state.sentReminders
                : {},
            dismissedNotifications:
              state.dismissedNotifications && typeof state.dismissedNotifications === 'object'
                ? state.dismissedNotifications
                : {},
            specialDeliveriesDates:
              state.specialDeliveriesDates && typeof state.specialDeliveriesDates === 'object'
                ? state.specialDeliveriesDates
                : {},
            customSchedules:
              state.customSchedules && typeof state.customSchedules === 'object'
                ? state.customSchedules
                : {},
            whatsappDirectory: Array.isArray(state.whatsappDirectory)
              ? state.whatsappDirectory
              : [],
            dailyOrderLog:
              state.dailyOrderLog && typeof state.dailyOrderLog === 'object'
                ? state.dailyOrderLog
                : {},
          };
          ensureDefaultWhatsappDirectory(merged);
          boards.set(boardId, merged);
        }
      }
    }
  } catch (err) {
    console.warn('Could not load saved boards:', err);
  }

  // CRITICAL ORDER:
  // 1. Restore permanent tombstones FIRST and purge tombstoned cones so deleted cones NEVER resurrect.
  restoreRemovedConesFromPermanentLedger(REMOVED_CONES_PERMANENT_FILE);
  for (const state of boards.values()) {
    purgeTombstonedConesFromMemory(state);
  }
  // 2. Restore permanent board config (pub/O.R., sound, schedules, WhatsApp directory).
  restoreBoardConfigFromPermanentLedger(BOARD_CONFIG_PERMANENT_FILE);
  // 3. Migrate legacy backup cones & permanent entregas ledger (strictly respects tombstones loaded above).
  restoreFromPermanentLedger(LEGACY_BACKUP_FILE);
  restoreFromPermanentLedger(ENTREGAS_PERMANENT_FILE);
  // 4. Restore permanent citas & notifications ledgers.
  restoreCitasFromPermanentLedger(CITAS_PERMANENT_FILE);
  restoreNotificationsFromPermanentLedger(NOTIFICATIONS_PERMANENT_FILE);
  // 5. Restore independent daily order ledger and backfill any active cones not yet logged.
  restoreOrdersFromPermanentLedger(ORDERS_PERMANENT_FILE);
  for (const state of boards.values()) {
    state.pub = normalizePubColumns(state.pub);
    syncDailyOrderLogFromEntregas(state);
  }
}

function restoreNotificationsFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<
      string,
      {
        notifications?: DeliveryNotification[];
        sentReminders?: Record<string, number>;
        dismissedNotifications?: Record<string, Record<string, number>>;
      }
    >;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [boardId, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== 'object') continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      if (!Array.isArray(state.notifications)) state.notifications = [];
      const existingIds = new Set(state.notifications.map((n) => n?.id).filter(Boolean));
      // Build set of removed cone IDs so deleted cones do not resurrect stale alerts
      const removed = state.removedCones || {};
      if (Array.isArray(entry.notifications) && entry.notifications.length > 0) {
        for (const n of entry.notifications) {
          if (!n?.id || existingIds.has(n.id)) continue;
          if (n.coneId && typeof removed[`id:${n.coneId}`] === 'number' && removed[`id:${n.coneId}`] >= (n.createdAt || 0)) {
            continue;
          }
          state.notifications.push(n);
          existingIds.add(n.id);
        }
        state.notifications.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      }
      if (entry.sentReminders && typeof entry.sentReminders === 'object') {
        if (!state.sentReminders || typeof state.sentReminders !== 'object') {
          state.sentReminders = {};
        }
        for (const [key, ts] of Object.entries(entry.sentReminders)) {
          if (typeof ts === 'number' && !state.sentReminders[key]) {
            state.sentReminders[key] = ts;
          }
        }
      }
      if (entry.dismissedNotifications && typeof entry.dismissedNotifications === 'object') {
        if (!state.dismissedNotifications || typeof state.dismissedNotifications !== 'object') {
          state.dismissedNotifications = {};
        }
        for (const [actorKey, map] of Object.entries(entry.dismissedNotifications)) {
          if (!map || typeof map !== 'object') continue;
          if (!state.dismissedNotifications[actorKey]) state.dismissedNotifications[actorKey] = {};
          for (const [nid, ts] of Object.entries(map)) {
            if (typeof ts === 'number' && !state.dismissedNotifications[actorKey][nid]) {
              state.dismissedNotifications[actorKey][nid] = ts;
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn(`Could not restore notifications from ${path.basename(filePath)}:`, err);
  }
}

function restoreCitasFromPermanentLedger(filePath: string) {
  try {
    if (!fs.existsSync(filePath)) return;
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Record<
      string,
      {
        fecha?: string;
        citas?: BoardState['citas'];
        reprog?: BoardState['reprog'];
        removedCitas?: Record<string, number>;
      }
    >;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [boardId, entry] of Object.entries(parsed)) {
      if (!entry || !Array.isArray(entry.citas) || entry.citas.length === 0) continue;
      let state = boards.get(boardId);
      if (!state) {
        state = createInitialBoardState(boardId);
        boards.set(boardId, state);
      }
      if (entry.removedCitas && typeof entry.removedCitas === 'object') {
        if (!state.removedCitas || typeof state.removedCitas !== 'object') {
          state.removedCitas = {};
        }
        for (const [k, ts] of Object.entries(entry.removedCitas)) {
          if (typeof ts === 'number' && ts > (state.removedCitas[k] || 0)) {
            state.removedCitas[k] = ts;
          }
        }
      }
      applyBoardAction(
        state,
        { type: 'citas:restoreCitas', citas: entry.citas },
        'Respaldo Citas',
        'admin',
        'admin'
      );
    }
  } catch (err) {
    console.warn(`Could not restore citas from ${path.basename(filePath)}:`, err);
  }
}

function scheduleSaveBoards(immediate = false) {
  if (immediate) {
    saveBoardsNow();
    return;
  }
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveBoardsNow();
  }, 150);
}

function runAutoPurgeForBoard(boardId: string, state: BoardState, broadcast: boolean) {
  const res = purgeExpiredBoardData(state, new Date(), BOARD_TZ);
  if (res.dirty) {
    scheduleSaveBoards();
  }
  if (res.changed) {
    console.log(
      `Date advance [${boardId}] cutoff=${res.cutoffDate}: removed ${res.removedCitas} past citas, ${res.removedReprog} reprog (entregas permanently kept)`
    );
    if (broadcast) {
      broadcastSync(boardId, state);
    }
  }
}

function runAutoPurgeAllBoards(broadcast: boolean) {
  for (const [boardId, state] of boards.entries()) {
    runAutoPurgeForBoard(boardId, state, broadcast);
  }
}

function isReminderNotification(notif: DeliveryNotification): boolean {
  return (
    notif.kind === 'reminder_75m' ||
    notif.kind === 'reminder_60m' ||
    notif.kind === 'worked_check' ||
    notif.kind === 'yellow_status_due'
  );
}

function isMultiDayYellowControlistaNotif(notif: DeliveryNotification): boolean {
  return (
    notif.color === 'yellow' &&
    (notif.kind === 'yellow_status_due' ||
      notif.kind === 'yellow_status_comment' ||
      notif.kind === 'released' ||
      notif.kind === 'released_to_wash' ||
      notif.kind === 'worked_in_shop' ||
      notif.kind === 'worked_no_wash' ||
      notif.kind === 'delayed' ||
      notif.kind === 'cone_updated' ||
      notif.kind === 'status_reverted' ||
      notif.kind === 'reply')
  );
}

function isApsOnlyNotification(notif: DeliveryNotification): boolean {
  return notif.kind === 'delivery_check' || notif.kind === 'status_reverted';
}

function runDeliveryRemindersForBoard(boardId: string, state: BoardState, broadcast: boolean) {
  const { editorNames } = getEditorMaps(boardId);
  const emitted = checkAndEmitDeliveryReminders(state, new Date(), BOARD_TZ, editorNames);
  if (emitted.length === 0) return;

  scheduleSaveBoards(true);
  if (broadcast) {
    // Send live notification events BEFORE sync so clients never swallow them
    broadcastNotifications(boardId, emitted);
    // Sync state so both APS and Controlista see the permanent cone.history log immediately
    broadcastSync(boardId, state);
  }
}

function runDeliveryRemindersAllBoards(broadcast: boolean) {
  for (const [boardId, state] of boards.entries()) {
    runDeliveryRemindersForBoard(boardId, state, broadcast);
  }
}

function getOrCreateBoard(boardId: string): BoardState {
  const safeId = sanitizeBoardId(boardId);
  let state = boards.get(safeId);
  if (!state) {
    state = createInitialBoardState(safeId);
    boards.set(safeId, state);
    scheduleSaveBoards(true);
  } else {
    if (ensureDefaultWhatsappDirectory(state)) {
      scheduleSaveBoards(true);
    }
    runAutoPurgeForBoard(safeId, state, true);
  }
  return state;
}

function getRoomSet(boardId: string): Set<ClientSession> {
  let set = roomClients.get(boardId);
  if (!set) {
    set = new Set<ClientSession>();
    roomClients.set(boardId, set);
  }
  return set;
}

function isEditorDirectedNotification(notif: DeliveryNotification): boolean {
  return (
    notif.kind === 'worked_in_shop' ||
    notif.kind === 'worked_no_wash' ||
    notif.kind === 'released_to_wash' ||
    notif.kind === 'delivery_check' ||
    notif.kind === 'delayed' ||
    notif.kind === 'yellow_status_comment' ||
    notif.kind === 'released' ||
    notif.kind === 'status_reverted' ||
    notif.kind === 'reply'
  );
}

function isNotificationForEditor(
  notif: DeliveryNotification,
  editorId: string | null,
  role?: ClientRole
): boolean {
  if (!isEditorDirectedNotification(notif)) return false;
  const effectiveId = editorId || (role === 'projector' ? 'projector' : null);
  if (!effectiveId) return false;
  const target = notif.targetEditorId || notif.editorId;
  return target === effectiveId;
}

function findLiveConeInEntregas(
  entregas: BoardState['entregas'] | undefined,
  coneId?: string | null
): ConeEntry | null {
  if (!coneId || !entregas) return null;
  for (const dayMap of Object.values(entregas)) {
    if (!dayMap || typeof dayMap !== 'object') continue;
    for (const list of Object.values(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (cone?.id === coneId) return cone;
      }
    }
  }
  return null;
}

function isStaleControlistaReminder(
  notif: DeliveryNotification,
  entregas: BoardState['entregas'] | undefined
): boolean {
  if (!isReminderNotification(notif)) return false;
  if (!notif.coneId) return false;
  const liveCone = findLiveConeInEntregas(entregas, notif.coneId);
  if (!liveCone) return true;
  return isConeWorkedOrReleased(liveCone);
}

function filterNotificationsForRole(
  notifications: DeliveryNotification[] | undefined,
  role: ClientRole,
  editorId: string | null = null,
  dismissedNotifications?: Record<string, Record<string, number>>,
  entregas?: BoardState['entregas']
): DeliveryNotification[] {
  if (!Array.isArray(notifications)) return [];
  if (role === 'public') return [];
  const actorKey =
    role === 'editor' || role === 'projector'
      ? editorId || (role === 'projector' ? 'projector' : '')
      : role === 'controlista' || role === 'gerente'
      ? 'controlista'
      : role === 'admin'
      ? 'admin'
      : '';
  const dismissedMap = actorKey && dismissedNotifications ? dismissedNotifications[actorKey] : undefined;
  const notDismissed = (n: DeliveryNotification) => !dismissedMap || !dismissedMap[n.id];

  if (role === 'controlista' || role === 'gerente') {
    const today = todayIsoDate(new Date(), BOARD_TZ);
    return notifications.filter((n) => {
      if (!n || isApsOnlyNotification(n) || !notDismissed(n)) return false;
      // Never surface stale reminder alerts for deleted or already worked/released units
      if (isStaleControlistaReminder(n, entregas)) return false;
      const isReplyFromAps =
        n.kind === 'reply' && (n.replyFromRole === 'editor' || n.replyFromRole === 'projector');
      const isAdvanceFutureNotice = n.fecha > today && !isReminderNotification(n);
      return (
        n.fecha === today ||
        isAdvanceFutureNotice ||
        isMultiDayYellowControlistaNotif(n) ||
        isReplyFromAps
      );
    });
  }
  if (role === 'admin') {
    // Reminder alerts are exclusively for Controlista / Gerente
    return notifications.filter((n) => !isReminderNotification(n) && notDismissed(n));
  }
  if (role === 'editor' || role === 'projector') {
    return notifications.filter((n) => isNotificationForEditor(n, editorId, role) && notDismissed(n));
  }
  return [];
}

function sanitizeBoardForClient(
  state: BoardState,
  role: ClientRole,
  editorId: string | null = null
): BoardState {
  const includeDirectory = role === 'admin' || role === 'controlista' || role === 'gerente';
  return {
    ...state,
    pub: normalizePubColumns(state.pub),
    entregas: filterEntregasForRole(state.entregas, role, editorId),
    notifications: filterNotificationsForRole(
      state.notifications,
      role,
      editorId,
      state.dismissedNotifications,
      state.entregas
    ),
    sentReminders: undefined,
    dismissedNotifications: undefined,
    whatsappDirectory: includeDirectory ? state.whatsappDirectory || [] : undefined,
    dailyOrderLog: role === 'public' ? undefined : state.dailyOrderLog || {},
  };
}

function buildPresence(
  boardId: string,
  myRole: ClientRole,
  myEditorId: string | null,
  accessDeniedReason?: string | null
): PresenceInfo {
  const { cfg, editorNames, editorExcelFlags, editorSpecialFlags } = getEditorMaps(boardId);
  const seat = projectorSeats.get(boardId) || null;
  const set = roomClients.get(boardId);
  const usersByClient = new Map<string, ConnectedUser>();

  if (set) {
    for (const c of set) {
      const existing = usersByClient.get(c.clientId);
      if (!existing || c.role === 'admin' || (c.viewMode === 'board' && existing.viewMode !== 'board')) {
        usersByClient.set(c.clientId, {
          clientId: c.clientId,
          label: c.label,
          role: c.role,
          editorId: c.editorId,
          viewMode: c.viewMode,
          connectedAt: c.connectedAt,
        });
      }
    }
  }

  const rank: Record<ClientRole, number> = {
    admin: 0,
    projector: 1,
    editor: 2,
    controlista: 3,
    gerente: 4,
    public: 5,
  };

  const users = Array.from(usersByClient.values()).sort((a, b) => {
    if (rank[a.role] !== rank[b.role]) return rank[a.role] - rank[b.role];
    return a.connectedAt - b.connectedAt;
  });

  const extraCtrlCfg =
    myRole === 'controlista' && myEditorId && myEditorId !== 'controlista'
      ? cfg.extraControlistas?.[myEditorId]
      : undefined;
  const extraGerenteCfg =
    myRole === 'gerente' && myEditorId && myEditorId !== 'gerente'
      ? cfg.extraGerentes?.[myEditorId]
      : undefined;

  const displayName =
    myRole === 'admin'
      ? 'Administrador'
      : myRole === 'projector'
      ? 'PC Principal'
      : myRole === 'controlista'
      ? extraCtrlCfg?.name || 'Sabrina'
      : myRole === 'gerente'
      ? extraGerenteCfg?.name || 'Gerente'
      : myRole === 'public'
      ? 'Pantalla pública'
      : getEditorDisplayName(myEditorId, editorNames);

  return {
    projectorClientId: seat?.clientId || null,
    projectorLabel: seat?.label || null,
    users: myRole === 'admin' || myRole === 'projector' ? users : [],
    editorCount: users.filter((u) => u.role === 'admin' || u.role === 'projector' || u.role === 'editor').length,
    controlistaCount: users.filter((u) => u.role === 'controlista').length,
    gerenteCount: users.filter((u) => u.role === 'gerente').length,
    publicCount: users.filter((u) => u.role === 'public').length,
    myRole,
    myEditorId,
    myDisplayName: displayName,
    isReadOnly: myRole === 'gerente' || myRole === 'public',
    canUploadExcel: canRoleUploadExcel(myRole, myEditorId, editorExcelFlags, cfg.projectorCanUploadExcel),
    canManageAppointments: canRoleManageAppointments(myRole),
    canManageUsers: canRoleManageUsersAndLinks(myRole),
    canReceiveNotifications:
      canRoleReceiveNotifications(myRole) &&
      isClientNotificationsEnabled(boardId, myRole, myEditorId),
    notificationsDisabledByAdmin:
      (canRoleReceiveNotifications(myRole) || myRole === 'projector') &&
      !isClientNotificationsEnabled(boardId, myRole, myEditorId),
    canToggleSpecialDeliveries: canRoleToggleSpecialDeliveries(
      myRole,
      myEditorId,
      editorSpecialFlags
    ),
    canManageSpecialSchedules: canRoleManageSpecialSchedules(
      myRole,
      extraCtrlCfg
        ? extraCtrlCfg.canManageSchedules !== false
        : cfg.controlistaCanManageSchedules !== false,
      myEditorId,
      editorSpecialFlags
    ),
    accessDeniedReason: accessDeniedReason || null,
  };
}

function sendJson(ws: WebSocket, payload: WsServerMessage) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastPresence(boardId: string) {
  const set = roomClients.get(boardId);
  if (!set) return;
  for (const client of set) {
    sendJson(client.ws, {
      type: 'presence',
      presence: buildPresence(boardId, client.role, client.editorId),
    });
  }
}

function broadcastSync(boardId: string, state: BoardState, onlyRole?: ClientRole) {
  const set = roomClients.get(boardId);
  if (!set) return;

  // Optimize fan-out for unlimited simultaneous public screens: serialize public payload ONCE
  const publicState = sanitizeBoardForClient(state, 'public');
  const controlistaState = sanitizeBoardForClient(state, 'controlista');
  let publicPayload: string | null = null;
  let controlistaPayload: string | null = null;
  let gerentePayload: string | null = null;

  for (const client of set) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (onlyRole && client.role !== onlyRole) continue;
    if (client.role === 'public') {
      if (!publicPayload) {
        publicPayload = JSON.stringify({
          type: 'sync',
          state: publicState,
          presence: buildPresence(boardId, 'public', null),
          serverVersion: APP_VERSION,
        } satisfies WsServerMessage);
      }
      client.ws.send(publicPayload);
    } else if (client.role === 'controlista') {
      const ctrlId = client.editorId || 'controlista';
      if (ctrlId === 'controlista') {
        if (!controlistaPayload) {
          const ctrlNotifsEnabled = isClientNotificationsEnabled(boardId, 'controlista', 'controlista');
          controlistaPayload = JSON.stringify({
            type: 'sync',
            state: ctrlNotifsEnabled ? controlistaState : { ...controlistaState, notifications: [] },
            presence: buildPresence(boardId, 'controlista', 'controlista'),
            notifications: ctrlNotifsEnabled ? controlistaState.notifications || [] : [],
            serverVersion: APP_VERSION,
          } satisfies WsServerMessage);
        }
        client.ws.send(controlistaPayload);
      } else {
        const ctrlNotifsEnabled = isClientNotificationsEnabled(boardId, 'controlista', ctrlId);
        sendJson(client.ws, {
          type: 'sync',
          state: ctrlNotifsEnabled ? controlistaState : { ...controlistaState, notifications: [] },
          presence: buildPresence(boardId, 'controlista', ctrlId),
          notifications: ctrlNotifsEnabled ? controlistaState.notifications || [] : [],
          serverVersion: APP_VERSION,
        });
      }
    } else if (client.role === 'gerente') {
      const gId = client.editorId || 'gerente';
      if (gId === 'gerente') {
        if (!gerentePayload) {
          const gNotifsEnabled = isClientNotificationsEnabled(boardId, 'gerente', 'gerente');
          gerentePayload = JSON.stringify({
            type: 'sync',
            state: gNotifsEnabled ? controlistaState : { ...controlistaState, notifications: [] },
            presence: buildPresence(boardId, 'gerente', 'gerente'),
            notifications: gNotifsEnabled ? controlistaState.notifications || [] : [],
            serverVersion: APP_VERSION,
          } satisfies WsServerMessage);
        }
        client.ws.send(gerentePayload);
      } else {
        const gNotifsEnabled = isClientNotificationsEnabled(boardId, 'gerente', gId);
        sendJson(client.ws, {
          type: 'sync',
          state: gNotifsEnabled ? controlistaState : { ...controlistaState, notifications: [] },
          presence: buildPresence(boardId, 'gerente', gId),
          notifications: gNotifsEnabled ? controlistaState.notifications || [] : [],
          serverVersion: APP_VERSION,
        });
      }
    } else {
      const roleState = sanitizeBoardForClient(state, client.role, client.editorId);
      const clientNotifsEnabled = isClientNotificationsEnabled(boardId, client.role, client.editorId);
      sendJson(client.ws, {
        type: 'sync',
        state: clientNotifsEnabled ? roleState : { ...roleState, notifications: [] },
        presence: buildPresence(boardId, client.role, client.editorId),
        notifications:
          (canRoleReceiveNotifications(client.role) || client.role === 'projector') &&
          clientNotifsEnabled
            ? roleState.notifications || []
            : [],
        serverVersion: APP_VERSION,
      });
    }
  }
}

interface StoredPushSubscription {
  id: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  actionSecret: string;
  boardId: string;
  role: ClientRole;
  editorId: string | null;
  label: string;
  openUrl: string;
  tokenHash: string;
  updatedAt: number;
}

let vapidPublicKey = '';
let vapidConfigured = false;
const pushSubscriptions = new Map<string, StoredPushSubscription>();

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function isValidPushEndpoint(raw: string): boolean {
  if (!raw || raw.length > 2048) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function normalizeSafeOpenUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '/';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return '/';
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed;
}

function loadOrCreateVapidKeys() {
  let publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  let privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateKey) {
    try {
      if (fs.existsSync(VAPID_KEYS_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(VAPID_KEYS_FILE, 'utf8')) as {
          publicKey?: string;
          privateKey?: string;
        };
        if (parsed?.publicKey && parsed?.privateKey) {
          publicKey = parsed.publicKey.trim();
          privateKey = parsed.privateKey.trim();
        }
      }
    } catch {
      // Regenerate below if unreadable
    }
  }
  if (!publicKey || !privateKey) {
    const generated = webpush.generateVAPIDKeys();
    publicKey = generated.publicKey;
    privateKey = generated.privateKey;
    try {
      writeFileAtomic(VAPID_KEYS_FILE, JSON.stringify({ publicKey, privateKey }, null, 2));
      fs.chmodSync(VAPID_KEYS_FILE, 0o600);
    } catch (err) {
      console.warn('Could not persist VAPID keys:', err);
    }
  }
  const subject = (process.env.VAPID_SUBJECT || 'mailto:notificaciones@citasnissan.local').trim();
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    vapidPublicKey = publicKey;
    vapidConfigured = true;
  } catch (err) {
    console.warn('Could not configure Web Push VAPID details:', err);
    vapidConfigured = false;
  }
}

function parsePushSubsFile(filePath: string): StoredPushSubscription[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as StoredPushSubscription[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s) =>
        s &&
        typeof s.id === 'string' &&
        typeof s.endpoint === 'string' &&
        isValidPushEndpoint(s.endpoint) &&
        s.keys &&
        typeof s.keys.p256dh === 'string' &&
        typeof s.keys.auth === 'string' &&
        typeof s.actionSecret === 'string' &&
        typeof s.boardId === 'string' &&
        typeof s.role === 'string' &&
        typeof s.tokenHash === 'string'
    );
  } catch {
    return [];
  }
}

function savePushSubscriptionsNow() {
  try {
    const list = Array.from(pushSubscriptions.values());
    const json = JSON.stringify(list, null, 2);
    writeFileAtomic(PUSH_SUBS_FILE, json);
    writeFileAtomic(PUSH_SUBS_PERMANENT_FILE, json);
  } catch (err) {
    console.warn('Could not persist push subscriptions:', err);
  }
}

function loadPushSubscriptions() {
  const fromBackup = parsePushSubsFile(PUSH_SUBS_PERMANENT_FILE);
  const fromPrimary = parsePushSubsFile(PUSH_SUBS_FILE);
  for (const sub of fromBackup) {
    pushSubscriptions.set(sub.endpoint, sub);
  }
  for (const sub of fromPrimary) {
    const existing = pushSubscriptions.get(sub.endpoint);
    if (!existing || (sub.updatedAt || 0) >= (existing.updatedAt || 0)) {
      pushSubscriptions.set(sub.endpoint, sub);
    }
  }
}

function resolveClientFromCredentials(
  boardId: string,
  rawToken: string,
  adminSessionToken: string
): { role: ClientRole; editorId: string | null; label: string; tokenHash: string } | null {
  const { cfg, editorNames } = getEditorMaps(boardId);
  if (adminSessionToken && isValidAdminSessionToken(adminSessionToken, boardId)) {
    return {
      role: 'admin',
      editorId: 'admin',
      label: 'Administrador',
      tokenHash: hashToken(adminSessionToken),
    };
  }
  if (!rawToken) return null;
  if (safeEqual(rawToken, cfg.adminToken)) {
    return { role: 'admin', editorId: 'admin', label: 'Administrador', tokenHash: hashToken(rawToken) };
  }
  if (safeEqual(rawToken, cfg.projectorToken)) {
    return { role: 'projector', editorId: 'projector', label: 'PC Principal', tokenHash: hashToken(rawToken) };
  }
  if (safeEqual(rawToken, cfg.controlistaToken)) {
    return { role: 'controlista', editorId: 'controlista', label: 'Sabrina', tokenHash: hashToken(rawToken) };
  }
  if (cfg.gerenteToken && safeEqual(rawToken, cfg.gerenteToken)) {
    return { role: 'gerente', editorId: 'gerente', label: 'Gerente', tokenHash: hashToken(rawToken) };
  }
  for (const cid of getAllExtraControlistaIds(cfg)) {
    const tok = cfg.extraControlistaTokens?.[cid];
    if (tok && safeEqual(rawToken, tok) && cfg.extraControlistas?.[cid]?.enabled !== false) {
      return {
        role: 'controlista',
        editorId: cid,
        label: cfg.extraControlistas?.[cid]?.name || 'Controlista',
        tokenHash: hashToken(rawToken),
      };
    }
  }
  for (const gid of getAllExtraGerenteIds(cfg)) {
    const tok = cfg.extraGerenteTokens?.[gid];
    if (tok && safeEqual(rawToken, tok) && cfg.extraGerentes?.[gid]?.enabled !== false) {
      return {
        role: 'gerente',
        editorId: gid,
        label: cfg.extraGerentes?.[gid]?.name || 'Gerente',
        tokenHash: hashToken(rawToken),
      };
    }
  }
  for (const slot of getAllEditorIds(cfg)) {
    const tok = cfg.editorTokens[slot];
    if (tok && safeEqual(rawToken, tok) && cfg.editors[slot]?.enabled !== false) {
      return {
        role: 'editor',
        editorId: slot,
        label: getEditorDisplayName(slot, editorNames),
        tokenHash: hashToken(rawToken),
      };
    }
  }
  return null;
}

function isPushSubTokenValid(sub: StoredPushSubscription): boolean {
  const cfg = getOrCreateBoardAccess(sub.boardId);
  if (sub.role === 'admin') {
    if (safeEqual(sub.tokenHash, hashToken(cfg.adminToken))) return true;
    for (const [tok, sess] of adminSessions.entries()) {
      if (sess.boardId === sub.boardId && sess.expiresAt > Date.now() && safeEqual(sub.tokenHash, hashToken(tok))) {
        return true;
      }
    }
    return false;
  }
  if (sub.role === 'projector') {
    return safeEqual(sub.tokenHash, hashToken(cfg.projectorToken));
  }
  if (sub.role === 'controlista') {
    if (!sub.editorId || sub.editorId === 'controlista') {
      return safeEqual(sub.tokenHash, hashToken(cfg.controlistaToken));
    }
    const tok = cfg.extraControlistaTokens?.[sub.editorId];
    return Boolean(
      tok &&
        cfg.extraControlistas?.[sub.editorId]?.enabled !== false &&
        safeEqual(sub.tokenHash, hashToken(tok))
    );
  }
  if (sub.role === 'gerente') {
    if (!sub.editorId || sub.editorId === 'gerente') {
      return Boolean(cfg.gerenteToken && safeEqual(sub.tokenHash, hashToken(cfg.gerenteToken)));
    }
    const tok = cfg.extraGerenteTokens?.[sub.editorId];
    return Boolean(
      tok &&
        cfg.extraGerentes?.[sub.editorId]?.enabled !== false &&
        safeEqual(sub.tokenHash, hashToken(tok))
    );
  }
  if (sub.role === 'editor' && sub.editorId) {
    const tok = cfg.editorTokens[sub.editorId];
    return Boolean(
      tok && cfg.editors[sub.editorId]?.enabled !== false && safeEqual(sub.tokenHash, hashToken(tok))
    );
  }
  return false;
}

function isNotificationAllowedForRecipient(
  role: ClientRole,
  editorId: string | null,
  notif: DeliveryNotification,
  today: string,
  reminderOnly = isReminderNotification(notif),
  apsOnly = isApsOnlyNotification(notif),
  liveEntregas?: BoardState['entregas']
): boolean {
  // Rule: NEVER deliver stale reminders for deleted or already worked/released units
  if (reminderOnly && liveEntregas && isStaleControlistaReminder(notif, liveEntregas)) {
    return false;
  }
  const isControlistaLike = role === 'controlista' || role === 'gerente';
  if (notif.kind === 'reply') {
    const fromRole = notif.replyFromRole;
    const toRole = notif.replyToRole;
    const isSender =
      (fromRole === 'controlista' && role === 'controlista') ||
      (fromRole === 'admin' && role === 'admin') ||
      ((fromRole === 'editor' || fromRole === 'projector') &&
        (role === 'editor' || role === 'projector') &&
        isNotificationForEditor(notif, editorId, role));
    if (isSender) return false;
    if (isControlistaLike) {
      const isReplyFromAps = fromRole === 'editor' || fromRole === 'projector';
      if (!isReplyFromAps && notif.fecha < today && !isMultiDayYellowControlistaNotif(notif)) {
        return false;
      }
      return isReplyFromAps || toRole === 'controlista';
    }
    if (role === 'admin') return true;
    return (
      (role === 'editor' || role === 'projector') &&
      (fromRole === 'controlista' || toRole === 'editor' || toRole === 'projector') &&
      isNotificationForEditor(notif, editorId, role)
    );
  }
  if (reminderOnly) {
    if (!isControlistaLike) return false;
    return notif.fecha === today || isMultiDayYellowControlistaNotif(notif);
  }
  if (apsOnly) {
    return (
      role === 'admin' ||
      ((role === 'editor' || role === 'projector') && isNotificationForEditor(notif, editorId, role))
    );
  }
  if (isControlistaLike) {
    // Allow today's alerts + advance notices for future scheduled cones (notif.fecha > today) + active AM cones
    return notif.fecha >= today || isMultiDayYellowControlistaNotif(notif);
  }
  if (role === 'admin') return true;
  return (
    (role === 'editor' || role === 'projector') && isNotificationForEditor(notif, editorId, role)
  );
}

async function dispatchPushNotifications(boardId: string, notifications: DeliveryNotification[]) {
  if (!vapidConfigured || pushSubscriptions.size === 0 || notifications.length === 0) return;
  const today = todayIsoDate(new Date(), BOARD_TZ);
  const board = boards.get(boardId);
  const liveEntregas = board?.entregas;
  const subsForBoard: StoredPushSubscription[] = [];
  for (const sub of pushSubscriptions.values()) {
    if (sub.boardId !== boardId || sub.role === 'public') continue;
    if (!isClientNotificationsEnabled(boardId, sub.role, sub.editorId)) continue;
    if (!isPushSubTokenValid(sub)) continue;
    subsForBoard.push(sub);
  }
  if (subsForBoard.length === 0) return;

  const deadEndpoints: string[] = [];
  const jobs: Promise<void>[] = [];

  for (const notif of notifications) {
    const reminderOnly = isReminderNotification(notif);
    const apsOnly = isApsOnlyNotification(notif);
    for (const sub of subsForBoard) {
      if (
        !isNotificationAllowedForRecipient(
          sub.role,
          sub.editorId,
          notif,
          today,
          reminderOnly,
          apsOnly,
          liveEntregas
        )
      ) {
        continue;
      }
      const display = buildNotificationDisplayPayload(notif, sub.openUrl || '/');
      const pushBody = JSON.stringify({
        ...display,
        data: {
          ...display.data,
          subscriptionId: sub.id,
          actionSecret: sub.actionSecret,
        },
      });
      jobs.push(
        webpush
          .sendNotification(
            { endpoint: sub.endpoint, keys: sub.keys },
            pushBody,
            { TTL: 86400, urgency: 'high' }
          )
          .then(() => undefined)
          .catch((err: unknown) => {
            const statusCode =
              typeof err === 'object' && err !== null && 'statusCode' in err
                ? Number((err as { statusCode?: number }).statusCode)
                : 0;
            if (statusCode === 404 || statusCode === 410) {
              deadEndpoints.push(sub.endpoint);
            } else if (statusCode >= 400 || !statusCode) {
              console.warn(`[web-push] Delivery failed (${sub.role}:${sub.editorId || 'primary'}) status=${statusCode || 'network'}`);
            }
          })
      );
    }
  }

  if (jobs.length === 0) return;
  await Promise.allSettled(jobs);
  if (deadEndpoints.length > 0) {
    for (const ep of deadEndpoints) {
      pushSubscriptions.delete(ep);
    }
    savePushSubscriptionsNow();
  }
}

function broadcastNotifications(boardId: string, notifications: DeliveryNotification[]) {
  if (!notifications.length) return;
  // Always dispatch background Web Push BEFORE checking open WebSocket clients,
  // so alerts arrive even when every tab, window, and PWA is completely closed.
  void dispatchPushNotifications(boardId, notifications);

  const set = roomClients.get(boardId);
  if (!set) return;
  const today = todayIsoDate(new Date(), BOARD_TZ);
  const liveEntregas = boards.get(boardId)?.entregas;
  const serializedEntries = notifications.map((notification) => ({
    notification,
    reminderOnly: isReminderNotification(notification),
    apsOnly: isApsOnlyNotification(notification),
    payload: JSON.stringify({ type: 'notification', notification } satisfies WsServerMessage),
  }));
  for (const client of set) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (client.role === 'public') continue;
    if (!isClientNotificationsEnabled(boardId, client.role, client.editorId)) continue;
    for (const entry of serializedEntries) {
      if (
        isNotificationAllowedForRecipient(
          client.role,
          client.editorId,
          entry.notification,
          today,
          entry.reminderOnly,
          entry.apsOnly,
          liveEntregas
        )
      ) {
        client.ws.send(entry.payload);
      }
    }
  }
}

function clearProjectorReleaseTimer(boardId: string) {
  const timer = projectorReleaseTimers.get(boardId);
  if (timer) {
    clearTimeout(timer);
    projectorReleaseTimers.delete(boardId);
  }
}

function disconnectRevokedTokenClients(boardId: string, revokedToken: string) {
  const set = roomClients.get(boardId);
  if (!set) return;
  for (const client of Array.from(set)) {
    if (client.tokenUsed && safeEqual(client.tokenUsed, revokedToken)) {
      sendJson(client.ws, {
        type: 'error',
        message: 'Este enlace fue revocado por el Administrador. Solicita el nuevo enlace.',
      });
      client.role = 'public';
      client.viewMode = 'public';
      client.editorId = null;
      client.tokenUsed = null;
      const state = getOrCreateBoard(boardId);
      sendJson(client.ws, {
        type: 'sync',
        state: sanitizeBoardForClient(state, 'public'),
        presence: buildPresence(
          boardId,
          'public',
          null,
          'Este enlace fue revocado por el Administrador.'
        ),
      });
    }
  }
}

function detachClient(session: ClientSession | null) {
  if (!session) return;
  const set = roomClients.get(session.boardId);
  if (!set) return;
  set.delete(session);

  const seat = projectorSeats.get(session.boardId);
  if (seat && seat.clientId === session.clientId) {
    const stillHere = Array.from(set).some(
      (c) => c.clientId === session.clientId && c.role === 'projector'
    );
    if (!stillHere) {
      clearProjectorReleaseTimer(session.boardId);
      const timer = setTimeout(() => {
        projectorReleaseTimers.delete(session.boardId);
        const currentSeat = projectorSeats.get(session.boardId);
        const currentSet = roomClients.get(session.boardId);
        const reconnected =
          currentSet &&
          Array.from(currentSet).some(
            (c) => c.clientId === session.clientId && c.role === 'projector'
          );
        if (!reconnected && currentSeat && currentSeat.clientId === session.clientId) {
          projectorSeats.set(session.boardId, null);
          broadcastPresence(session.boardId);
        }
      }, PROJECTOR_GRACE_MS);
      projectorReleaseTimers.set(session.boardId, timer);
    }
  }

  broadcastPresence(session.boardId);
}

loadAccessConfig();
loadOrCreateVapidKeys();
loadPushSubscriptions();
loadBoardsFromDisk();
runAutoPurgeAllBoards(false);
runDeliveryRemindersAllBoards(false);
saveBoardsNow();

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Public health check
  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, version: APP_VERSION });
  });

  // Web Push public VAPID key (safe to expose; private key strictly stays server-side)
  app.get('/api/push/public-key', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!vapidConfigured || !vapidPublicKey) {
      res.status(503).json({ error: 'Notificaciones en segundo plano no disponibles.' });
      return;
    }
    res.json({ publicKey: vapidPublicKey });
  });

  // Subscribe or refresh an authenticated device for background Web Push notifications
  app.post('/api/push/subscribe', (req, res) => {
    if (!vapidConfigured) {
      res.status(503).json({ error: 'Notificaciones en segundo plano no disponibles.' });
      return;
    }
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    const rawToken = String(req.body?.accessToken || '').trim();
    const adminSessionToken = String(req.body?.adminSessionToken || '').trim();
    const auth = resolveClientFromCredentials(boardId, rawToken, adminSessionToken);
    if (!auth || auth.role === 'public') {
      res.status(403).json({ error: 'No autorizado para recibir notificaciones.' });
      return;
    }
    if (!isClientNotificationsEnabled(boardId, auth.role, auth.editorId)) {
      res.status(403).json({ error: 'Notificaciones deshabilitadas para este usuario.' });
      return;
    }
    const sub = req.body?.subscription as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    } | null;
    const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
    if (!isValidPushEndpoint(endpoint) || !p256dh || !authKey || p256dh.length > 512 || authKey.length > 512) {
      res.status(400).json({ error: 'Suscripción inválida.' });
      return;
    }
    const existing = pushSubscriptions.get(endpoint);
    const id = existing?.id || generateToken(12);
    const actionSecret = existing?.actionSecret || generateToken(24);
    const openUrl = normalizeSafeOpenUrl(req.body?.openUrl);
    pushSubscriptions.set(endpoint, {
      id,
      endpoint,
      keys: { p256dh, auth: authKey },
      actionSecret,
      boardId,
      role: auth.role,
      editorId: auth.editorId,
      label: auth.label,
      openUrl,
      tokenHash: auth.tokenHash,
      updatedAt: Date.now(),
    });
    savePushSubscriptionsNow();
    res.json({ ok: true, id });
  });

  // Unsubscribe a device cleanly
  app.post('/api/push/unsubscribe', (req, res) => {
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (endpoint && pushSubscriptions.delete(endpoint)) {
      savePushSubscriptionsNow();
    }
    res.json({ ok: true });
  });

  // Auto-rotate endpoint when browser emits pushsubscriptionchange while closed
  app.post('/api/push/rotate', (req, res) => {
    const oldEndpoint = typeof req.body?.oldEndpoint === 'string' ? req.body.oldEndpoint.trim() : '';
    const sub = req.body?.subscription as {
      endpoint?: unknown;
      keys?: { p256dh?: unknown; auth?: unknown };
    } | null;
    const newEndpoint = typeof sub?.endpoint === 'string' ? sub.endpoint.trim() : '';
    const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
    const authKey = typeof sub?.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
    const existing = oldEndpoint ? pushSubscriptions.get(oldEndpoint) : undefined;
    if (!existing || !isValidPushEndpoint(newEndpoint) || !p256dh || !authKey) {
      res.status(404).json({ ok: false });
      return;
    }
    pushSubscriptions.delete(oldEndpoint);
    pushSubscriptions.set(newEndpoint, {
      ...existing,
      endpoint: newEndpoint,
      keys: { p256dh, auth: authKey },
      updatedAt: Date.now(),
    });
    savePushSubscriptionsNow();
    res.json({ ok: true });
  });

  // Direct interactive notification action endpoint invoked by sw.js even when tab & PWA are closed
  app.post('/api/push/action', (req, res) => {
    const subscriptionId = typeof req.body?.subscriptionId === 'string' ? req.body.subscriptionId.trim() : '';
    const actionSecret = typeof req.body?.actionSecret === 'string' ? req.body.actionSecret.trim() : '';
    const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
    const fecha = typeof req.body?.fecha === 'string' ? req.body.fecha.trim() : '';
    const slot = typeof req.body?.slot === 'string' ? req.body.slot.trim() : '';
    const coneId = typeof req.body?.coneId === 'string' ? req.body.coneId.trim() : '';
    const notificationId =
      typeof req.body?.notificationId === 'string' ? req.body.notificationId.trim() : '';

    if (!subscriptionId || !actionSecret || !fecha || !slot || !coneId) {
      res.status(400).json({ error: 'Datos incompletos.' });
      return;
    }
    let matched: StoredPushSubscription | null = null;
    for (const sub of pushSubscriptions.values()) {
      if (sub.id === subscriptionId && safeEqual(actionSecret, sub.actionSecret)) {
        matched = sub;
        break;
      }
    }
    if (!matched || !isPushSubTokenValid(matched) || !isClientNotificationsEnabled(matched.boardId, matched.role, matched.editorId)) {
      res.status(403).json({ error: 'No autorizado.' });
      return;
    }
    if (matched.role === 'gerente' || matched.role === 'public') {
      res.status(403).json({ error: 'El perfil de Gerente es exclusivamente de lectura.' });
      return;
    }

    const board = getOrCreateBoard(matched.boardId);
    let result: ReturnType<typeof applyBoardAction> | null = null;

    if (
      action === 'confirm_delivery' &&
      (matched.role === 'editor' || matched.role === 'projector' || matched.role === 'admin')
    ) {
      result = applyBoardAction(
        board,
        { type: 'entrega:deleteCone', fecha, slot, coneId },
        matched.label,
        matched.role,
        matched.editorId
      );
      if (notificationId) {
        applyBoardAction(
          board,
          { type: 'notification:deleteForMe', notificationId },
          matched.label,
          matched.role,
          matched.editorId
        );
      }
    } else if (action === 'release_to_wash' && matched.role === 'controlista') {
      result = applyBoardAction(
        board,
        { type: 'entrega:markReleasedToWash', fecha, slot, coneId },
        matched.label,
        matched.role,
        matched.editorId
      );
    } else if (action === 'no_wash' && matched.role === 'controlista') {
      result = applyBoardAction(
        board,
        { type: 'entrega:markWorkedInShop', fecha, slot, coneId, noWash: true },
        matched.label,
        matched.role,
        matched.editorId
      );
    } else {
      res.status(403).json({ error: 'Acción no permitida para este usuario.' });
      return;
    }

    if (result?.changed) {
      scheduleSaveBoards(true);
      if (action === 'release_to_wash' || action === 'no_wash') {
        writeEntregasSnapshot(matched.boardId, `push:${action}`);
      }
      if (result.notifications && result.notifications.length > 0) {
        broadcastNotifications(matched.boardId, result.notifications);
      }
      broadcastSync(matched.boardId, board);
    }
    res.json({ ok: true, changed: Boolean(result?.changed) });
  });

  // Dynamic Web App Manifest strictly scoped to each collaborator's exact same-origin link
  app.get('/manifest.webmanifest', (req, res) => {
    const normalizeRelativeStart = (raw: string): string | null => {
      const trimmed = raw.trim();
      if (!trimmed || trimmed.length > 512) return null;
      if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
      return trimmed;
    };

    let safeStart =
      typeof req.query.start === 'string' ? normalizeRelativeStart(req.query.start) : null;

    // Fallback to same-origin Referer header if the browser fetched the manifest before JS updated it
    if (!safeStart && typeof req.headers.referer === 'string') {
      try {
        const refUrl = new URL(req.headers.referer);
        const reqHost = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
        if (reqHost && refUrl.host === reqHost) {
          const refStart = `${refUrl.pathname}${refUrl.search}${refUrl.hash === '#publico' ? '#publico' : ''}`;
          safeStart = normalizeRelativeStart(refStart);
        }
      } catch {
        // Ignore malformed Referer
      }
    }

    const finalStart = safeStart || '/';

    // Derive default app name strictly from the role present in the collaborator's own link
    let defaultName = 'Tablero de Citas y Entregas Nissan';
    let defaultShort = 'Citas Nissan';
    try {
      const parsedStart = new URL(finalStart, 'http://localhost');
      const rol = (parsedStart.searchParams.get('rol') || '').toLowerCase();
      const modo = (parsedStart.searchParams.get('modo') || '').toLowerCase();
      const hasEditor = Boolean(parsedStart.searchParams.get('editor'));
      if (modo === 'publico' || parsedStart.hash === '#publico') {
        defaultName = 'Citas de servicio Nissan';
        defaultShort = 'Citas TV';
      } else if (rol === 'controlista' || rol === 'control') {
        defaultName = 'Controlista Nissan';
        defaultShort = 'Controlista';
      } else if (rol === 'gerente') {
        defaultName = 'Gerente · Citas Nissan';
        defaultShort = 'Gerente';
      } else if (hasEditor || rol === 'editor' || rol === 'edicion') {
        defaultName = 'APS · Citas y Entregas Nissan';
        defaultShort = 'APS Nissan';
      } else if (rol === 'proyector' || rol === 'projector') {
        defaultName = 'Proyector · Citas Nissan';
        defaultShort = 'Proyector';
      }
    } catch {
      // Keep default institutional names
    }

    const rawName = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    const rawShort = typeof req.query.short_name === 'string' ? req.query.short_name.trim() : '';
    const appName = rawName ? rawName.slice(0, 60) : defaultName;
    const shortName = rawShort ? rawShort.slice(0, 12) : defaultShort;

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.json({
      id: finalStart,
      name: appName,
      short_name: shortName,
      description:
        'Tablero colaborativo en tiempo real de citas de servicio y entregas con conos para agencia Nissan.',
      lang: 'es-MX',
      dir: 'ltr',
      start_url: finalStart,
      scope: '/',
      display: 'standalone',
      display_override: ['standalone', 'minimal-ui'],
      orientation: 'any',
      theme_color: '#bd1a2b',
      background_color: '#ffffff',
      icons: [
        { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  // Public version check for automatic client reload after publishing new updates
  app.get('/api/version', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json({ version: APP_VERSION });
  });

  // Public read-only board endpoint (no tokens, no notifications, unlimited viewers)
  app.get('/api/boards/:boardId', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const boardId = sanitizeBoardId(req.params.boardId);
    const state = getOrCreateBoard(boardId);
    const seat = projectorSeats.get(boardId) || null;
    res.json({
      state: sanitizeBoardForClient(state, 'public'),
      projectorActive: Boolean(seat),
      projectorLabel: seat?.label || null,
    });
  });

  // Authenticated endpoint to save public display columns (incl. O.R. vs Placa) atomically to disk
  app.put('/api/boards/:boardId/pub', (req, res) => {
    const boardId = sanitizeBoardId(req.params.boardId);
    const { cfg } = getEditorMaps(boardId);
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const adminTokenHeader = String(req.headers['x-admin-token'] || '').trim();
    const rawAccessToken = String(req.headers['x-access-token'] || '').trim();

    let role: ClientRole = 'public';
    if (bearer && isValidAdminSessionToken(bearer, boardId)) {
      role = 'admin';
    } else if (adminTokenHeader && safeEqual(adminTokenHeader, cfg.adminToken)) {
      role = 'admin';
    } else if (rawAccessToken && safeEqual(rawAccessToken, cfg.adminToken)) {
      role = 'admin';
    } else if (rawAccessToken && safeEqual(rawAccessToken, cfg.projectorToken)) {
      role = 'projector';
    }
    if (role !== 'admin' && role !== 'projector') {
      res.status(403).json({
        error: 'Solo el Administrador o la PC principal pueden configurar las columnas públicas.',
      });
      return;
    }
    const incomingPub = req.body?.pub;
    if (!Array.isArray(incomingPub) || (incomingPub.length !== 6 && incomingPub.length !== 7)) {
      res.status(400).json({ error: 'Configuración de columnas inválida.' });
      return;
    }
    const board = getOrCreateBoard(boardId);
    const result = applyBoardAction(
      board,
      { type: 'board:setPub', pub: incomingPub },
      role === 'admin' ? 'Administrador' : 'PC Principal',
      role,
      role === 'admin' ? 'admin' : 'projector'
    );
    if (result.error) {
      res.status(403).json({ error: result.error });
      return;
    }
    saveBoardsNow();
    broadcastSync(boardId, board);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, pub: board.pub, updatedAt: board.updatedAt });
  });

  // Helper: verify strict Admin auth for full board backup/restore endpoints
  const isStrictAdminRequest = (req: express.Request, boardId: string): boolean => {
    const { cfg } = getEditorMaps(boardId);
    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const adminTokenHeader = String(req.headers['x-admin-token'] || '').trim();
    const rawAccessToken = String(req.headers['x-access-token'] || '').trim();
    return Boolean(
      (bearer && isValidAdminSessionToken(bearer, boardId)) ||
        (adminTokenHeader && safeEqual(adminTokenHeader, cfg.adminToken)) ||
        (rawAccessToken && safeEqual(rawAccessToken, cfg.adminToken))
    );
  };

  // Authenticated Admin-only full board backup snapshot (all cones, orders, tombstones, citas, config, contacts)
  app.get('/api/boards/:boardId/backup', (req, res) => {
    const boardId = sanitizeBoardId(req.params.boardId);
    if (!isStrictAdminRequest(req, boardId)) {
      res.status(403).json({ error: 'Solo el Administrador puede descargar el respaldo completo.' });
      return;
    }
    const board = getOrCreateBoard(boardId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      backup: {
        version: 1,
        boardId,
        fecha: board.fecha,
        pub: normalizePubColumns(board.pub),
        sound: board.sound ? 1 : 0,
        entW: typeof board.entW === 'number' ? board.entW : 0.34,
        customSchedules: board.customSchedules || {},
        specialDeliveriesDates: board.specialDeliveriesDates || {},
        whatsappDirectory: Array.isArray(board.whatsappDirectory) ? board.whatsappDirectory : [],
        entregas: board.entregas || {},
        removedCones: board.removedCones || {},
        dailyOrderLog: board.dailyOrderLog || {},
        citas: Array.isArray(board.citas) ? board.citas : [],
        reprog: Array.isArray(board.reprog) ? board.reprog : [],
        notifications: Array.isArray(board.notifications) ? board.notifications : [],
        updatedAt: board.updatedAt || Date.now(),
        exportedAt: Date.now(),
      },
    });
  });

  // Authenticated Admin-only atomic restore from cloud (Firestore) or JSON backup file
  app.post('/api/boards/:boardId/backup/restore', (req, res) => {
    const boardId = sanitizeBoardId(req.params.boardId);
    if (!isStrictAdminRequest(req, boardId)) {
      res.status(403).json({ error: 'Solo el Administrador puede restaurar respaldos.' });
      return;
    }
    const payload = (req.body?.backup || req.body) as Partial<BoardState> & {
      version?: number;
    };
    if (!payload || typeof payload !== 'object') {
      res.status(400).json({ error: 'Respaldo inválido.' });
      return;
    }
    const board = getOrCreateBoard(boardId);
    const nowMs = Date.now();

    // 1. Merge tombstones FIRST so deleted cones NEVER resurrect
    let tombstonesMerged = 0;
    if (payload.removedCones && typeof payload.removedCones === 'object') {
      if (!board.removedCones || typeof board.removedCones !== 'object') {
        board.removedCones = {};
      }
      for (const [k, ts] of Object.entries(payload.removedCones)) {
        if (typeof ts === 'number' && ts > (board.removedCones[k] || 0)) {
          board.removedCones[k] = ts;
          tombstonesMerged += 1;
        }
      }
    }
    purgeTombstonedConesFromMemory(board);

    // 2. Restore board config (pub/O.R., sound, entW, schedules, WhatsApp directory)
    if (Array.isArray(payload.pub) && (payload.pub.length === 6 || payload.pub.length === 7)) {
      board.pub = normalizePubColumns(payload.pub);
    }
    if (typeof payload.sound === 'number') {
      board.sound = payload.sound ? 1 : 0;
    }
    if (typeof payload.entW === 'number' && payload.entW >= 0.15 && payload.entW <= 0.75) {
      board.entW = payload.entW;
    }
    if (payload.customSchedules && typeof payload.customSchedules === 'object') {
      if (!board.customSchedules) board.customSchedules = {};
      for (const [d, entry] of Object.entries(payload.customSchedules)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !entry || typeof entry !== 'object') continue;
        const existing = board.customSchedules[d];
        if (!existing || (entry.updatedAt || 0) >= (existing.updatedAt || 0)) {
          board.customSchedules[d] = entry;
        }
      }
    }
    if (payload.specialDeliveriesDates && typeof payload.specialDeliveriesDates === 'object') {
      if (!board.specialDeliveriesDates) board.specialDeliveriesDates = {};
      for (const [d, entry] of Object.entries(payload.specialDeliveriesDates)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !entry || typeof entry !== 'object') continue;
        const existing = board.specialDeliveriesDates[d];
        if (!existing || (entry.updatedAt || 0) >= (existing.updatedAt || 0)) {
          board.specialDeliveriesDates[d] = entry;
        }
      }
    }
    if (Array.isArray(payload.whatsappDirectory) && payload.whatsappDirectory.length > 0) {
      const existingById = new Map((board.whatsappDirectory || []).map((c) => [c.id, c]));
      for (const contact of payload.whatsappDirectory) {
        if (!contact?.id || !contact.name || !contact.phone) continue;
        const prev = existingById.get(contact.id);
        if (!prev || (contact.updatedAt || 0) >= (prev.updatedAt || 0)) {
          existingById.set(contact.id, contact);
        }
      }
      board.whatsappDirectory = Array.from(existingById.values());
    }

    // 3. Restore active non-tombstoned cones strictly honoring tombstones
    const restoreEntries: ConeBackupEntry[] = [];
    if (payload.entregas && typeof payload.entregas === 'object') {
      for (const [fecha, dayMap] of Object.entries(payload.entregas)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !dayMap || typeof dayMap !== 'object') continue;
        for (const [slot, list] of Object.entries(dayMap)) {
          if (!Array.isArray(list)) continue;
          for (const cone of list) {
            if (!cone || typeof cone !== 'object') continue;
            restoreEntries.push({ fecha, slot, cone });
          }
        }
      }
    }
    let conesRestored = 0;
    if (restoreEntries.length > 0) {
      const beforeCount = Object.values(board.entregas || {}).reduce(
        (acc, dm) =>
          acc +
          Object.values(dm || {}).reduce((s, l) => s + (Array.isArray(l) ? l.length : 0), 0),
        0
      );
      applyBoardAction(
        board,
        { type: 'entrega:restoreCones', entries: restoreEntries },
        'Respaldo',
        'admin',
        'admin'
      );
      const afterCount = Object.values(board.entregas || {}).reduce(
        (acc, dm) =>
          acc +
          Object.values(dm || {}).reduce((s, l) => s + (Array.isArray(l) ? l.length : 0), 0),
        0
      );
      conesRestored = Math.max(0, afterCount - beforeCount);
    }

    // 4. Merge independent daily order log (never decreases Cargadas)
    let dailyOrderDays = 0;
    if (payload.dailyOrderLog && typeof payload.dailyOrderLog === 'object') {
      if (!board.dailyOrderLog || typeof board.dailyOrderLog !== 'object') {
        board.dailyOrderLog = {};
      }
      mergeDailyOrderLogs(board.dailyOrderLog, payload.dailyOrderLog);
      dailyOrderDays = Object.keys(payload.dailyOrderLog).length;
    }
    syncDailyOrderLogFromEntregas(board);

    // 5. Merge appointments (citas) & reschedules (reprog)
    let citasRestored = 0;
    if (Array.isArray(payload.citas) && payload.citas.length > 0) {
      const beforeCitas = Array.isArray(board.citas) ? board.citas.length : 0;
      applyBoardAction(
        board,
        { type: 'citas:restoreCitas', citas: payload.citas },
        'Respaldo',
        'admin',
        'admin'
      );
      citasRestored = Math.max(0, (board.citas?.length || 0) - beforeCitas);
    }
    if (Array.isArray(payload.reprog) && payload.reprog.length > 0) {
      const existingReprog = new Set((board.reprog || []).map((r) => r.id));
      for (const rec of payload.reprog) {
        if (rec?.id && !existingReprog.has(rec.id)) {
          board.reprog.push(rec);
          existingReprog.add(rec.id);
        }
      }
    }

    // 6. Merge notifications (excluding tombstoned cone alerts)
    let notificationsRestored = 0;
    if (Array.isArray(payload.notifications) && payload.notifications.length > 0) {
      if (!Array.isArray(board.notifications)) board.notifications = [];
      const existingIds = new Set(board.notifications.map((n) => n?.id).filter(Boolean));
      const removed = board.removedCones || {};
      for (const n of payload.notifications) {
        if (!n?.id || existingIds.has(n.id)) continue;
        if (n.coneId && typeof removed[`id:${n.coneId}`] === 'number') continue;
        board.notifications.push(n);
        existingIds.add(n.id);
        notificationsRestored += 1;
      }
      board.notifications.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      if (board.notifications.length > 200) {
        board.notifications = board.notifications.slice(0, 200);
      }
    }

    board.updatedAt = Math.max(nowMs, (board.updatedAt || 0) + 1);
    saveBoardsNow();
    writeEntregasSnapshot(boardId, 'backup_restore');
    broadcastSync(boardId, board);
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      restored: {
        cones: conesRestored,
        citas: citasRestored,
        dailyOrderDays,
        notifications: notificationsRestored,
        tombstones: tombstonesMerged,
      },
      updatedAt: board.updatedAt,
    });
  });

  // Reliable authenticated HTTP endpoint for Excel imports (persists synchronously before responding 200)
  app.post('/api/boards/:boardId/citas/import', (req, res) => {
    const boardId = sanitizeBoardId(req.params.boardId);
    const { cfg, editorNames, editorExcelFlags } = getEditorMaps(boardId);
    const board = getOrCreateBoard(boardId);

    const authHeader = String(req.headers.authorization || '');
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const adminTokenHeader = String(req.headers['x-admin-token'] || '').trim();
    const rawAccessToken = String(req.headers['x-access-token'] || '').trim();
    const requestedEditorSlot = sanitizeEditorId(String(req.headers['x-editor-id'] || ''));

    let role: ClientRole = 'public';
    let editorId: string | null = null;
    let label = 'Pantalla pública';

    if (bearer && isValidAdminSessionToken(bearer, boardId)) {
      role = 'admin';
      editorId = 'admin';
      label = 'Administrador';
    } else if (adminTokenHeader && safeEqual(adminTokenHeader, cfg.adminToken)) {
      role = 'admin';
      editorId = 'admin';
      label = 'Administrador';
    } else if (rawAccessToken && safeEqual(rawAccessToken, cfg.adminToken)) {
      role = 'admin';
      editorId = 'admin';
      label = 'Administrador';
    } else if (rawAccessToken && safeEqual(rawAccessToken, cfg.projectorToken)) {
      role = 'projector';
      editorId = 'projector';
      label = 'PC Principal';
    } else if (requestedEditorSlot && rawAccessToken && cfg.editorTokens[requestedEditorSlot]) {
      if (
        cfg.editors[requestedEditorSlot]?.enabled !== false &&
        safeEqual(rawAccessToken, cfg.editorTokens[requestedEditorSlot])
      ) {
        role = 'editor';
        editorId = requestedEditorSlot;
        label = getEditorDisplayName(requestedEditorSlot, editorNames);
      }
    } else if (rawAccessToken) {
      for (const slot of getAllEditorIds(cfg)) {
        if (
          cfg.editors[slot]?.enabled !== false &&
          cfg.editorTokens[slot] &&
          safeEqual(rawAccessToken, cfg.editorTokens[slot])
        ) {
          role = 'editor';
          editorId = slot;
          label = getEditorDisplayName(slot, editorNames);
          break;
        }
      }
    }

    if (role === 'public') {
      res.status(403).json({
        error:
          'No tienes permiso para subir archivos Excel. Solo Feliciana, Beatriz y el Administrador están autorizados.',
      });
      return;
    }

    const incomingCitas = Array.isArray(req.body?.citas) ? req.body.citas : null;
    if (!incomingCitas) {
      res.status(400).json({ error: 'Lista de citas no válida.' });
      return;
    }

    const editorCfg = editorId ? cfg.editors[editorId] : undefined;
    if (role === 'editor' && editorCfg && editorCfg.enabled === false) {
      res.status(403).json({ error: 'Tu cuenta de APS fue desactivada por el Administrador.' });
      return;
    }

    const prevByKey = new Map<string, string>();
    const prevByOrig = new Map<string, string>();
    for (const c of board.citas) {
      const sig = JSON.stringify([c.t, c.cliente, c.modelo, c.anio, c.color || '', c.placa, c.referencia || '', c.servicio, c.asesor, c.tel || '']);
      prevByKey.set(appointmentKey(c), sig);
      if (c.originalKey) prevByOrig.set(c.originalKey, sig);
    }

    const cutoffDate = getAutoPurgeCutoffDate(new Date(), BOARD_TZ);
    const validDatesSet = new Set<string>();
    let validIncomingCount = 0;
    let skippedInvalid = 0;
    let pastDateCount = 0;
    for (const item of incomingCitas) {
      if (!item || typeof item.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.fecha) || !sanitizeTime(item.t)) {
        skippedInvalid++;
        continue;
      }
      validIncomingCount++;
      validDatesSet.add(item.fecha);
      if (item.fecha < cutoffDate) {
        pastDateCount++;
      }
    }

    writeEntregasSnapshot(boardId, 'citas-import-http');
    const result = applyBoardAction(
      board,
      { type: 'citas:import', citas: incomingCitas },
      label,
      role,
      editorId,
      {
        editorNames,
        editorExcelFlags,
        projectorCanUploadExcel: cfg.projectorCanUploadExcel,
        canPlaceCones: editorCfg ? editorCfg.canPlaceCones : true,
      }
    );

    if (result.error) {
      res.status(403).json({ error: result.error });
      return;
    }

    const afterByKey = new Map<string, string>();
    const afterByOrig = new Map<string, string>();
    for (const c of board.citas) {
      const sig = JSON.stringify([c.t, c.cliente, c.modelo, c.anio, c.color || '', c.placa, c.referencia || '', c.servicio, c.asesor, c.tel || '']);
      afterByKey.set(appointmentKey(c), sig);
      if (c.originalKey) afterByOrig.set(c.originalKey, sig);
    }

    let added = 0;
    let updated = 0;
    let unchanged = 0;
    const processedKeys = new Set<string>();
    for (const item of incomingCitas) {
      if (!item || typeof item.fecha !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(item.fecha) || !sanitizeTime(item.t)) {
        continue;
      }
      const key = appointmentKey(item);
      if (processedKeys.has(key)) continue;
      processedKeys.add(key);
      const afterSig = afterByKey.get(key) ?? afterByOrig.get(key);
      if (afterSig === undefined) continue;
      const prevSig = prevByKey.get(key) ?? prevByOrig.get(key);
      if (prevSig === undefined) added++;
      else if (prevSig !== afterSig) updated++;
      else unchanged++;
    }

    // If the currently displayed date has NO appointments and all valid imported rows belong to other active date(s) >= cutoffDate,
    // switch board.fecha automatically so the uploaded appointments immediately appear on the board without hijacking a live day.
    const importedDates = Array.from(validDatesSet).sort();
    const activeImportedDates = importedDates.filter((d) => d >= cutoffDate);
    const currentDateHasCitas = board.citas.some((c) => c.fecha === board.fecha);
    let switchedToDate: string | null = null;
    if (
      validIncomingCount > 0 &&
      !validDatesSet.has(board.fecha) &&
      !currentDateHasCitas &&
      activeImportedDates.length > 0
    ) {
      board.fecha = activeImportedDates[0];
      board.updatedAt = Date.now();
      switchedToDate = activeImportedDates[0];
      result.changed = true;
    }

    // Flush atomically to disk BEFORE acknowledging HTTP 200 so closing the tab immediately never loses data
    saveBoardsNow();
    if (result.changed || incomingCitas.length > 0) {
      broadcastSync(boardId, board);
    }

    const totalCitasForFecha = board.citas.filter((c) => c.fecha === board.fecha).length;

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      changed: result.changed,
      added,
      updated,
      unchanged,
      skipped: skippedInvalid,
      pastDateCount,
      importedDates,
      switchedToDate,
      fecha: board.fecha,
      totalCitas: board.citas.length,
      totalCitasForFecha,
      state: sanitizeBoardForClient(board, role, editorId),
    });
  });

  // Admin auth status (publicly tells whether first-run setup is needed — never leaks secrets)
  app.get('/api/admin/status', (_req, res) => {
    res.json({
      adminConfigured: isAdminCredentialConfigured(),
      envPasscodeActive: isEnvAdminPasscodeActive(),
    });
  });

  // First-run one-time Admin password claim (locked permanently once set or when ADMIN_PASSCODE env is set)
  app.post('/api/admin/setup', (req, res) => {
    if (isAdminCredentialConfigured()) {
      res.status(409).json({
        error: 'La contraseña de Administrador ya fue configurada. Inicia sesión con tu clave.',
      });
      return;
    }
    const password = String(req.body?.password || '').trim();
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    if (password.length < 6) {
      res.status(400).json({ error: 'La contraseña debe tener al menos 6 caracteres.' });
      return;
    }
    const { salt, hash } = hashPassword(password);
    accessConfig.adminPasswordSalt = salt;
    accessConfig.adminPasswordHash = hash;
    saveAccessConfig();

    const session = createAdminSession(boardId);
    const access = buildPublicAccessView(boardId, getBaseShareOrigin(req));
    res.json({
      sessionToken: session.token,
      access,
    });
  });

  // Admin login
  app.post('/api/admin/login', (req, res) => {
    const password = String(req.body?.password || '');
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    if (!isAdminCredentialConfigured()) {
      res.status(400).json({
        error: 'Primero configura la contraseña de Administrador.',
      });
      return;
    }
    if (!verifyAdminPassword(password)) {
      res.status(401).json({ error: 'Contraseña de Administrador incorrecta.' });
      return;
    }
    const session = createAdminSession(boardId);
    const access = buildPublicAccessView(boardId, getBaseShareOrigin(req));
    res.json({
      sessionToken: session.token,
      access,
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    if (authHeader.startsWith('Bearer ')) {
      adminSessions.delete(authHeader.slice(7).trim());
    }
    res.json({ ok: true });
  });

  // Admin: read all links & user permissions
  app.get('/api/admin/access', (req, res) => {
    const boardId = sanitizeBoardId(String(req.query.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    res.json(buildPublicAccessView(boardId, getBaseShareOrigin(req)));
  });

  // Admin: update editor names/permissions & projector Excel permission
  app.put('/api/admin/permissions', (req, res) => {
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    const cfg = getOrCreateBoardAccess(boardId);

    if (typeof req.body?.projectorCanUploadExcel === 'boolean') {
      cfg.projectorCanUploadExcel = req.body.projectorCanUploadExcel;
    }
    if (typeof req.body?.controlistaCanManageSchedules === 'boolean') {
      cfg.controlistaCanManageSchedules = req.body.controlistaCanManageSchedules;
    }
    if (typeof req.body?.controlistaNotificationsEnabled === 'boolean') {
      cfg.controlistaNotificationsEnabled = req.body.controlistaNotificationsEnabled;
    }
    if (typeof req.body?.gerenteNotificationsEnabled === 'boolean') {
      cfg.gerenteNotificationsEnabled = req.body.gerenteNotificationsEnabled;
    }
    if (typeof req.body?.projectorNotificationsEnabled === 'boolean') {
      cfg.projectorNotificationsEnabled = req.body.projectorNotificationsEnabled;
    }

    if (Array.isArray(req.body?.editors)) {
      for (const incoming of req.body.editors) {
        const id = sanitizeEditorId(incoming?.id);
        if (!id || !cfg.editors[id]) continue;
        const cleanName = String(incoming.name || cfg.editors[id].name).trim().slice(0, 32);
        if (cleanName) cfg.editors[id].name = cleanName;
        if (typeof incoming.canPlaceCones === 'boolean') {
          cfg.editors[id].canPlaceCones = incoming.canPlaceCones;
        }
        if (typeof incoming.canUploadExcel === 'boolean') {
          cfg.editors[id].canUploadExcel = incoming.canUploadExcel;
        }
        if (typeof incoming.canToggleSpecialDeliveries === 'boolean') {
          cfg.editors[id].canToggleSpecialDeliveries = incoming.canToggleSpecialDeliveries;
        }
        if (typeof incoming.notificationsEnabled === 'boolean') {
          cfg.editors[id].notificationsEnabled = incoming.notificationsEnabled;
        }
        if (typeof incoming.enabled === 'boolean') {
          cfg.editors[id].enabled = incoming.enabled;
        }
      }
    }

    if (Array.isArray(req.body?.extraControlistas)) {
      if (!cfg.extraControlistas) cfg.extraControlistas = {};
      for (const incoming of req.body.extraControlistas) {
        const id = sanitizeControlistaId(incoming?.id);
        if (!id || id === 'controlista' || !cfg.extraControlistas[id]) continue;
        const cleanName = String(incoming.name || cfg.extraControlistas[id].name).trim().slice(0, 32);
        if (cleanName) cfg.extraControlistas[id].name = cleanName;
        if (typeof incoming.canManageSchedules === 'boolean') {
          cfg.extraControlistas[id].canManageSchedules = incoming.canManageSchedules;
        }
        if (typeof incoming.notificationsEnabled === 'boolean') {
          cfg.extraControlistas[id].notificationsEnabled = incoming.notificationsEnabled;
        }
        if (typeof incoming.enabled === 'boolean') {
          cfg.extraControlistas[id].enabled = incoming.enabled;
        }
      }
    }

    if (Array.isArray(req.body?.extraGerentes)) {
      if (!cfg.extraGerentes) cfg.extraGerentes = {};
      for (const incoming of req.body.extraGerentes) {
        const id = sanitizeGerenteId(incoming?.id);
        if (!id || id === 'gerente' || !cfg.extraGerentes[id]) continue;
        const cleanName = String(incoming.name || cfg.extraGerentes[id].name).trim().slice(0, 32);
        if (cleanName) cfg.extraGerentes[id].name = cleanName;
        if (typeof incoming.notificationsEnabled === 'boolean') {
          cfg.extraGerentes[id].notificationsEnabled = incoming.notificationsEnabled;
        }
        if (typeof incoming.enabled === 'boolean') {
          cfg.extraGerentes[id].enabled = incoming.enabled;
        }
      }
    }

    // Refresh connected client labels when Admin renames an APS, Controlista, or Gerente
    const clients = roomClients.get(boardId);
    if (clients) {
      for (const client of clients) {
        if (client.role === 'editor' && client.editorId && cfg.editors[client.editorId]) {
          client.label = cfg.editors[client.editorId].name;
        } else if (
          client.role === 'controlista' &&
          client.editorId &&
          client.editorId !== 'controlista' &&
          cfg.extraControlistas?.[client.editorId]
        ) {
          client.label = cfg.extraControlistas[client.editorId].name;
        } else if (
          client.role === 'gerente' &&
          client.editorId &&
          client.editorId !== 'gerente' &&
          cfg.extraGerentes?.[client.editorId]
        ) {
          client.label = cfg.extraGerentes[client.editorId].name;
        }
      }
    }

    saveAccessConfig();
    broadcastPresence(boardId);
    broadcastSync(boardId, getOrCreateBoard(boardId));
    res.json(buildPublicAccessView(boardId, getBaseShareOrigin(req)));
  });

  // Admin: create a new APS, Controlista, or Gerente (read-only) user with a unique link token
  app.post('/api/admin/users', (req, res) => {
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    const roleRaw = String(req.body?.role || '').trim().toLowerCase();
    if (roleRaw !== 'editor' && roleRaw !== 'controlista' && roleRaw !== 'gerente') {
      res.status(400).json({ error: 'Tipo de usuario no válido. Elige APS, Controlista o Gerente.' });
      return;
    }
    const cleanName = String(req.body?.name || '').trim().slice(0, 32);
    if (!cleanName) {
      res.status(400).json({ error: 'Escribe un nombre para el nuevo usuario.' });
      return;
    }

    const cfg = getOrCreateBoardAccess(boardId);
    const baseOrigin = getBaseShareOrigin(req);
    const encodedBoard = encodeURIComponent(boardId);
    let createdId = '';
    let createdUrl = '';

    if (roleRaw === 'editor') {
      const existingNums = getAllEditorIds(cfg).map((id) => Number(id.slice(7)) || 0);
      const nextNum = Math.max(4, ...existingNums) + 1;
      createdId = `editor-${nextNum}`;
      const token = generateToken();
      cfg.editorTokens[createdId] = token;
      cfg.editors[createdId] = {
        id: createdId,
        name: cleanName,
        canPlaceCones: req.body?.canPlaceCones !== false,
        canUploadExcel: Boolean(req.body?.canUploadExcel),
        canToggleSpecialDeliveries: Boolean(req.body?.canToggleSpecialDeliveries),
        notificationsEnabled: req.body?.notificationsEnabled !== false,
        enabled: req.body?.enabled !== false,
      };
      createdUrl = `${baseOrigin}/?tablero=${encodedBoard}&rol=editor&editor=${nextNum}&token=${encodeURIComponent(token)}`;
    } else if (roleRaw === 'gerente') {
      if (!cfg.extraGerentes) cfg.extraGerentes = {};
      if (!cfg.extraGerenteTokens) cfg.extraGerenteTokens = {};
      const existingNums = getAllExtraGerenteIds(cfg).map((id) => Number(id.slice(8)) || 1);
      const nextNum = Math.max(1, ...existingNums) + 1;
      createdId = `gerente-${nextNum}`;
      const token = generateToken();
      cfg.extraGerenteTokens[createdId] = token;
      cfg.extraGerentes[createdId] = {
        id: createdId,
        name: cleanName,
        notificationsEnabled: req.body?.notificationsEnabled !== false,
        enabled: req.body?.enabled !== false,
        createdAt: Date.now(),
      };
      createdUrl = `${baseOrigin}/?tablero=${encodedBoard}&rol=gerente&token=${encodeURIComponent(token)}`;
    } else {
      if (!cfg.extraControlistas) cfg.extraControlistas = {};
      if (!cfg.extraControlistaTokens) cfg.extraControlistaTokens = {};
      const existingNums = getAllExtraControlistaIds(cfg).map((id) => Number(id.slice(12)) || 1);
      const nextNum = Math.max(1, ...existingNums) + 1;
      createdId = `controlista-${nextNum}`;
      const token = generateToken();
      cfg.extraControlistaTokens[createdId] = token;
      cfg.extraControlistas[createdId] = {
        id: createdId,
        name: cleanName,
        canManageSchedules: req.body?.canManageSchedules !== false,
        notificationsEnabled: req.body?.notificationsEnabled !== false,
        enabled: req.body?.enabled !== false,
        createdAt: Date.now(),
      };
      createdUrl = `${baseOrigin}/?tablero=${encodedBoard}&rol=controlista&token=${encodeURIComponent(token)}`;
    }

    saveAccessConfig();
    broadcastPresence(boardId);
    broadcastSync(boardId, getOrCreateBoard(boardId));
    res.status(201).json({
      user: { id: createdId, name: cleanName, role: roleRaw },
      url: createdUrl,
      access: buildPublicAccessView(boardId, baseOrigin),
    });
  });

  // Admin: remove a custom user (never removes locked default APS 1..4 or Sabrina)
  app.delete('/api/admin/users/:userId', (req, res) => {
    const boardId = sanitizeBoardId(String(req.query.boardId || req.body?.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    const rawId = String(req.params.userId || '').trim().toLowerCase();
    const cfg = getOrCreateBoardAccess(boardId);
    let revokedToken = '';

    if (rawId.startsWith('editor-')) {
      const editorId = sanitizeEditorId(rawId);
      if (!editorId || !cfg.editors[editorId]) {
        res.status(404).json({ error: 'Usuario APS no encontrado.' });
        return;
      }
      if ((EDITOR_SLOTS as readonly string[]).includes(editorId)) {
        res.status(403).json({
          error: 'Los 4 usuarios APS principales no se pueden eliminar; puedes desactivarlos si lo necesitas.',
        });
        return;
      }
      revokedToken = cfg.editorTokens[editorId] || '';
      delete cfg.editors[editorId];
      delete cfg.editorTokens[editorId];
    } else if (rawId.startsWith('controlista-')) {
      const ctrlId = sanitizeControlistaId(rawId);
      if (!ctrlId || ctrlId === 'controlista' || !cfg.extraControlistas?.[ctrlId]) {
        res.status(404).json({ error: 'Usuario Controlista no encontrado.' });
        return;
      }
      revokedToken = cfg.extraControlistaTokens?.[ctrlId] || '';
      delete cfg.extraControlistas[ctrlId];
      if (cfg.extraControlistaTokens) delete cfg.extraControlistaTokens[ctrlId];
    } else if (rawId.startsWith('gerente-')) {
      const gId = sanitizeGerenteId(rawId);
      if (!gId || gId === 'gerente' || !cfg.extraGerentes?.[gId]) {
        res.status(404).json({ error: 'Usuario Gerente no encontrado.' });
        return;
      }
      revokedToken = cfg.extraGerenteTokens?.[gId] || '';
      delete cfg.extraGerentes[gId];
      if (cfg.extraGerenteTokens) delete cfg.extraGerenteTokens[gId];
    } else {
      res.status(403).json({ error: 'No se puede eliminar este usuario principal.' });
      return;
    }

    saveAccessConfig();
    if (revokedToken) {
      disconnectRevokedTokenClients(boardId, revokedToken);
    }
    broadcastPresence(boardId);
    broadcastSync(boardId, getOrCreateBoard(boardId));
    res.json(buildPublicAccessView(boardId, getBaseShareOrigin(req)));
  });

  // Admin: rotate/regenerate any role link token (revokes old link immediately)
  app.post('/api/admin/rotate-token', (req, res) => {
    const boardId = sanitizeBoardId(String(req.body?.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    const target = String(req.body?.target || '').trim();
    const cfg = getOrCreateBoardAccess(boardId);
    let oldToken = '';

    if (target === 'admin') {
      oldToken = cfg.adminToken;
      cfg.adminToken = generateToken(24);
    } else if (target === 'projector') {
      oldToken = cfg.projectorToken;
      cfg.projectorToken = generateToken();
    } else if (target === 'controlista') {
      if (boardId === 'principal') {
        res.status(403).json({
          error: 'El enlace de Controlista está fijo por regla y no se puede modificar.',
        });
        return;
      }
      oldToken = cfg.controlistaToken;
      cfg.controlistaToken = generateToken();
    } else if (target === 'gerente') {
      oldToken = cfg.gerenteToken || '';
      cfg.gerenteToken = generateToken();
    } else if (target.startsWith('gerente-')) {
      const gId = sanitizeGerenteId(target);
      if (!gId || gId === 'gerente' || !cfg.extraGerentes?.[gId]) {
        res.status(400).json({ error: 'Enlace de Gerente no válido.' });
        return;
      }
      if (!cfg.extraGerenteTokens) cfg.extraGerenteTokens = {};
      oldToken = cfg.extraGerenteTokens[gId] || '';
      cfg.extraGerenteTokens[gId] = generateToken();
    } else if (target.startsWith('controlista-')) {
      const ctrlId = sanitizeControlistaId(target);
      if (!ctrlId || ctrlId === 'controlista' || !cfg.extraControlistas?.[ctrlId]) {
        res.status(400).json({ error: 'Enlace de Controlista no válido.' });
        return;
      }
      if (!cfg.extraControlistaTokens) cfg.extraControlistaTokens = {};
      oldToken = cfg.extraControlistaTokens[ctrlId] || '';
      cfg.extraControlistaTokens[ctrlId] = generateToken();
    } else {
      const editorId = sanitizeEditorId(target);
      if (!editorId || !cfg.editorTokens[editorId]) {
        res.status(400).json({ error: 'Enlace no válido.' });
        return;
      }
      if (boardId === 'principal' && LOCKED_PRINCIPAL_TOKENS.editors[editorId]) {
        res.status(403).json({
          error: 'Los enlaces de los APS están fijos por regla y no se pueden modificar.',
        });
        return;
      }
      oldToken = cfg.editorTokens[editorId];
      cfg.editorTokens[editorId] = generateToken();
    }

    saveAccessConfig();
    if (oldToken && target !== 'admin') {
      disconnectRevokedTokenClients(boardId, oldToken);
    }
    broadcastPresence(boardId);
    broadcastSync(boardId, getOrCreateBoard(boardId));
    res.json(buildPublicAccessView(boardId, getBaseShareOrigin(req)));
  });

  // Admin: download permanent entregas backup JSON
  app.get('/api/admin/backup/entregas', (req, res) => {
    const boardId = sanitizeBoardId(String(req.query.boardId || 'principal'));
    if (!isAdminAuthorized(req, boardId)) {
      res.status(403).json({ error: 'Se requiere acceso de Administrador.' });
      return;
    }
    const state = getOrCreateBoard(boardId);
    const filename = `respaldo-entregas-${boardId}-${new Date().toISOString().slice(0, 10)}.json`;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(
      JSON.stringify(
        {
          boardId,
          exportedAt: new Date().toISOString(),
          entregas: state.entregas,
          removedCones: state.removedCones || {},
        },
        null,
        2
      )
    );
  });

  const server = http.createServer(app);
  // No artificial max-client limit: supports 20, 50, 100+ simultaneous displays
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4 * 1024 * 1024 });

  wss.on('connection', (ws: WebSocket) => {
    let session: ClientSession | null = null;

    ws.on('pong', () => {
      if (session) session.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg: WsClientMessage;
      try {
        msg = JSON.parse(String(raw)) as WsClientMessage;
      } catch {
        sendJson(ws, { type: 'error', message: 'Mensaje no válido.' });
        return;
      }

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'join') {
        if (session) detachClient(session);

        const boardId = sanitizeBoardId(msg.boardId);
        const board = getOrCreateBoard(boardId);
        const { cfg, editorNames } = getEditorMaps(boardId);
        const clientId = (msg.clientId || '').slice(0, 80) || `anon-${Date.now()}`;
        const rawToken = (msg.accessToken || '').trim();
        const rawAdminSession = (msg.adminSessionToken || '').trim();
        const requestedRole = msg.requestedRole || null;
        const requestedEditorSlot = sanitizeEditorId(msg.requestedEditorId);

        let role: ClientRole = 'public';
        let viewMode: ViewMode = 'public';
        let editorId: string | null = null;
        let tokenUsed: string | null = null;
        let notice: string | undefined;
        let accessDeniedReason: string | null = null;

        // Strictly verify server-side token or board-scoped admin session for ANY privileged role
        if (rawAdminSession && isValidAdminSessionToken(rawAdminSession, boardId)) {
          role = 'admin';
          viewMode = 'board';
          editorId = 'admin';
          tokenUsed = null;
        } else if (requestedRole === 'admin') {
          if (rawToken && safeEqual(rawToken, cfg.adminToken)) {
            role = 'admin';
            viewMode = 'board';
            editorId = 'admin';
            tokenUsed = rawToken;
          } else {
            accessDeniedReason =
              'Acceso de Administrador restringido. Inicia sesión o usa el enlace autorizado.';
          }
        } else if (requestedRole === 'projector') {
          if (rawToken && (safeEqual(rawToken, cfg.projectorToken) || safeEqual(rawToken, cfg.adminToken))) {
            if (safeEqual(rawToken, cfg.adminToken)) {
              role = 'admin';
              editorId = 'admin';
            } else {
              role = 'projector';
              editorId = 'projector';
              clearProjectorReleaseTimer(boardId);
              projectorSeats.set(boardId, { clientId, label: 'PC Principal' });
            }
            viewMode = 'board';
            tokenUsed = rawToken;
          } else {
            accessDeniedReason =
              'El enlace de PC principal está restringido. Se requiere el enlace autorizado por el Administrador.';
          }
        } else if (requestedRole === 'gerente') {
          if (rawToken && cfg.gerenteToken && safeEqual(rawToken, cfg.gerenteToken)) {
            role = 'gerente';
            viewMode = 'controlista';
            editorId = 'gerente';
            tokenUsed = rawToken;
          } else {
            let matchedGerenteId: string | null = null;
            if (rawToken) {
              for (const gid of getAllExtraGerenteIds(cfg)) {
                const tok = cfg.extraGerenteTokens?.[gid];
                if (tok && safeEqual(rawToken, tok)) {
                  matchedGerenteId = gid;
                  break;
                }
              }
            }
            if (matchedGerenteId) {
              const gCfg = cfg.extraGerentes?.[matchedGerenteId];
              if (gCfg && gCfg.enabled === false) {
                accessDeniedReason = `El acceso de ${gCfg.name} está desactivado por el Administrador.`;
              } else {
                role = 'gerente';
                viewMode = 'controlista';
                editorId = matchedGerenteId;
                tokenUsed = rawToken;
              }
            } else {
              accessDeniedReason =
                'El enlace de Gerente requiere su token autorizado por el Administrador.';
            }
          }
        } else if (requestedRole === 'controlista' || msg.viewMode === 'controlista') {
          if (rawToken && safeEqual(rawToken, cfg.adminToken)) {
            role = 'admin';
            viewMode = 'board';
            editorId = 'admin';
            tokenUsed = rawToken;
          } else if (rawToken && safeEqual(rawToken, cfg.controlistaToken)) {
            role = 'controlista';
            viewMode = 'controlista';
            editorId = 'controlista';
            tokenUsed = rawToken;
          } else {
            let matchedCtrlId: string | null = null;
            if (rawToken) {
              for (const cid of getAllExtraControlistaIds(cfg)) {
                const tok = cfg.extraControlistaTokens?.[cid];
                if (tok && safeEqual(rawToken, tok)) {
                  matchedCtrlId = cid;
                  break;
                }
              }
            }
            if (matchedCtrlId) {
              const ctrlCfg = cfg.extraControlistas?.[matchedCtrlId];
              if (ctrlCfg && ctrlCfg.enabled === false) {
                accessDeniedReason = `El acceso de ${ctrlCfg.name} está desactivado por el Administrador.`;
              } else {
                role = 'controlista';
                viewMode = 'controlista';
                editorId = matchedCtrlId;
                tokenUsed = rawToken;
              }
            } else {
              accessDeniedReason =
                'El enlace de Controlista requiere su token autorizado por el Administrador.';
            }
          }
        } else if (requestedRole === 'editor' || requestedEditorSlot) {
          const slot = requestedEditorSlot;
          if (!slot || !cfg.editorTokens[slot]) {
            accessDeniedReason =
              'Enlace de APS no válido. Solicita tu enlace personal al Administrador.';
          } else if (cfg.editors[slot]?.enabled === false) {
            accessDeniedReason = `El acceso de ${getEditorDisplayName(slot, editorNames)} está desactivado por el Administrador.`;
          } else if (rawToken && safeEqual(rawToken, cfg.editorTokens[slot])) {
            role = 'editor';
            viewMode = 'board';
            editorId = slot;
            tokenUsed = rawToken;
          } else {
            accessDeniedReason =
              'Acceso de APS denegado: falta el token de seguridad o el enlace fue renovado.';
          }
        } else if (rawToken) {
          // Allow bare token URLs to resolve automatically
          if (safeEqual(rawToken, cfg.adminToken)) {
            role = 'admin';
            viewMode = 'board';
            editorId = 'admin';
            tokenUsed = rawToken;
          } else if (safeEqual(rawToken, cfg.projectorToken)) {
            role = 'projector';
            viewMode = 'board';
            editorId = 'projector';
            tokenUsed = rawToken;
            clearProjectorReleaseTimer(boardId);
            projectorSeats.set(boardId, { clientId, label: 'PC Principal' });
          } else if (safeEqual(rawToken, cfg.controlistaToken)) {
            role = 'controlista';
            viewMode = 'controlista';
            editorId = 'controlista';
            tokenUsed = rawToken;
          } else if (cfg.gerenteToken && safeEqual(rawToken, cfg.gerenteToken)) {
            role = 'gerente';
            viewMode = 'controlista';
            editorId = 'gerente';
            tokenUsed = rawToken;
          } else {
            let matched = false;
            for (const cid of getAllExtraControlistaIds(cfg)) {
              const tok = cfg.extraControlistaTokens?.[cid];
              if (tok && safeEqual(rawToken, tok) && cfg.extraControlistas?.[cid]?.enabled !== false) {
                role = 'controlista';
                viewMode = 'controlista';
                editorId = cid;
                tokenUsed = rawToken;
                matched = true;
                break;
              }
            }
            if (!matched) {
              for (const gid of getAllExtraGerenteIds(cfg)) {
                const tok = cfg.extraGerenteTokens?.[gid];
                if (tok && safeEqual(rawToken, tok) && cfg.extraGerentes?.[gid]?.enabled !== false) {
                  role = 'gerente';
                  viewMode = 'controlista';
                  editorId = gid;
                  tokenUsed = rawToken;
                  matched = true;
                  break;
                }
              }
            }
            if (!matched) {
              for (const slot of getAllEditorIds(cfg)) {
                if (
                  cfg.editorTokens[slot] &&
                  safeEqual(rawToken, cfg.editorTokens[slot]) &&
                  cfg.editors[slot]?.enabled !== false
                ) {
                  role = 'editor';
                  viewMode = 'board';
                  editorId = slot;
                  tokenUsed = rawToken;
                  break;
                }
              }
            }
          }
        }

        const effectiveLabel =
          role === 'admin'
            ? 'Administrador'
            : role === 'projector'
            ? (msg.label || '').trim().slice(0, 48) || 'PC Principal'
            : role === 'controlista'
            ? (editorId && editorId !== 'controlista' && cfg.extraControlistas?.[editorId]?.name) ||
              'Sabrina'
            : role === 'gerente'
            ? (editorId && editorId !== 'gerente' && cfg.extraGerentes?.[editorId]?.name) ||
              'Gerente'
            : role === 'editor' && editorId
            ? getEditorDisplayName(editorId, editorNames)
            : 'Pantalla pública';

        session = {
          ws,
          boardId,
          clientId,
          label: effectiveLabel,
          viewMode,
          role,
          editorId,
          tokenUsed,
          connectedAt: Date.now(),
          isAlive: true,
        };
        getRoomSet(boardId).add(session);

        const sanitizedJoinState = sanitizeBoardForClient(board, session.role, session.editorId);
        const joinNotifsEnabled = isClientNotificationsEnabled(boardId, session.role, session.editorId);
        sendJson(ws, {
          type: 'sync',
          state: joinNotifsEnabled ? sanitizedJoinState : { ...sanitizedJoinState, notifications: [] },
          presence: buildPresence(boardId, session.role, session.editorId, accessDeniedReason),
          notice,
          notifications:
            (canRoleReceiveNotifications(session.role) || session.role === 'projector') &&
            joinNotifsEnabled
              ? sanitizedJoinState.notifications || []
              : [],
          serverVersion: APP_VERSION,
        });
        broadcastPresence(boardId);
        return;
      }

      if (!session) {
        sendJson(ws, { type: 'error', message: 'Sesión no inicializada.' });
        return;
      }

      if (msg.type === 'presence:setLabel') {
        if (session.role !== 'admin' && session.role !== 'projector') return;
        const nextLabel = (msg.label || '').trim().slice(0, 48);
        if (!nextLabel) return;
        session.label = nextLabel;
        const seat = projectorSeats.get(session.boardId);
        if (seat && seat.clientId === session.clientId) {
          seat.label = nextLabel;
        }
        broadcastPresence(session.boardId);
        return;
      }

      if (msg.type === 'role:claimProjector') {
        if (session.role !== 'projector' && session.role !== 'admin') {
          sendJson(ws, {
            type: 'error',
            message: 'Solo la PC principal o el Administrador pueden controlar la proyección.',
          });
          return;
        }
        clearProjectorReleaseTimer(session.boardId);
        projectorSeats.set(session.boardId, {
          clientId: session.clientId,
          label: session.label,
        });
        broadcastPresence(session.boardId);
        return;
      }

      if (msg.type === 'role:releaseProjector') {
        const seat = projectorSeats.get(session.boardId) || null;
        if (!seat || (seat.clientId !== session.clientId && session.role !== 'admin')) return;
        clearProjectorReleaseTimer(session.boardId);
        projectorSeats.set(session.boardId, null);
        broadcastPresence(session.boardId);
        return;
      }

      if (msg.type === 'action') {
        const board = getOrCreateBoard(session.boardId);
        const { cfg, editorNames, editorExcelFlags, editorSpecialFlags } = getEditorMaps(
          session.boardId
        );
        const editorCfg = session.editorId ? cfg.editors[session.editorId] : undefined;
        const extraCtrlCfg =
          session.role === 'controlista' && session.editorId && session.editorId !== 'controlista'
            ? cfg.extraControlistas?.[session.editorId]
            : undefined;

        // Re-verify editor is still enabled on every mutation
        if (session.role === 'editor' && editorCfg && editorCfg.enabled === false) {
          sendJson(ws, {
            type: 'error',
            message: 'Tu cuenta de APS fue desactivada por el Administrador.',
          });
          return;
        }
        // Re-verify extra controlista is still enabled on every mutation
        if (session.role === 'controlista' && extraCtrlCfg && extraCtrlCfg.enabled === false) {
          sendJson(ws, {
            type: 'error',
            message: 'Tu cuenta de Controlista fue desactivada por el Administrador.',
          });
          return;
        }
        // Strictly reject any mutation attempts from Gerente (read-only) at the transport layer too
        if (session.role === 'gerente') {
          sendJson(ws, {
            type: 'error',
            message: 'El perfil de Gerente es exclusivamente de lectura y no puede realizar modificaciones.',
          });
          return;
        }

        // Capture pre-action cone snapshot so NO non-delete action can ever lose a cone
        const preActionCones = new Map<string, { fecha: string; slot: string; cone: BoardState['entregas'][string][string][number] }>();
        for (const [fKey, dayMap] of Object.entries(board.entregas || {})) {
          for (const [sKey, list] of Object.entries(dayMap || {})) {
            if (!Array.isArray(list)) continue;
            for (const c of list) {
              if (c && c.id) {
                preActionCones.set(c.id, { fecha: fKey, slot: sKey, cone: { ...c } });
              }
            }
          }
        }

        // Snapshot deliveries before potentially sensitive actions
        if (
          msg.action.type === 'citas:import' ||
          msg.action.type === 'cita:deleteDay' ||
          msg.action.type === 'entrega:deleteCone' ||
          msg.action.type === 'entrega:editCone'
        ) {
          writeEntregasSnapshot(session.boardId, msg.action.type);
        }

        const result = applyBoardAction(
          board,
          msg.action,
          session.label,
          session.role,
          session.editorId,
          {
            editorNames,
            editorExcelFlags,
            editorSpecialFlags,
            projectorCanUploadExcel: cfg.projectorCanUploadExcel,
            controlistaCanManageSchedules: extraCtrlCfg
              ? extraCtrlCfg.canManageSchedules !== false
              : cfg.controlistaCanManageSchedules !== false,
            canPlaceCones: editorCfg ? editorCfg.canPlaceCones : true,
          }
        );

        // Invariant guard: verify no existing cone was accidentally removed by this action
        const allowedDeletedId =
          msg.action.type === 'entrega:deleteCone' ? msg.action.coneId : null;
        const allowSetSlotRemoval = msg.action.type === 'entrega:setSlot';
        const currentConeIds = new Set<string>();
        for (const dayMap of Object.values(board.entregas || {})) {
          for (const list of Object.values(dayMap || {})) {
            if (!Array.isArray(list)) continue;
            for (const c of list) {
              if (c && c.id) currentConeIds.add(c.id);
            }
          }
        }
        let restoredAny = false;
        for (const [id, entry] of preActionCones.entries()) {
          if (currentConeIds.has(id)) continue;
          if (allowedDeletedId && id === allowedDeletedId) continue;
          if (
            allowSetSlotRemoval &&
            msg.action.type === 'entrega:setSlot' &&
            entry.fecha === msg.action.fecha &&
            entry.slot === msg.action.slot &&
            typeof board.removedCones?.[`id:${id}`] === 'number'
          ) {
            continue;
          }
          // Unauthorized cone loss detected — restore immediately!
          if (!board.entregas[entry.fecha]) board.entregas[entry.fecha] = {};
          const list = Array.isArray(board.entregas[entry.fecha][entry.slot])
            ? board.entregas[entry.fecha][entry.slot]
            : [];
          if (!list.some((c) => c.id === id)) {
            list.push({ ...entry.cone });
            board.entregas[entry.fecha][entry.slot] = list;
            restoredAny = true;
          }
        }
        if (restoredAny) {
          console.warn(
            `[PROTECTED] Restored cone(s) unexpectedly missing after action ${msg.action.type} on board ${session.boardId}`
          );
          result.changed = true;
          result.entregasChanged = true;
        }

        if (result.error) {
          sendJson(ws, { type: 'error', message: result.error });
          sendJson(ws, {
            type: 'sync',
            state: sanitizeBoardForClient(board, session.role, session.editorId),
            presence: buildPresence(session.boardId, session.role, session.editorId),
            serverVersion: APP_VERSION,
          });
          return;
        }

        if (result.changed) {
          const isCritical =
            result.entregasChanged ||
            msg.action.type === 'citas:import' ||
            msg.action.type === 'citas:restoreCitas' ||
            msg.action.type === 'citas:restoreSnapshot' ||
            msg.action.type === 'cita:add' ||
            msg.action.type === 'cita:deleteDay' ||
            msg.action.type === 'cita:reschedule' ||
            msg.action.type === 'board:setPub' ||
            msg.action.type === 'board:setSound' ||
            msg.action.type === 'board:setEntW' ||
            msg.action.type === 'schedule:toggleSpecialDeliveries' ||
            msg.action.type === 'schedule:setCustom' ||
            msg.action.type === 'schedule:removeCustom' ||
            msg.action.type === 'whatsapp:upsertContact' ||
            msg.action.type === 'whatsapp:deleteContact';
          scheduleSaveBoards(isCritical);
          if (
            msg.action.type === 'entrega:addCones' ||
            msg.action.type === 'entrega:restoreCones' ||
            msg.action.type === 'entrega:editCone' ||
            msg.action.type === 'entrega:setDelayed' ||
            msg.action.type === 'entrega:setDelayedFromSlot' ||
            msg.action.type === 'entrega:markWorkedInShop' ||
            msg.action.type === 'entrega:unmarkWorkedInShop' ||
            msg.action.type === 'entrega:markReleasedToWash' ||
            msg.action.type === 'entrega:unmarkReleasedToWash' ||
            msg.action.type === 'entrega:addConeStatusComment' ||
            msg.action.type === 'entrega:releaseYellowCone' ||
            msg.action.type === 'entrega:setYellowConeName'
          ) {
            writeEntregasSnapshot(session.boardId, msg.action.type);
          }
          if (result.notifications && result.notifications.length > 0) {
            broadcastNotifications(session.boardId, result.notifications);
          }
          broadcastSync(session.boardId, board);
        }
      }
    });

    ws.on('close', () => {
      detachClient(session);
      session = null;
    });

    ws.on('error', () => {
      detachClient(session);
      session = null;
    });
  });

  const heartbeat = setInterval(() => {
    for (const set of roomClients.values()) {
      for (const client of set) {
        if (!client.isAlive) {
          client.ws.terminate();
          detachClient(client);
          continue;
        }
        client.isAlive = false;
        client.ws.ping();
      }
    }
  }, 25000);

  const purgeTimer = setInterval(() => {
    runAutoPurgeAllBoards(true);
    runDeliveryRemindersAllBoards(true);
  }, AUTO_PURGE_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeat);
    clearInterval(purgeTimer);
  });

  if (IS_PROD) {
    app.use(
      express.static(DIST_PATH, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('index.html')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
          } else if (filePath.endsWith('sw.js') || filePath.endsWith('manifest.webmanifest')) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(DIST_PATH, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Tablero Nissan server running at http://localhost:${PORT}`);
  });
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    saveBoardsNow();
    process.exit(0);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
