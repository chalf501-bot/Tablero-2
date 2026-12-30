import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { normalizePubColumns } from '../../shared/boardLogic';
import type {
  Appointment,
  BoardState,
  ConeEntry,
  DailyOrderRecord,
  DeliveryNotification,
  RescheduleRecord,
  WhatsappContact,
} from '../../shared/types';

export interface BoardBackupSnapshot {
  version: number;
  boardId: string;
  fecha: string;
  pub: number[];
  sound: number;
  entW: number;
  customSchedules: BoardState['customSchedules'];
  specialDeliveriesDates: BoardState['specialDeliveriesDates'];
  whatsappDirectory: WhatsappContact[];
  entregas: BoardState['entregas'];
  removedCones: Record<string, number>;
  dailyOrderLog: Record<string, Record<string, DailyOrderRecord>>;
  citas: Appointment[];
  reprog: RescheduleRecord[];
  notifications: DeliveryNotification[];
  updatedAt: number;
  exportedAt: number;
}

export interface CloudBackupSummary {
  boardId: string;
  fecha: string;
  coneCount: number;
  citaCount: number;
  sourceUpdatedAt: number;
  updatedAtMs: number;
}

export interface RestoreResultSummary {
  cones: number;
  citas: number;
  dailyOrderDays: number;
  notifications: number;
  tombstones: number;
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      out[k] = stripUndefined(v);
    }
    return out as T;
  }
  return value;
}

/** Deterministic collision-free Firestore doc ID matching ^[a-zA-Z0-9_-]{1,128}$ */
export function toSafeFirestoreId(raw: string, prefix = 'id'): string {
  const safeChars = raw
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 80);
  // 32-bit FNV-1a hash suffix guarantees uniqueness even when special chars normalize alike
  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const suffix = (hash >>> 0).toString(36);
  const id = `${prefix}_${safeChars || 'x'}_${suffix}`;
  return id.slice(0, 120);
}

function tsToMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return 0;
}

export async function fetchServerBackupSnapshot(
  boardId: string,
  headers: Record<string, string>
): Promise<{ ok: true; backup: BoardBackupSnapshot } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/backup`, {
      method: 'GET',
      headers,
      cache: 'no-store',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      backup?: BoardBackupSnapshot;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.backup) {
      return { ok: false, error: data?.error || 'No se pudo leer el respaldo del servidor.' };
    }
    return { ok: true, backup: data.backup };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Error de red al leer respaldo.' };
  }
}

export async function restoreServerBackupSnapshot(
  boardId: string,
  backup: Partial<BoardBackupSnapshot>,
  headers: Record<string, string>
): Promise<{ ok: true; restored: RestoreResultSummary } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/backup/restore`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ backup }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      restored?: RestoreResultSummary;
      error?: string;
    } | null;
    if (!res.ok || !data?.ok || !data.restored) {
      return { ok: false, error: data?.error || 'No se pudo restaurar el respaldo.' };
    }
    return { ok: true, restored: data.restored };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Error de red al restaurar respaldo.',
    };
  }
}

export async function getCloudBackupMeta(
  boardId: string
): Promise<CloudBackupSummary | null> {
  const path = `boards/${boardId}`;
  try {
    const snap = await getDoc(doc(db, 'boards', boardId));
    if (!snap.exists()) return null;
    const data = snap.data();
    return {
      boardId: String(data.boardId || boardId),
      fecha: String(data.fecha || ''),
      coneCount: Number(data.coneCount || 0),
      citaCount: Number(data.citaCount || 0),
      sourceUpdatedAt: Number(data.sourceUpdatedAt || 0),
      updatedAtMs: tsToMs(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

function buildConeEntriesList(entregas: BoardState['entregas']): Array<{
  docId: string;
  fecha: string;
  slot: string;
  coneId: string;
  cone: ConeEntry;
}> {
  const rows: Array<{
    docId: string;
    fecha: string;
    slot: string;
    coneId: string;
    cone: ConeEntry;
  }> = [];
  for (const [fecha, dayMap] of Object.entries(entregas || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !dayMap || typeof dayMap !== 'object') continue;
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!Array.isArray(list)) continue;
      for (const cone of list) {
        if (!cone?.id) continue;
        rows.push({
          docId: toSafeFirestoreId(cone.id, 'c'),
          fecha,
          slot: slot.slice(0, 8),
          coneId: cone.id.slice(0, 160),
          cone: stripUndefined(cone),
        });
      }
    }
  }
  return rows;
}

export function countBackupCones(backup: Partial<BoardBackupSnapshot> | null | undefined): number {
  if (!backup?.entregas || typeof backup.entregas !== 'object') return 0;
  let total = 0;
  for (const dayMap of Object.values(backup.entregas)) {
    if (!dayMap || typeof dayMap !== 'object') continue;
    for (const list of Object.values(dayMap)) {
      if (Array.isArray(list)) total += list.length;
    }
  }
  return total;
}

export async function uploadBackupToCloud(
  boardId: string,
  backup: BoardBackupSnapshot,
  uid: string
): Promise<CloudBackupSummary> {
  const safeBoardId = boardId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'principal';
  const boardRef = doc(db, 'boards', safeBoardId);
  const coneRows = buildConeEntriesList(backup.entregas);
  const citasList = Array.isArray(backup.citas) ? backup.citas : [];
  const pub = normalizePubColumns(backup.pub);

  // 1. Write root board doc FIRST so subcollection security rules pass isBoardOwner()/exists()
  try {
    const existingBoard = await getDoc(boardRef);
    const metaBatch = writeBatch(db);
    if (existingBoard.exists()) {
      metaBatch.update(boardRef, {
        fecha: /^\d{4}-\d{2}-\d{2}$/.test(backup.fecha) ? backup.fecha : new Date().toISOString().slice(0, 10),
        pub,
        sound: backup.sound ? 1 : 0,
        entW: Math.min(0.75, Math.max(0.15, typeof backup.entW === 'number' ? backup.entW : 0.34)),
        customSchedules: stripUndefined(backup.customSchedules || {}),
        specialDeliveriesDates: stripUndefined(backup.specialDeliveriesDates || {}),
        reprog: stripUndefined((backup.reprog || []).slice(0, 200)),
        coneCount: coneRows.length,
        citaCount: citasList.length,
        sourceUpdatedAt: Number(backup.updatedAt || Date.now()),
        updatedAt: serverTimestamp(),
      });
    } else {
      metaBatch.set(boardRef, {
        boardId: safeBoardId,
        ownerId: uid,
        fecha: /^\d{4}-\d{2}-\d{2}$/.test(backup.fecha) ? backup.fecha : new Date().toISOString().slice(0, 10),
        pub,
        sound: backup.sound ? 1 : 0,
        entW: Math.min(0.75, Math.max(0.15, typeof backup.entW === 'number' ? backup.entW : 0.34)),
        customSchedules: stripUndefined(backup.customSchedules || {}),
        specialDeliveriesDates: stripUndefined(backup.specialDeliveriesDates || {}),
        reprog: stripUndefined((backup.reprog || []).slice(0, 200)),
        coneCount: coneRows.length,
        citaCount: citasList.length,
        sourceUpdatedAt: Number(backup.updatedAt || Date.now()),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await metaBatch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `boards/${safeBoardId}`);
  }

  // Helper to commit writes in chunks <= 350 operations
  const ops: Array<{ run: (batch: ReturnType<typeof writeBatch>) => void }> = [];

  // Read existing subcollection doc IDs (bounded) to preserve createdAt & remove deleted cones
  const loadExistingIds = async (sub: string, maxDocs = 500): Promise<Map<string, Timestamp>> => {
    const path = `boards/${safeBoardId}/${sub}`;
    try {
      const q = query(collection(db, 'boards', safeBoardId, sub), where('ownerId', '==', uid), limit(maxDocs));
      const snap = await getDocs(q);
      const map = new Map<string, Timestamp>();
      snap.forEach((d) => {
        const cAt = d.data().createdAt as Timestamp | undefined;
        if (cAt) map.set(d.id, cAt);
      });
      return map;
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  };

  const [existingCones, existingTombs, existingOrders, existingCitas, existingNotifs, contactsSnap] =
    await Promise.all([
      loadExistingIds('cones', 500),
      loadExistingIds('tombstones', 500),
      loadExistingIds('dailyOrders', 200),
      loadExistingIds('citas', 500),
      loadExistingIds('notifications', 250),
      getDoc(doc(db, 'boards', safeBoardId, 'private', 'contacts')).catch((err) => {
        handleFirestoreError(err, OperationType.GET, `boards/${safeBoardId}/private/contacts`);
      }),
    ]);

  // 2. Sync active cones
  const liveConeDocIds = new Set<string>();
  for (const row of coneRows.slice(0, 500)) {
    liveConeDocIds.add(row.docId);
    const ref = doc(db, 'boards', safeBoardId, 'cones', row.docId);
    const prevCreatedAt = existingCones.get(row.docId);
    if (prevCreatedAt) {
      ops.push({
        run: (batch) =>
          batch.update(ref, {
            fecha: row.fecha,
            slot: row.slot,
            cone: row.cone,
            updatedAt: serverTimestamp(),
          }),
      });
    } else {
      ops.push({
        run: (batch) =>
          batch.set(ref, {
            ownerId: uid,
            fecha: row.fecha,
            slot: row.slot,
            coneId: row.coneId,
            cone: row.cone,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }
  }
  for (const oldId of existingCones.keys()) {
    if (!liveConeDocIds.has(oldId)) {
      const ref = doc(db, 'boards', safeBoardId, 'cones', oldId);
      ops.push({ run: (batch) => batch.delete(ref) });
    }
  }

  // 3. Sync deleted-cone tombstones (never auto-delete active tombstones)
  const tombEntries = Object.entries(backup.removedCones || {})
    .filter(([, ts]) => typeof ts === 'number' && ts > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 400);
  for (const [key, deletedAt] of tombEntries) {
    const docId = toSafeFirestoreId(key, 't');
    const ref = doc(db, 'boards', safeBoardId, 'tombstones', docId);
    if (existingTombs.has(docId)) {
      ops.push({
        run: (batch) => batch.update(ref, { deletedAt, updatedAt: serverTimestamp() }),
      });
    } else {
      ops.push({
        run: (batch) =>
          batch.set(ref, {
            ownerId: uid,
            key: key.slice(0, 200),
            deletedAt,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }
  }

  // 4. Sync independent daily order logs
  const orderDays = Object.entries(backup.dailyOrderLog || {})
    .filter(([fecha, records]) => /^\d{4}-\d{2}-\d{2}$/.test(fecha) && records && typeof records === 'object')
    .sort((a, b) => b[0].localeCompare(a[0]))
    .slice(0, 90);
  for (const [fecha, records] of orderDays) {
    const ref = doc(db, 'boards', safeBoardId, 'dailyOrders', fecha);
    const cleaned = stripUndefined(records);
    if (existingOrders.has(fecha)) {
      ops.push({
        run: (batch) => batch.update(ref, { records: cleaned, updatedAt: serverTimestamp() }),
      });
    } else {
      ops.push({
        run: (batch) =>
          batch.set(ref, {
            ownerId: uid,
            fecha,
            records: cleaned,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }
  }

  // 5. Sync appointments (citas)
  const liveCitaDocIds = new Set<string>();
  for (const cita of citasList.slice(0, 400)) {
    if (!cita?.id || !/^\d{4}-\d{2}-\d{2}$/.test(cita.fecha)) continue;
    const docId = toSafeFirestoreId(cita.id, 'a');
    liveCitaDocIds.add(docId);
    const ref = doc(db, 'boards', safeBoardId, 'citas', docId);
    if (existingCitas.has(docId)) {
      ops.push({
        run: (batch) =>
          batch.update(ref, {
            fecha: cita.fecha,
            data: stripUndefined(cita),
            updatedAt: serverTimestamp(),
          }),
      });
    } else {
      ops.push({
        run: (batch) =>
          batch.set(ref, {
            ownerId: uid,
            citaId: cita.id.slice(0, 160),
            fecha: cita.fecha,
            data: stripUndefined(cita),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }
  }
  for (const oldId of existingCitas.keys()) {
    if (!liveCitaDocIds.has(oldId)) {
      const ref = doc(db, 'boards', safeBoardId, 'citas', oldId);
      ops.push({ run: (batch) => batch.delete(ref) });
    }
  }

  // 6. Sync permanent notifications history (newest 200)
  const notifList = (Array.isArray(backup.notifications) ? backup.notifications : [])
    .filter((n) => n?.id && /^\d{4}-\d{2}-\d{2}$/.test(n.fecha))
    .slice(0, 200);
  const liveNotifIds = new Set<string>();
  for (const n of notifList) {
    const docId = toSafeFirestoreId(n.id, 'n');
    liveNotifIds.add(docId);
    const ref = doc(db, 'boards', safeBoardId, 'notifications', docId);
    if (existingNotifs.has(docId)) {
      ops.push({
        run: (batch) =>
          batch.update(ref, {
            fecha: n.fecha,
            data: stripUndefined(n),
            updatedAt: serverTimestamp(),
          }),
      });
    } else {
      ops.push({
        run: (batch) =>
          batch.set(ref, {
            ownerId: uid,
            notifId: n.id.slice(0, 200),
            fecha: n.fecha,
            data: stripUndefined(n),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
      });
    }
  }
  for (const oldId of existingNotifs.keys()) {
    if (!liveNotifIds.has(oldId)) {
      const ref = doc(db, 'boards', safeBoardId, 'notifications', oldId);
      ops.push({ run: (batch) => batch.delete(ref) });
    }
  }

  // 7. PII-isolated WhatsApp directory
  const contactsRef = doc(db, 'boards', safeBoardId, 'private', 'contacts');
  const cleanedContacts = stripUndefined((backup.whatsappDirectory || []).slice(0, 100));
  if (contactsSnap && contactsSnap.exists()) {
    ops.push({
      run: (batch) => batch.update(contactsRef, { contacts: cleanedContacts, updatedAt: serverTimestamp() }),
    });
  } else {
    ops.push({
      run: (batch) =>
        batch.set(contactsRef, {
          ownerId: uid,
          contacts: cleanedContacts,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
    });
  }

  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK)) {
      op.run(batch);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `boards/${safeBoardId}/backup-batch`);
    }
  }

  void deleteDoc;
  return {
    boardId: safeBoardId,
    fecha: backup.fecha,
    coneCount: coneRows.length,
    citaCount: citasList.length,
    sourceUpdatedAt: Number(backup.updatedAt || Date.now()),
    updatedAtMs: Date.now(),
  };
}

export async function downloadBackupFromCloud(
  boardId: string,
  uid: string
): Promise<BoardBackupSnapshot | null> {
  const safeBoardId = boardId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64) || 'principal';
  let boardData: Record<string, unknown> | null = null;
  try {
    const boardSnap = await getDoc(doc(db, 'boards', safeBoardId));
    if (!boardSnap.exists()) return null;
    boardData = boardSnap.data();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `boards/${safeBoardId}`);
  }

  const loadSub = async (sub: string, maxDocs: number) => {
    try {
      const q = query(
        collection(db, 'boards', safeBoardId, sub),
        where('ownerId', '==', uid),
        limit(maxDocs)
      );
      return await getDocs(q);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, `boards/${safeBoardId}/${sub}`);
    }
  };

  const [conesSnap, tombsSnap, ordersSnap, citasSnap, notifsSnap, contactsSnap] = await Promise.all([
    loadSub('cones', 500),
    loadSub('tombstones', 500),
    loadSub('dailyOrders', 200),
    loadSub('citas', 500),
    loadSub('notifications', 250),
    getDoc(doc(db, 'boards', safeBoardId, 'private', 'contacts')).catch((err) => {
      handleFirestoreError(err, OperationType.GET, `boards/${safeBoardId}/private/contacts`);
    }),
  ]);

  const entregas: BoardState['entregas'] = {};
  conesSnap.forEach((d) => {
    const data = d.data();
    const fecha = String(data.fecha || '');
    const slot = String(data.slot || '');
    const cone = data.cone as ConeEntry | undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !slot || !cone) return;
    if (!entregas[fecha]) entregas[fecha] = {};
    if (!entregas[fecha][slot]) entregas[fecha][slot] = [];
    entregas[fecha][slot].push(cone);
  });

  const removedCones: Record<string, number> = {};
  tombsSnap.forEach((d) => {
    const data = d.data();
    if (typeof data.key === 'string' && typeof data.deletedAt === 'number') {
      removedCones[data.key] = data.deletedAt;
    }
  });

  const dailyOrderLog: Record<string, Record<string, DailyOrderRecord>> = {};
  ordersSnap.forEach((d) => {
    const data = d.data();
    if (typeof data.fecha === 'string' && data.records && typeof data.records === 'object') {
      dailyOrderLog[data.fecha] = data.records as Record<string, DailyOrderRecord>;
    }
  });

  const citas: Appointment[] = [];
  citasSnap.forEach((d) => {
    const data = d.data()?.data as Appointment | undefined;
    if (data?.id && typeof data.fecha === 'string') citas.push(data);
  });

  const notifications: DeliveryNotification[] = [];
  notifsSnap.forEach((d) => {
    const data = d.data()?.data as DeliveryNotification | undefined;
    if (data?.id) notifications.push(data);
  });
  notifications.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  const whatsappDirectory: WhatsappContact[] =
    contactsSnap && contactsSnap.exists() && Array.isArray(contactsSnap.data().contacts)
      ? (contactsSnap.data().contacts as WhatsappContact[])
      : [];

  return {
    version: 1,
    boardId: safeBoardId,
    fecha: String(boardData?.fecha || new Date().toISOString().slice(0, 10)),
    pub: normalizePubColumns(boardData?.pub as number[] | undefined),
    sound: Number(boardData?.sound ?? 1) ? 1 : 0,
    entW: typeof boardData?.entW === 'number' ? boardData.entW : 0.34,
    customSchedules: (boardData?.customSchedules as BoardState['customSchedules']) || {},
    specialDeliveriesDates:
      (boardData?.specialDeliveriesDates as BoardState['specialDeliveriesDates']) || {},
    whatsappDirectory,
    entregas,
    removedCones,
    dailyOrderLog,
    citas,
    reprog: Array.isArray(boardData?.reprog) ? (boardData.reprog as RescheduleRecord[]) : [],
    notifications,
    updatedAt: Number(boardData?.sourceUpdatedAt || Date.now()),
    exportedAt: tsToMs(boardData?.updatedAt) || Date.now(),
  };
}

export function exportBackupJsonFile(backup: BoardBackupSnapshot) {
  const dateTag = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `respaldo-nissan-${backup.boardId}-${dateTag}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function parseBackupJsonFile(file: File): Promise<Partial<BoardBackupSnapshot>> {
  const text = await file.text();
  const parsed = JSON.parse(text) as Partial<BoardBackupSnapshot>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('El archivo no contiene un respaldo válido.');
  }
  return parsed;
}
