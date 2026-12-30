import {
  AlertTriangle,
  Bell,
  BellOff,
  BellRing,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  MessageCircle,
  MessageSquarePlus,
  Pencil,
  Reply,
  RotateCcw,
  RotateCw,
  Tablet,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { CarWashIcon, MechanicCheckIcon, NoWashIcon, TakumiIcon, WorkshopIcon } from './StatusIcons';
import { ConeChatHistoryModal, countConeChatMessages } from './ConeChatHistoryModal';
import { OrderProgressStrip, computeOrderCounts } from './OrderProgressStrip';
import { memo, useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useMobileBackNavigation';
import {
  BOARD_TIMEZONE,
  CONE_META,
  YELLOW_CONE_RETENTION_MS,
  YELLOW_STATUS_HOUR,
  buildWhatsAppReleaseMessage,
  buildWhatsAppReleaseUrl,
  findWhatsappContactForCone,
  formatSlotLabel,
  getDelayCutoffInfo,
  getEditorDisplayName,
  getSlotsForDate,
  getYellowConeCountdown,
  getZonedDateParts,
  isActiveYellowCone,
  isConeActivatedForControlista,
  isConeWorkedOrReleased,
  normalizeMxPhone,
  resolveScheduleForDate,
} from '../../shared/boardLogic';
import type {
  ConeEntry,
  DailyOrderRecord,
  DeliveryNotification,
  SpecialDeliveryDayFlag,
  SpecialScheduleEntry,
  WhatsappContact,
} from '../../shared/types';
import type { DesktopNotifStatus } from '../utils/desktopNotifications';

const ctrlFullTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});
const ctrlShortTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
});

function formatNotifTime(ts: number): string {
  try {
    return ctrlFullTimeFormatter.format(ts);
  } catch {
    return '';
  }
}

function formatShortTime(ts: number): string {
  try {
    return ctrlShortTimeFormatter.format(ts);
  } catch {
    return '';
  }
}

function formatNotifDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

function isReminder(n: DeliveryNotification): boolean {
  return (
    n.kind === 'reminder_75m' ||
    n.kind === 'reminder_60m' ||
    n.kind === 'worked_check'
  );
}

function getReminderConeId(n: DeliveryNotification): {
  coneId: string;
  fecha: string;
  slot: string;
} | null {
  if (n.coneId) {
    return { coneId: n.coneId, fecha: n.fecha, slot: n.slot };
  }
  const m = /^notif-(?:rem(?:75|60)|wrkchk)-(.+)-(\d{4}-\d{2}-\d{2})-(\d{2}:\d{2})(?:-[dn]-\d+)?$/.exec(
    n.id || ''
  );
  if (!m) return null;
  return { coneId: m[1], fecha: m[2], slot: m[3] };
}

interface OrderRow {
  notif: DeliveryNotification;
  cone: ConeEntry;
  fecha: string;
  slot: string;
  isMultiDayYellow: boolean;
  needsDailyYellowComment: boolean;
  hasCommentToday: boolean;
}

export const ControlistaNotificationsPanel = memo(function ControlistaNotificationsPanel({
  fecha,
  now,
  notifications,
  entregas,
  unreadIds,
  desktopStatus,
  soundEnabled,
  soundLocked = false,
  notificationsDisabledByAdmin = false,
  onEnableDesktop,
  onTestDesktop,
  onOpenNotifHelp,
  onToggleSound,
  onMarkAllRead,
  onDelayCone,
  onDelayFromSlot,
  onMarkWorkedInShop,
  onUnmarkWorkedInShop,
  onMarkReleasedToWash,
  onUnmarkReleasedToWash,
  onAddConeStatusComment,
  onReleaseYellowCone,
  onSetYellowConeName,
  whatsappDirectory,
  specialDeliveriesDates,
  customSchedules,
  canManageSpecialSchedules,
  onSetCustomSchedule,
  onRemoveCustomSchedule,
  onReply,
  onReloadPage,
  reloadingPage = false,
  readOnly = false,
  dailyOrderLog,
}: {
  fecha: string;
  now: Date;
  notifications: DeliveryNotification[];
  entregas: Record<string, Record<string, ConeEntry[]>>;
  unreadIds: Set<string>;
  desktopStatus: DesktopNotifStatus;
  soundEnabled: boolean;
  soundLocked?: boolean;
  notificationsDisabledByAdmin?: boolean;
  onEnableDesktop: () => void;
  onTestDesktop: () => void;
  onOpenNotifHelp?: () => void;
  onToggleSound: () => void;
  onMarkAllRead: () => void;
  onDelayCone: (fecha: string, slot: string, coneId: string, delayed: boolean) => void;
  onDelayFromSlot: (fecha: string, fromSlot: string) => void;
  onMarkWorkedInShop: (
    fecha: string,
    slot: string,
    coneId: string,
    comment?: string,
    noWash?: boolean
  ) => void;
  onUnmarkWorkedInShop: (fecha: string, slot: string, coneId: string) => void;
  onMarkReleasedToWash: (fecha: string, slot: string, coneId: string, comment?: string) => void;
  onUnmarkReleasedToWash: (fecha: string, slot: string, coneId: string) => void;
  onAddConeStatusComment: (fecha: string, slot: string, coneId: string, comment: string) => void;
  onReleaseYellowCone: (
    fecha: string,
    slot: string,
    coneId: string,
    comment: string,
    washStatus?: 'to_wash' | 'no_wash'
  ) => void;
  onSetYellowConeName?: (fecha: string, slot: string, coneId: string, customName: string) => void;
  whatsappDirectory?: WhatsappContact[];
  specialDeliveriesDates?: Record<string, SpecialDeliveryDayFlag>;
  customSchedules?: Record<string, SpecialScheduleEntry>;
  canManageSpecialSchedules?: boolean;
  onSetCustomSchedule?: (fecha: string, startHour: string, endHour: string) => void;
  onRemoveCustomSchedule?: (fecha: string) => void;
  onReply?: (notificationId: string, message: string) => void;
  onReloadPage?: () => void;
  reloadingPage?: boolean;
  readOnly?: boolean;
  dailyOrderLog?: Record<string, Record<string, DailyOrderRecord>>;
}) {
  void onSetYellowConeName;
  const [testing, setTesting] = useState(false);
  const [delayModalOpen, setDelayModalOpen] = useState(false);
  const [delayMode, setDelayMode] = useState<'single' | 'bulk'>('single');
  const [selectedOrderRef, setSelectedOrderRef] = useState<{
    fecha: string;
    slot: string;
    coneId: string;
  } | null>(null);
  const [bulkFromSlot, setBulkFromSlot] = useState<string>('');
  const [delayError, setDelayError] = useState<string | null>(null);
  const [yellowComment, setYellowComment] = useState<string>('');
  const [yellowError, setYellowError] = useState<string | null>(null);
  const [waState, setWaState] = useState<{
    url: string | null;
    warning: string | null;
    apsName: string;
    phone: string | null;
  } | null>(null);
  const releasingRef = useRef<string | null>(null);
  const [washPromptAction, setWashPromptAction] = useState<'release' | 'release_wa' | 'red_release' | null>(null);

  const [scheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [schedDate, setSchedDate] = useState(fecha);
  const [schedStart, setSchedStart] = useState('12:00');
  const [schedEnd, setSchedEnd] = useState('18:00');
  const [schedError, setSchedError] = useState<string | null>(null);
  const [chatOrderRef, setChatOrderRef] = useState<{
    fecha: string;
    slot: string;
    cone: ConeEntry;
  } | null>(null);
  const [pendingUndo, setPendingUndo] = useState<{
    type: 'worked' | 'wash';
    fecha: string;
    slot: string;
    coneId: string;
  } | null>(null);

  useBackHandler(Boolean(pendingUndo), () => setPendingUndo(null));
  useBackHandler(Boolean(chatOrderRef), () => setChatOrderRef(null));
  useBackHandler(Boolean(washPromptAction), () => setWashPromptAction(null));
  useBackHandler(Boolean(selectedOrderRef), () => setSelectedOrderRef(null));
  useBackHandler(delayModalOpen, () => setDelayModalOpen(false));
  useBackHandler(scheduleModalOpen, () => setScheduleModalOpen(false));

  const slots = useMemo(
    () => getSlotsForDate(fecha, { specialDeliveriesDates, customSchedules }),
    [fecha, specialDeliveriesDates, customSchedules]
  );
  const nowMs = now.getTime();
  const nowParts = useMemo(() => getZonedDateParts(now, BOARD_TIMEZONE), [now]);

  const openOrderDetail = (ref: { fecha: string; slot: string; coneId: string }) => {
    setSelectedOrderRef(ref);
    setYellowComment('');
    setYellowError(null);
    setWaState(null);
    setWashPromptAction(null);
    releasingRef.current = null;
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await onTestDesktop();
    } finally {
      window.setTimeout(() => setTesting(false), 600);
    }
  };

  // Today's cones (all colors) PLUS any active unreleased/unworked yellow (AM) cones from earlier days (82 h fixed rule).
  // For scheduled reminders (1 h 15 min & 1 h), both are still sent, but ONLY the most recent one is displayed per cone.
  const {
    orderRows,
    futureOrderRows,
    orderCounts,
    latestReminderByConeId,
    unreadReminders,
    incomingTeamAlerts,
    pendingYellowRows,
    todayUnreadCount,
  } = useMemo(() => {
    const notifByConeId = new Map<string, DeliveryNotification>();
    const remMap = new Map<
      string,
      {
        rem75?: DeliveryNotification;
        rem60?: DeliveryNotification;
        workedCheck?: DeliveryNotification;
      }
    >();
    const yellowDueUnreadByConeId = new Set<string>();
    const activeYellowConeIds = new Set<string>();
    for (const dayMap of Object.values(entregas || {})) {
      for (const list of Object.values(dayMap || {})) {
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          if (isActiveYellowCone(c)) activeYellowConeIds.add(c.id);
        }
      }
    }
    const teamAlerts: DeliveryNotification[] = [];

    for (const n of notifications) {
      if (!n?.id) continue;
      if (n.kind === 'yellow_status_due' && n.coneId && unreadIds.has(n.id)) {
        yellowDueUnreadByConeId.add(n.coneId);
        continue;
      }
      const isIncomingReply = n.kind === 'reply' && n.replyFromRole !== 'controlista';
      const isConeUpdated = n.kind === 'cone_updated';
      if (
        (isIncomingReply || isConeUpdated) &&
        unreadIds.has(n.id) &&
        (n.fecha === fecha || (n.coneId && activeYellowConeIds.has(n.coneId)))
      ) {
        teamAlerts.push(n);
      }
      if (n.fecha !== fecha) continue;
      if (isReminder(n)) {
        const parsed = getReminderConeId(n);
        if (!parsed || parsed.fecha !== fecha) continue;
        const bucket = remMap.get(parsed.coneId) || {};
        if (n.kind === 'reminder_75m' && !bucket.rem75) {
          bucket.rem75 = n;
        } else if (n.kind === 'reminder_60m' && !bucket.rem60) {
          bucket.rem60 = n;
        } else if (
          n.kind === 'worked_check' &&
          (!bucket.workedCheck || (n.createdAt || 0) >= (bucket.workedCheck.createdAt || 0))
        ) {
          bucket.workedCheck = n;
        }
        remMap.set(parsed.coneId, bucket);
        continue;
      }
      if (!n.id.startsWith('notif-')) continue;
      if (
        n.kind === 'delayed' ||
        n.kind === 'worked_in_shop' ||
        n.kind === 'worked_no_wash' ||
        n.kind === 'released_to_wash' ||
        n.kind === 'delivery_check' ||
        n.kind === 'yellow_status_comment' ||
        n.kind === 'released' ||
        n.kind === 'yellow_status_due' ||
        n.kind === 'cone_updated' ||
        n.kind === 'status_reverted' ||
        n.kind === 'reply'
      ) {
        continue;
      }
      if (n.coneId) {
        if (!notifByConeId.has(n.coneId)) {
          notifByConeId.set(n.coneId, n);
        }
        continue;
      }
      // Fallback: extract cone id from `notif-${coneId}-${ts}`
      const lastDash = n.id.lastIndexOf('-');
      if (lastDash > 6) {
        const cid = n.id.slice(6, lastDash);
        if (!notifByConeId.has(cid)) {
          notifByConeId.set(cid, n);
        }
      }
    }

    const rows: OrderRow[] = [];
    const futureRows: OrderRow[] = [];
    const latestRemMap = new Map<string, DeliveryNotification>();
    const activeUnreadRems: DeliveryNotification[] = [];
    const dueYellow: OrderRow[] = [];
    const activeUnreadSet = new Set<string>();
    for (const alert of teamAlerts) {
      activeUnreadSet.add(alert.id);
    }

    const allDates = Object.keys(entregas || {}).sort();
    for (const coneDate of allDates) {
      const dayMap = entregas?.[coneDate] || {};
      const isTodayDate = coneDate === fecha;
      const isFutureDate = coneDate > fecha;
      for (const [slot, list] of Object.entries(dayMap)) {
        if (!Array.isArray(list)) continue;
        for (const cone of list) {
          const isActivated = isConeActivatedForControlista(cone, coneDate, nowMs, BOARD_TIMEZONE);
          const activeYellow =
            !isFutureDate &&
            isActiveYellowCone(cone) &&
            (typeof cone.addedAt !== 'number' ||
              cone.addedAt <= 0 ||
              nowMs - cone.addedAt < YELLOW_CONE_RETENTION_MS);

          // Future-date cones stay in "Próximas entregas" until 8:00 a. m. of their scheduled date
          const goesToFuture = isFutureDate && !isActivated;
          if (!goesToFuture && !isTodayDate && !activeYellow) continue;

          const meta = CONE_META[cone.color] || CONE_META.blue;
          const existingNotif = notifByConeId.get(cone.id);
          const itemId = existingNotif?.id || `notif-${cone.id}-${cone.addedAt || 0}`;
          const notif: DeliveryNotification = {
            id: itemId,
            boardId: existingNotif?.boardId || 'principal',
            fecha: coneDate,
            slot,
            slotLabel: formatSlotLabel(slot),
            color: cone.color,
            colorLabel: meta.label,
            shortCode: meta.shortCode,
            number: Number(cone.number),
            editorId: cone.ownerId || existingNotif?.editorId || 'projector',
            editorName:
              cone.ownerLabel || existingNotif?.editorName || getEditorDisplayName(cone.ownerId),
            createdAt:
              typeof cone.addedAt === 'number' && cone.addedAt > 0
                ? cone.addedAt
                : existingNotif?.createdAt || 0,
            kind: 'added',
            coneId: cone.id,
            ...(cone.serviceTablet ? { serviceTablet: true } : {}),
            ...(cone.washOnly ? { washOnly: true } : {}),
            ...(cone.takumi ? { takumi: true } : {}),
          };

          const hasAfternoonCommentToday = Array.isArray(cone.statusComments)
            ? cone.statusComments.some((c) => {
                if (c.fecha !== fecha) return false;
                const cp = getZonedDateParts(new Date(c.createdAt), BOARD_TIMEZONE);
                return cp.hour >= YELLOW_STATUS_HOUR;
              })
            : false;
          const hasCommentToday = Array.isArray(cone.statusComments)
            ? cone.statusComments.some((c) => c.fecha === fecha)
            : false;
          const addedAt = typeof cone.addedAt === 'number' && cone.addedAt > 0 ? cone.addedAt : 0;
          const addedParts = addedAt > 0 ? getZonedDateParts(new Date(addedAt), BOARD_TIMEZONE) : null;
          const addedAfterPromptToday = Boolean(
            addedParts && addedParts.isoDate === fecha && addedParts.hour >= YELLOW_STATUS_HOUR
          );
          const needsDailyYellowComment =
            !goesToFuture &&
            activeYellow &&
            !hasAfternoonCommentToday &&
            ((nowParts.hour >= YELLOW_STATUS_HOUR && !addedAfterPromptToday) ||
              yellowDueUnreadByConeId.has(cone.id));

          const row: OrderRow = {
            notif,
            cone,
            fecha: coneDate,
            slot,
            isMultiDayYellow: !isTodayDate && !goesToFuture && activeYellow,
            needsDailyYellowComment,
            hasCommentToday,
          };

          if (goesToFuture) {
            futureRows.push(row);
            if (unreadIds.has(itemId)) activeUnreadSet.add(itemId);
            continue;
          }

          rows.push(row);

          if (unreadIds.has(itemId)) activeUnreadSet.add(itemId);
          if (needsDailyYellowComment) {
            dueYellow.push(row);
            if (yellowDueUnreadByConeId.has(cone.id)) {
              activeUnreadSet.add(`notif-am-status-${cone.id}-${fecha}`);
            }
          }

          if (isTodayDate) {
            const rawRems = remMap.get(cone.id);
            if (rawRems) {
              const isWorkedOrReleased = isConeWorkedOrReleased(cone);
              const valid75 =
                rawRems.rem75 && rawRems.rem75.fecha === fecha && rawRems.rem75.slot === slot
                  ? rawRems.rem75
                  : undefined;
              const valid60 =
                rawRems.rem60 && rawRems.rem60.fecha === fecha && rawRems.rem60.slot === slot
                  ? rawRems.rem60
                  : undefined;
              const validWorked =
                !isWorkedOrReleased &&
                rawRems.workedCheck &&
                rawRems.workedCheck.fecha === fecha &&
                rawRems.workedCheck.slot === slot
                  ? rawRems.workedCheck
                  : undefined;
              // Show ONLY the single most recent reminder for this cone (worked_check > 1 h > 1 h 15 min)
              const candidates = [valid75, valid60, validWorked].filter(
                (item): item is DeliveryNotification => Boolean(item)
              );
              candidates.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
              const latestRem = candidates[0];
              if (latestRem) {
                latestRemMap.set(cone.id, latestRem);
                if (unreadIds.has(latestRem.id)) {
                  activeUnreadRems.push(latestRem);
                  activeUnreadSet.add(latestRem.id);
                }
              }
            }
          }
        }
      }
    }

    rows.sort((a, b) => {
      // Worked-in-shop or released-to-wash orders stay visible at the END of the list
      const aDone = Boolean(a.cone.workedInShop || a.cone.releasedToWash || a.cone.noWash || a.cone.released);
      const bDone = Boolean(b.cone.workedInShop || b.cone.releasedToWash || b.cone.noWash || b.cone.released);
      if (aDone !== bDone) {
        return aDone ? 1 : -1;
      }
      if (a.needsDailyYellowComment !== b.needsDailyYellowComment) {
        return a.needsDailyYellowComment ? -1 : 1;
      }
      if (a.fecha !== b.fecha) return a.fecha.localeCompare(b.fecha);
      if (a.slot !== b.slot) return a.slot.localeCompare(b.slot);
      return (a.notif.createdAt || 0) - (b.notif.createdAt || 0);
    });

    futureRows.sort((a, b) => {
      if (a.fecha !== b.fecha) return a.fecha.localeCompare(b.fecha);
      if (a.slot !== b.slot) return a.slot.localeCompare(b.slot);
      return (a.notif.createdAt || 0) - (b.notif.createdAt || 0);
    });

    activeUnreadRems.sort((a, b) => {
      if (a.slot !== b.slot) return a.slot.localeCompare(b.slot);
      return (b.createdAt || 0) - (a.createdAt || 0);
    });

    teamAlerts.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    const counts = computeOrderCounts(entregas, fecha, nowMs, null, dailyOrderLog);

    return {
      orderRows: rows,
      futureOrderRows: futureRows,
      orderCounts: counts,
      latestReminderByConeId: latestRemMap,
      unreadReminders: activeUnreadRems,
      incomingTeamAlerts: teamAlerts,
      pendingYellowRows: dueYellow,
      todayUnreadCount: activeUnreadSet.size,
    };
  }, [fecha, entregas, notifications, unreadIds, nowParts.hour, nowMs, dailyOrderLog]);

  const selectedOrder: OrderRow | null = useMemo(() => {
    if (!selectedOrderRef) return null;
    const allRows = [...orderRows, ...futureOrderRows];
    return (
      allRows.find(
        (r) =>
          r.cone.id === selectedOrderRef.coneId &&
          r.fecha === selectedOrderRef.fecha &&
          r.slot === selectedOrderRef.slot
      ) ||
      allRows.find((r) => r.cone.id === selectedOrderRef.coneId) ||
      null
    );
  }, [orderRows, futureOrderRows, selectedOrderRef]);

  const openDelayModal = () => {
    setDelayError(null);
    setDelayMode('single');
    const firstEligible = orderRows.find(
      (r) => !r.cone.delayed && getDelayCutoffInfo(fecha, r.slot, nowMs, BOARD_TIMEZONE).allowed
    );
    const defaultSlot =
      firstEligible?.slot ||
      slots.find((s) => getDelayCutoffInfo(fecha, s, nowMs, BOARD_TIMEZONE).allowed) ||
      slots[0] ||
      '';
    setBulkFromSlot(defaultSlot);
    setDelayModalOpen(true);
  };

  const bulkPreview = useMemo(() => {
    if (!bulkFromSlot) return { eligible: [] as OrderRow[], blocked: [] as OrderRow[] };
    const eligible: OrderRow[] = [];
    const blocked: OrderRow[] = [];
    for (const row of orderRows) {
      if (row.fecha !== fecha) continue;
      if (row.slot < bulkFromSlot) continue;
      if (row.cone.delayed) continue;
      const cutoff = getDelayCutoffInfo(row.fecha, row.slot, nowMs, BOARD_TIMEZONE);
      if (cutoff.allowed) {
        eligible.push(row);
      } else {
        blocked.push(row);
      }
    }
    return { eligible, blocked };
  }, [bulkFromSlot, fecha, nowMs, orderRows]);

  const handleApplySingleDelay = (row: OrderRow) => {
    const cutoff = getDelayCutoffInfo(row.fecha, row.slot, Date.now(), BOARD_TIMEZONE);
    if (!cutoff.allowed) {
      setDelayError(
        `Ya pasó el límite de 1 h 15 min para las ${formatSlotLabel(row.slot)} (límite: ${cutoff.cutoffLabel}).`
      );
      return;
    }
    setDelayError(null);
    onDelayCone(row.fecha, row.slot, row.cone.id, true);
  };

  const handleApplyBulkDelay = () => {
    if (!bulkFromSlot) return;
    if (bulkPreview.eligible.length === 0) {
      setDelayError(
        bulkPreview.blocked.length > 0
          ? 'Las órdenes desde esa hora ya superaron el límite de 1 h 15 min antes de la entrega.'
          : 'No hay órdenes pendientes de retraso a partir de esa hora.'
      );
      return;
    }
    setDelayError(null);
    onDelayFromSlot(fecha, bulkFromSlot);
    setDelayModalOpen(false);
  };

  return (
    <section
      aria-label="Notificaciones de entregas en vivo para Sabrina"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-white overflow-hidden"
    >
      {/* Top toolbar: horizontally scrollable icon-only strip on phones, full labels on tablet/desktop */}
      <div className="flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible items-center justify-between gap-2 sm:gap-3 py-2 sm:py-3 border-b border-neutral-200 shrink-0">
        <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 shrink-0 min-w-0">
          {notificationsDisabledByAdmin ? (
            <span
              title="Notificaciones desactivadas por el Administrador"
              aria-label="Notificaciones desactivadas por el Administrador"
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto rounded-lg sm:rounded-none bg-neutral-100 sm:bg-transparent text-xs sm:text-sm font-semibold text-[#6b6b6b] shrink-0"
            >
              <BellOff className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Desactivadas por el Administrador</span>
            </span>
          ) : desktopStatus === 'granted' ? (
            <>
              <button
                type="button"
                onClick={onOpenNotifHelp || onEnableDesktop}
                title="Alertas activas (clic para ver estado y ayuda)"
                aria-label="Alertas activas"
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2 sm:py-1 rounded-lg bg-[#159447]/10 hover:bg-[#159447]/20 sm:bg-transparent text-xs sm:text-sm font-semibold text-[#159447] transition-colors cursor-pointer shrink-0"
              >
                <BellRing className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Alertas activas</span>
              </button>
              <button
                type="button"
                disabled={testing}
                aria-label="Probar alerta"
                title="Probar alerta"
                onClick={handleTest}
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1 text-xs font-medium text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap disabled:opacity-60 shrink-0"
              >
                <Bell className="w-4 h-4 sm:hidden shrink-0" />
                <span className="hidden sm:inline">{testing ? 'Enviando…' : 'Probar alerta'}</span>
              </button>
            </>
          ) : desktopStatus === 'unsupported' ? (
            <button
              type="button"
              onClick={onOpenNotifHelp || onEnableDesktop}
              title="Sin soporte de alertas PC (clic para detalles)"
              aria-label="Sin soporte de alertas PC"
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2 sm:py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200/70 text-xs sm:text-sm font-medium text-[#6b6b6b] cursor-pointer shrink-0"
            >
              <BellOff className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Sin soporte de alertas PC</span>
            </button>
          ) : desktopStatus === 'denied' || desktopStatus === 'iframe-blocked' ? (
            <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={onOpenNotifHelp || onEnableDesktop}
                title={
                  desktopStatus === 'iframe-blocked'
                    ? 'Abre este enlace en una pestaña nueva para alertas PC'
                    : 'Alertas bloqueadas en el navegador (clic para ver cómo activarlas)'
                }
                aria-label={
                  desktopStatus === 'iframe-blocked'
                    ? 'Abre en una pestaña nueva'
                    : 'Alertas bloqueadas'
                }
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1 rounded-lg bg-[#fdf3f5] hover:bg-[#fce7ec] border border-[#c3002f]/40 text-xs sm:text-sm font-semibold text-[#c3002f] cursor-pointer shrink-0"
              >
                <BellOff className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">
                  {desktopStatus === 'iframe-blocked'
                    ? 'Alertas bloqueadas (vista previa)'
                    : 'Alertas bloqueadas · Cómo activar'}
                </span>
              </button>
              {desktopStatus === 'iframe-blocked' && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Abrir pestaña"
                  title="Abrir en una pestaña nueva"
                  className="inline-flex items-center justify-center gap-1 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-lg active:scale-95 whitespace-nowrap shrink-0"
                >
                  <ExternalLink className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Abrir pestaña</span>
                </a>
              )}
            </div>
          ) : (
            <button
              type="button"
              aria-label="Activar alertas"
              title="Activar alertas"
              onClick={onEnableDesktop}
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Bell className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Activar alertas</span>
            </button>
          )}
        </div>

        <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 shrink-0">
          {!readOnly && canManageSpecialSchedules && onSetCustomSchedule && (
            <button
              type="button"
              aria-label="Horarios especiales"
              title="Horarios especiales"
              onClick={() => {
                setSchedDate(fecha);
                const resolved = resolveScheduleForDate(fecha, { customSchedules });
                setSchedStart(resolved.startHour);
                setSchedEnd(resolved.endHour);
                setSchedError(null);
                setScheduleModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-4 h-4 text-[#c3002f] shrink-0" />
              <span className="hidden sm:inline">Horarios especiales</span>
            </button>
          )}

          {/* Exclusive RETARDOS button for Sabrina (hidden in Gerente read-only view) */}
          {!readOnly && (
            <button
              type="button"
              aria-label="Registrar retardo"
              title="Registrar retardo"
              onClick={openDelayModal}
              className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-bold text-white bg-[#1a1a1a] hover:bg-[#c3002f] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Registrar retardo</span>
            </button>
          )}

          {todayUnreadCount > 0 && (
            <button
              type="button"
              aria-label={`Marcar leídas (${todayUnreadCount})`}
              title={`Marcar leídas (${todayUnreadCount})`}
              onClick={onMarkAllRead}
              className="relative inline-flex items-center justify-center gap-1 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-medium text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <CheckCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#c3002f] shrink-0" />
              <span className="hidden sm:inline">Marcar leídas ({todayUnreadCount})</span>
              <span className="sm:hidden absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#c3002f] text-white text-[9px] font-bold tabular-nums flex items-center justify-center">
                {todayUnreadCount}
              </span>
            </button>
          )}

          <button
            type="button"
            aria-label={
              notificationsDisabledByAdmin
                ? 'Notificaciones desactivadas por el Administrador'
                : soundLocked
                ? 'Sonido siempre activo (solo el Administrador puede desactivarlo)'
                : 'Sonido'
            }
            title={
              notificationsDisabledByAdmin
                ? 'Desactivadas por el Administrador'
                : soundLocked
                ? 'Siempre activas · Solo el Administrador puede desactivarlas'
                : 'Sonido'
            }
            aria-pressed={soundEnabled}
            onClick={onToggleSound}
            className={`inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-medium border rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0 ${
              soundEnabled
                ? 'border-[#1a1a1a] bg-[#1a1a1a] text-white'
                : 'border-neutral-300 bg-white text-[#6b6b6b]'
            }`}
          >
            {soundEnabled ? (
              <Volume2 className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            ) : (
              <VolumeX className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
            )}
            <span className="hidden sm:inline">Sonido</span>
            {(soundLocked || notificationsDisabledByAdmin) && (
              <Lock className="w-3 h-3 opacity-80 shrink-0 hidden sm:inline" />
            )}
          </button>

          {onReloadPage && (
            <button
              type="button"
              onClick={onReloadPage}
              title="Recargar página"
              aria-label="Recargar página"
              className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg transition-colors active:scale-95 cursor-pointer shrink-0"
            >
              <RotateCw className={`w-4 h-4 shrink-0 ${reloadingPage ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Live orders progress summary for Controlista */}
      <OrderProgressStrip counts={orderCounts} label="Entregas" />

      {/* Prominent daily 2:00 p. m. status comment prompt for active yellow (AM) cones */}
      {pendingYellowRows.length > 0 && (
        <div
          role="alert"
          className="border-b border-[#CFA500]/50 bg-[#fff9db] divide-y divide-[#CFA500]/30 shrink-0"
        >
          {pendingYellowRows.map((row) => (
            <div
              key={`am-due-${row.cone.id}`}
              className="flex flex-wrap items-center gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-2.5"
            >
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8a6500] shrink-0">
                <MessageSquarePlus className="w-4 h-4 shrink-0" />
                Estatus diario 2:00 p. m. pendiente
              </span>
              <span
                className="inline-flex items-center justify-center px-2 py-0.5 rounded border text-xs font-extrabold tabular-nums shrink-0"
                style={{
                  backgroundColor: CONE_META.yellow.bgHex,
                  borderColor: CONE_META.yellow.borderHex,
                  color: CONE_META.yellow.textHex,
                }}
              >
                AM{row.cone.number}
              </span>
              <span className="text-xs sm:text-sm text-[#1a1a1a] font-semibold">
                Entrega {row.notif.slotLabel} · {formatNotifDate(row.fecha)} · APS:{' '}
                {row.notif.editorName}
              </span>
              <button
                type="button"
                onClick={() =>
                  openOrderDetail({ fecha: row.fecha, slot: row.slot, coneId: row.cone.id })
                }
                className="ml-auto px-3 py-1 rounded-lg bg-[#1a1a1a] hover:bg-[#c3002f] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                Agregar estatus
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Prominent unread reminder strip for 1 h 15 min / 1 h upcoming deliveries */}
      {unreadReminders.length > 0 && (
        <div
          role="alert"
          className="border-b border-[#c3002f]/25 bg-[#fdf3f5] divide-y divide-[#c3002f]/15 shrink-0"
        >
          {unreadReminders.map((rem) => {
            const meta = CONE_META[rem.color] || CONE_META.blue;
            const isWorkedCheck = rem.kind === 'worked_check';
            const windowLabel =
              rem.kind === 'worked_check'
                ? '¿Ya se trabajó la unidad?'
                : 'Próxima a entregar';
            return (
              <div
                key={rem.id}
                className="flex flex-wrap items-center gap-3 px-3.5 sm:px-4 py-2.5"
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#c3002f] shrink-0">
                  <Clock className="w-4 h-4 shrink-0" />
                  {windowLabel}
                </span>
                <span
                  className="inline-flex items-center justify-center px-2 py-0.5 rounded border text-xs font-extrabold tabular-nums shrink-0"
                  style={{
                    backgroundColor: meta.bgHex,
                    borderColor: rem.color === 'white' ? '#52525B' : meta.borderHex,
                    color: meta.textHex,
                  }}
                >
                  {rem.shortCode}
                  {rem.number}
                </span>
                <span className="text-xs sm:text-sm text-[#1a1a1a] font-semibold">
                  Cono {meta.label} #{rem.number} · Entrega: {rem.slotLabel}
                </span>
                <span className="text-xs text-[#6b6b6b]">APS: {rem.editorName}</span>
                {rem.serviceTablet && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#1a1a1a]">
                    <Tablet className="w-3.5 h-3.5 text-[#c3002f]" />
                    Lleva Service Tablet
                  </span>
                )}
                {rem.takumi && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#4c1d95]">
                    <TakumiIcon className="w-4 h-3.5 text-[#6d28d9]" />
                    Lleva Takumi
                  </span>
                )}
                {rem.washOnly && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-[#0369a1]">
                    <CarWashIcon className="w-4 h-4 text-[#0284c7]" />
                    Solo lavado
                  </span>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-2 shrink-0">
                  {!readOnly && isWorkedCheck && rem.coneId && (
                    <>
                      <button
                        type="button"
                        onClick={() => onMarkReleasedToWash(rem.fecha, rem.slot, rem.coneId!)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                      >
                        <CarWashIcon className="w-3.5 h-3.5 shrink-0" />
                        Pasó a lavado
                      </button>
                      {!rem.washOnly && (
                        <button
                          type="button"
                          onClick={() => onMarkWorkedInShop(rem.fecha, rem.slot, rem.coneId!, undefined, true)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                        >
                          <NoWashIcon className="w-3.5 h-3.5 shrink-0" />
                          No lleva lavado
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="text-xs font-semibold text-[#c3002f] hover:text-[#a60027] underline underline-offset-2 cursor-pointer whitespace-nowrap"
                  >
                    Marcar leídas
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Incoming APS replies and cone updates strip */}
      {incomingTeamAlerts.length > 0 && (
        <div
          role="alert"
          className="border-b border-[#4f46e5]/25 bg-[#eef2ff] divide-y divide-[#4f46e5]/15 shrink-0"
        >
          <div className="flex items-center justify-between gap-2 px-3.5 sm:px-4 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#3730a3]">
              <Reply className="w-3.5 h-3.5 shrink-0" />
              Mensajes y cambios de APS ({incomingTeamAlerts.length})
            </span>
            <button
              type="button"
              onClick={onMarkAllRead}
              className="text-xs font-semibold text-[#3730a3] hover:text-[#312e81] underline underline-offset-2 cursor-pointer whitespace-nowrap"
            >
              Marcar leídas
            </button>
          </div>
          {incomingTeamAlerts.slice(0, 5).map((alert) => {
            const meta = CONE_META[alert.color] || CONE_META.blue;
            const isReply = alert.kind === 'reply';
            const canOpenOrder = Boolean(
              alert.coneId && orderRows.some((r) => r.cone.id === alert.coneId)
            );
            return (
              <div
                key={alert.id}
                className="flex flex-wrap items-center gap-2.5 sm:gap-3 px-3.5 sm:px-4 py-2"
              >
                <span
                  className="inline-flex items-center justify-center px-2 py-0.5 rounded border text-xs font-extrabold tabular-nums shrink-0"
                  style={{
                    backgroundColor: meta.bgHex,
                    borderColor: alert.color === 'white' ? '#52525B' : meta.borderHex,
                    color: meta.textHex,
                  }}
                >
                  {alert.shortCode}
                  {alert.number}
                </span>
                <div className="flex-1 min-w-[180px]">
                  <div className="flex flex-wrap items-baseline gap-x-2 text-xs">
                    <span className="font-bold text-[#3730a3]">
                      {isReply ? `Respuesta de ${alert.editorName}` : `Cambio por ${alert.editorName}`}
                    </span>
                    <span className="text-[#4b5563] tabular-nums">
                      Entrega {alert.slotLabel} · {formatShortTime(alert.createdAt)}
                    </span>
                  </div>
                  {isReply && alert.replySnippet && (
                    <div className="text-[11px] text-[#4f46e5]/85 italic truncate max-w-xl">
                      En respuesta a: «{alert.replySnippet}»
                    </div>
                  )}
                  {alert.comment && (
                    <p className="text-xs sm:text-[13px] font-medium text-[#1a1a1a] break-words">
                      {alert.comment}
                    </p>
                  )}
                </div>
                {canOpenOrder && alert.coneId && (
                  <button
                    type="button"
                    onClick={() =>
                      openOrderDetail({ fecha: alert.fecha, slot: alert.slot, coneId: alert.coneId! })
                    }
                    className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#3730a3] hover:bg-[#312e81] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Reply className="w-3.5 h-3.5 shrink-0" />
                    Responder
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Live notification feed ordered by pending AM updates, date, and earliest delivery slot */}
      <div className="flex items-center justify-between px-3.5 py-2 border-b border-neutral-200 bg-neutral-50/70 text-xs font-semibold text-[#6b6b6b] shrink-0">
        <span>
          Órdenes activas <span className="tabular-nums text-[#1a1a1a]">({orderRows.length})</span>
        </span>
        <span className="hidden sm:inline">Selecciona una orden para consultar detalles o actualizar su estatus</span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-neutral-200">
        {orderRows.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6 py-12">
            <Bell className="w-9 h-9 text-neutral-300 mb-3" />
            <p className="text-base sm:text-lg font-semibold text-[#1a1a1a]">
              Sin entregas registradas para hoy
            </p>
            <p className="text-xs sm:text-sm text-[#6b6b6b] mt-1 max-w-md">
              Cada vez que un APS coloque un cono para hoy ({formatNotifDate(fecha)}), aparecerá aquí
              al instante con su horario, color, APS y aviso de Service Tablet cuando aplique.
            </p>
          </div>
        ) : (
          orderRows.map((row, idx) => {
            const { notif, cone, slot } = row;
            const meta = CONE_META[notif.color] || CONE_META.blue;
            const latestRem = notif.coneId ? latestReminderByConeId.get(notif.coneId) : undefined;
            const isBaseUnread = unreadIds.has(notif.id);
            const hasUnreadRem = Boolean(latestRem && unreadIds.has(latestRem.id));
            const isUnread = isBaseUnread || hasUnreadRem;
            const isFirst = idx === 0;
            const hasST = Boolean(cone.serviceTablet);
            const hasTK = Boolean(cone.takumi);
            const hasWash = Boolean(cone.washOnly);
            const isDelayed = Boolean(cone.delayed);
            const isWorked = Boolean(cone.workedInShop);
            const isNoWash = Boolean(cone.noWash);
            const isReleasedToWash = Boolean(cone.releasedToWash);
            const isReleased = Boolean(cone.released);
            const isDone = isWorked || isReleasedToWash || isNoWash || isReleased;
            const isYellow = cone.color === 'yellow';
            const yellowCountdown =
              isYellow && isActiveYellowCone(cone)
                ? getYellowConeCountdown(cone, nowMs, BOARD_TIMEZONE)
                : null;
            const lastComment =
              Array.isArray(cone.statusComments) && cone.statusComments.length > 0
                ? cone.statusComments[cone.statusComments.length - 1]
                : null;

            return (
              <div
                key={notif.id}
                role="button"
                tabIndex={0}
                onClick={() => openOrderDetail({ fecha: row.fecha, slot, coneId: cone.id })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openOrderDetail({ fecha: row.fecha, slot, coneId: cone.id });
                  }
                }}
                className={`flex items-center gap-3 sm:gap-4 px-3.5 sm:px-4 py-3.5 transition-colors cursor-pointer hover:bg-neutral-50 ${
                  isDone ? 'opacity-60' : ''
                } ${
                  row.needsDailyYellowComment
                    ? 'bg-[#fff9db]/65'
                    : isUnread
                    ? 'bg-[#fdf3f5]'
                    : isDelayed
                    ? 'bg-amber-50/45'
                    : isReleasedToWash
                    ? 'bg-[#f0f9ff]/60'
                    : isWorked || isReleased
                    ? 'bg-[#159447]/5'
                    : isFirst
                    ? 'bg-neutral-50/60'
                    : 'bg-white'
                }`}
              >
                {/* Cone color indicator + code (with delay icon above number if delayed) */}
                <div
                  className="relative shrink-0 w-12 h-12 sm:w-14 sm:h-14 rounded-lg border-2 flex flex-col items-center justify-center leading-none"
                  style={{
                    backgroundColor: meta.bgHex,
                    borderColor: notif.color === 'white' ? '#52525B' : meta.borderHex,
                    color: meta.textHex,
                  }}
                >
                  {isDelayed && (
                    <span
                      title="Orden con retardo"
                      className="absolute -top-2 left-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-[#c3002f] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <Clock className="w-3 h-3 stroke-[2.5]" />
                    </span>
                  )}
                  {(hasST || hasTK) && (
                    <span className="absolute -top-1.5 -left-1.5 flex flex-col items-start gap-[1px] pointer-events-none z-10">
                      {hasST && (
                        <span
                          title="Lleva Service Tablet"
                          className="px-1 rounded bg-[#1a1a1a] text-white border border-white text-[8px] font-bold leading-[1.2] shadow-sm"
                        >
                          ST
                        </span>
                      )}
                      {hasTK && (
                        <span
                          title="Lleva Takumi"
                          className="px-1 rounded bg-[#6d28d9] text-white border border-white text-[8px] font-bold leading-[1.2] shadow-sm"
                        >
                          TK
                        </span>
                      )}
                    </span>
                  )}
                  {(hasWash || isReleasedToWash) && (
                    <span
                      title={
                        isReleasedToWash
                          ? 'Liberada en taller · Pasó a lavado'
                          : 'Solo lavado'
                      }
                      className={`absolute -bottom-1.5 -left-1.5 w-5 h-5 rounded-full ${
                        isReleasedToWash ? 'bg-[#0891b2]' : 'bg-[#0284c7]'
                      } text-white border border-white flex items-center justify-center shadow-sm`}
                    >
                      <CarWashIcon className="w-3.5 h-3.5" />
                    </span>
                  )}
                  {isNoWash ? (
                    <span
                      title="Trabajada en taller · No lleva lavado"
                      className="absolute -bottom-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#0f766e] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <NoWashIcon className="w-3 h-3" />
                    </span>
                  ) : isWorked ? (
                    <span
                      title="Trabajada en taller"
                      className="absolute -bottom-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <WorkshopIcon className="w-3 h-3" />
                    </span>
                  ) : isReleasedToWash && hasWash ? (
                    <span
                      title="Liberada en taller · Pasó a lavado"
                      className="absolute -bottom-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#0891b2] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <CarWashIcon className="w-3.5 h-3.5" />
                    </span>
                  ) : isReleased && !isReleasedToWash ? (
                    <span
                      title="Liberado"
                      className="absolute -bottom-1.5 -right-1.5 w-5 h-5 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <CheckCircle2 className="w-3 h-3" />
                    </span>
                  ) : null}
                  <span className="text-[10px] font-bold opacity-90">{notif.shortCode}</span>
                  <span className="text-lg sm:text-xl font-extrabold tabular-nums">
                    {notif.number}
                  </span>
                </div>

                {/* Main info */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-base sm:text-lg font-bold text-[#1a1a1a] tracking-tight">
                      Entrega a las {notif.slotLabel}
                    </span>
                    <span className="text-xs sm:text-sm font-medium text-[#6b6b6b]">
                      Cono {meta.label} #{notif.number}
                    </span>
                    {isYellow && (
                      <span className="text-[11px] font-bold text-[#8a6500] tabular-nums">
                        · Fijo 82 h
                        {yellowCountdown && !yellowCountdown.expired
                          ? ` · Quedan ${yellowCountdown.remainingLabel} (hasta ${yellowCountdown.expiresLabel})`
                          : ''}
                        {row.isMultiDayYellow ? ' (día anterior)' : ''}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs sm:text-sm text-[#6b6b6b]">
                    <span>
                      APS: <strong className="text-[#1a1a1a]">{notif.editorName}</strong>
                    </span>
                    {row.fecha !== fecha && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Origen: {formatNotifDate(row.fecha)}</span>
                      </>
                    )}
                  </div>

                  {/* Extra indicators: ST, TK, Solo lavado, Retardo, Pasó a lavado, No lleva lavado, Trabajada en taller, Liberada, Estatus diario AM */}
                  {(hasST ||
                    hasTK ||
                    hasWash ||
                    isDelayed ||
                    isWorked ||
                    isNoWash ||
                    isReleasedToWash ||
                    isReleased ||
                    row.needsDailyYellowComment) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold">
                      {row.needsDailyYellowComment && (
                        <span className="inline-flex items-center gap-1 text-[#8a6500]">
                          <MessageSquarePlus className="w-3.5 h-3.5 shrink-0" />
                          Comentario diario (2:00 p. m.) pendiente
                        </span>
                      )}
                      {hasST && (
                        <span className="inline-flex items-center gap-1 text-[#1a1a1a]">
                          <Tablet className="w-3.5 h-3.5 text-[#c3002f] shrink-0" />
                          Lleva Service Tablet
                        </span>
                      )}
                      {hasTK && (
                        <span className="inline-flex items-center gap-1 text-[#4c1d95]">
                          <TakumiIcon className="w-4 h-3.5 text-[#6d28d9] shrink-0" />
                          Lleva Takumi
                        </span>
                      )}
                      {hasWash && (
                        <span className="inline-flex items-center gap-1 text-[#0369a1]">
                          <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                          Solo lavado
                        </span>
                      )}
                      {isDelayed && (
                        <span className="inline-flex items-center gap-1 text-[#c3002f]">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          Con retardo
                        </span>
                      )}
                      {isReleasedToWash && (
                        <span className="inline-flex items-center gap-1 text-[#0369a1]">
                          <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                          Liberada · Pasó a lavado
                        </span>
                      )}
                      {isReleased && !isReleasedToWash && !isNoWash && !isWorked && (
                        <span className="inline-flex items-center gap-1 text-[#159447]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Liberado
                        </span>
                      )}
                      {isNoWash ? (
                        <span className="inline-flex items-center gap-1 text-[#0f766e]">
                          <NoWashIcon className="w-3.5 h-3.5 shrink-0" />
                          Trabajada · No lleva lavado
                        </span>
                      ) : (
                        isWorked && (
                          <span className="inline-flex items-center gap-1 text-[#159447]">
                            <MechanicCheckIcon className="w-5 h-4 shrink-0" />
                            Trabajada en taller
                          </span>
                        )
                      )}
                    </div>
                  )}

                  {cone.description && (
                    <div className="mt-1 text-xs text-[#1a1a1a] bg-[#fdf8ec] border border-[#e6d3a3] rounded px-2 py-1 break-words">
                      <span className="font-semibold text-[#7a5b00]">Descripción:</span>{' '}
                      {cone.description}
                    </div>
                  )}

                  {lastComment && (
                    <div className="mt-1 text-xs text-[#1a1a1a] bg-neutral-100/90 border border-neutral-200 rounded px-2 py-1 truncate">
                      <span className="font-semibold text-[#6b6b6b]">
                        Estatus ({formatNotifDate(lastComment.fecha)}):
                      </span>{' '}
                      {lastComment.text}
                    </div>
                  )}

                  {latestRem && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs font-semibold text-[#c3002f]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 shrink-0" />
                        {latestRem.kind === 'worked_check'
                          ? '¿Ya se trabajó la unidad?'
                          : 'Próxima a entregar'}
                      </span>
                      <span className="tabular-nums font-medium text-[#1a1a1a]">
                        {latestRem.kind === 'worked_check'
                          ? 'Pendiente de liberar'
                          : 'Próxima entrega'}{' '}
                        ({formatShortTime(latestRem.createdAt)})
                      </span>
                    </div>
                  )}
                </div>

                {/* Timestamp & quick hint */}
                <div className="text-right shrink-0 flex flex-col items-end gap-1">
                  <div className="text-xs sm:text-sm font-semibold tabular-nums text-[#1a1a1a]">
                    {formatNotifTime(notif.createdAt)}
                  </div>
                  {!readOnly && isWorked ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingUndo({ type: 'worked', fecha: row.fecha, slot, coneId: cone.id });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-bold text-[#1a1a1a] cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Deshacer
                    </button>
                  ) : !readOnly && isReleasedToWash && !isYellow ? (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setPendingUndo({ type: 'wash', fecha: row.fecha, slot, coneId: cone.id });
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-neutral-300 bg-white hover:bg-neutral-100 text-[10px] font-bold text-[#1a1a1a] cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Deshacer
                    </button>
                  ) : (
                    <div className="text-[11px] font-medium mt-0.5 text-[#c3002f]">
                      {!readOnly && row.needsDailyYellowComment
                        ? 'Comentar'
                        : hasUnreadRem
                        ? 'Próxima'
                        : isBaseUnread
                        ? 'Nueva'
                        : 'Ver detalles'}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}

        {/* Future scheduled deliveries ("Próximas entregas") separated below active cones until 8:00 a. m. */}
        {futureOrderRows.length > 0 && (
          <div className="border-t-2 border-neutral-200 bg-neutral-50/50">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-neutral-200 bg-neutral-100/80 text-xs font-bold text-[#4a4a4a]">
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-[#c3002f] shrink-0" />
                Próximas entregas <span className="tabular-nums text-[#1a1a1a]">({futureOrderRows.length})</span>
              </span>
              <span className="text-[11px] font-medium text-[#6b6b6b] hidden sm:inline">
                Se activan a las 8:00 a. m. del día programado
              </span>
            </div>
            <div className="divide-y divide-neutral-200">
              {futureOrderRows.map((row) => {
                const { notif, cone, slot } = row;
                const meta = CONE_META[notif.color] || CONE_META.blue;
                return (
                  <div
                    key={`future-${notif.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => openOrderDetail({ fecha: row.fecha, slot, coneId: cone.id })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        openOrderDetail({ fecha: row.fecha, slot, coneId: cone.id });
                      }
                    }}
                    className="flex items-center gap-3 sm:gap-4 px-3.5 sm:px-4 py-3 bg-white/80 hover:bg-neutral-50 transition-colors cursor-pointer"
                  >
                    <div
                      className="relative shrink-0 w-11 h-11 sm:w-12 sm:h-12 rounded-lg border-2 flex flex-col items-center justify-center leading-none opacity-90"
                      style={{
                        backgroundColor: meta.bgHex,
                        borderColor: notif.color === 'white' ? '#52525B' : meta.borderHex,
                        color: meta.textHex,
                      }}
                    >
                      <span className="text-[9px] font-bold opacity-90">{notif.shortCode}</span>
                      <span className="text-base sm:text-lg font-extrabold tabular-nums">
                        {notif.number}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm sm:text-base font-bold text-[#1a1a1a] tracking-tight">
                          {formatNotifDate(row.fecha)} · {notif.slotLabel}
                        </span>
                        <span className="text-xs font-medium text-[#6b6b6b]">
                          Cono {meta.label} #{notif.number}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6b6b6b]">
                        <span>
                          APS: <strong className="text-[#1a1a1a]">{notif.editorName}</strong>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>Se activa a las 8:00 a. m. del {formatNotifDate(row.fecha)}</span>
                      </div>
                      {(cone.serviceTablet || cone.takumi || cone.washOnly) && (
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] font-bold">
                          {cone.serviceTablet && (
                            <span className="inline-flex items-center gap-1 text-[#1a1a1a]">
                              <Tablet className="w-3 h-3 text-[#c3002f]" />
                              Service Tablet
                            </span>
                          )}
                          {cone.takumi && (
                            <span className="inline-flex items-center gap-1 text-[#4c1d95]">
                              <TakumiIcon className="w-3.5 h-3 text-[#6d28d9]" />
                              Takumi
                            </span>
                          )}
                          {cone.washOnly && (
                            <span className="inline-flex items-center gap-1 text-[#0369a1]">
                              <CarWashIcon className="w-3.5 h-3.5 text-[#0284c7]" />
                              Solo lavado
                            </span>
                          )}
                        </div>
                      )}
                      {cone.description && (
                        <div className="mt-1 text-xs text-[#1a1a1a] bg-[#fdf8ec] border border-[#e6d3a3] rounded px-2 py-1 break-words">
                          <span className="font-semibold text-[#7a5b00]">Descripción:</span>{' '}
                          {cone.description}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0 text-[11px] font-semibold text-[#6b6b6b]">
                      Ver detalles
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Order detail modal with exclusive "TRABAJADA EN TALLER" and yellow AM comment/release rules */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedOrderRef(null);
          }}
        >
          {(() => {
            const { notif, cone, slot, fecha: rowFecha } = selectedOrder;
            const meta = CONE_META[cone.color] || CONE_META.blue;
            const cutoff = getDelayCutoffInfo(rowFecha, slot, nowMs, BOARD_TIMEZONE);
            const isYellow = cone.color === 'yellow';
            const isClosed = Boolean(cone.workedInShop || cone.released);
            const yellowCountdown = isYellow
              ? getYellowConeCountdown(cone, nowMs, BOARD_TIMEZONE)
              : null;
            const trimmedComment = yellowComment.trim();
            const comments = Array.isArray(cone.statusComments) ? cone.statusComments : [];
            return (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Detalles de la orden"
                className="w-full sm:max-w-md max-h-[90dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
              >
                <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
                  <span className="w-10 h-1 rounded-full bg-neutral-300" />
                </div>
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className="relative w-10 h-10 rounded-lg border-2 flex flex-col items-center justify-center leading-none shrink-0"
                      style={{
                        backgroundColor: meta.bgHex,
                        borderColor: cone.color === 'white' ? '#52525B' : meta.borderHex,
                        color: meta.textHex,
                      }}
                    >
                      {cone.delayed && (
                        <span className="absolute -top-1.5 left-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-[#c3002f] text-white border border-white flex items-center justify-center">
                          <Clock className="w-2.5 h-2.5 stroke-[2.5]" />
                        </span>
                      )}
                      {(cone.washOnly || cone.releasedToWash) && (
                        <span
                          title={cone.releasedToWash ? 'Liberada · Pasó a lavado' : 'Solo lavado'}
                          className={`absolute -bottom-1.5 -left-1.5 w-4 h-4 rounded-full ${
                            cone.releasedToWash ? 'bg-[#0891b2]' : 'bg-[#0284c7]'
                          } text-white border border-white flex items-center justify-center`}
                        >
                          <CarWashIcon className="w-3 h-3" />
                        </span>
                      )}
                      {cone.noWash ? (
                        <span
                          title="Trabajada en taller · No lleva lavado"
                          className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#0f766e] text-white border border-white flex items-center justify-center"
                        >
                          <NoWashIcon className="w-2.5 h-2.5" />
                        </span>
                      ) : cone.workedInShop ? (
                        <span
                          title="Trabajada en taller"
                          className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center"
                        >
                          <WorkshopIcon className="w-2.5 h-2.5" />
                        </span>
                      ) : cone.released && !cone.releasedToWash ? (
                        <span
                          title="Liberado"
                          className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center"
                        >
                          <CheckCircle2 className="w-2.5 h-2.5" />
                        </span>
                      ) : null}
                      <span className="text-[9px] font-bold">{meta.shortCode}</span>
                      <span className="text-sm font-extrabold tabular-nums">{cone.number}</span>
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm sm:text-base font-bold text-[#1a1a1a] truncate">
                        Cono {meta.label} #{cone.number}
                        {isYellow ? ' · Fijo 82 h' : ''}
                      </h3>
                      <p className="text-xs text-[#6b6b6b]">
                        Entrega: {notif.slotLabel} · {formatNotifDate(rowFecha)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedOrderRef(null)}
                    aria-label="Cerrar detalles"
                    className="p-1.5 rounded-lg text-[#6b6b6b] hover:bg-neutral-100 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto">
                  <dl className="grid grid-cols-2 gap-3 text-xs sm:text-sm">
                    <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
                      <dt className="text-[11px] font-semibold text-[#6b6b6b]">APS</dt>
                      <dd className="font-bold text-[#1a1a1a] mt-0.5">{notif.editorName}</dd>
                    </div>
                    <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
                      <dt className="text-[11px] font-semibold text-[#6b6b6b]">Hora programada</dt>
                      <dd className="font-bold text-[#1a1a1a] mt-0.5 tabular-nums">{notif.slotLabel}</dd>
                    </div>
                    <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
                      <dt className="text-[11px] font-semibold text-[#6b6b6b]">Color / Orden</dt>
                      <dd className="font-bold text-[#1a1a1a] mt-0.5">
                        {meta.label} · {meta.shortCode}
                        {cone.number}
                      </dd>
                    </div>
                    <div className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
                      <dt className="text-[11px] font-semibold text-[#6b6b6b]">Límite retardo</dt>
                      <dd className="font-bold text-[#1a1a1a] mt-0.5 tabular-nums">
                        {cutoff.cutoffLabel}
                      </dd>
                    </div>
                    {isYellow && yellowCountdown && (
                      <div className="col-span-2 p-2.5 rounded-lg bg-[#fff9db] border border-[#CFA500]/50">
                        <dt className="text-[11px] font-bold text-[#6e5000]">
                          Estancia fija AM (82 h) · {yellowCountdown.stayRangeLabel}
                        </dt>
                        <dd className="font-bold text-[#5a4200] mt-0.5 tabular-nums">
                          {isClosed
                            ? 'Liberado antes del vencimiento'
                            : yellowCountdown.expired
                            ? '82 h cumplidas'
                            : `Quedan ${yellowCountdown.remainingLabel} · Hasta ${yellowCountdown.expiresLabel}`}
                        </dd>
                      </div>
                    )}
                  </dl>

                  {(() => {
                    const msgCount = countConeChatMessages(cone, rowFecha, notifications);
                    return (
                      <button
                        type="button"
                        onClick={() => setChatOrderRef({ fecha: rowFecha, slot, cone })}
                        className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg border border-[#4f46e5]/35 bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#3730a3] text-xs font-bold transition-colors cursor-pointer"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        <span>Ver chat / Historial de mensajes</span>
                        {msgCount > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-[#4f46e5] text-white text-[10px] font-bold tabular-nums leading-none">
                            {msgCount}
                          </span>
                        )}
                      </button>
                    );
                  })()}

                  {cone.description && (
                    <div className="px-3 py-2 rounded-lg bg-[#fdf8ec] border border-[#e6d3a3] text-xs sm:text-sm text-[#1a1a1a] break-words">
                      <div className="text-[11px] font-bold text-[#7a5b00] mb-0.5">
                        Descripción del APS
                      </div>
                      <p>{cone.description}</p>
                    </div>
                  )}

                  {cone.serviceTablet && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-neutral-100 border border-neutral-300 text-xs sm:text-sm font-bold text-[#1a1a1a]">
                      <Tablet className="w-4 h-4 text-[#c3002f] shrink-0" />
                      Lleva Service Tablet
                    </div>
                  )}

                  {cone.takumi && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#f5f3ff] border border-[#6d28d9]/35 text-xs sm:text-sm font-bold text-[#4c1d95]">
                      <TakumiIcon className="w-5 h-4 text-[#6d28d9] shrink-0" />
                      Lleva Takumi
                    </div>
                  )}

                  {cone.washOnly && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#f0f9ff] border border-[#0284c7]/35 text-xs sm:text-sm font-bold text-[#0c4a6e]">
                      <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                      Este vehículo solo es lavado
                    </div>
                  )}

                  {cone.delayed && (
                    <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#fdf3f5] border border-[#c3002f]/30 text-xs sm:text-sm font-semibold text-[#c3002f]">
                      <Clock className="w-4 h-4 shrink-0" />
                      Orden marcada con retardo
                      {cone.delayedAt ? ` (${formatShortTime(cone.delayedAt)})` : ''}
                    </div>
                  )}

                  {/* Status comments available for ALL cone colors (with editable name exclusively for AM yellow) */}
                  <div
                    className={`p-3 rounded-lg border space-y-2.5 ${
                      isYellow
                        ? 'bg-[#fff9db]/70 border-[#CFA500]/50'
                        : 'bg-neutral-50 border-neutral-200'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between gap-2 text-xs font-bold ${
                        isYellow ? 'text-[#8a6500]' : 'text-[#1a1a1a]'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <MessageSquarePlus className="w-4 h-4 shrink-0" />
                        {isYellow
                          ? `AM${cone.number}`
                          : `Comentarios para el APS (${meta.shortCode}${cone.number})`}
                      </span>
                      {isYellow && selectedOrder.needsDailyYellowComment && (
                        <span className="text-[11px] text-[#c3002f]">Pendiente hoy</span>
                      )}
                    </div>

                    {comments.length > 0 && (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                        {comments.map((cmt) => {
                          const isApsReply = cmt.author !== 'Sabrina';
                          return (
                            <div
                              key={cmt.id}
                              className={`px-2.5 py-1.5 rounded border text-xs ${
                                isApsReply
                                  ? 'bg-[#eef2ff] border-[#c7d2fe]'
                                  : isYellow
                                  ? 'bg-white border-[#CFA500]/30'
                                  : 'bg-white border-neutral-200'
                              }`}
                            >
                              <div
                                className={`text-[10px] font-semibold tabular-nums flex flex-wrap items-center gap-x-1 ${
                                  isApsReply ? 'text-[#3730a3]' : 'text-[#6b6b6b]'
                                }`}
                              >
                                {isApsReply && (
                                  <span className="inline-flex items-center gap-0.5 font-bold">
                                    <Reply className="w-2.5 h-2.5 shrink-0" />
                                    Respuesta de {cmt.author}
                                  </span>
                                )}
                                {!isApsReply && <span>{cmt.author}</span>}
                                <span aria-hidden="true">·</span>
                                <span>
                                  {formatNotifDate(cmt.fecha)} · {formatShortTime(cmt.createdAt)}
                                </span>
                              </div>
                              <p className="text-[#1a1a1a] mt-0.5 break-words">{cmt.text}</p>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {!readOnly && (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex flex-wrap gap-1.5">
                          {['Enterado.', 'Lista en 15 min aprox.', 'Lista en 30 min aprox.', 'Lista para entrega.'].map(
                            (preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => {
                                  setYellowError(null);
                                  onAddConeStatusComment(rowFecha, slot, cone.id, preset);
                                }}
                                className="px-2 py-1 text-[11px] font-semibold text-[#1a1a1a] bg-white hover:bg-[#1a1a1a] hover:text-white border border-neutral-300 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                              >
                                {preset}
                              </button>
                            )
                          )}
                        </div>
                        <label className="block text-[11px] font-semibold text-[#1a1a1a]">
                          {isClosed ? 'Enviar nota adicional' : 'Comentario / estatus'}
                          <textarea
                            rows={2}
                            maxLength={400}
                            enterKeyHint="send"
                            autoFocus={isYellow && selectedOrder.needsDailyYellowComment}
                            value={yellowComment}
                            onChange={(e) => {
                              setYellowComment(e.target.value);
                              if (yellowError) setYellowError(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                if (!trimmedComment) {
                                  setYellowError('Escribe un comentario o estatus para la orden.');
                                  return;
                                }
                                setYellowError(null);
                                onAddConeStatusComment(rowFecha, slot, cone.id, trimmedComment);
                                setYellowComment('');
                              }
                            }}
                            placeholder="Ej. Falta refacción, se pasa a lavado, ya quedó lista o cualquier indicación..."
                            className={`mt-1 w-full px-3 py-2 text-xs sm:text-sm bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f] resize-none ${
                              isYellow ? 'border-[#CFA500]/60' : 'border-neutral-300'
                            }`}
                          />
                        </label>
                        {yellowError && (
                          <p className="text-xs font-semibold text-[#c3002f]">{yellowError}</p>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (!trimmedComment) {
                              setYellowError('Escribe un comentario o estatus para la orden.');
                              return;
                            }
                            setYellowError(null);
                            onAddConeStatusComment(rowFecha, slot, cone.id, trimmedComment);
                            setYellowComment('');
                          }}
                          className="w-full py-2 px-3 rounded-lg bg-[#1a1a1a] hover:bg-neutral-800 text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          Enviar comentario al APS
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Inline wash decision prompt for AM (yellow) and Red (roja) cones */}
                  {!readOnly && washPromptAction && (
                    <div className="p-3.5 rounded-lg border-2 border-[#0284c7]/45 bg-[#f0f9ff] space-y-2.5">
                      <p className="text-xs sm:text-sm font-bold text-[#0c4a6e]">
                        ¿Esta unidad pasa a lavado?
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const actionKind = washPromptAction;
                            setWashPromptAction(null);
                            if (actionKind === 'red_release') {
                              onMarkReleasedToWash(rowFecha, slot, cone.id, trimmedComment || undefined);
                              setYellowComment('');
                              return;
                            }
                            if (!trimmedComment) {
                              setYellowError(
                                'Debes escribir una descripción obligatoria para liberar el cono amarillo (AM).'
                              );
                              return;
                            }
                            const sendWa = actionKind === 'release_wa';
                            onReleaseYellowCone(rowFecha, slot, cone.id, trimmedComment, 'to_wash');
                            setYellowComment('');
                            if (sendWa) {
                              const contact = findWhatsappContactForCone(cone, whatsappDirectory);
                              const apsName =
                                contact?.name ||
                                cone.ownerLabel ||
                                getEditorDisplayName(cone.ownerId);
                              const validPhone = contact ? normalizeMxPhone(contact.phone) : null;
                              if (!validPhone) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. No se abrió WhatsApp porque ${apsName} no tiene un número válido registrado en el directorio general.`,
                                });
                                return;
                              }
                              const message = buildWhatsAppReleaseMessage(
                                apsName,
                                cone.number,
                                `Unidad liberada en taller, se pasa a lavado. ${trimmedComment}`
                              );
                              const url = buildWhatsAppReleaseUrl(validPhone, message);
                              if (!url) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. El número de ${apsName} no es válido.`,
                                });
                                return;
                              }
                              setWaState({ url, apsName, phone: validPhone, warning: null });
                              const a = document.createElement('a');
                              a.href = url;
                              a.target = '_blank';
                              a.rel = 'noopener noreferrer';
                              document.body.appendChild(a);
                              a.click();
                              a.remove();
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold cursor-pointer"
                        >
                          <CarWashIcon className="w-4 h-4 shrink-0" />
                          Sí, pasó a lavado
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const actionKind = washPromptAction;
                            setWashPromptAction(null);
                            if (actionKind === 'red_release') {
                              onMarkWorkedInShop(rowFecha, slot, cone.id, trimmedComment || undefined, true);
                              setYellowComment('');
                              return;
                            }
                            if (!trimmedComment) {
                              setYellowError(
                                'Debes escribir una descripción obligatoria para liberar el cono amarillo (AM).'
                              );
                              return;
                            }
                            const sendWa = actionKind === 'release_wa';
                            onReleaseYellowCone(rowFecha, slot, cone.id, trimmedComment, 'no_wash');
                            setYellowComment('');
                            if (sendWa) {
                              const contact = findWhatsappContactForCone(cone, whatsappDirectory);
                              const apsName =
                                contact?.name ||
                                cone.ownerLabel ||
                                getEditorDisplayName(cone.ownerId);
                              const validPhone = contact ? normalizeMxPhone(contact.phone) : null;
                              if (!validPhone) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. No se abrió WhatsApp porque ${apsName} no tiene un número válido registrado en el directorio general.`,
                                });
                                return;
                              }
                              const message = buildWhatsAppReleaseMessage(
                                apsName,
                                cone.number,
                                `Unidad trabajada en taller, no lleva lavado. ${trimmedComment}`
                              );
                              const url = buildWhatsAppReleaseUrl(validPhone, message);
                              if (!url) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. El número de ${apsName} no es válido.`,
                                });
                                return;
                              }
                              setWaState({ url, apsName, phone: validPhone, warning: null });
                              const a = document.createElement('a');
                              a.href = url;
                              a.target = '_blank';
                              a.rel = 'noopener noreferrer';
                              document.body.appendChild(a);
                              a.click();
                              a.remove();
                            }
                          }}
                          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-[#159447] hover:bg-[#107638] text-white text-xs font-bold cursor-pointer"
                        >
                          <NoWashIcon className="w-4 h-4 shrink-0" />
                          No lleva lavado
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setWashPromptAction(null)}
                        className="w-full py-1 text-[11px] font-semibold text-[#6b6b6b] hover:text-[#1a1a1a] cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}

                  {readOnly ? (
                    <div className="pt-2 border-t border-neutral-200">
                      <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-neutral-100 border border-neutral-200 text-xs font-medium text-[#4a4a4a]">
                        <Lock className="w-3.5 h-3.5 shrink-0" />
                        Vista de Gerente (solo lectura): consulta de estatus y seguimiento sin permisos de modificación.
                      </div>
                    </div>
                  ) : (
                  <div className="pt-2 border-t border-neutral-200 space-y-2.5">
                    {isYellow ? (
                      isClosed ? (
                        <div className="space-y-2">
                          <div
                            className={`w-full px-4 py-3 rounded-lg border text-sm font-bold space-y-1 ${
                              cone.releasedToWash
                                ? 'bg-[#f0f9ff] border-[#0284c7]/35 text-[#0c4a6e]'
                                : 'bg-[#159447]/10 border-[#159447]/30 text-[#107638]'
                            }`}
                          >
                            <div className="inline-flex items-center gap-2">
                              {cone.releasedToWash ? (
                                <CarWashIcon className="w-4 h-4 shrink-0 text-[#0284c7]" />
                              ) : cone.noWash ? (
                                <NoWashIcon className="w-4 h-4 shrink-0 text-[#0f766e]" />
                              ) : cone.workedInShop ? (
                                <WorkshopIcon className="w-4 h-4 shrink-0" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4 shrink-0" />
                              )}
                              {cone.releasedToWash
                                ? `Unidad liberada en taller · Se pasa a lavado${cone.releasedToWashAt ? ` · ${formatShortTime(cone.releasedToWashAt)}` : ''}`
                                : cone.noWash
                                ? `Trabajada en taller · No lleva lavado${(cone.noWashAt || cone.workedInShopAt) ? ` · ${formatShortTime((cone.noWashAt || cone.workedInShopAt) as number)}` : ''}`
                                : cone.workedInShop
                                ? `Trabajada en taller${cone.workedInShopAt ? ` · ${formatShortTime(cone.workedInShopAt)}` : ''}`
                                : `Cono AM liberado${cone.releasedAt ? ` · ${formatShortTime(cone.releasedAt)}` : ''}`}
                            </div>
                            {cone.releaseComment && (
                              <p className="text-xs font-medium text-[#1a1a1a]">
                                Descripción: {cone.releaseComment}
                              </p>
                            )}
                          </div>

                          {waState?.warning && (
                            <div className="px-3 py-2 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs font-semibold text-[#c3002f]">
                              {waState.warning}
                            </div>
                          )}

                          {waState?.url && (
                            <a
                              href={waState.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#25D366] hover:bg-[#1fb858] text-white text-sm font-bold transition-colors"
                            >
                              <MessageCircle className="w-4 h-4 shrink-0" />
                              Abrir WhatsApp ({waState.apsName} · {waState.phone})
                            </a>
                          )}

                          {cone.workedInShop && (
                            <button
                              type="button"
                              onClick={() =>
                                setPendingUndo({ type: 'worked', fecha: rowFecha, slot, coneId: cone.id })
                              }
                              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-[#1a1a1a] text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                            >
                              <RotateCcw className="w-4 h-4 shrink-0" />
                              Deshacer trabajado en taller
                            </button>
                          )}
                        </div>
                      ) : cone.washOnly ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Debes escribir una descripción obligatoria para liberar el cono amarillo (AM).'
                                );
                                return;
                              }
                              setYellowError(null);
                              onReleaseYellowCone(rowFecha, slot, cone.id, trimmedComment, 'to_wash');
                              setYellowComment('');
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-bold transition-colors cursor-pointer"
                          >
                            <CarWashIcon className="w-4 h-4 shrink-0" />
                            LIBERADA EN TALLER · PASÓ A LAVADO
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Debes escribir una descripción obligatoria antes de liberar y enviar por WhatsApp.'
                                );
                                return;
                              }
                              setYellowError(null);
                              onReleaseYellowCone(rowFecha, slot, cone.id, trimmedComment, 'to_wash');
                              setYellowComment('');
                              const contact = findWhatsappContactForCone(cone, whatsappDirectory);
                              const apsName =
                                contact?.name ||
                                cone.ownerLabel ||
                                getEditorDisplayName(cone.ownerId);
                              const validPhone = contact ? normalizeMxPhone(contact.phone) : null;
                              if (!validPhone) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. No se abrió WhatsApp porque ${apsName} no tiene un número válido registrado en el directorio general.`,
                                });
                                return;
                              }
                              const message = buildWhatsAppReleaseMessage(
                                apsName,
                                cone.number,
                                `Unidad liberada en taller, se pasa a lavado. ${trimmedComment}`
                              );
                              const url = buildWhatsAppReleaseUrl(validPhone, message);
                              if (!url) {
                                setWaState({
                                  url: null,
                                  apsName,
                                  phone: null,
                                  warning: `Orden liberada correctamente. El número de ${apsName} no es válido.`,
                                });
                                return;
                              }
                              setWaState({ url, apsName, phone: validPhone, warning: null });
                              const a = document.createElement('a');
                              a.href = url;
                              a.target = '_blank';
                              a.rel = 'noopener noreferrer';
                              document.body.appendChild(a);
                              a.click();
                              a.remove();
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#25D366] hover:bg-[#1fb858] text-white text-sm font-bold transition-colors cursor-pointer"
                          >
                            <MessageCircle className="w-4 h-4 shrink-0" />
                            Liberar a lavado y notificar por WhatsApp
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Debes escribir una descripción obligatoria para liberar el cono amarillo (AM).'
                                );
                                return;
                              }
                              setYellowError(null);
                              setWashPromptAction('release');
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#CFA500] hover:bg-[#b59000] text-[#1a1a1a] text-sm font-bold transition-colors cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            Liberar
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Debes escribir una descripción obligatoria antes de liberar y enviar por WhatsApp.'
                                );
                                return;
                              }
                              setYellowError(null);
                              setWashPromptAction('release_wa');
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#25D366] hover:bg-[#1fb858] text-white text-sm font-bold transition-colors cursor-pointer"
                          >
                            <MessageCircle className="w-4 h-4 shrink-0" />
                            Liberar y notificar por WhatsApp
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Debes escribir una descripción obligatoria para liberar el cono amarillo (AM).'
                                );
                                return;
                              }
                              setYellowError(null);
                              onReleaseYellowCone(rowFecha, slot, cone.id, trimmedComment, 'to_wash');
                              setYellowComment('');
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-bold transition-colors cursor-pointer"
                          >
                            <CarWashIcon className="w-4 h-4 shrink-0" />
                            TRABAJADA EN TALLER · LIBERADA PARA LAVADO
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (!trimmedComment) {
                                setYellowError(
                                  'Para el cono amarillo (AM) debes escribir un comentario antes de marcarlo como trabajada en taller.'
                                );
                                return;
                              }
                              setYellowError(null);
                              onMarkWorkedInShop(rowFecha, slot, cone.id, trimmedComment, true);
                              setYellowComment('');
                            }}
                            className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#159447] hover:bg-[#107638] text-white text-sm font-bold transition-colors cursor-pointer"
                          >
                            <NoWashIcon className="w-4 h-4 shrink-0" />
                            TRABAJADA EN TALLER · NO LLEVA LAVADO
                          </button>
                        </>
                      )
                    ) : cone.releasedToWash ? (
                      <div className="space-y-2">
                        <div className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#f0f9ff] border border-[#0284c7]/35 text-sm font-bold text-[#0c4a6e]">
                          <CarWashIcon className="w-4 h-4 shrink-0 text-[#0284c7]" />
                          Unidad liberada en taller · Se pasa a lavado
                          {cone.releasedToWashAt ? ` · ${formatShortTime(cone.releasedToWashAt)}` : ''}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingUndo({ type: 'wash', fecha: rowFecha, slot, coneId: cone.id })
                          }
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-[#1a1a1a] text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4 shrink-0" />
                          Deshacer liberada a lavado
                        </button>
                      </div>
                    ) : cone.workedInShop ? (
                      <div className="space-y-2">
                        <div className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#159447]/10 border border-[#159447]/30 text-sm font-bold text-[#107638]">
                          {cone.noWash ? (
                            <NoWashIcon className="w-4 h-4 shrink-0 text-[#0f766e]" />
                          ) : (
                            <WorkshopIcon className="w-4 h-4 shrink-0" />
                          )}
                          {cone.noWash
                            ? 'Trabajada en taller · No lleva lavado'
                            : 'Ya fue trabajada en taller'}
                          {cone.workedInShopAt ? ` · ${formatShortTime(cone.workedInShopAt)}` : ''}
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setPendingUndo({ type: 'worked', fecha: rowFecha, slot, coneId: cone.id })
                          }
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-neutral-300 bg-white hover:bg-neutral-100 text-[#1a1a1a] text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
                        >
                          <RotateCcw className="w-4 h-4 shrink-0" />
                          Deshacer trabajado en taller
                        </button>
                      </div>
                    ) : cone.washOnly ? (
                      <button
                        type="button"
                        onClick={() => {
                          onMarkReleasedToWash(rowFecha, slot, cone.id, trimmedComment || undefined);
                          setYellowComment('');
                        }}
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-bold transition-colors cursor-pointer"
                      >
                        <CarWashIcon className="w-4 h-4 shrink-0" />
                        LIBERADA EN TALLER · PASÓ A LAVADO
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            onMarkReleasedToWash(rowFecha, slot, cone.id, trimmedComment || undefined);
                            setYellowComment('');
                          }}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#0284c7] hover:bg-[#0369a1] text-white text-sm font-bold transition-colors cursor-pointer"
                        >
                          <CarWashIcon className="w-4 h-4 shrink-0" />
                          TRABAJADA EN TALLER · LIBERADA PARA LAVADO
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onMarkWorkedInShop(rowFecha, slot, cone.id, trimmedComment || undefined, true);
                            setYellowComment('');
                          }}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-lg bg-[#159447] hover:bg-[#107638] text-white text-sm font-bold transition-colors cursor-pointer"
                        >
                          <NoWashIcon className="w-4 h-4 shrink-0" />
                          TRABAJADA EN TALLER · NO LLEVA LAVADO
                        </button>
                      </>
                    )}

                    {!isYellow && !cone.delayed && (
                      <button
                        type="button"
                        disabled={!cutoff.allowed}
                        onClick={() => {
                          if (!cutoff.allowed) return;
                          onDelayCone(rowFecha, slot, cone.id, true);
                        }}
                        className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-xs sm:text-sm font-semibold border transition-colors ${
                          cutoff.allowed
                            ? 'border-[#c3002f] text-[#c3002f] bg-white hover:bg-[#fdf3f5] cursor-pointer'
                            : 'border-neutral-200 text-neutral-400 bg-neutral-50 cursor-not-allowed'
                        }`}
                      >
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        {cutoff.allowed
                          ? `Registrar retardo (límite ${cutoff.cutoffLabel})`
                          : `Fuera de horario para retardo (límite ${cutoff.cutoffLabel})`}
                      </button>
                    )}
                  </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Exclusive RETARDOS modal for Sabrina */}
      {!readOnly && delayModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDelayModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Registrar retardos de entrega"
            className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
          >
            <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-[#c3002f]" />
                <h3 className="text-base font-bold text-[#1a1a1a]">Registrar retardos</h3>
              </div>
              <button
                type="button"
                onClick={() => setDelayModalOpen(false)}
                aria-label="Cerrar retardos"
                className="p-1.5 rounded-lg text-[#6b6b6b] hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 pb-2 border-b border-neutral-200 bg-neutral-50 text-xs text-[#6b6b6b] shrink-0 space-y-2.5">
              <p>
                Solo puedes registrar retardos con al menos{' '}
                <strong className="text-[#1a1a1a]">1 hora y 15 minutos</strong> de anticipación
                (ej. entrega 2:00 p. m. → límite 12:45 p. m.).
              </p>
              <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-neutral-200/70">
                <button
                  type="button"
                  onClick={() => {
                    setDelayMode('single');
                    setDelayError(null);
                  }}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    delayMode === 'single'
                      ? 'bg-white text-[#1a1a1a] shadow-sm'
                      : 'text-[#6b6b6b] hover:text-[#1a1a1a]'
                  }`}
                >
                  Una sola orden
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDelayMode('bulk');
                    setDelayError(null);
                  }}
                  className={`py-1.5 px-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                    delayMode === 'bulk'
                      ? 'bg-white text-[#1a1a1a] shadow-sm'
                      : 'text-[#6b6b6b] hover:text-[#1a1a1a]'
                  }`}
                >
                  Todas las posteriores
                </button>
              </div>
            </div>

            <div className="p-5 overflow-y-auto flex-1 space-y-3">
              {delayError && (
                <div className="px-3 py-2 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs font-semibold text-[#c3002f]">
                  {delayError}
                </div>
              )}

              {delayMode === 'single' ? (
                orderRows.length === 0 ? (
                  <p className="text-sm text-[#6b6b6b] text-center py-6">
                    No hay órdenes registradas para hoy.
                  </p>
                ) : (
                  <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg overflow-hidden">
                    {orderRows.map((row) => {
                      const meta = CONE_META[row.cone.color] || CONE_META.blue;
                      const cutoff = getDelayCutoffInfo(row.fecha, row.slot, nowMs, BOARD_TIMEZONE);
                      const canMark = !row.cone.delayed && cutoff.allowed;
                      return (
                        <div
                          key={row.cone.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className="w-8 h-8 rounded-md border flex items-center justify-center text-[11px] font-extrabold tabular-nums shrink-0"
                              style={{
                                backgroundColor: meta.bgHex,
                                borderColor: row.cone.color === 'white' ? '#52525B' : meta.borderHex,
                                color: meta.textHex,
                              }}
                            >
                              {meta.shortCode}
                              {row.cone.number}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs sm:text-sm font-bold text-[#1a1a1a] truncate">
                                {row.notif.slotLabel} · {row.notif.editorName}
                              </div>
                              <div className="text-[11px] text-[#6b6b6b] tabular-nums">
                                Límite: {cutoff.cutoffLabel}
                                {row.cone.serviceTablet ? ' · Service Tablet' : ''}
                                {row.cone.takumi ? ' · Takumi' : ''}
                                {row.cone.washOnly ? ' · Solo lavado' : ''}
                              </div>
                            </div>
                          </div>

                          {row.cone.delayed ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold text-[#c3002f] bg-[#fdf3f5] rounded-md shrink-0">
                              <Clock className="w-3.5 h-3.5" />
                              Retrasada
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={!canMark}
                              onClick={() => handleApplySingleDelay(row)}
                              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors shrink-0 ${
                                canMark
                                  ? 'bg-[#c3002f] hover:bg-[#a60027] text-white cursor-pointer'
                                  : 'bg-neutral-100 text-neutral-400 cursor-not-allowed'
                              }`}
                            >
                              {canMark ? 'Retrasar' : 'Cerrado'}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : (
                <div className="space-y-4">
                  <label className="block text-xs font-semibold text-[#1a1a1a]">
                    Hora de referencia (se retrasan todas las órdenes desde esta hora en adelante)
                    <select
                      value={bulkFromSlot}
                      onChange={(e) => {
                        setBulkFromSlot(e.target.value);
                        setDelayError(null);
                      }}
                      className="mt-1.5 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                    >
                      {slots.map((s) => {
                        const cutoff = getDelayCutoffInfo(fecha, s, nowMs, BOARD_TIMEZONE);
                        return (
                          <option key={s} value={s}>
                            {formatSlotLabel(s)} (límite {cutoff.cutoffLabel}
                            {cutoff.allowed ? '' : ' · cerrado'})
                          </option>
                        );
                      })}
                    </select>
                  </label>

                  <div className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs space-y-1.5">
                    <div className="font-bold text-[#1a1a1a]">
                      Órdenes elegibles a retrasar:{' '}
                      <span className="tabular-nums text-[#c3002f]">
                        {bulkPreview.eligible.length}
                      </span>
                    </div>
                    {bulkPreview.eligible.length > 0 && (
                      <div className="text-[#6b6b6b]">
                        {bulkPreview.eligible
                          .map(
                            (r) =>
                              `${CONE_META[r.cone.color].shortCode}${r.cone.number} (${r.notif.slotLabel})`
                          )
                          .join(', ')}
                      </div>
                    )}
                    {bulkPreview.blocked.length > 0 && (
                      <div className="text-[#c3002f] font-medium">
                        Omitidas por límite de 1 h 15 min: {bulkPreview.blocked.length}
                      </div>
                    )}
                    <div className="text-[11px] text-[#6b6b6b]">
                      Las órdenes anteriores a las {formatSlotLabel(bulkFromSlot)} no se modificarán.
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={bulkPreview.eligible.length === 0}
                    onClick={handleApplyBulkDelay}
                    className={`w-full py-2.5 px-4 text-sm font-bold rounded-lg transition-colors ${
                      bulkPreview.eligible.length > 0
                        ? 'bg-[#c3002f] hover:bg-[#a60027] text-white cursor-pointer'
                        : 'bg-neutral-100 text-neutral-400 cursor-not-allowed'
                    }`}
                  >
                    Aplicar retardo a {bulkPreview.eligible.length}{' '}
                    {bulkPreview.eligible.length === 1 ? 'orden' : 'órdenes'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Custom special schedules modal for authorized Controlista */}
      {!readOnly && scheduleModalOpen && canManageSpecialSchedules && onSetCustomSchedule && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setScheduleModalOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Horarios especiales personalizados"
            className="w-full sm:max-w-md max-h-[88dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
          >
            <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 shrink-0">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-[#c3002f]" />
                <h3 className="text-base font-bold text-[#1a1a1a]">Horarios especiales</h3>
              </div>
              <button
                type="button"
                onClick={() => setScheduleModalOpen(false)}
                aria-label="Cerrar horarios especiales"
                className="p-1.5 rounded-lg text-[#6b6b6b] hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              <p className="text-xs text-[#6b6b6b] leading-relaxed">
                Elige la hora de apertura y cierre. Si ya hay conos cargados en esa fecha, se conservarán intactos y solo se actualizará el horario de recepción.
              </p>
              <div className="space-y-3 p-3.5 rounded-lg border border-neutral-200 bg-neutral-50">
                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Fecha
                  <input
                    type="date"
                    value={schedDate}
                    onChange={(e) => {
                      setSchedDate(e.target.value);
                      setSchedError(null);
                    }}
                    className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                  />
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-semibold text-[#1a1a1a]">
                    Apertura de Entregas
                    <input
                      type="time"
                      value={schedStart}
                      onChange={(e) => {
                        setSchedStart(e.target.value);
                        setSchedError(null);
                      }}
                      className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#1a1a1a]">
                    Última hora permitida
                    <input
                      type="time"
                      value={schedEnd}
                      onChange={(e) => {
                        setSchedEnd(e.target.value);
                        setSchedError(null);
                      }}
                      className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                    />
                  </label>
                </div>
                {schedError && <p className="text-xs font-semibold text-[#c3002f]">{schedError}</p>}
                <button
                  type="button"
                  onClick={() => {
                    if (!/^\d{4}-\d{2}-\d{2}$/.test(schedDate)) {
                      setSchedError('Selecciona una fecha válida.');
                      return;
                    }
                    if (!schedStart || !schedEnd || schedEnd < schedStart) {
                      setSchedError('La última hora debe ser igual o posterior a la apertura.');
                      return;
                    }
                    onSetCustomSchedule(schedDate, schedStart, schedEnd);
                    setSchedError(null);
                  }}
                  className="w-full py-2 px-4 text-xs font-bold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
                >
                  Guardar y activar horario
                </button>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-bold text-[#6b6b6b] uppercase tracking-wide">
                  Fechas especiales registradas
                </h4>
                {Object.keys(customSchedules || {}).length === 0 ? (
                  <p className="text-xs text-[#6b6b6b]">No hay fechas personalizadas guardadas.</p>
                ) : (
                  <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg overflow-hidden">
                    {Object.values(customSchedules || {})
                      .sort((a, b) => a.date.localeCompare(b.date))
                      .map((entry) => (
                        <div
                          key={entry.date}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 text-xs bg-white"
                        >
                          <div>
                            <div className="font-bold text-[#1a1a1a]">
                              {formatNotifDate(entry.date)}
                            </div>
                            <div className="text-[#6b6b6b] tabular-nums">
                              {formatSlotLabel(entry.startHour)} – {formatSlotLabel(entry.endHour)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setSchedDate(entry.date);
                                setSchedStart(entry.startHour);
                                setSchedEnd(entry.endHour);
                                setSchedError(null);
                              }}
                              title="Editar horario especial"
                              className="p-1.5 rounded text-[#1a1a1a] hover:bg-neutral-100 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            {onRemoveCustomSchedule && (
                              <button
                                type="button"
                                onClick={() => onRemoveCustomSchedule(entry.date)}
                                title="Cancelar horario especial"
                                className="p-1.5 rounded text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {chatOrderRef && (
        <ConeChatHistoryModal
          fecha={chatOrderRef.fecha}
          slot={chatOrderRef.slot}
          cone={chatOrderRef.cone}
          notifications={notifications}
          currentRole={readOnly ? 'gerente' : 'controlista'}
          onReply={readOnly ? undefined : onReply}
          onClose={() => setChatOrderRef(null)}
        />
      )}

      {!readOnly && pendingUndo && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setPendingUndo(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Confirmar deshacer acción"
            className="w-full max-w-sm bg-white rounded-xl border border-neutral-300 shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-[#fdf3f5] text-[#c3002f] flex items-center justify-center shrink-0">
                <RotateCcw className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm sm:text-base font-bold text-[#1a1a1a]">
                  ¿Estás seguro de que deseas deshacer esta acción?
                </h3>
                <p className="text-xs text-[#6b6b6b] mt-1">
                  La unidad volverá a estado pendiente.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingUndo(null)}
                className="px-3.5 py-2 text-xs font-semibold text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg cursor-pointer"
              >
                No, cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = pendingUndo;
                  setPendingUndo(null);
                  if (target.type === 'wash') {
                    onUnmarkReleasedToWash(target.fecha, target.slot, target.coneId);
                  } else {
                    onUnmarkWorkedInShop(target.fecha, target.slot, target.coneId);
                  }
                }}
                className="px-3.5 py-2 text-xs font-bold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
              >
                Sí, deshacer
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
});
