import {
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  ExternalLink,
  KeyRound,
  LayoutGrid,
  Maximize2,
  Plus,
  RotateCw,
  Share2,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BOARD_TIMEZONE,
  isExcludedAdvisor,
  isTall13,
  normalizePubColumns,
  sanitizeBoardId,
  sanitizeEditorId,
  todayIsoDate,
} from '../shared/boardLogic';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth } from './firebase';
import {
  countBackupCones,
  downloadBackupFromCloud,
  fetchServerBackupSnapshot,
  getCloudBackupMeta,
  restoreServerBackupSnapshot,
  uploadBackupToCloud,
  type CloudBackupSummary,
} from './services/cloudBackup';
import type { Appointment, BoardAction, DeliveryNotification, ImportSummary } from '../shared/types';
import { AdminAuthModal, AdminPanelModal } from './components/AdminPanelModal';
import { AppointmentsBoard } from './components/AppointmentsBoard';
import { ApsNotificationsView } from './components/ApsNotificationsView';
import { ControlistaNotificationsPanel } from './components/ControlistaNotificationsPanel';
import { DeliveriesPanel } from './components/DeliveriesPanel';
import { LiveClock } from './components/LiveClock';
import {
  AddAppointmentModal,
  ConfirmModal,
  ImportSummaryModal,
  ProjectModal,
  RescheduleModal,
  ShareModal,
  SpecialScheduleModal,
} from './components/Modals';
import { NissanLogo } from './components/NissanLogo';
import { NotificationBar } from './components/NotificationBar';
import { OfflineIndicator } from './components/OfflineIndicator';
import { computeOrderCounts } from './components/OrderProgressStrip';
import {
  SeasonalHeaderScene,
  SeasonalParticles,
  getActiveSeason,
} from './components/SeasonalOverlay';
import { useAutoUpdate } from './hooks/useAutoUpdate';
import { useBoardSync } from './hooks/useBoardSync';
import { useDeviceClass } from './hooks/useDeviceClass';
import { useBackHandler, useRootBackExitGuard } from './hooks/useMobileBackNavigation';
import { hapticTap } from './utils/haptics';
import {
  getPublicUrl,
  openPublicDisplayWindow,
  playChime,
  unlockAudio,
} from './utils/audioAndScreen';
import {
  type DesktopNotifStatus,
  ensureNotificationServiceWorker,
  getDesktopNotifStatus,
  requestDesktopNotifPermission,
  sendTestDesktopNotification,
  showDesktopDeliveryNotification,
  subscribeDesktopNotifPermissionChange,
  syncWebPushSubscription,
  unsubscribeWebPush,
} from './utils/desktopNotifications';
import { NotificationPermissionModal } from './components/NotificationPermissionModal';
import { parseScheduleFile } from './utils/fileImport';

const DAY_NAMES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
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

function getInitialBoardId(): string {
  const params = new URLSearchParams(window.location.search);
  return sanitizeBoardId(params.get('tablero') || params.get('board') || 'principal');
}

function getIsPublicFromUrl(): boolean {
  const params = new URLSearchParams(window.location.search);
  return window.location.hash === '#publico' || params.get('modo') === 'publico';
}

function getAccessTokenFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  const raw = (params.get('token') || '').trim();
  return raw ? raw : null;
}

function getRequestedEditorIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return sanitizeEditorId(params.get('editor'));
}

function getRequestedRoleFromUrl(): 'admin' | 'projector' | 'editor' | 'controlista' | 'gerente' | null {
  const params = new URLSearchParams(window.location.search);
  if (sanitizeEditorId(params.get('editor'))) return 'editor';
  const raw = (params.get('rol') || '').toLowerCase();
  if (raw === 'admin' || raw === 'administrador') return 'admin';
  if (raw === 'controlista' || raw === 'control') return 'controlista';
  if (raw === 'gerente' || raw === 'manager') return 'gerente';
  if (raw === 'proyector' || raw === 'projector') return 'projector';
  if (raw === 'editor' || raw === 'edicion') return 'editor';
  return null;
}

function formatReadableDate(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} de ${MONTH_NAMES[d.getMonth()]}`;
}

export default function App() {
  const [boardId] = useState<string>(getInitialBoardId);
  const [urlPublic, setUrlPublic] = useState<boolean>(getIsPublicFromUrl);
  const [localProjection, setLocalProjection] = useState<boolean>(false);
  const [requestedRole] = useState<'admin' | 'projector' | 'editor' | 'controlista' | 'gerente' | null>(
    getRequestedRoleFromUrl
  );
  const [requestedEditorId] = useState<string | null>(getRequestedEditorIdFromUrl);
  const [accessToken] = useState<string | null>(getAccessTokenFromUrl);
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(null);

  const [now, setNow] = useState<Date>(() => new Date());
  const [localFecha, setLocalFecha] = useState<string | null>(null);
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(() => auth.currentUser);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nissan-cloud-autobackup') !== '0';
    } catch {
      return true;
    }
  });
  const [lastCloudSummary, setLastCloudSummary] = useState<CloudBackupSummary | null>(null);
  const cloudAutoRestoredRef = useRef<boolean>(false);
  const lastCloudUploadedTsRef = useRef<number>(0);
  const [showDeliveries, setShowDeliveries] = useState<boolean>(true);
  const [mobileTab, setMobileTab] = useState<'main' | 'deliveries'>('main');
  const [apsView, setApsView] = useState<'board' | 'notifications'>('board');
  const deviceClass = useDeviceClass();

  const [entWidthPx, setEntWidthPx] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('citas-ancho-v2'));
      return saved >= 210 && saved <= 640 ? saved : 258;
    } catch {
      return 258;
    }
  });

  const mainRef = useRef<HTMLElement | null>(null);
  const draggingRef = useRef<boolean>(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingDateReturnRef = useRef<{
    fecha: string;
    slot: string;
    coneKeys: string[];
  } | null>(null);
  const dateReturnTimerRef = useRef<number | null>(null);

  const [modal, setModal] = useState<
    | null
    | 'add'
    | 'reprog'
    | 'share'
    | 'project'
    | 'confirmDeleteDay'
    | 'adminAuth'
    | 'adminPanel'
    | 'specialSchedule'
  >(null);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);
  const [uiError, setUiError] = useState<string | null>(null);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [popupBlocked, setPopupBlocked] = useState<boolean>(false);

  const [desktopNotifStatus, setDesktopNotifStatus] = useState<DesktopNotifStatus>(() =>
    getDesktopNotifStatus()
  );
  const [notifHelpOpen, setNotifHelpOpen] = useState<boolean>(false);
  const [notifTestFailed, setNotifTestFailed] = useState<boolean>(false);
  const [localTestToast, setLocalTestToast] = useState<DeliveryNotification | null>(null);
  const localTestTimerRef = useRef<number | null>(null);
  const [notifSoundEnabled, setNotifSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('nissan-notif-sound') !== '0';
    } catch {
      return true;
    }
  });
  const [unreadNotifIds, setUnreadNotifIds] = useState<Set<string>>(() => new Set());
  const isControlistaRef = useRef(false);
  const isGerenteRef = useRef(false);
  const isEditorRef = useRef(false);
  const isProjectorRef = useRef(false);
  const canShowDesktopAlertsRef = useRef(false);
  const isAdminRef = useRef(false);
  const notificationsDisabledByAdminRef = useRef(false);
  const sendActionRef = useRef<((action: BoardAction) => boolean | void) | null>(null);
  const dismissToastRef = useRef<((id: string) => void) | null>(null);

  const handleLiveNotification = useCallback((notif: DeliveryNotification) => {
    if (notificationsDisabledByAdminRef.current) return;
    const isMultiDayYellow = notif.color === 'yellow';
    const today = todayIsoDate(new Date(), BOARD_TIMEZONE);
    const isReminderKind =
      notif.kind === 'reminder_75m' ||
      notif.kind === 'reminder_60m' ||
      notif.kind === 'worked_check' ||
      notif.kind === 'delivery_check' ||
      notif.kind === 'yellow_status_due';
    const isFutureAdvanceNotice = notif.fecha > today && !isReminderKind;
    if (
      (isControlistaRef.current || isGerenteRef.current) &&
      notif.fecha !== today &&
      !isMultiDayYellow &&
      !isFutureAdvanceNotice
    ) {
      return;
    }
    setUnreadNotifIds((prev) => {
      const next = new Set(prev);
      next.add(notif.id);
      return next;
    });
    const shouldShowOsNotif =
      (isControlistaRef.current || isGerenteRef.current || canShowDesktopAlertsRef.current) &&
      getDesktopNotifStatus() === 'granted';
    if (shouldShowOsNotif) {
      void showDesktopDeliveryNotification(notif);
    }
  }, []);

  const requestedViewMode = urlPublic
    ? 'public'
    : requestedRole === 'controlista' || requestedRole === 'gerente'
    ? 'controlista'
    : 'board';

  const {
    state,
    presence,
    connected,
    localFallback,
    operatorLabel,
    lastError,
    lastNotice,
    notifications,
    activeToasts,
    dismissToast,
    clearError,
    clearNotice,
    sendAction,
    applyServerState,
    claimProjector,
    releaseProjector,
    updateOperatorLabel,
    serverVersion,
  } = useBoardSync(
    boardId,
    requestedViewMode,
    requestedRole,
    requestedEditorId,
    accessToken,
    adminSessionToken,
    {
      onLiveNotification: handleLiveNotification,
      notifSoundEnabled,
    }
  );

  // Automatic version update detector (preserves exact URL, tokens, and all saved data)
  useAutoUpdate(serverVersion);

  // Prompt Admin login automatically when someone explicitly opens ?rol=admin without a valid token
  useEffect(() => {
    if (
      requestedRole === 'admin' &&
      !accessToken &&
      !adminSessionToken &&
      presence.myRole !== 'admin' &&
      !urlPublic
    ) {
      setModal('adminAuth');
    }
  }, [requestedRole, accessToken, adminSessionToken, presence.myRole, urlPublic]);

  const isAdmin = presence.myRole === 'admin';
  const isProjector = presence.myRole === 'projector';
  const isEditor = presence.myRole === 'editor';
  const isControlista = presence.myRole === 'controlista';
  const isGerente = presence.myRole === 'gerente';
  const isControlistaView = isControlista || isGerente;
  const notificationsDisabledByAdmin = Boolean(presence.notificationsDisabledByAdmin);
  const effectiveNotifSoundEnabled = isAdmin ? notifSoundEnabled : !notificationsDisabledByAdmin;
  isAdminRef.current = isAdmin;
  isEditorRef.current = isEditor;
  isProjectorRef.current = isProjector;
  notificationsDisabledByAdminRef.current = notificationsDisabledByAdmin;
  isControlistaRef.current = isControlista;
  isGerenteRef.current = isGerente;
  canShowDesktopAlertsRef.current = (isEditor || isProjector || isAdmin) && !notificationsDisabledByAdmin;
  sendActionRef.current = sendAction;
  dismissToastRef.current = dismissToast;
  const isPublicRole = presence.myRole === 'public';
  const isPublicView = urlPublic || localProjection || isPublicRole || isControlistaView;
  const isApsPhone = isEditor && !isPublicView && deviceClass === 'phone';
  const isApsTablet = isEditor && !isPublicView && deviceClass === 'tablet';
  const isApsNotifView = isEditor && !isPublicView && apsView === 'notifications';
  const effectiveShowDeliveries = showDeliveries || isApsPhone || isApsTablet;
  const todayFecha = todayIsoDate(now, BOARD_TIMEZONE);
  const activeFecha = localFecha || state.fecha || todayFecha;
  const isViewingOtherDate = activeFecha !== todayFecha;
  const hasCustomScheduleToday = Boolean(state.customSchedules?.[activeFecha]);
  const canEditSpecialSchedule = Boolean(
    presence.canManageSpecialSchedules || presence.canToggleSpecialDeliveries
  );
  const currentDayConeCount = useMemo(() => {
    const dayMap = state.entregas?.[activeFecha] || {};
    return Object.values(dayMap).reduce(
      (sum, list) => sum + (Array.isArray(list) ? list.length : 0),
      0
    );
  }, [state.entregas, activeFecha]);

  const cancelPendingDateReturn = useCallback(() => {
    pendingDateReturnRef.current = null;
    if (dateReturnTimerRef.current !== null) {
      window.clearTimeout(dateReturnTimerRef.current);
      dateReturnTimerRef.current = null;
    }
  }, []);

  const resetToTodayFecha = useCallback(() => {
    cancelPendingDateReturn();
    const todayNow = todayIsoDate(new Date(), BOARD_TIMEZONE);
    const serverFecha = latestStateRef.current.fecha;
    setLocalFecha(serverFecha === todayNow ? null : todayNow);
  }, [cancelPendingDateReturn]);

  const handleChangeLocalDate = useCallback(
    (nextFecha: string) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(nextFecha)) return;
      cancelPendingDateReturn();
      const serverFecha = latestStateRef.current.fecha;
      // Strictly local per-user date view — never changes the board date for other users
      setLocalFecha(nextFecha === serverFecha ? null : nextFecha);
    },
    [cancelPendingDateReturn]
  );

  useEffect(() => {
    return () => {
      if (dateReturnTimerRef.current !== null) {
        window.clearTimeout(dateReturnTimerRef.current);
        dateReturnTimerRef.current = null;
      }
    };
  }, []);

  // Once a cone added on a different date appears in state.entregas, show it briefly and return to today
  useEffect(() => {
    const pending = pendingDateReturnRef.current;
    if (!pending) return;
    if (lastError) {
      cancelPendingDateReturn();
      return;
    }
    const slotList = state.entregas?.[pending.fecha]?.[pending.slot];
    if (!Array.isArray(slotList) || slotList.length === 0) return;
    const allPresent = pending.coneKeys.every((key) => {
      const [color, numStr] = key.split(':');
      const num = Number(numStr);
      return slotList.some((c) => c.color === color && Number(c.number) === num);
    });
    if (!allPresent) return;

    const scheduledLabel = formatReadableDate(pending.fecha);
    pendingDateReturnRef.current = null;
    if (dateReturnTimerRef.current !== null) {
      window.clearTimeout(dateReturnTimerRef.current);
    }
    dateReturnTimerRef.current = window.setTimeout(() => {
      dateReturnTimerRef.current = null;
      const todayNow = todayIsoDate(new Date(), BOARD_TIMEZONE);
      const serverFecha = latestStateRef.current.fecha;
      setLocalFecha(serverFecha === todayNow ? null : todayNow);
      setUiNotice(`Cono programado para ${scheduledLabel}. Regresaste al día de hoy.`);
    }, 500);
  }, [state.entregas, lastError, cancelPendingDateReturn]);

  const canUploadExcel = presence.canUploadExcel;
  const canManageAppointments = presence.canManageAppointments;
  const canConfigDisplay = isAdmin || isProjector;
  const canReceiveNotifications =
    !notificationsDisabledByAdmin &&
    (presence.canReceiveNotifications || isProjector) &&
    !localProjection &&
    !urlPublic;

  // Register lightweight notification-only service worker & listen for live permission changes
  useEffect(() => {
    if (!isControlistaView && !isEditor && !isProjector && !isAdmin) return;
    const sync = () => {
      const next = getDesktopNotifStatus();
      setDesktopNotifStatus(next);
      if (next === 'granted') {
        void ensureNotificationServiceWorker();
      }
    };
    sync();
    return subscribeDesktopNotifPermissionChange(sync);
  }, [isControlistaView, isEditor, isProjector, isAdmin]);

  // Keep background Web Push subscription registered so notifications & actions work even with tab/PWA closed
  useEffect(() => {
    if (desktopNotifStatus !== 'granted') return;
    if (notificationsDisabledByAdmin) {
      void unsubscribeWebPush();
      return;
    }
    if (!canReceiveNotifications) return;
    if (!accessToken && !adminSessionToken) return;
    const openUrl = `${window.location.pathname}${window.location.search}${
      window.location.hash === '#publico' ? '#publico' : ''
    }`;
    void syncWebPushSubscription({
      boardId,
      accessToken,
      adminSessionToken,
      role: presence.myRole,
      editorId: presence.myEditorId,
      openUrl,
    });
  }, [
    desktopNotifStatus,
    notificationsDisabledByAdmin,
    canReceiveNotifications,
    boardId,
    accessToken,
    adminSessionToken,
    presence.myRole,
    presence.myEditorId,
  ]);

  // Execute interactive OS/PWA notification action buttons directly without hunting for the cone
  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.serviceWorker) return;
    const handleSwMessage = (event: MessageEvent) => {
      const payload = event.data as {
        type?: string;
        action?: string;
        data?: {
          notificationId?: string;
          fecha?: string;
          slot?: string;
          coneId?: string;
        };
      } | null;
      if (!payload || payload.type !== 'NOTIFICATION_ACTION') return;
      const action = payload.action;
      const data = payload.data;
      if (!data || !data.fecha || !data.slot || !data.coneId) return;
      const send = sendActionRef.current;
      if (!send) return;

      if (
        action === 'confirm_delivery' &&
        (isEditorRef.current || isProjectorRef.current || isAdminRef.current)
      ) {
        send({
          type: 'entrega:deleteCone',
          fecha: data.fecha,
          slot: data.slot,
          coneId: data.coneId,
        });
        if (data.notificationId) {
          send({ type: 'notification:deleteForMe', notificationId: data.notificationId });
          dismissToastRef.current?.(data.notificationId);
        }
      } else if (action === 'release_to_wash' && isControlistaRef.current) {
        send({
          type: 'entrega:markReleasedToWash',
          fecha: data.fecha,
          slot: data.slot,
          coneId: data.coneId,
        });
        if (data.notificationId) {
          dismissToastRef.current?.(data.notificationId);
        }
      } else if (action === 'no_wash' && isControlistaRef.current) {
        send({
          type: 'entrega:markWorkedInShop',
          fecha: data.fecha,
          slot: data.slot,
          coneId: data.coneId,
          noWash: true,
        });
        if (data.notificationId) {
          dismissToastRef.current?.(data.notificationId);
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (localTestTimerRef.current) {
        window.clearTimeout(localTestTimerRef.current);
      }
    };
  }, []);

  const showInPageTestToast = useCallback((label: string) => {
    const nowMs = Date.now();
    const toast: DeliveryNotification = {
      id: `local-test-${nowMs}`,
      boardId,
      kind: 'added',
      fecha: todayIsoDate(new Date(nowMs), BOARD_TIMEZONE),
      slot: '00:00',
      slotLabel: 'Prueba',
      coneId: 'test',
      color: 'green',
      colorLabel: 'Verde',
      number: 0,
      shortCode: 'OK',
      editorId: presence.myEditorId || 'admin',
      editorName: label,
      createdAt: nowMs,
      comment: 'Así aparecerán tus alertas en la parte inferior central y también en la barra de notificaciones de tu PC.',
    };
    if (localTestTimerRef.current) {
      window.clearTimeout(localTestTimerRef.current);
    }
    setLocalTestToast(toast);
    localTestTimerRef.current = window.setTimeout(() => {
      setLocalTestToast(null);
      localTestTimerRef.current = null;
    }, 8000);
  }, [boardId, presence.myEditorId]);

  const handleRequestOrRecheckNotif = useCallback(async (): Promise<DesktopNotifStatus> => {
    unlockAudio();
    const label = isControlistaRef.current
      ? 'Sabrina · Controlista Nissan'
      : `${presence.myDisplayName} · Nissan`;
    const status = await requestDesktopNotifPermission();
    setDesktopNotifStatus(status);
    if (status === 'granted') {
      const openUrl = `${window.location.pathname}${window.location.search}${
        window.location.hash === '#publico' ? '#publico' : ''
      }`;
      void syncWebPushSubscription({
        boardId,
        accessToken,
        adminSessionToken,
        role: presence.myRole,
        editorId: presence.myEditorId,
        openUrl,
      });
      showInPageTestToast(label);
      const ok = await sendTestDesktopNotification(label);
      setNotifTestFailed(!ok);
      setUiNotice(
        ok
          ? 'Alertas activadas en este dispositivo, incluso con la pestaña o la app cerrada.'
          : 'Permiso concedido, pero el sistema no mostró el globo externo. Revisa "No molestar" o los ajustes del dispositivo.'
      );
    }
    return status;
  }, [boardId, accessToken, adminSessionToken, presence.myRole, presence.myEditorId, presence.myDisplayName, showInPageTestToast]);

  const handleRecheckDesktopNotifs = useCallback(async (): Promise<DesktopNotifStatus> => {
    const status = getDesktopNotifStatus();
    setDesktopNotifStatus(status);
    if (status === 'granted') {
      await ensureNotificationServiceWorker();
      const openUrl = `${window.location.pathname}${window.location.search}${
        window.location.hash === '#publico' ? '#publico' : ''
      }`;
      void syncWebPushSubscription({
        boardId,
        accessToken,
        adminSessionToken,
        role: presence.myRole,
        editorId: presence.myEditorId,
        openUrl,
      });
      const label = isControlistaRef.current
        ? 'Sabrina · Controlista Nissan'
        : `${presence.myDisplayName} · Nissan`;
      showInPageTestToast(label);
      const ok = await sendTestDesktopNotification(label);
      setNotifTestFailed(!ok);
    }
    return status;
  }, [boardId, accessToken, adminSessionToken, presence.myRole, presence.myEditorId, presence.myDisplayName, showInPageTestToast]);

  const handleEnableDesktopNotifs = useCallback(async () => {
    unlockAudio();
    const current = getDesktopNotifStatus();
    setDesktopNotifStatus(current);
    if (current === 'denied' || current === 'iframe-blocked' || current === 'unsupported') {
      setNotifTestFailed(false);
      setNotifHelpOpen(true);
      return;
    }
    const status = await handleRequestOrRecheckNotif();
    if (status === 'denied' || status === 'iframe-blocked' || status === 'unsupported') {
      setNotifTestFailed(false);
      setNotifHelpOpen(true);
    }
  }, [handleRequestOrRecheckNotif]);

  const handleTestDesktopNotif = useCallback(async (): Promise<boolean> => {
    unlockAudio();
    const current = getDesktopNotifStatus();
    setDesktopNotifStatus(current);
    const label = isControlistaRef.current
      ? 'Sabrina · Controlista Nissan'
      : `${presence.myDisplayName} · Nissan`;
    showInPageTestToast(label);
    if (current !== 'granted') {
      setNotifTestFailed(true);
      setNotifHelpOpen(true);
      return false;
    }
    const ok = await sendTestDesktopNotification(label);
    setNotifTestFailed(!ok);
    if (!ok) {
      setNotifHelpOpen(true);
    }
    return ok;
  }, [presence.myDisplayName, showInPageTestToast]);

  const handleToggleNotifSound = useCallback(() => {
    if (!isAdminRef.current) {
      if (notificationsDisabledByAdminRef.current) {
        setUiNotice('Tus notificaciones fueron desactivadas por el Administrador.');
      } else {
        unlockAudio();
        setUiNotice('Las notificaciones siempre deben estar activas. Solo el Administrador puede desactivarlas.');
      }
      return;
    }
    unlockAudio();
    setNotifSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('nissan-notif-sound', next ? '1' : '0');
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  const handleMarkAllRead = useCallback(() => {
    setUnreadNotifIds(new Set());
  }, []);

  // Total permanent cones across ALL dates (for Admin memory overview)
  const totalPermanentCones = useMemo(() => {
    let total = 0;
    for (const dayMap of Object.values(state.entregas || {})) {
      for (const list of Object.values(dayMap || {})) {
        if (Array.isArray(list)) total += list.length;
      }
    }
    return total;
  }, [state.entregas]);

  // Keep latest board state synced live to any open same-PC public display tabs
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const pubChannelRef = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel(`nissan-citas-pub-${boardId}`);
      pubChannelRef.current = ch;
      ch.onmessage = (ev) => {
        if (ev.data?.type === 'pub:ready') {
          ch?.postMessage({ type: 'pub:state', state: latestStateRef.current });
        }
      };
    } catch {
      pubChannelRef.current = null;
    }
    return () => {
      if (ch) ch.close();
      pubChannelRef.current = null;
    };
  }, [boardId]);

  useEffect(() => {
    pubChannelRef.current?.postMessage({ type: 'pub:state', state });
  }, [state]);

  useEffect(() => {
    const onHash = () => setUrlPublic(getIsPublicFromUrl());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    if (isPublicView) {
      document.body.classList.add('pub-mode');
      document.title = isGerente
        ? `${presence.myDisplayName || 'Gerente'} - Gerente (Solo lectura)`
        : isControlista
        ? `${presence.myDisplayName || 'Sabrina'} - Controlista`
        : 'Citas de servicio';
    } else {
      document.body.classList.remove('pub-mode');
      if (isProjector) {
        document.title = 'PC Principal - Proyector';
      } else if (isAdmin) {
        document.title = 'Administrador - Tablero de citas y entregas';
      } else {
        const ownerPrefix =
          presence.myDisplayName && presence.myDisplayName !== 'Pantalla pública'
            ? `${presence.myDisplayName} - `
            : '';
        document.title = `${ownerPrefix}Tablero de citas y entregas`;
      }
    }
  }, [isPublicView, isControlista, isGerente, isProjector, isAdmin, presence.myDisplayName]);

  // Keep manifest start_url and name strictly synced to this collaborator's exact link & role
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
    if (!link) return;
    const startPath = `${window.location.pathname}${window.location.search}${
      window.location.hash === '#publico' ? '#publico' : ''
    }`;
    const appName = isGerente
      ? `${presence.myDisplayName || 'Gerente'} · Gerente Nissan`
      : isControlista
      ? `${presence.myDisplayName || 'Sabrina'} · Controlista Nissan`
      : isPublicView
      ? 'Citas de servicio Nissan'
      : isAdmin
      ? 'Administrador · Citas Nissan'
      : isProjector
      ? 'Proyector · Citas Nissan'
      : presence.myDisplayName && presence.myDisplayName !== 'Pantalla pública'
      ? `${presence.myDisplayName} · APS Nissan`
      : 'Tablero de Citas y Entregas Nissan';
    const shortName = isGerente
      ? 'Gerente'
      : isControlista
      ? 'Controlista'
      : isPublicView
      ? 'Citas TV'
      : isEditor
      ? 'APS Nissan'
      : isProjector
      ? 'Proyector'
      : isAdmin
      ? 'Admin Nissan'
      : 'Citas Nissan';
    const nextHref = `/manifest.webmanifest?start=${encodeURIComponent(startPath)}&name=${encodeURIComponent(appName)}&short_name=${encodeURIComponent(shortName)}`;
    if (link.getAttribute('href') !== nextHref) {
      link.setAttribute('href', nextHref);
    }
  }, [isPublicView, isControlista, isGerente, isAdmin, isProjector, isEditor, presence.myDisplayName]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      } else {
        document.documentElement.requestFullscreen().catch(() => {});
      }
    } catch {
      // Ignore fullscreen failures
    }
  }, []);

  const handleProjectHere = useCallback(() => {
    setShowDeliveries(true);
    setLocalProjection(true);
    try {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } catch {
      // Fullscreen optional
    }
  }, []);

  const handleExitLocalProjection = useCallback(() => {
    setLocalProjection(false);
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
    } catch {
      // Ignore exit fullscreen failures
    }
  }, []);

  const handleOpenExternalWindow = useCallback(async () => {
    setPopupBlocked(false);
    const res = await openPublicDisplayWindow(boardId);
    if (res.status === 'blocked') {
      handleProjectHere();
      setModal(null);
    } else if (res.status === 'moved-to-secondary') {
      setModal(null);
      setUiNotice(
        res.fullscreenApplied
          ? `Pantalla pública enviada al ${res.screenLabel} en pantalla completa.`
          : `Pantalla pública enviada al ${res.screenLabel}. Pulsa F sobre ese monitor para pantalla completa.`
      );
    } else {
      setModal(null);
      setUiNotice(
        'Ventana para clientes abierta. Arrástrala al monitor HDMI (Win + P → Extender) y pulsa F.'
      );
    }
  }, [boardId, handleProjectHere]);

  // Triple-click anywhere on the projection view toggles fullscreen
  const tripleClickRef = useRef<{ count: number; timer: number | null }>({ count: 0, timer: null });
  useEffect(() => {
    if (!isPublicView) return;
    const onTripleCandidate = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, select, textarea')) return;
      const tracker = tripleClickRef.current;
      tracker.count += 1;
      if (tracker.timer !== null) clearTimeout(tracker.timer);
      if (tracker.count >= 3) {
        tracker.count = 0;
        toggleFullscreen();
        return;
      }
      tracker.timer = window.setTimeout(() => {
        tracker.count = 0;
        tracker.timer = null;
      }, 650);
    };
    document.addEventListener('click', onTripleCandidate);
    return () => {
      document.removeEventListener('click', onTripleCandidate);
      if (tripleClickRef.current.timer !== null) {
        clearTimeout(tripleClickRef.current.timer);
        tripleClickRef.current.timer = null;
      }
      tripleClickRef.current.count = 0;
    };
  }, [isPublicView, toggleFullscreen]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput || e.ctrlKey || e.metaKey || e.altKey) return;

      if (isPublicView) {
        if (e.key === 'Escape' && localProjection) handleExitLocalProjection();
      } else if (e.key === 'e' || e.key === 'E') {
        e.preventDefault();
        setShowDeliveries((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPublicView, localProjection, handleExitLocalProjection]);

  // Split pane drag resizing
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current || !mainRef.current) return;
      const rect = mainRef.current.getBoundingClientRect();
      const rawPx = rect.right - e.clientX;
      const clampedPx = Math.max(210, Math.min(rect.width * 0.65, rawPx));
      setEntWidthPx(clampedPx);
    };
    const onUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.cursor = '';
      if (mainRef.current && entWidthPx) {
        const ratio = entWidthPx / Math.max(1, mainRef.current.getBoundingClientRect().width);
        try {
          localStorage.setItem('citas-ancho-v2', String(Math.round(entWidthPx)));
        } catch {
          // Ignore storage error
        }
        sendAction({ type: 'board:setEntW', entW: Math.max(0.12, Math.min(0.65, ratio)) });
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [entWidthPx, sendAction]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!canUploadExcel) {
      setUiError(
        'No tienes permiso para subir archivos Excel. Solo Feliciana, Beatriz y el Administrador están autorizados.'
      );
      return;
    }
    setUiError(null);
    try {
      const { citas, summary } = await parseScheduleFile(file, state.citas, activeFecha);
      if (citas.length === 0) {
        setImportSummary(summary);
        return;
      }

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (adminSessionToken) headers.Authorization = `Bearer ${adminSessionToken}`;
      if (accessToken) headers['x-access-token'] = accessToken;
      if (requestedEditorId) headers['x-editor-id'] = requestedEditorId;

      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/citas/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ citas }),
      });
      const payload = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        added?: number;
        updated?: number;
        unchanged?: number;
        skipped?: number;
        pastDateCount?: number;
        importedDates?: string[];
        switchedToDate?: string | null;
        totalCitas?: number;
        totalCitasForFecha?: number;
        state?: typeof state;
      } | null;

      if (!res.ok || !payload?.ok) {
        setUiError(
          payload?.error ||
            'No se pudieron guardar las citas en el servidor. Verifica tu conexión e inténtalo de nuevo.'
        );
        return;
      }

      if (payload.state) {
        applyServerState(payload.state);
      }

      const srvAdded = typeof payload.added === 'number' ? payload.added : summary.added;
      const srvUpdated = typeof payload.updated === 'number' ? payload.updated : summary.updated;
      const srvUnchanged =
        typeof payload.unchanged === 'number' ? payload.unchanged : summary.unchanged;
      const srvSkipped = typeof payload.skipped === 'number' ? payload.skipped : 0;
      const pastDateCount = typeof payload.pastDateCount === 'number' ? payload.pastDateCount : 0;
      const importedDates = Array.isArray(payload.importedDates)
        ? payload.importedDates
        : summary.importedDates || [];
      const switchedDate = payload.switchedToDate || null;

      const extraWarnings: string[] = [...summary.warnings];
      if (srvSkipped > 0) {
        extraWarnings.push(
          `${srvSkipped} ${srvSkipped === 1 ? 'fila omitida' : 'filas omitidas'} por fecha u hora inválida.`
        );
      }
      if (pastDateCount > 0) {
        extraWarnings.push(
          `${pastDateCount} ${
            pastDateCount === 1 ? 'cita tiene' : 'citas tienen'
          } una fecha anterior a hoy y no aparecerán en el tablero actual.`
        );
      }

      const verifiedSummary: ImportSummary = {
        ...summary,
        added: srvAdded,
        updated: srvUpdated,
        unchanged: srvUnchanged,
        rejected: summary.rejected + srvSkipped,
        warnings: extraWarnings,
        importedDates,
        switchedDate,
        pastDateCount,
      };
      setImportSummary(verifiedSummary);

      if (srvAdded === 0 && srvUpdated === 0 && srvUnchanged === 0) {
        setUiError('El archivo no agregó citas válidas al servidor. Revisa el resumen de importación.');
      } else if (switchedDate) {
        setLocalFecha(null);
        setUiNotice(
          `Excel cargado (${srvAdded} nuevas, ${srvUpdated} actualizadas). Se cambió el tablero a ${formatReadableDate(switchedDate)} (${switchedDate}) para mostrarlas.`
        );
      } else if (pastDateCount > 0 && pastDateCount === srvAdded + srvUpdated + srvUnchanged) {
        setUiError(
          `Las citas del archivo tienen fecha anterior a hoy (${importedDates.join(', ')}). Revisa la fecha del Excel.`
        );
      } else if (
        importedDates.length > 0 &&
        !importedDates.includes(payload.state?.fecha || activeFecha)
      ) {
        setUiNotice(
          `Excel guardado (${srvAdded} nuevas, ${srvUpdated} actualizadas) para ${importedDates.join(', ')}. Cambia la fecha del tablero para verlas.`
        );
      } else {
        setUiNotice(
          `Excel guardado correctamente (${srvAdded} nuevas, ${srvUpdated} actualizadas).`
        );
      }
    } catch (err) {
      setUiError(err instanceof Error ? err.message : 'No se pudo leer o guardar el archivo seleccionado.');
    }
  };

  const visibleCount = useMemo(() => {
    const base = state.citas.filter((c) => c.fecha === activeFecha && !isExcludedAdvisor(c.asesor));
    return (isPublicView ? base.filter((c) => !isTall13(c)) : base).length;
  }, [state.citas, activeFecha, isPublicView]);

  const readableBoardDate = formatReadableDate(activeFecha);

  const [reloadingPage, setReloadingPage] = useState(false);
  const handleReloadPage = useCallback(() => {
    setReloadingPage(true);
    window.location.reload();
  }, []);

  const unreadNotifCount = useMemo(
    () => notifications.reduce((acc, n) => acc + (unreadNotifIds.has(n.id) ? 1 : 0), 0),
    [notifications, unreadNotifIds]
  );

  const activeToastsWithLocal = useMemo(
    () => (localTestToast ? [localTestToast, ...activeToasts] : activeToasts),
    [localTestToast, activeToasts]
  );

  const handleDismissToast = useCallback(
    (id: string) => {
      if (localTestToast?.id === id) {
        if (localTestTimerRef.current) {
          window.clearTimeout(localTestTimerRef.current);
          localTestTimerRef.current = null;
        }
        setLocalTestToast(null);
        return;
      }
      dismissToast(id);
    },
    [localTestToast, dismissToast]
  );

  const handleOpenAllNotifs = useMemo(
    () => (isEditor ? () => setApsView('notifications') : undefined),
    [isEditor]
  );

  const handleNotifDeleteCone = useMemo(
    () =>
      isEditor || isProjector || isAdmin
        ? (targetFecha: string, slot: string, cone: { id: string }) =>
            sendAction({
              type: 'entrega:deleteCone',
              fecha: targetFecha,
              slot,
              coneId: cone.id,
            })
        : undefined,
    [isEditor, isProjector, isAdmin, sendAction]
  );

  const handleNotifDeleteForMe = useMemo(
    () =>
      isEditor || isProjector || isAdmin
        ? (notificationId: string) =>
            sendAction({ type: 'notification:deleteForMe', notificationId })
        : undefined,
    [isEditor, isProjector, isAdmin, sendAction]
  );

  const handleNotifMarkReleasedToWash = useMemo(
    () =>
      isControlista
        ? (targetFecha: string, slot: string, coneId: string) =>
            sendAction({
              type: 'entrega:markReleasedToWash',
              fecha: targetFecha,
              slot,
              coneId,
            })
        : undefined,
    [isControlista, sendAction]
  );

  const handleNotifMarkWorkedInShop = useMemo(
    () =>
      isControlista
        ? (targetFecha: string, slot: string, coneId: string, comment?: string, noWash?: boolean) =>
            sendAction({
              type: 'entrega:markWorkedInShop',
              fecha: targetFecha,
              slot,
              coneId,
              ...(comment ? { comment } : {}),
              ...(noWash ? { noWash: true } : {}),
            })
        : undefined,
    [isControlista, sendAction]
  );

  const handleNotifReply = useCallback(
    (notificationId: string, message: string) =>
      sendAction({ type: 'notification:reply', notificationId, message }),
    [sendAction]
  );

  const handleSavePubColumnsHttp = useCallback(
    async (pub: number[]): Promise<{ ok: boolean; pub?: number[]; error?: string }> => {
      const normalized = normalizePubColumns(pub);
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (adminSessionToken) headers.Authorization = `Bearer ${adminSessionToken}`;
      if (accessToken) {
        headers['x-access-token'] = accessToken;
        if (isAdminRef.current) headers['x-admin-token'] = accessToken;
      }
      const res = await fetch(`/api/boards/${encodeURIComponent(boardId)}/pub`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ pub: normalized }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        pub?: number[];
        updatedAt?: number;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok) {
        return {
          ok: false,
          error: data?.error || 'No se pudo guardar la configuración en el servidor.',
        };
      }
      const savedPub = normalizePubColumns(data.pub || normalized);
      applyServerState({
        ...latestStateRef.current,
        pub: savedPub,
        updatedAt: typeof data.updatedAt === 'number' ? data.updatedAt : Date.now(),
      });
      return { ok: true, pub: savedPub };
    },
    [adminSessionToken, accessToken, boardId, applyServerState]
  );

  // Firebase Auth listener (strictly used for Admin cloud backup)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setCloudUser(u);
    });
    return unsub;
  }, []);

  const handleToggleAutoBackup = useCallback((enabled: boolean) => {
    setAutoBackupEnabled(enabled);
    try {
      localStorage.setItem('nissan-cloud-autobackup', enabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, []);

  const getAdminAuthHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (adminSessionToken) h.Authorization = `Bearer ${adminSessionToken}`;
    if (accessToken) {
      h['x-access-token'] = accessToken;
      if (isAdminRef.current) h['x-admin-token'] = accessToken;
    }
    return h;
  }, [adminSessionToken, accessToken]);

  // Automatic cold-boot recovery from Firebase Firestore when server starts completely empty
  useEffect(() => {
    if (!isAdmin || !connected || !cloudUser?.emailVerified || cloudAutoRestoredRef.current) return;
    const serverCones = totalPermanentCones;
    const serverTombs = Object.keys(state.removedCones || {}).length;
    const serverCitas = state.citas?.length || 0;
    if (serverCones > 0 || serverTombs > 0 || serverCitas > 0) {
      cloudAutoRestoredRef.current = true;
      return;
    }
    cloudAutoRestoredRef.current = true;
    void (async () => {
      try {
        const meta = await getCloudBackupMeta(boardId);
        if (!meta) return;
        setLastCloudSummary(meta);
        if (meta.coneCount === 0 && meta.citaCount === 0) return;
        const backup = await downloadBackupFromCloud(boardId, cloudUser.uid);
        if (!backup) return;
        const res = await restoreServerBackupSnapshot(boardId, backup, getAdminAuthHeaders());
        if (res.ok && (res.restored.cones > 0 || res.restored.citas > 0)) {
          lastCloudUploadedTsRef.current = Date.now();
          setUiNotice(
            `Respaldo en la nube restaurado automáticamente: ${res.restored.cones} conos y ${res.restored.citas} citas recuperados.`
          );
        }
      } catch {
        // Silent fallback if user doesn't have permission or offline
      }
    })();
  }, [
    isAdmin,
    connected,
    cloudUser,
    boardId,
    totalPermanentCones,
    state.removedCones,
    state.citas,
    getAdminAuthHeaders,
  ]);

  // Debounced automatic cloud backup on board changes (Admin + verified Google session only)
  useEffect(() => {
    if (!isAdmin || !connected || !autoBackupEnabled || !cloudUser?.emailVerified) return;
    const ts = Number(state.updatedAt || 0);
    if (!ts || ts <= lastCloudUploadedTsRef.current) return;
    const hasMeaningfulData =
      totalPermanentCones > 0 ||
      (state.citas?.length || 0) > 0 ||
      Object.keys(state.removedCones || {}).length > 0 ||
      Object.keys(state.dailyOrderLog || {}).length > 0;
    if (!hasMeaningfulData) return;

    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const snap = await fetchServerBackupSnapshot(boardId, getAdminAuthHeaders());
          if (!snap.ok) return;
          if (
            countBackupCones(snap.backup) === 0 &&
            (snap.backup.citas?.length || 0) === 0 &&
            Object.keys(snap.backup.removedCones || {}).length === 0
          ) {
            return;
          }
          const summary = await uploadBackupToCloud(boardId, snap.backup, cloudUser.uid);
          lastCloudUploadedTsRef.current = Math.max(ts, Number(snap.backup.updatedAt || ts));
          setLastCloudSummary(summary);
        } catch {
          // Non-fatal; user can retry manually from Admin Panel
        }
      })();
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [
    isAdmin,
    connected,
    autoBackupEnabled,
    cloudUser,
    boardId,
    state.updatedAt,
    state.citas,
    state.removedCones,
    state.dailyOrderLog,
    totalPermanentCones,
    getAdminAuthHeaders,
  ]);

  const controlistaToday = todayFecha;
  const controlistaOrderCounts = useMemo(
    () =>
      computeOrderCounts(
        state.entregas,
        controlistaToday,
        now.getTime(),
        null,
        state.dailyOrderLog
      ),
    [state.entregas, state.dailyOrderLog, controlistaToday, now]
  );
  const apsOrderCounts = useMemo(
    () =>
      isEditor && presence.myEditorId
        ? computeOrderCounts(
            state.entregas,
            activeFecha,
            now.getTime(),
            presence.myEditorId,
            state.dailyOrderLog
          )
        : null,
    [isEditor, presence.myEditorId, state.entregas, state.dailyOrderLog, activeFecha, now]
  );

  const bannerError = uiError || lastError;
  const bannerNotice = uiNotice || lastNotice;

  const deliveriesWidthStyle = isPublicView
    ? ({ '--ent-w': 'clamp(288px, 22vw, 336px)' } as React.CSSProperties)
    : ({ '--ent-w': `${Math.round(entWidthPx)}px` } as React.CSSProperties);

  // Subtle Admin access trigger only when on default root URL (never on explicit TV #publico display)
  const showDiscreetAdminAccess = !urlPublic && !localProjection && isPublicRole;
  const activeSeason = getActiveSeason(now);
  const showBackExitToast = useRootBackExitGuard(!isPublicView);
  const showMobileTabSwitcher =
    !isApsTablet && !isPublicView && !isControlistaView && apsView === 'board';

  // Wire hardware/swipe Back gestures to in-app navigation layers before exiting the app
  useBackHandler(apsView === 'notifications', () => setApsView('board'));
  useBackHandler(
    showMobileTabSwitcher && mobileTab === 'deliveries',
    () => setMobileTab('main')
  );
  useBackHandler(modal !== null, () => setModal(null));

  // Edge-safe horizontal swipe between Citas and Entregas on mobile (leaves 32px edges free for iOS/Android swipe-back!)
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const handleTouchStartSwipe = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!showMobileTabSwitcher || e.touches.length !== 1) {
      swipeStartRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [role="dialog"]')) {
      swipeStartRef.current = null;
      return;
    }
    const t = e.touches[0];
    // Respect native Android/iOS left & right edge Back gestures
    if (t.clientX < 32 || t.clientX > window.innerWidth - 32) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = { x: t.clientX, y: t.clientY };
  };
  const handleTouchEndSwipe = (e: React.TouchEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || !showMobileTabSwitcher || e.changedTouches.length !== 1) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) < 72 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    if (dx < 0 && mobileTab === 'main') {
      hapticTap(8);
      setMobileTab('deliveries');
    } else if (dx > 0 && mobileTab === 'deliveries') {
      hapticTap(8);
      setMobileTab('main');
    }
  };

  return (
    <div
      className="h-dvh w-full flex flex-col bg-white text-[#1a1a1a] safe-app-shell overflow-hidden"
      onTouchStart={handleTouchStartSwipe}
      onTouchEnd={handleTouchEndSwipe}
    >
      <SeasonalParticles season={activeSeason} />
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xlsm,.xls,.csv,.tsv,.txt"
        className="hidden"
        onChange={handleFileChange}
      />

      <header className="pb-2.5 sm:pb-3 border-b-2 border-[#1a1a1a] shrink-0">
        {isControlistaView ? (
          <div className="flex items-stretch gap-0">
            <div className="flex-1 min-w-0 flex items-center justify-between gap-4 md:pr-5">
              <div className="flex items-center gap-3 sm:gap-3.5 min-w-0">
                <NissanLogo className="h-10 sm:h-11 w-auto shrink-0" />
                <div className="min-w-0">
                  <h1 className="font-bold tracking-tight text-[#1a1a1a] leading-tight truncate text-lg sm:text-2xl">
                    Notificaciones de entregas
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:text-[13px] text-[#6b6b6b] mt-1">
                    <span className="font-semibold text-[#c3002f] whitespace-nowrap">
                      {isGerente
                        ? `${presence.myDisplayName || 'Gerente'} · Gerente · Solo lectura`
                        : `${presence.myDisplayName || 'Sabrina'} · Controlista`}
                    </span>
                    <span className="text-neutral-300" aria-hidden="true">
                      |
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      <span className="font-bold text-[#1a1a1a]">
                        {controlistaOrderCounts.total}
                      </span>{' '}
                      {controlistaOrderCounts.total === 1 ? 'cargada' : 'cargadas'}
                      {' · '}
                      <span className="font-bold text-[#159447]">
                        {controlistaOrderCounts.done}
                      </span>{' '}
                      {controlistaOrderCounts.done === 1 ? 'trabajada' : 'trabajadas'}
                      {' · '}
                      <span
                        className={`font-bold ${
                          controlistaOrderCounts.pending > 0 ? 'text-[#c3002f]' : 'text-[#6b6b6b]'
                        }`}
                      >
                        {controlistaOrderCounts.pending}
                      </span>{' '}
                      {controlistaOrderCounts.pending === 1 ? 'pendiente' : 'pendientes'}
                    </span>
                    <span className="text-neutral-300" aria-hidden="true">
                      |
                    </span>
                    <span
                      className={`font-medium whitespace-nowrap ${
                        connected
                          ? 'text-[#159447]'
                          : localFallback
                          ? 'text-[#6b6b6b]'
                          : 'text-[#c3002f]'
                      }`}
                    >
                      {connected ? 'Sincronizado' : localFallback ? 'Modo local' : 'Reconectando…'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4 shrink-0">
                {activeSeason === 'reyes' && (
                  <div className="hidden xl:flex items-end shrink-0">
                    <SeasonalHeaderScene season={activeSeason} compact />
                  </div>
                )}
                <div className="hidden sm:block h-9 w-px bg-neutral-200" aria-hidden="true" />
                <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                  <div className="text-right shrink-0">
                    <LiveClock
                      timeClassName="tabular-nums font-semibold leading-none tracking-tight text-[#1a1a1a] whitespace-nowrap text-xl sm:text-3xl lg:text-[34px]"
                      dateClassName="text-[11px] sm:text-xs text-[#6b6b6b] mt-1 whitespace-nowrap"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div
              style={deliveriesWidthStyle}
              className="hidden md:flex items-end justify-between gap-2 w-[var(--ent-w)] shrink-0 pl-4 border-l border-neutral-200 pb-0.5"
            >
              <h2 className="font-bold tracking-tight text-[#1a1a1a] leading-none text-lg lg:text-xl whitespace-nowrap">
                Entregas
              </h2>
            </div>
          </div>
        ) : isPublicView ? (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3">
            <div className="flex items-center gap-3 min-w-0 justify-self-start">
              <NissanLogo className="h-10 sm:h-12 w-auto shrink-0" />
              <div className="min-w-0">
                <h1 className="font-bold tracking-tight text-[#1a1a1a] leading-tight truncate text-lg sm:text-2xl">
                  Citas de servicio
                </h1>
                <p className="text-xs sm:text-sm text-[#6b6b6b] mt-0.5 truncate">
                  Bienvenido · En un momento le atendemos
                </p>
              </div>
            </div>

            <div className="flex items-center justify-center justify-self-center shrink-0">
              <div className="text-center shrink-0">
                <LiveClock
                  timeClassName="tabular-nums font-semibold leading-none tracking-tight text-[#1a1a1a] whitespace-nowrap text-2xl sm:text-4xl lg:text-5xl"
                  dateClassName="text-xs sm:text-sm text-[#6b6b6b] mt-1 whitespace-nowrap"
                />
              </div>
            </div>

            {(showDeliveries || isPublicView) && (
              <div className="hidden md:flex items-end justify-end gap-2.5 lg:gap-3 justify-self-end self-end min-w-0 max-w-full pl-2 pb-0.5 overflow-visible">
                <SeasonalHeaderScene season={activeSeason} />
                <h2 className="font-bold tracking-tight text-[#1a1a1a] leading-none text-lg lg:text-xl xl:text-[23px] whitespace-nowrap shrink-0">
                  Entregas
                </h2>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-4 sm:gap-6 pb-0.5">
            <div className="flex items-center gap-3 sm:gap-3.5 min-w-0 flex-1">
              <NissanLogo className="h-9 sm:h-11 w-auto shrink-0" />
              <div className="min-w-0">
                <h1 className="font-bold tracking-tight text-[#1a1a1a] leading-tight truncate text-lg sm:text-2xl">
                  Citas de servicio
                </h1>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:text-[13px] text-[#6b6b6b] mt-1">
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      isAdmin || isProjector ? 'text-[#c3002f]' : 'text-[#1a1a1a]'
                    }`}
                  >
                    {presence.myDisplayName}
                    {isAdmin
                      ? ' · Acceso total'
                      : isProjector
                      ? ' · Proyector'
                      : canUploadExcel
                      ? ' · Conos y Excel'
                      : ' · Solo conos'}
                  </span>
                  <span className="text-neutral-300" aria-hidden="true">
                    |
                  </span>
                  <span className="whitespace-nowrap">
                    <span className="tabular-nums font-bold text-[#1a1a1a]">{visibleCount}</span> citas
                  </span>
                  {apsOrderCounts && (
                    <>
                      <span className="text-neutral-300" aria-hidden="true">
                        |
                      </span>
                      <span className="whitespace-nowrap tabular-nums">
                        <span className="font-bold text-[#1a1a1a]">{apsOrderCounts.total}</span>{' '}
                        {apsOrderCounts.total === 1 ? 'cargada' : 'cargadas'}
                        {' · '}
                        <span className="font-bold text-[#159447]">{apsOrderCounts.done}</span>{' '}
                        {apsOrderCounts.done === 1 ? 'trabajada' : 'trabajadas'}
                        {' · '}
                        <span
                          className={`font-bold ${
                            apsOrderCounts.pending > 0 ? 'text-[#c3002f]' : 'text-[#6b6b6b]'
                          }`}
                        >
                          {apsOrderCounts.pending}
                        </span>{' '}
                        {apsOrderCounts.pending === 1 ? 'pendiente' : 'pendientes'}
                      </span>
                    </>
                  )}
                  {isApsPhone && (
                    <>
                      <span className="text-neutral-300" aria-hidden="true">
                        |
                      </span>
                      <span className="whitespace-nowrap">{readableBoardDate}</span>
                    </>
                  )}
                  <span className="text-neutral-300" aria-hidden="true">
                    |
                  </span>
                  <span
                    className={`font-medium whitespace-nowrap ${
                      connected ? 'text-[#159447]' : localFallback ? 'text-[#6b6b6b]' : 'text-[#c3002f]'
                    }`}
                  >
                    {connected ? 'Sincronizado' : localFallback ? 'Modo local' : 'Reconectando…'}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              {activeSeason === 'reyes' && (
                <div className="hidden lg:flex items-end shrink-0">
                  <SeasonalHeaderScene season={activeSeason} compact />
                </div>
              )}
              <div className="hidden sm:block h-9 w-px bg-neutral-200" aria-hidden="true" />
              <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
                <div className="text-right shrink-0">
                  <LiveClock
                    timeClassName="tabular-nums font-semibold leading-none tracking-tight text-[#1a1a1a] whitespace-nowrap text-xl sm:text-3xl lg:text-[34px]"
                    dateClassName="text-[11px] sm:text-xs text-[#6b6b6b] mt-1 whitespace-nowrap"
                  />
                </div>
              </div>
            </div>
          </div>
        )}

        {activeSeason === 'reyes' && (
          <div
            className={`${
              isPublicView ? 'flex md:hidden' : 'flex sm:hidden'
            } justify-center pt-1.5 -mb-1 overflow-visible`}
          >
            <SeasonalHeaderScene season={activeSeason} mobile />
          </div>
        )}

        {!isPublicView && (
          <div
            className={`flex items-center border-t border-neutral-200 flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible ${
              isApsPhone
                ? 'justify-between gap-2 pt-2 mt-1.5'
                : 'gap-2 sm:gap-x-2.5 sm:gap-y-2 pt-2 sm:pt-3 mt-1.5 sm:mt-2.5'
            }`}
          >
            {isEditor && (
              <nav
                aria-label="Secciones principales de APS"
                className="flex items-center gap-0.5 p-0.5 bg-neutral-100 rounded-lg border border-neutral-200 shrink-0 mr-0.5 sm:mr-2"
              >
                <button
                  type="button"
                  aria-label="Tablero"
                  title="Tablero"
                  aria-pressed={apsView === 'board'}
                  onClick={() => setApsView('board')}
                  className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold rounded-md transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                    apsView === 'board'
                      ? 'bg-[#1a1a1a] text-white shadow-sm'
                      : 'text-[#4a4a4a] hover:text-[#1a1a1a] hover:bg-white/70'
                  }`}
                >
                  <LayoutGrid className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Tablero</span>
                </button>
                <button
                  type="button"
                  aria-label="Notificaciones"
                  title="Notificaciones"
                  aria-pressed={apsView === 'notifications'}
                  onClick={() => setApsView('notifications')}
                  className={`relative inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold rounded-md transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                    apsView === 'notifications'
                      ? 'bg-[#c3002f] text-white shadow-sm'
                      : 'text-[#4a4a4a] hover:text-[#1a1a1a] hover:bg-white/70'
                  }`}
                >
                  <Bell className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Notificaciones</span>
                  {notifications.length > 0 && (() => {
                    const unread = unreadNotifCount;
                    const displayCount = unread > 0 ? unread : notifications.length;
                    return (
                      <span
                        className={`inline-flex items-center justify-center min-w-[16px] h-[16px] sm:min-w-[18px] sm:h-[18px] px-1 rounded-full text-[9px] sm:text-[10px] font-bold tabular-nums absolute -top-1 -right-1 sm:static ${
                          apsView === 'notifications'
                            ? 'bg-white text-[#c3002f] border border-[#c3002f]/30 sm:border-0'
                            : unread > 0
                            ? 'bg-[#c3002f] text-white'
                            : 'bg-neutral-200 text-[#4a4a4a]'
                        }`}
                      >
                        {displayCount}
                      </span>
                    );
                  })()}
                </button>
              </nav>
            )}

            {!isApsPhone && (
              <div className="inline-flex items-center gap-1 shrink-0">
                <input
                  type="date"
                  value={activeFecha}
                  onChange={(e) => {
                    if (e.target.value) handleChangeLocalDate(e.target.value);
                  }}
                  aria-label="Fecha personal del calendario"
                  title={
                    isViewingOtherDate
                      ? 'Viendo otra fecha solo en tu pantalla (al agregar un cono regresará a hoy)'
                      : 'Cambiar fecha solo en tu pantalla sin afectar a los demás'
                  }
                  className={`shrink-0 h-9 sm:h-auto px-2 sm:px-2.5 sm:py-1.5 text-xs sm:text-[13px] font-medium border rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f] ${
                    isViewingOtherDate
                      ? 'border-[#c3002f] bg-[#fdf3f5] text-[#c3002f]'
                      : 'border-[#1a1a1a] bg-white text-[#1a1a1a]'
                  }`}
                />
                {isViewingOtherDate && (
                  <button
                    type="button"
                    onClick={resetToTodayFecha}
                    title="Volver a la fecha de hoy"
                    className="h-9 sm:h-auto px-2 sm:py-1.5 text-[11px] sm:text-xs font-semibold border border-[#c3002f]/40 bg-[#fdf3f5] text-[#c3002f] hover:bg-[#fce6eb] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Hoy
                  </button>
                )}
              </div>
            )}

            {canEditSpecialSchedule && !isApsPhone && (
              <button
                type="button"
                aria-label={hasCustomScheduleToday ? 'Horario especial activo' : 'Horario especial'}
                title={hasCustomScheduleToday ? 'Horario especial activo' : 'Horario especial'}
                onClick={() => setModal('specialSchedule')}
                className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-semibold border rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                  hasCustomScheduleToday
                    ? 'border-[#c3002f]/40 bg-[#fdf3f5] text-[#c3002f] hover:bg-[#fce6eb]'
                    : 'border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[#1a1a1a]'
                }`}
              >
                <CalendarClock className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#c3002f] shrink-0" />
                <span className="hidden sm:inline">
                  {hasCustomScheduleToday ? 'Horario especial activo' : 'Horario especial'}
                </span>
              </button>
            )}

            {!isApsPhone && (
              <button
                type="button"
                disabled={!canUploadExcel}
                aria-label="Importar Excel"
                title={
                  canUploadExcel
                    ? 'Cargar archivo Excel de citas (conserva todos los conos de Entregas)'
                    : 'Solo Feliciana, Beatriz y el Administrador pueden subir archivos Excel'
                }
                onClick={() => fileInputRef.current?.click()}
                className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border rounded-lg transition-colors active:scale-95 whitespace-nowrap shrink-0 ${
                  canUploadExcel
                    ? 'border-[#1a1a1a] bg-white hover:bg-neutral-100 cursor-pointer'
                    : 'border-neutral-300 bg-neutral-100 text-neutral-400 cursor-not-allowed'
                }`}
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Importar Excel</span>
              </button>
            )}

            {canManageAppointments && !isApsPhone && (
              <>
                <button
                  type="button"
                  aria-label="Nueva cita"
                  title="Nueva cita"
                  onClick={() => setModal('add')}
                  className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border border-[#1a1a1a] rounded-lg bg-white hover:bg-neutral-100 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Nueva cita</span>
                </button>

                <button
                  type="button"
                  aria-label="Reprogramaciones"
                  title="Reprogramaciones"
                  onClick={() => setModal('reprog')}
                  className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border border-[#1a1a1a] rounded-lg bg-white hover:bg-neutral-100 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <CalendarClock className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Reprogramaciones</span>
                </button>

                <button
                  type="button"
                  aria-label="Borrar citas"
                  title="Borrar todas las citas del día (conserva todos los conos)"
                  onClick={() => setModal('confirmDeleteDay')}
                  className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border border-[#1a1a1a] rounded-lg bg-white hover:bg-neutral-100 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Trash2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Borrar citas</span>
                </button>
              </>
            )}

            {!isApsPhone && (
              <button
                type="button"
                aria-label="Compartir pantalla"
                title="Compartir pantalla"
                onClick={() => {
                  setPopupBlocked(false);
                  setModal('share');
                }}
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-white bg-[#c3002f] border border-[#c3002f] rounded-lg hover:bg-[#a60027] transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Compartir pantalla</span>
              </button>
            )}

            {isAdmin && (
              <button
                type="button"
                aria-label="Administración"
                title="Administración"
                onClick={() => setModal('adminPanel')}
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-white bg-[#1a1a1a] border border-[#1a1a1a] rounded-lg hover:bg-neutral-800 transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Administración</span>
              </button>
            )}

            <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 ml-auto shrink-0">
              {!isApsPhone && !isApsNotifView && (
                <button
                  type="button"
                  aria-pressed={effectiveShowDeliveries}
                  onClick={() => setShowDeliveries((prev) => !prev)}
                  className={`h-9 sm:h-auto px-2.5 sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border border-[#1a1a1a] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                    effectiveShowDeliveries
                      ? 'bg-[#1a1a1a] text-white'
                      : 'bg-white text-[#1a1a1a] hover:bg-neutral-100'
                  }`}
                >
                  Entregas
                </button>
              )}

              {canConfigDisplay && (
                <>
                  <button
                    type="button"
                    aria-label="Sonido"
                    title="Sonido"
                    aria-pressed={state.sound !== 0}
                    onClick={() => {
                      const next = state.sound === 0 ? 1 : 0;
                      sendAction({ type: 'board:setSound', sound: next });
                      if (next === 1) playChime();
                    }}
                    className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                      state.sound === 0
                        ? 'border-[#1a1a1a] bg-white text-[#1a1a1a] hover:bg-neutral-100'
                        : 'border-[#1a1a1a] bg-[#1a1a1a] text-white'
                    }`}
                  >
                    {state.sound === 0 ? (
                      <VolumeX className="w-4 h-4 shrink-0" />
                    ) : (
                      <Volume2 className="w-4 h-4 shrink-0" />
                    )}
                    <span className="hidden sm:inline">Sonido</span>
                  </button>

                  <a
                    href={getPublicUrl(boardId, false)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label="Proyectar HDMI"
                    title="Abrir pantalla pública para clientes en una pestaña nueva"
                    className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-white bg-[#c3002f] border border-[#c3002f] rounded-lg hover:bg-[#a60027] transition-colors active:scale-95 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="w-4 h-4 shrink-0" />
                    <span className="hidden sm:inline">Proyectar HDMI</span>
                  </a>
                </>
              )}

              {!canConfigDisplay && !isApsPhone && (
                <button
                  type="button"
                  aria-label="Vista pública"
                  title="Vista pública"
                  onClick={() => setModal('project')}
                  className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-medium border border-neutral-300 bg-white hover:bg-neutral-50 text-[#1a1a1a] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="w-4 h-4 shrink-0" />
                  <span className="hidden sm:inline">Vista pública</span>
                </button>
              )}

              {(isEditor || isProjector || isAdmin) && (
                <button
                  type="button"
                  onClick={
                    desktopNotifStatus === 'granted'
                      ? () => {
                          void handleTestDesktopNotif();
                        }
                      : handleEnableDesktopNotifs
                  }
                  aria-label={
                    desktopNotifStatus === 'granted'
                      ? 'Alertas activas'
                      : desktopNotifStatus === 'denied' || desktopNotifStatus === 'iframe-blocked'
                      ? 'Alertas bloqueadas'
                      : 'Activar alertas'
                  }
                  title={
                    desktopNotifStatus === 'granted'
                      ? 'Alertas activas (clic para probar)'
                      : desktopNotifStatus === 'denied' || desktopNotifStatus === 'iframe-blocked'
                      ? 'Alertas bloqueadas por el navegador (clic para ver cómo activarlas)'
                      : 'Activar avisos en pantalla cuando Sabrina marque tus unidades'
                  }
                  className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-semibold border rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
                    desktopNotifStatus === 'granted'
                      ? 'border-[#159447]/40 bg-[#159447]/10 text-[#107638] hover:bg-[#159447]/20'
                      : desktopNotifStatus === 'denied' || desktopNotifStatus === 'iframe-blocked'
                      ? 'border-[#c3002f]/50 bg-[#fdf3f5] text-[#c3002f] hover:bg-[#fce7ec]'
                      : 'border-[#c3002f] bg-white text-[#c3002f] hover:bg-[#fdf3f5]'
                  }`}
                >
                  {desktopNotifStatus === 'granted' ? (
                    <BellRing className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  ) : desktopNotifStatus === 'denied' || desktopNotifStatus === 'iframe-blocked' ? (
                    <BellOff className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  ) : (
                    <Bell className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {desktopNotifStatus === 'granted'
                      ? 'Alertas activas'
                      : desktopNotifStatus === 'denied' || desktopNotifStatus === 'iframe-blocked'
                      ? 'Alertas bloqueadas'
                      : 'Activar alertas'}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={handleReloadPage}
                title="Recargar página"
                aria-label="Recargar página"
                className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 border border-[#1a1a1a] bg-white hover:bg-neutral-100 text-[#1a1a1a] rounded-lg transition-colors active:scale-95 cursor-pointer shrink-0"
              >
                <RotateCw className={`w-4 h-4 shrink-0 ${reloadingPage ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        )}
      </header>

      {(bannerError || bannerNotice) && (isControlistaView || !isPublicView || showDiscreetAdminAccess) && (
        <div
          className={`mt-2 px-3 py-2 rounded-lg border text-sm flex items-center justify-between gap-3 shrink-0 ${
            bannerError
              ? 'border-[#c3002f]/40 bg-[#fdf3f5] text-[#c3002f]'
              : 'border-neutral-300 bg-neutral-50 text-[#1a1a1a]'
          }`}
        >
          <span className="font-medium">{bannerError || bannerNotice}</span>
          <button
            type="button"
            onClick={() => {
              setUiError(null);
              setUiNotice(null);
              clearError();
              clearNotice();
            }}
            className="p-1 rounded hover:bg-black/5 cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(effectiveShowDeliveries || isPublicView) && !isApsPhone && !isApsTablet && !isApsNotifView && (
        <div
          role="tablist"
          aria-label="Cambiar vista en teléfono"
          className="md:hidden grid grid-cols-2 gap-1 p-1 mt-2 bg-neutral-100 rounded-lg shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'main'}
            onClick={() => setMobileTab('main')}
            className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mobileTab === 'main'
                ? 'bg-white text-[#1a1a1a] shadow-sm'
                : 'text-[#6b6b6b]'
            }`}
          >
            {isControlistaView ? 'Alertas' : 'Citas de servicio'}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileTab === 'deliveries'}
            onClick={() => setMobileTab('deliveries')}
            className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
              mobileTab === 'deliveries'
                ? 'bg-white text-[#1a1a1a] shadow-sm'
                : 'text-[#6b6b6b]'
            }`}
          >
            Entregas
          </button>
        </div>
      )}

      <main
        ref={mainRef}
        className={`flex-1 min-h-0 flex ${
          isApsTablet ? 'flex-row gap-0' : 'flex-col md:flex-row gap-4 md:gap-0'
        } pt-2 overflow-hidden`}
        style={deliveriesWidthStyle}
      >
        {isApsNotifView ? (
          <ApsNotificationsView
            notifications={notifications}
            entregas={state.entregas}
            now={now}
            ownerLabel={presence.myDisplayName}
            unreadIds={unreadNotifIds}
            desktopStatus={desktopNotifStatus}
            soundEnabled={effectiveNotifSoundEnabled}
            soundLocked={!isAdmin}
            notificationsDisabledByAdmin={notificationsDisabledByAdmin}
            onEnableDesktop={handleEnableDesktopNotifs}
            onTestDesktop={() => {
              void handleTestDesktopNotif();
            }}
            onOpenNotifHelp={() => {
              setNotifTestFailed(false);
              setNotifHelpOpen(true);
            }}
            onToggleSound={handleToggleNotifSound}
            onMarkAllRead={handleMarkAllRead}
            onDeleteNotification={(notificationId) =>
              sendAction({ type: 'notification:deleteForMe', notificationId })
            }
            onReply={(notificationId, message) =>
              sendAction({ type: 'notification:reply', notificationId, message })
            }
            onDeleteCone={(targetFecha, slot, cone) =>
              sendAction({
                type: 'entrega:deleteCone',
                fecha: targetFecha,
                slot,
                coneId: cone.id,
              })
            }
            onOpenBoard={() => setApsView('board')}
            fecha={activeFecha}
            ownerId={presence.myEditorId}
            dailyOrderLog={state.dailyOrderLog}
          />
        ) : (
          <>
            {/* On phone APS, Citas is visually hidden while data stays completely synced & intact */}
            {!isApsPhone && (
              <div
                className={`flex-1 min-w-0 min-h-0 flex-col overflow-hidden ${
                  !isApsTablet && (effectiveShowDeliveries || isPublicView) && mobileTab === 'deliveries'
                    ? 'hidden md:flex'
                    : 'flex'
                }`}
              >
                {isControlistaView ? (
                  <ControlistaNotificationsPanel
                    fecha={controlistaToday}
                    now={now}
                    notifications={notifications}
                    entregas={state.entregas}
                    dailyOrderLog={state.dailyOrderLog}
                    readOnly={isGerente}
                    unreadIds={unreadNotifIds}
                    desktopStatus={desktopNotifStatus}
                    soundEnabled={effectiveNotifSoundEnabled}
                    soundLocked={!isAdmin}
                    notificationsDisabledByAdmin={notificationsDisabledByAdmin}
                    onEnableDesktop={handleEnableDesktopNotifs}
                    onTestDesktop={() => {
                      void handleTestDesktopNotif();
                    }}
                    onOpenNotifHelp={() => {
                      setNotifTestFailed(false);
                      setNotifHelpOpen(true);
                    }}
                    onToggleSound={handleToggleNotifSound}
                    onMarkAllRead={handleMarkAllRead}
                    onDelayCone={(targetFecha, slot, coneId, delayed) =>
                      sendAction({
                        type: 'entrega:setDelayed',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        delayed,
                      })
                    }
                    onDelayFromSlot={(targetFecha, fromSlot) =>
                      sendAction({
                        type: 'entrega:setDelayedFromSlot',
                        fecha: targetFecha,
                        fromSlot,
                      })
                    }
                    onMarkWorkedInShop={(targetFecha, slot, coneId, comment, noWash) =>
                      sendAction({
                        type: 'entrega:markWorkedInShop',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        ...(comment ? { comment } : {}),
                        ...(noWash ? { noWash: true } : {}),
                      })
                    }
                    onUnmarkWorkedInShop={(targetFecha, slot, coneId) =>
                      sendAction({
                        type: 'entrega:unmarkWorkedInShop',
                        fecha: targetFecha,
                        slot,
                        coneId,
                      })
                    }
                    onMarkReleasedToWash={(targetFecha, slot, coneId, comment) =>
                      sendAction({
                        type: 'entrega:markReleasedToWash',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        ...(comment ? { comment } : {}),
                      })
                    }
                    onUnmarkReleasedToWash={(targetFecha, slot, coneId) =>
                      sendAction({
                        type: 'entrega:unmarkReleasedToWash',
                        fecha: targetFecha,
                        slot,
                        coneId,
                      })
                    }
                    onAddConeStatusComment={(targetFecha, slot, coneId, comment) =>
                      sendAction({
                        type: 'entrega:addConeStatusComment',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        comment,
                      })
                    }
                    onReleaseYellowCone={(targetFecha, slot, coneId, comment, washStatus) =>
                      sendAction({
                        type: 'entrega:releaseYellowCone',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        comment,
                        ...(washStatus ? { washStatus } : {}),
                      })
                    }
                    onSetYellowConeName={(targetFecha, slot, coneId, customName) =>
                      sendAction({
                        type: 'entrega:setYellowConeName',
                        fecha: targetFecha,
                        slot,
                        coneId,
                        customName,
                      })
                    }
                    whatsappDirectory={state.whatsappDirectory}
                    specialDeliveriesDates={state.specialDeliveriesDates}
                    customSchedules={state.customSchedules}
                    canManageSpecialSchedules={presence.canManageSpecialSchedules}
                    onSetCustomSchedule={(targetFecha, startHour, endHour) =>
                      sendAction({
                        type: 'schedule:setCustom',
                        fecha: targetFecha,
                        startHour,
                        endHour,
                      })
                    }
                    onRemoveCustomSchedule={(targetFecha) =>
                      sendAction({
                        type: 'schedule:removeCustom',
                        fecha: targetFecha,
                      })
                    }
                    onReply={(notificationId, message) =>
                      sendAction({ type: 'notification:reply', notificationId, message })
                    }
                    onReloadPage={handleReloadPage}
                    reloadingPage={reloadingPage}
                  />
                ) : (
                  <AppointmentsBoard
                    citas={state.citas}
                    fecha={activeFecha}
                    pubColumns={normalizePubColumns(state.pub)}
                    isPublic={isPublicView}
                    soundEnabled={state.sound !== 0}
                    now={now}
                    onAddClick={canManageAppointments ? () => setModal('add') : undefined}
                  />
                )}
              </div>
            )}

            {(effectiveShowDeliveries || isPublicView) && (
              <>
                {!isPublicView && !isApsPhone && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Ajustar ancho de Entregas"
                    tabIndex={0}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      draggingRef.current = true;
                      document.body.style.cursor = 'col-resize';
                    }}
                    onKeyDown={(e) => {
                      if (!mainRef.current) return;
                      const current =
                        entWidthPx ??
                        mainRef.current.getBoundingClientRect().width * (state.entW || 0.25);
                      if (e.key === 'ArrowLeft') {
                        const next = Math.min(
                          mainRef.current.getBoundingClientRect().width * 0.72,
                          current + 24
                        );
                        setEntWidthPx(next);
                      } else if (e.key === 'ArrowRight') {
                        const next = Math.max(210, current - 24);
                        setEntWidthPx(next);
                      }
                    }}
                    className={`${
                      isApsTablet ? 'flex' : 'hidden md:flex'
                    } w-3 shrink-0 items-center justify-center cursor-col-resize group select-none`}
                  >
                    <div className="w-px h-full bg-neutral-200 group-hover:bg-[#c3002f] transition-colors" />
                  </div>
                )}

                <div
                  className={`min-h-0 flex-col shrink-0 ${
                    isApsPhone
                      ? 'flex flex-1 w-full h-full'
                      : isApsTablet
                      ? 'flex w-[var(--ent-w)] h-full'
                      : `md:w-[var(--ent-w)] md:h-full ${
                          mobileTab === 'deliveries' ? 'flex flex-1' : 'hidden md:flex'
                        }`
                  } ${isPublicView ? 'md:pl-3 md:border-l md:border-neutral-200' : ''}`}
                >
                  <DeliveriesPanel
                    fecha={isControlistaView ? controlistaToday : activeFecha}
                    entregas={state.entregas}
                    presence={presence}
                    isPublic={isPublicView}
                    now={now}
                    specialDeliveriesDates={state.specialDeliveriesDates}
                    customSchedules={state.customSchedules}
                    onOpenSpecialSchedule={() => setModal('specialSchedule')}
                    onAddCones={(slot, cones) => {
                      const targetFecha = isControlistaView ? controlistaToday : activeFecha;
                      const todayNow = todayIsoDate(new Date(), BOARD_TIMEZONE);
                      if (targetFecha !== todayNow && cones.length > 0) {
                        clearError();
                        if (dateReturnTimerRef.current !== null) {
                          window.clearTimeout(dateReturnTimerRef.current);
                          dateReturnTimerRef.current = null;
                        }
                        pendingDateReturnRef.current = {
                          fecha: targetFecha,
                          slot,
                          coneKeys: cones.map((c) => `${c.color}:${Number(c.number)}`),
                        };
                      }
                      sendAction({ type: 'entrega:addCones', fecha: targetFecha, slot, cones });
                    }}
                    onEditCone={(
                      sourceSlot,
                      coneId,
                      targetSlot,
                      color,
                      number,
                      serviceTablet,
                      customName,
                      description,
                      washOnly,
                      sourceFecha,
                      takumi
                    ) =>
                      sendAction({
                        type: 'entrega:editCone',
                        fecha: sourceFecha || (isControlistaView ? controlistaToday : activeFecha),
                        sourceSlot,
                        coneId,
                        targetSlot,
                        color,
                        number,
                        serviceTablet,
                        washOnly,
                        takumi,
                        ...(typeof customName === 'string' ? { customName } : {}),
                        ...(typeof description === 'string' ? { description } : {}),
                      })
                    }
                    onDeleteCone={(slot, cone, adminOverrideLock, sourceFecha) =>
                      sendAction({
                        type: 'entrega:deleteCone',
                        fecha: sourceFecha || (isControlistaView ? controlistaToday : activeFecha),
                        slot,
                        coneId: cone.id,
                        adminOverrideLock,
                      })
                    }
                    onClosePanel={
                      isApsPhone
                        ? undefined
                        : () => {
                            setShowDeliveries(false);
                            setMobileTab('main');
                          }
                    }
                    onClaimProjector={claimProjector}
                    onReleaseProjector={releaseProjector}
                    notifications={isPublicView && !isControlistaView ? [] : notifications}
                    onReply={
                      isEditor || isControlista
                        ? (notificationId, message) =>
                            sendAction({ type: 'notification:reply', notificationId, message })
                        : undefined
                    }
                  />
                </div>
              </>
            )}
          </>
        )}
      </main>

      {/* Live automatic bottom-center screen notifications for Administrador, APS, Controlista, and Gerente (web page & PWA) */}
      {canReceiveNotifications && (
        <NotificationBar
          notifications={notifications}
          activeToasts={activeToastsWithLocal}
          entregas={state.entregas}
          unreadCount={unreadNotifCount}
          onDismissToast={handleDismissToast}
          onOpenAll={handleOpenAllNotifs}
          onDeleteCone={handleNotifDeleteCone}
          onDeleteNotification={handleNotifDeleteForMe}
          onMarkReleasedToWash={handleNotifMarkReleasedToWash}
          onMarkWorkedInShop={handleNotifMarkWorkedInShop}
          onReply={isGerente ? undefined : handleNotifReply}
          hideHistoryButton={isApsNotifView || isControlistaView}
        />
      )}

      {notifHelpOpen && (
        <NotificationPermissionModal
          status={desktopNotifStatus}
          roleLabel={
            isGerente
              ? `${presence.myDisplayName || 'Gerente'} · Gerente`
              : isControlista
              ? 'Sabrina · Controlista'
              : presence.myDisplayName
          }
          lastTestFailed={notifTestFailed}
          onClose={() => setNotifHelpOpen(false)}
          onRequestPermission={handleRequestOrRecheckNotif}
          onRecheckStatus={handleRecheckDesktopNotifs}
          onTestAlert={handleTestDesktopNotif}
        />
      )}

      {/* Discreet bottom-right Admin access button on default root URL only (hidden on explicit TV #publico display) */}
      {showDiscreetAdminAccess && (
        <button
          type="button"
          onClick={() => setModal('adminAuth')}
          title="Acceso de Administrador y gestión de enlaces"
          className="fixed bottom-3 right-3 z-30 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-[#6b6b6b] hover:text-[#1a1a1a] bg-white/90 hover:bg-white border border-neutral-200 hover:border-neutral-300 rounded-lg shadow-sm transition-colors cursor-pointer"
        >
          <KeyRound className="w-3 h-3" />
          Acceso Admin
        </button>
      )}

      {modal === 'add' && canManageAppointments && (
        <AddAppointmentModal
          defaultFecha={activeFecha}
          onAdd={(cita) => sendAction({ type: 'cita:add', cita })}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'reprog' && canManageAppointments && (
        <RescheduleModal
          citas={state.citas}
          reprog={state.reprog}
          fechaActual={activeFecha}
          myEditorId={presence.myEditorId}
          myRole={presence.myRole}
          onReschedule={(citaId, targetFecha, targetTime) =>
            sendAction({ type: 'cita:reschedule', citaId, targetFecha, targetTime })
          }
          onRevert={(reprogId) => sendAction({ type: 'reprog:revert', reprogId })}
          onClearRecords={() => sendAction({ type: 'reprog:clearRecords' })}
          onDeleteAppointments={(ids) => sendAction({ type: 'reprog:deleteAppointments', ids })}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'share' && (
        <ShareModal
          boardId={boardId}
          presence={presence}
          pubColumns={normalizePubColumns(state.pub)}
          operatorLabel={operatorLabel}
          popupBlocked={popupBlocked}
          onSetPubColumns={(pub) => sendAction({ type: 'board:setPub', pub: normalizePubColumns(pub) })}
          onSavePubColumnsHttp={handleSavePubColumnsHttp}
          onUpdateLabel={updateOperatorLabel}
          onClaimProjector={claimProjector}
          onReleaseProjector={releaseProjector}
          onOpenAdminPanel={isAdmin ? () => setModal('adminPanel') : undefined}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'adminAuth' && (
        <AdminAuthModal
          boardId={boardId}
          onAuthenticated={(token) => {
            setAdminSessionToken(token);
            setModal('adminPanel');
            setUiNotice('Sesión de Administrador iniciada. Puedes copiar todos los enlaces individuales desde el Panel de Administración.');
          }}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'adminPanel' && isAdmin && (
        <AdminPanelModal
          boardId={boardId}
          adminSessionToken={adminSessionToken}
          accessTokenFromUrl={accessToken}
          presence={presence}
          totalPermanentCones={totalPermanentCones}
          customSchedules={state.customSchedules}
          whatsappDirectory={state.whatsappDirectory}
          currentFecha={activeFecha}
          onSetCustomSchedule={(targetFecha, startHour, endHour) =>
            sendAction({
              type: 'schedule:setCustom',
              fecha: targetFecha,
              startHour,
              endHour,
            })
          }
          onRemoveCustomSchedule={(targetFecha) =>
            sendAction({ type: 'schedule:removeCustom', fecha: targetFecha })
          }
          onUpsertWhatsappContact={(payload) =>
            sendAction({ type: 'whatsapp:upsertContact', ...payload })
          }
          onDeleteWhatsappContact={(id) =>
            sendAction({ type: 'whatsapp:deleteContact', id })
          }
          autoBackupEnabled={autoBackupEnabled}
          onToggleAutoBackup={handleToggleAutoBackup}
          lastCloudSummary={lastCloudSummary}
          onCloudSummaryChange={setLastCloudSummary}
          onClose={() => setModal(null)}
        />
      )}

      {importSummary && (
        <ImportSummaryModal
          summary={importSummary}
          onUndo={(snapshot) => sendAction({ type: 'citas:restoreSnapshot', citas: snapshot })}
          onClose={() => setImportSummary(null)}
        />
      )}

      {modal === 'confirmDeleteDay' && canManageAppointments && (
        <ConfirmModal
          title="Borrar citas del día"
          message={`¿Seguro que deseas eliminar todas las citas del ${readableBoardDate} (${activeFecha})? Los conos de Entregas permanecerán intactos.`}
          confirmLabel="Borrar citas"
          onConfirm={() => sendAction({ type: 'cita:deleteDay', fecha: activeFecha })}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'project' && (
        <ProjectModal
          boardId={boardId}
          popupBlocked={popupBlocked}
          onProjectHere={handleProjectHere}
          onOpenWindow={handleOpenExternalWindow}
          onClose={() => setModal(null)}
        />
      )}

      {modal === 'specialSchedule' && canEditSpecialSchedule && (
        <SpecialScheduleModal
          fecha={activeFecha}
          customSchedules={state.customSchedules}
          existingConeCount={currentDayConeCount}
          onSave={(targetFecha, startHour, endHour) => {
            sendAction({
              type: 'schedule:setCustom',
              fecha: targetFecha,
              startHour,
              endHour,
            });
            setUiNotice(
              `Horario especial actualizado para ${formatReadableDate(targetFecha)}. Los conos ya cargados se conservaron.`
            );
          }}
          onResetToRegular={(targetFecha) => {
            sendAction({ type: 'schedule:removeCustom', fecha: targetFecha });
            setUiNotice(
              `Horario habitual restaurado para ${formatReadableDate(targetFecha)}. Los conos ya cargados se conservaron.`
            );
          }}
          onClose={() => setModal(null)}
        />
      )}
      <OfflineIndicator />
      {showBackExitToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed left-1/2 -translate-x-1/2 safe-bottom-toast z-[90] px-4 py-2 rounded-full bg-[#1a1a1a]/92 text-white text-xs font-medium shadow-lg pointer-events-none whitespace-nowrap"
        >
          Desliza o presiona atrás de nuevo para salir
        </div>
      )}
    </div>
  );
}
