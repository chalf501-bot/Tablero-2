import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BOARD_TIMEZONE,
  MAX_CONES_PER_SLOT,
  TOMBSTONE_RETENTION_MS,
  appointmentKey,
  countRegularCones,
  createInitialBoardState,
  filterEntregasForRole,
  getAutoPurgeCutoffDate,
  getConeCycleStartMs,
  getConeRetentionMs,
  getRepeatingNotificationTopicKey,
  isYellowConeVisibleToRole,
  makeConeKey,
  normalizePubColumns,
  purgeExpiredBoardData,
} from '../../shared/boardLogic';
import type {
  Appointment,
  BoardAction,
  BoardState,
  ClientRole,
  ConeBackupEntry,
  DeliveryNotification,
  PresenceInfo,
  ViewMode,
  WsServerMessage,
} from '../../shared/types';
import { playNotificationChime } from '../utils/audioAndScreen';

function getOrCreateClientId(): string {
  const key = 'nissan-citas-client-id';
  try {
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = `pc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      sessionStorage.setItem(key, id);
    }
    return id;
  } catch {
    return `pc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function getStoredOperatorLabel(): string {
  const key = 'nissan-citas-operator-label';
  try {
    const saved = localStorage.getItem(key);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // Ignore storage errors
  }
  return `PC ${Math.floor(10 + Math.random() * 89)}`;
}

function saveOperatorLabel(label: string) {
  try {
    localStorage.setItem('nissan-citas-operator-label', label);
  } catch {
    // Ignore storage errors
  }
}

function getVaultKey(boardId: string): string {
  return `nissan-entregas-permanent-vault-${boardId}`;
}

function getRemovedConesVaultKey(boardId: string): string {
  return `nissan-removed-cones-permanent-vault-${boardId}`;
}

function readRemovedConesVault(boardId: string): Record<string, number> {
  try {
    const raw = localStorage.getItem(getRemovedConesVaultKey(boardId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, number>;
    if (!parsed || typeof parsed !== 'object') return {};
    const nowMs = Date.now();
    const cleaned: Record<string, number> = {};
    for (const [k, ts] of Object.entries(parsed)) {
      if (typeof ts === 'number' && nowMs - ts <= TOMBSTONE_RETENTION_MS) {
        cleaned[k] = ts;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeRemovedConesVault(boardId: string, tombstones: Record<string, number>) {
  const nowMs = Date.now();
  const cleaned: Record<string, number> = {};
  for (const [k, ts] of Object.entries(tombstones)) {
    if (typeof ts === 'number' && nowMs - ts <= TOMBSTONE_RETENTION_MS) {
      cleaned[k] = ts;
    }
  }
  scheduleVaultWrite(getRemovedConesVaultKey(boardId), () => JSON.stringify(cleaned));
}

function countEntregasCones(entregas?: BoardState['entregas'] | null): number {
  if (!entregas || typeof entregas !== 'object') return 0;
  let total = 0;
  for (const dayMap of Object.values(entregas)) {
    if (!dayMap || typeof dayMap !== 'object') continue;
    for (const list of Object.values(dayMap)) {
      if (Array.isArray(list)) total += list.length;
    }
  }
  return total;
}

/**
 * PERMANENT MEMORY VAULT:
 * Keeps all undeleted delivery cones cached locally as a secondary mirror
 * so updates/redeploys on ephemeral containers never lose active cones,
 * while local + server tombstones guarantee deleted cones NEVER resurrect.
 */
function readConeVault(boardId: string): ConeBackupEntry[] {
  const collected: ConeBackupEntry[] = [];
  const seen = new Set<string>();
  const addEntry = (entry: ConeBackupEntry) => {
    if (!entry?.cone || !entry.fecha || !entry.slot) return;
    const key = entry.cone.id
      ? `id:${entry.cone.id}`
      : makeConeKey(entry.fecha, entry.slot, entry.cone.color, Number(entry.cone.number));
    if (seen.has(key)) return;
    seen.add(key);
    collected.push(entry);
  };
  try {
    const raw =
      localStorage.getItem(getVaultKey(boardId)) ||
      localStorage.getItem(`nissan-entregas-vault-${boardId}`);
    if (raw) {
      const parsed = JSON.parse(raw) as ConeBackupEntry[];
      if (Array.isArray(parsed)) {
        for (const entry of parsed) addEntry(entry);
      }
    }
  } catch {
    // Ignore storage errors
  }
  // Secondary recovery source from cached board snapshot if present
  try {
    const rawBoard = localStorage.getItem(`citas-data-${boardId}`);
    if (rawBoard) {
      const parsedBoard = JSON.parse(rawBoard) as BoardState;
      if (parsedBoard?.entregas && typeof parsedBoard.entregas === 'object') {
        for (const [fecha, dayMap] of Object.entries(parsedBoard.entregas)) {
          if (!dayMap || typeof dayMap !== 'object') continue;
          for (const [slot, list] of Object.entries(dayMap)) {
            if (!Array.isArray(list)) continue;
            for (const cone of list) {
              if (cone) addEntry({ fecha, slot, cone });
            }
          }
        }
      }
    }
  } catch {
    // Ignore storage errors
  }
  return collected;
}

const pendingVaultWrites = new Map<string, () => string>();
let vaultFlushTimer: number | null = null;

function flushPendingVaultWrites() {
  if (vaultFlushTimer !== null) {
    window.clearTimeout(vaultFlushTimer);
    vaultFlushTimer = null;
  }
  if (pendingVaultWrites.size === 0) return;
  for (const [key, serialize] of pendingVaultWrites.entries()) {
    try {
      localStorage.setItem(key, serialize());
    } catch {
      // Ignore quota/serialization errors
    }
  }
  pendingVaultWrites.clear();
}

function scheduleVaultWrite(key: string, serialize: () => string, delayMs = 500) {
  pendingVaultWrites.set(key, serialize);
  if (vaultFlushTimer !== null) {
    window.clearTimeout(vaultFlushTimer);
  }
  vaultFlushTimer = window.setTimeout(flushPendingVaultWrites, delayMs);
}

function writeConeVault(boardId: string, entries: ConeBackupEntry[]) {
  const valid = entries.filter((entry) => Boolean(entry?.cone && entry.fecha && entry.slot));
  scheduleVaultWrite(getVaultKey(boardId), () => JSON.stringify(valid));
}

function isTombstoned(
  tombstones: Record<string, number>,
  entry: ConeBackupEntry
): boolean {
  const addedAt = typeof entry.cone.addedAt === 'number' ? entry.cone.addedAt : 0;
  const key = makeConeKey(entry.fecha, entry.slot, entry.cone.color, Number(entry.cone.number));
  const deletedByKey = tombstones[key];
  if (typeof deletedByKey === 'number' && deletedByKey >= addedAt - 1000) return true;
  if (entry.cone.id) {
    const deletedById = tombstones[`id:${entry.cone.id}`];
    if (typeof deletedById === 'number' && deletedById >= addedAt - 1000) return true;
  }
  return false;
}

function syncVaultWithServerState(
  boardId: string,
  serverState: BoardState,
  _memoryState?: BoardState | null,
  roleFilter?: { role: ClientRole; editorId?: string | null },
  authoritative = true
): { mergedState: BoardState; missingEntries: ConeBackupEntry[] } {
  const nowMs = Date.now();
  const serverTombstones = serverState.removedCones || {};
  const localTombstones = readRemovedConesVault(boardId);
  const combinedTombstones: Record<string, number> = { ...localTombstones };
  for (const [k, ts] of Object.entries(serverTombstones)) {
    if (typeof ts === 'number' && ts > (combinedTombstones[k] || 0)) {
      combinedTombstones[k] = ts;
    }
  }

  const serverConeCount = countEntregasCones(serverState.entregas);
  const serverTombstoneCount = Object.keys(serverTombstones).length;
  const isFreshEmptyServer = serverConeCount === 0 && serverTombstoneCount === 0;

  const filteredServerEntregas = roleFilter
    ? filterEntregasForRole(serverState.entregas, roleFilter.role, roleFilter.editorId)
    : serverState.entregas || {};

  const entriesForVault: ConeBackupEntry[] = [];
  for (const [fecha, dayMap] of Object.entries(filteredServerEntregas)) {
    for (const [slot, list] of Object.entries(dayMap || {})) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (!cone) continue;
        const entry: ConeBackupEntry = {
          fecha,
          slot,
          cone: {
            ...cone,
            addedAt:
              typeof cone.addedAt === 'number' && cone.addedAt > 0
                ? cone.addedAt
                : serverState.updatedAt || nowMs,
          },
        };
        if (isTombstoned(combinedTombstones, entry)) continue;
        entriesForVault.push(entry);
      }
    }
  }

  const isVisible = (cone: ConeBackupEntry['cone']) =>
    roleFilter ? isYellowConeVisibleToRole(cone, roleFilter.role, roleFilter.editorId) : true;

  // Normal live server (has active cones or tombstones): server is authoritative,
  // mirror both cones and tombstones locally so deleted cones NEVER resurrect.
  if (authoritative && !isFreshEmptyServer) {
    if (!roleFilter || roleFilter.role !== 'public') {
      writeConeVault(boardId, entriesForVault);
      if (serverTombstoneCount > 0) {
        writeRemovedConesVault(boardId, combinedTombstones);
      }
    }
    const cleanEntregas: BoardState['entregas'] = {};
    for (const entry of entriesForVault) {
      if (!cleanEntregas[entry.fecha]) cleanEntregas[entry.fecha] = {};
      if (!cleanEntregas[entry.fecha][entry.slot]) cleanEntregas[entry.fecha][entry.slot] = [];
      cleanEntregas[entry.fecha][entry.slot].push(entry.cone);
    }
    return {
      mergedState: {
        ...serverState,
        pub: normalizePubColumns(serverState.pub),
        entregas: cleanEntregas,
      },
      missingEntries: [],
    };
  }

  // Fresh/empty server (e.g. cold restart or Cloud Run redeploy with ephemeral disk)
  // OR offline/unauthenticated fallback:
  // Preserve valid, non-tombstoned active cones from localStorage so updates NEVER wipe them!
  const map = new Map<string, ConeBackupEntry>();
  const recoverableEntries: ConeBackupEntry[] = [];
  if (!roleFilter || roleFilter.role !== 'public') {
    for (const entry of readConeVault(boardId)) {
      if (!entry?.cone || !isVisible(entry.cone)) continue;
      const addedAt =
        typeof entry.cone.addedAt === 'number' && entry.cone.addedAt > 0
          ? entry.cone.addedAt
          : nowMs;
      const cycleStart = getConeCycleStartMs(entry.fecha, entry.cone, BOARD_TIMEZONE, nowMs);
      if (nowMs - cycleStart >= getConeRetentionMs(entry.cone.color)) continue;
      if (isTombstoned(combinedTombstones, entry)) continue;
      const normalized: ConeBackupEntry = {
        ...entry,
        cone: { ...entry.cone, addedAt },
      };
      const key = makeConeKey(entry.fecha, entry.slot, entry.cone.color, Number(entry.cone.number));
      map.set(key, normalized);
      if (isFreshEmptyServer) {
        recoverableEntries.push(normalized);
      }
    }
  }
  for (const entry of entriesForVault) {
    map.set(makeConeKey(entry.fecha, entry.slot, entry.cone.color, Number(entry.cone.number)), entry);
  }

  const mergedEntregas: BoardState['entregas'] = {};
  for (const entry of map.values()) {
    if (!mergedEntregas[entry.fecha]) mergedEntregas[entry.fecha] = {};
    const slotList = mergedEntregas[entry.fecha][entry.slot] || [];
    if (
      (entry.cone.color === 'yellow' || countRegularCones(slotList) < MAX_CONES_PER_SLOT) &&
      !slotList.some(
        (c) => c.color === entry.cone.color && Number(c.number) === Number(entry.cone.number)
      )
    ) {
      slotList.push({ ...entry.cone });
      mergedEntregas[entry.fecha][entry.slot] = slotList;
    }
  }

  return {
    mergedState: {
      ...serverState,
      pub: normalizePubColumns(serverState.pub),
      entregas: mergedEntregas,
    },
    missingEntries: authoritative && isFreshEmptyServer ? recoverableEntries : [],
  };
}

function getCitasVaultKey(boardId: string): string {
  return `nissan-citas-permanent-vault-${boardId}`;
}

function readCitasVault(boardId: string): Appointment[] {
  try {
    const raw = localStorage.getItem(getCitasVaultKey(boardId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Appointment[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (c) => Boolean(c && typeof c.fecha === 'string' && typeof c.t === 'string')
    );
  } catch {
    return [];
  }
}

function writeCitasVault(boardId: string, citas: Appointment[]) {
  scheduleVaultWrite(getCitasVaultKey(boardId), () => JSON.stringify(citas));
}

function isCitaTombstoned(tombstones: Record<string, number>, cita: Appointment): boolean {
  const itemTs =
    typeof cita.updatedAt === 'number' && cita.updatedAt > 0
      ? cita.updatedAt
      : typeof cita.addedAt === 'number' && cita.addedAt > 0
      ? cita.addedAt
      : 0;
  const key = appointmentKey(cita);
  const delByKey = tombstones[key];
  if (typeof delByKey === 'number' && delByKey >= itemTs) return true;
  if (cita.id) {
    const delById = tombstones[`id:${cita.id}`];
    if (typeof delById === 'number' && delById >= itemTs) return true;
  }
  return false;
}

function syncCitasVaultWithServerState(
  boardId: string,
  serverState: BoardState,
  memoryState?: BoardState | null
): { mergedCitas: Appointment[]; missingCitas: Appointment[] } {
  const cutoffDate = getAutoPurgeCutoffDate(new Date(), BOARD_TIMEZONE);
  const tombstones = serverState.removedCitas || {};
  const map = new Map<string, Appointment>();

  const considerLocal = (cita: Appointment) => {
    if (!cita || typeof cita.fecha !== 'string' || cita.fecha < cutoffDate) return;
    if (cita.id && cita.id.startsWith('seed-')) return;
    if (isCitaTombstoned(tombstones, cita)) return;
    const key = appointmentKey(cita);
    if (!map.has(key)) {
      map.set(key, { ...cita });
    }
  };

  // 1. Existing vault + current in-memory non-seed appointments
  for (const c of readCitasVault(boardId)) {
    considerLocal(c);
  }
  if (memoryState?.citas && Array.isArray(memoryState.citas)) {
    for (const c of memoryState.citas) {
      considerLocal(c);
    }
  }

  // 2. Authoritative server appointments overwrite matching keys
  const serverCitas = Array.isArray(serverState.citas) ? serverState.citas : [];
  const serverKeys = new Set<string>();
  const serverIds = new Set<string>();
  for (const c of serverCitas) {
    if (!c || typeof c.fecha !== 'string' || c.fecha < cutoffDate) continue;
    const key = appointmentKey(c);
    serverKeys.add(key);
    if (c.id) serverIds.add(c.id);
    if (!c.id?.startsWith('seed-')) {
      map.set(key, { ...c });
    }
  }

  // Persist only real (non-seed) active appointments in the vault
  writeCitasVault(boardId, Array.from(map.values()));

  // 3. Identify non-tombstoned active appointments missing from server (e.g. cold-started server)
  const missingCitas: Appointment[] = [];
  for (const [key, cita] of map.entries()) {
    const alreadyOnServer = serverKeys.has(key) || (cita.id && serverIds.has(cita.id));
    if (!alreadyOnServer) {
      missingCitas.push(cita);
    }
  }

  if (missingCitas.length === 0) {
    return { mergedCitas: serverCitas, missingCitas: [] };
  }

  return {
    mergedCitas: [...serverCitas, ...missingCitas],
    missingCitas,
  };
}

function loadInitialHydratedState(boardId: string): BoardState {
  const fallback = createInitialBoardState(boardId);
  const safeInitialRole = { role: 'public' as ClientRole, editorId: null };
  try {
    const cached = localStorage.getItem(`citas-data-${boardId}`);
    const base = cached ? (JSON.parse(cached) as BoardState) : fallback;
    if (base && Array.isArray(base.citas)) {
      purgeExpiredBoardData(base);
      const { mergedState } = syncVaultWithServerState(boardId, base, null, safeInitialRole, false);
      const { mergedCitas } = syncCitasVaultWithServerState(boardId, mergedState);
      return { ...mergedState, citas: mergedCitas };
    }
  } catch {
    // Ignore storage errors
  }
  const { mergedState } = syncVaultWithServerState(boardId, fallback, null, safeInitialRole, false);
  const { mergedCitas } = syncCitasVaultWithServerState(boardId, mergedState);
  return { ...mergedState, citas: mergedCitas };
}

function buildInitialPresence(): PresenceInfo {
  // Always default to safe read-only public until the server verifies any role token
  return {
    projectorClientId: null,
    projectorLabel: null,
    users: [],
    editorCount: 0,
    controlistaCount: 0,
    publicCount: 1,
    myRole: 'public',
    myEditorId: null,
    myDisplayName: 'Pantalla pública',
    canUploadExcel: false,
    canManageAppointments: false,
    canManageUsers: false,
    canReceiveNotifications: false,
    accessDeniedReason: null,
  };
}

export interface UseBoardSyncResult {
  state: BoardState;
  presence: PresenceInfo;
  connected: boolean;
  localFallback: boolean;
  operatorLabel: string;
  clientId: string;
  lastError: string | null;
  lastNotice: string | null;
  notifications: DeliveryNotification[];
  activeToasts: DeliveryNotification[];
  dismissToast: (id: string) => void;
  clearError: () => void;
  clearNotice: () => void;
  sendAction: (action: BoardAction) => void;
  applyServerState: (nextState: BoardState) => void;
  claimProjector: () => void;
  releaseProjector: () => void;
  updateOperatorLabel: (label: string) => void;
  serverVersion: string | null;
}

export interface UseBoardSyncOptions {
  onLiveNotification?: (notif: DeliveryNotification) => void;
  notifSoundEnabled?: boolean;
}

export function useBoardSync(
  boardId: string,
  viewMode: ViewMode,
  requestedRole: 'admin' | 'projector' | 'editor' | 'controlista' | 'gerente' | null,
  requestedEditorId: string | null = null,
  accessToken: string | null = null,
  adminSessionToken: string | null = null,
  options: UseBoardSyncOptions = {}
): UseBoardSyncResult {
  const onLiveNotifRef = useRef(options.onLiveNotification);
  onLiveNotifRef.current = options.onLiveNotification;
  const notifSoundRef = useRef(options.notifSoundEnabled !== false);
  notifSoundRef.current = options.notifSoundEnabled !== false;
  const clientIdRef = useRef<string>(getOrCreateClientId());
  const [operatorLabel, setOperatorLabel] = useState<string>(() => getStoredOperatorLabel());
  const labelRef = useRef<string>(operatorLabel);
  labelRef.current = operatorLabel;

  const [state, setState] = useState<BoardState>(() => loadInitialHydratedState(boardId));
  const stateRef = useRef<BoardState>(state);
  stateRef.current = state;

  const [presence, setPresence] = useState<PresenceInfo>(() => buildInitialPresence());
  const presenceRef = useRef<PresenceInfo>(presence);
  presenceRef.current = presence;
  const [connected, setConnected] = useState(false);
  const [localFallback, setLocalFallback] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const [lastNotice, setLastNotice] = useState<string | null>(null);

  const [notifications, setNotifications] = useState<DeliveryNotification[]>([]);
  const [activeToasts, setActiveToasts] = useState<DeliveryNotification[]>([]);
  const [serverVersion, setServerVersion] = useState<string | null>(null);
  const seenNotifIdsRef = useRef<Set<string>>(new Set());
  const toastTimersRef = useRef<Map<string, number>>(new Map());

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const reconnectTimerRef = useRef<number | null>(null);
  const lastRestoreSigRef = useRef<{ sig: string; at: number }>({ sig: '', at: 0 });
  const lastCitasRestoreSigRef = useRef<{ sig: string; at: number }>({ sig: '', at: 0 });
  const lastServerUpdatedAtRef = useRef<number>(0);
  const initialNotifsHydratedRef = useRef<boolean>(false);
  const pendingActionsRef = useRef<Array<{ action: BoardAction; sig: string }>>([]);

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setActiveToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushLiveNotification = useCallback((notif: DeliveryNotification) => {
    if (presenceRef.current.notificationsDisabledByAdmin) return;
    if (!notif?.id || seenNotifIdsRef.current.has(notif.id)) return;
    seenNotifIdsRef.current.add(notif.id);
    const isUrgent =
      notif.kind === 'delayed' ||
      notif.kind === 'cone_updated' ||
      notif.kind === 'delivery_check' ||
      notif.kind === 'worked_check' ||
      notif.kind === 'reminder_60m' ||
      notif.kind === 'yellow_status_due' ||
      notif.kind === 'status_reverted' ||
      notif.kind === 'reply';
    const topicKey = getRepeatingNotificationTopicKey(notif);
    setNotifications((prev) => {
      if (prev.some((n) => n.id === notif.id)) return prev;
      const base = topicKey
        ? prev.filter((n) => getRepeatingNotificationTopicKey(n) !== topicKey)
        : prev;
      return [notif, ...base].slice(0, 100);
    });
    setActiveToasts((prev) => {
      if (prev.some((n) => n.id === notif.id)) return prev;
      let base = prev;
      if (topicKey) {
        const replaced = prev.filter((n) => getRepeatingNotificationTopicKey(n) === topicKey);
        for (const old of replaced) {
          const oldTimer = toastTimersRef.current.get(old.id);
          if (oldTimer) {
            window.clearTimeout(oldTimer);
            toastTimersRef.current.delete(old.id);
          }
        }
        base = prev.filter((n) => getRepeatingNotificationTopicKey(n) !== topicKey);
      }
      return [notif, ...base].slice(0, 4);
    });
    const soundAllowed =
      !presenceRef.current.notificationsDisabledByAdmin &&
      (presenceRef.current.myRole !== 'admin' || notifSoundRef.current);
    if (soundAllowed) {
      playNotificationChime(isUrgent);
    }
    try {
      onLiveNotifRef.current?.(notif);
    } catch {
      // Ignore desktop notification errors
    }
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(notif.id);
      setActiveToasts((prev) => prev.filter((t) => t.id !== notif.id));
    }, isUrgent ? 20000 : 12000);
    toastTimersRef.current.set(notif.id, timer);
  }, []);

  useEffect(() => {
    return () => {
      for (const timer of toastTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      toastTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const storageKey = `citas-data-${boardId}`;
    let pingTimer: number | null = null;
    let pollTimer: number | null = null;
    let awaitingPongSince = 0;

    const clearPingTimer = () => {
      if (pingTimer !== null) {
        clearInterval(pingTimer);
        pingTimer = null;
      }
      awaitingPongSince = 0;
    };

    const mergeIncomingServerState = (
      incoming: BoardState,
      allowRestore = false,
      roleFilter?: { role: ClientRole; editorId?: string | null }
    ) => {
      const incomingTs = Number(incoming?.updatedAt || 0);
      const prevServerTs = lastServerUpdatedAtRef.current;
      // Only discard tight out-of-order frames; still accept authoritative changes if server restarted
      if (
        prevServerTs > 0 &&
        incomingTs > 0 &&
        incomingTs < prevServerTs &&
        prevServerTs - incomingTs < 15000
      ) {
        return null;
      }
      if (incomingTs > prevServerTs) {
        lastServerUpdatedAtRef.current = incomingTs;
      }
      const { mergedState, missingEntries } = syncVaultWithServerState(
        boardId,
        incoming,
        stateRef.current,
        roleFilter,
        allowRestore
      );
      const { mergedCitas, missingCitas } = syncCitasVaultWithServerState(
        boardId,
        mergedState,
        stateRef.current
      );
      const finalState =
        missingCitas.length > 0 ? { ...mergedState, citas: mergedCitas } : mergedState;
      setState(finalState);
      scheduleVaultWrite(storageKey, () => JSON.stringify(finalState));
      if (!allowRestore) return null;
      return { missingEntries, missingCitas };
    };

    const fetchLatestBoardHttp = async () => {
      if (!active) return;
      try {
        const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}`, {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const data = (await res.json()) as { state?: BoardState };
        if (!active || !data?.state) return;
        const incomingTs = Number(data.state.updatedAt || 0);
        const curTs = lastServerUpdatedAtRef.current;
        const curCitasLen = stateRef.current.citas?.length || 0;
        const nextCitasLen = data.state.citas?.length || 0;
        const sameFecha = data.state.fecha === stateRef.current.fecha;
        const samePub =
          JSON.stringify(data.state.pub || []) === JSON.stringify(stateRef.current.pub || []);
        const sameSound = (data.state.sound ?? 1) === (stateRef.current.sound ?? 1);
        const sameEntW = (data.state.entW ?? 0.34) === (stateRef.current.entW ?? 0.34);
        const sameSchedules =
          JSON.stringify(data.state.customSchedules || {}) ===
            JSON.stringify(stateRef.current.customSchedules || {}) &&
          JSON.stringify(data.state.specialDeliveriesDates || {}) ===
            JSON.stringify(stateRef.current.specialDeliveriesDates || {});
        // Skip redundant state updates if timestamp, date, config, schedules, and appointment count match
        if (
          incomingTs > 0 &&
          incomingTs === curTs &&
          sameFecha &&
          samePub &&
          sameSound &&
          sameEntW &&
          sameSchedules &&
          curCitasLen === nextCitasLen
        ) {
          return;
        }
        // Preserve existing notifications, dailyOrderLog, removedCones & WhatsApp directory since public GET omits them
        if (incomingTs > 0 && curTs > 0 && incomingTs < curTs) {
          return;
        }
        mergeIncomingServerState(
          {
            ...data.state,
            pub: normalizePubColumns(data.state.pub),
            notifications: stateRef.current.notifications || [],
            ...(stateRef.current.dailyOrderLog
              ? { dailyOrderLog: stateRef.current.dailyOrderLog }
              : {}),
            ...(stateRef.current.removedCones &&
            (!data.state.removedCones || Object.keys(data.state.removedCones).length === 0)
              ? { removedCones: stateRef.current.removedCones }
              : {}),
            ...(Array.isArray(stateRef.current.whatsappDirectory)
              ? { whatsappDirectory: stateRef.current.whatsappDirectory }
              : {}),
          },
          false,
          { role: presenceRef.current.myRole, editorId: presenceRef.current.myEditorId }
        );
      } catch {
        // Ignore transient offline errors
      }
    };

    const connect = () => {
      if (!active) return;
      clearPingTimer();
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws`;

      let ws: WebSocket;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        setLocalFallback(true);
        return;
      }

      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) {
          ws.close();
          return;
        }
        reconnectAttemptsRef.current = 0;
        setConnected(true);
        setLocalFallback(false);
        ws.send(
          JSON.stringify({
            type: 'join',
            boardId,
            clientId: clientIdRef.current,
            label: labelRef.current,
            viewMode,
            requestedRole,
            requestedEditorId,
            accessToken,
            adminSessionToken,
          })
        );
        // Active client heartbeat detects silently stalled proxy connections quickly
        pingTimer = window.setInterval(() => {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (awaitingPongSince > 0 && Date.now() - awaitingPongSince > 10000) {
            ws.close();
            return;
          }
          awaitingPongSince = Date.now();
          try {
            ws.send(JSON.stringify({ type: 'ping' }));
          } catch {
            ws.close();
          }
        }, 20000);
      };

      ws.onmessage = (event) => {
        if (!active) return;
        let msg: WsServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as WsServerMessage;
        } catch {
          return;
        }
        if (msg.type === 'pong') {
          awaitingPongSince = 0;
          return;
        }
        if (msg.type === 'sync') {
          if (msg.serverVersion) {
            setServerVersion(msg.serverVersion);
          }
          presenceRef.current = msg.presence;
          const restore = mergeIncomingServerState(msg.state, true, {
            role: msg.presence.myRole,
            editorId: msg.presence.myEditorId,
          });
          setPresence(msg.presence);
          if (!restore) return;
          const { missingEntries, missingCitas } = restore;
          if (msg.notice) setLastNotice(msg.notice);
          if (msg.presence.accessDeniedReason) {
            setLastError(msg.presence.accessDeniedReason);
          }

          const canReceive =
            !msg.presence.notificationsDisabledByAdmin &&
            (msg.presence.canReceiveNotifications || msg.presence.myRole === 'projector');

          // Hydrate history silently on first sync; trigger live alerts for any unseen IDs arriving later
          if (canReceive && Array.isArray(msg.notifications)) {
            if (!initialNotifsHydratedRef.current) {
              initialNotifsHydratedRef.current = true;
              setNotifications(msg.notifications);
              for (const n of msg.notifications) {
                seenNotifIdsRef.current.add(n.id);
              }
            } else {
              const unseen = msg.notifications.filter((n) => n?.id && !seenNotifIdsRef.current.has(n.id));
              setNotifications(msg.notifications);
              const myRoleNow = msg.presence.myRole;
              const myEditorNow = msg.presence.myEditorId || (myRoleNow === 'projector' ? 'projector' : null);
              for (const n of unseen.slice().reverse()) {
                const isOwnSentReply =
                  n.kind === 'reply' &&
                  ((myRoleNow === 'controlista' && n.replyFromRole === 'controlista') ||
                    (myRoleNow === 'admin' && n.replyFromRole === 'admin') ||
                    ((myRoleNow === 'editor' || myRoleNow === 'projector') &&
                      (n.replyFromRole === 'editor' || n.replyFromRole === 'projector') &&
                      (n.targetEditorId || n.editorId) === myEditorNow));
                if (isOwnSentReply) {
                  seenNotifIdsRef.current.add(n.id);
                } else {
                  pushLiveNotification(n);
                }
              }
            }
          } else if (!canReceive) {
            initialNotifsHydratedRef.current = false;
            setNotifications([]);
            setActiveToasts([]);
          }

          // After a cold restart / Cloud Run deploy (server has 0 cones and 0 tombstones),
          // automatically restore any active, non-tombstoned cones from the browser vault
          // so updates NEVER lose active cones (while mirrored tombstones block deleted ones).
          if (
            missingEntries.length > 0 &&
            (msg.presence.myRole === 'admin' ||
              msg.presence.myRole === 'projector' ||
              msg.presence.myRole === 'editor') &&
            ws.readyState === WebSocket.OPEN
          ) {
            const sig = missingEntries
              .map(
                (e) =>
                  `${e.fecha}|${e.slot}|${e.cone.color}|${e.cone.number}|${e.cone.id || ''}`
              )
              .sort()
              .join(',');
            const nowMs = Date.now();
            if (
              lastRestoreSigRef.current.sig !== sig ||
              nowMs - lastRestoreSigRef.current.at > 5000
            ) {
              lastRestoreSigRef.current = { sig, at: nowMs };
              ws.send(
                JSON.stringify({
                  type: 'action',
                  action: { type: 'entrega:restoreCones', entries: missingEntries },
                })
              );
            }
          }

          // If an authorized user sees imported appointments missing from server disk (e.g. cold restart), restore them
          if (
            missingCitas.length > 0 &&
            (msg.presence.myRole === 'admin' ||
              msg.presence.myRole === 'projector' ||
              msg.presence.myRole === 'editor') &&
            ws.readyState === WebSocket.OPEN
          ) {
            const sig = missingCitas
              .map((c) => `${c.id}|${appointmentKey(c)}`)
              .sort()
              .join(',');
            const nowMs = Date.now();
            if (
              lastCitasRestoreSigRef.current.sig !== sig ||
              nowMs - lastCitasRestoreSigRef.current.at > 5000
            ) {
              lastCitasRestoreSigRef.current = { sig, at: nowMs };
              ws.send(
                JSON.stringify({
                  type: 'action',
                  action: { type: 'citas:restoreCitas', citas: missingCitas },
                })
              );
            }
          }

          // Flush any actions queued during a brief network drop in original order
          if (pendingActionsRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
            const queued = pendingActionsRef.current.splice(0, pendingActionsRef.current.length);
            for (const item of queued) {
              ws.send(JSON.stringify({ type: 'action', action: item.action }));
            }
            setLastNotice(
              queued.length === 1
                ? 'Conexión restablecida · Se envió tu cambio pendiente.'
                : `Conexión restablecida · Se enviaron ${queued.length} cambios pendientes.`
            );
          }
        } else if (msg.type === 'notification') {
          pushLiveNotification(msg.notification);
        } else if (msg.type === 'presence') {
          presenceRef.current = msg.presence;
          setPresence(msg.presence);
          if (msg.presence.notificationsDisabledByAdmin) {
            setNotifications([]);
            setActiveToasts([]);
          }
        } else if (msg.type === 'error') {
          setLastError(msg.message);
        }
      };

      ws.onclose = () => {
        clearPingTimer();
        if (wsRef.current === ws) wsRef.current = null;
        if (!active) return;
        setConnected(false);
        reconnectAttemptsRef.current += 1;

        if (reconnectAttemptsRef.current >= 2) {
          setLocalFallback(true);
          try {
            const cached = localStorage.getItem(storageKey);
            if (cached) {
              const parsed = JSON.parse(cached) as BoardState;
              if (parsed?.citas) {
                purgeExpiredBoardData(parsed);
                const { mergedState } = syncVaultWithServerState(
                  boardId,
                  parsed,
                  stateRef.current,
                  { role: presenceRef.current.myRole, editorId: presenceRef.current.myEditorId },
                  false
                );
                setState(mergedState);
              }
            }
          } catch {
            // Ignore parse errors
          }
        }

        const delay = Math.min(8000, 900 * Math.pow(1.35, reconnectAttemptsRef.current));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible' && active) {
        void fetchLatestBoardHttp();
        if (!wsRef.current) {
          reconnectAttemptsRef.current = 0;
          if (reconnectTimerRef.current !== null) {
            clearTimeout(reconnectTimerRef.current);
            reconnectTimerRef.current = null;
          }
          connect();
        }
      }
    };
    const onOnline = () => {
      if (!active) return;
      void fetchLatestBoardHttp();
      if (!wsRef.current) connect();
    };
    const onPageHide = () => flushPendingVaultWrites();
    document.addEventListener('visibilitychange', onVisibilityOrFocus);
    window.addEventListener('focus', onVisibilityOrFocus);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('beforeunload', onPageHide);

    // Guarantee every screen picks up Excel imports & cones even if a WS packet was dropped
    void fetchLatestBoardHttp();
    pollTimer = window.setInterval(() => {
      void fetchLatestBoardHttp();
    }, 8000);

    connect();

    return () => {
      active = false;
      clearPingTimer();
      flushPendingVaultWrites();
      if (pollTimer !== null) {
        clearInterval(pollTimer);
      }
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('beforeunload', onPageHide);
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [boardId, viewMode, requestedRole, requestedEditorId, accessToken, adminSessionToken, pushLiveNotification]);

  const sendAction = useCallback((action: BoardAction) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'action', action }));
      return;
    }
    // Queue non-import actions so brief Wi-Fi/mobile drops never lose APS or Controlista updates
    const isHeavy = action.type === 'citas:import' || action.type === 'citas:restoreSnapshot';
    if (!isHeavy) {
      const sig = JSON.stringify(action);
      const last = pendingActionsRef.current[pendingActionsRef.current.length - 1];
      if (!last || last.sig !== sig) {
        if (pendingActionsRef.current.length >= 20) {
          pendingActionsRef.current.shift();
        }
        pendingActionsRef.current.push({ action, sig });
      }
      setLastNotice('Sin conexión temporal · Tu cambio se enviará automáticamente al reconectar.');
      return;
    }
    setLastError('Sin conexión con el servidor. Espera a que se restablezca la sincronización para guardar cambios.');
  }, []);

  const claimProjector = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'role:claimProjector' }));
    }
  }, []);

  const releaseProjector = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'role:releaseProjector' }));
    }
  }, []);

  const updateOperatorLabel = useCallback((nextLabel: string) => {
    const cleaned = nextLabel.trim().slice(0, 48);
    if (!cleaned) return;
    setOperatorLabel(cleaned);
    saveOperatorLabel(cleaned);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'presence:setLabel', label: cleaned }));
    }
  }, []);

  const applyServerState = useCallback(
    (nextState: BoardState) => {
      if (!nextState || typeof nextState !== 'object') return;
      const incomingTs = Number(nextState.updatedAt || 0);
      if (incomingTs > lastServerUpdatedAtRef.current) {
        lastServerUpdatedAtRef.current = incomingTs;
      }
      const { mergedState } = syncVaultWithServerState(boardId, nextState, stateRef.current, {
        role: presenceRef.current.myRole,
        editorId: presenceRef.current.myEditorId,
      });
      const { mergedCitas } = syncCitasVaultWithServerState(boardId, mergedState, nextState);
      const finalState = { ...mergedState, citas: mergedCitas };
      setState(finalState);
      try {
        localStorage.setItem(`citas-data-${boardId}`, JSON.stringify(finalState));
      } catch {
        // Ignore quota errors
      }
    },
    [boardId]
  );

  return {
    state,
    presence,
    connected,
    localFallback,
    operatorLabel,
    clientId: clientIdRef.current,
    lastError,
    lastNotice,
    notifications,
    activeToasts,
    dismissToast,
    clearError: useCallback(() => setLastError(null), []),
    clearNotice: useCallback(() => setLastNotice(null), []),
    sendAction,
    applyServerState,
    claimProjector,
    releaseProjector,
    updateOperatorLabel,
    serverVersion,
  };
}
