import { CalendarClock, Check, Clock, MessageCircle, Monitor, MonitorOff, Plus, Tablet, Trash2, X } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { useBackHandler } from '../hooks/useMobileBackNavigation';
import { hapticTap } from '../utils/haptics';
import {
  BOARD_TIMEZONE,
  CONE_META,
  CONE_ORDER,
  MAX_CONES_PER_SLOT,
  canDeleteCone,
  canEditCone,
  countRegularCones,
  formatShortSpanishDate,
  formatSlotLabel,
  getEditorDisplayName,
  getPendingYellowConesForDate,
  getYellowConeCountdown,
  isActiveYellowCone,
  isConeActivatedForControlista,
  isYellowConeVisibleToRole,
  parseConesInput,
  resolveScheduleForDate,
  todayIsoDate,
} from '../../shared/boardLogic';
import type {
  ConeColor,
  ConeEntry,
  DeliveryNotification,
  PresenceInfo,
  SpecialDeliveryDayFlag,
  SpecialScheduleEntry,
} from '../../shared/types';
import { ConeBadge } from './ConeBadge';
import { ConeChatHistoryModal, countConeChatMessages } from './ConeChatHistoryModal';
import { CarWashIcon, NoWashIcon, TakumiIcon, WorkshopIcon } from './StatusIcons';

interface EditingConeTarget {
  sourceFecha: string;
  slot: string;
  cone: ConeEntry;
}

interface DisplayConeItem {
  sourceFecha: string;
  isCarryOver: boolean;
  cone: ConeEntry;
}

interface NewConeAddonPrompt {
  key: string;
  fecha: string;
  slot: string;
  cones: Array<{
    color: ConeColor;
    number: number;
    serviceTablet: boolean;
    takumi: boolean;
  }>;
  ownerName: string;
}

export const DeliveriesPanel = memo(function DeliveriesPanel({
  fecha,
  entregas,
  presence,
  isPublic,
  now,
  onAddCones,
  onEditCone,
  onDeleteCone,
  onClosePanel,
  onClaimProjector,
  onReleaseProjector,
  specialDeliveriesDates,
  customSchedules,
  onOpenSpecialSchedule,
  notifications = [],
  onReply,
}: {
  fecha: string;
  entregas: Record<string, Record<string, ConeEntry[]>>;
  presence: PresenceInfo;
  isPublic: boolean;
  now: Date;
  onAddCones: (
    slot: string,
    cones: Array<{
      color: ConeColor;
      number: number;
      serviceTablet?: boolean;
      washOnly?: boolean;
      takumi?: boolean;
      customName?: string;
    }>
  ) => void;
  onEditCone: (
    sourceSlot: string,
    coneId: string,
    targetSlot: string,
    color: ConeColor,
    number: number,
    serviceTablet?: boolean,
    customName?: string,
    description?: string,
    washOnly?: boolean,
    sourceFecha?: string,
    takumi?: boolean
  ) => void;
  onDeleteCone: (
    slot: string,
    cone: ConeEntry,
    adminOverrideLock?: boolean,
    sourceFecha?: string
  ) => void;
  onClosePanel?: () => void;
  onClaimProjector: () => void;
  onReleaseProjector: () => void;
  specialDeliveriesDates?: Record<string, SpecialDeliveryDayFlag>;
  customSchedules?: Record<string, SpecialScheduleEntry>;
  onOpenSpecialSchedule?: () => void;
  notifications?: DeliveryNotification[];
  onReply?: (notificationId: string, message: string) => void;
}) {
  const effectiveRole =
    presence.myRole === 'controlista'
      ? 'controlista'
      : presence.myRole === 'gerente'
      ? 'gerente'
      : isPublic
      ? 'public'
      : presence.myRole;
  const isReadOnlyRole =
    presence.myRole === 'public' ||
    presence.myRole === 'controlista' ||
    presence.myRole === 'gerente';
  const canEdit = !isPublic && !isReadOnlyRole;
  const isAdmin = presence.myRole === 'admin';
  const isProjector = presence.myRole === 'projector';
  const isControlistaOrGerente =
    presence.myRole === 'controlista' || presence.myRole === 'gerente';
  const showStatusIndicators =
    presence.myRole === 'controlista' ||
    presence.myRole === 'gerente' ||
    presence.myRole === 'editor' ||
    presence.myRole === 'admin' ||
    presence.myRole === 'projector';

  // Filter today's cones strictly by role (yellow AM cones hidden from public & other APS;
  // unactivated future cones registered on an earlier day are hidden from Controlista/Gerente until 8:00 a. m.)
  const dayMap = useMemo(() => {
    const raw = entregas[fecha] || {};
    const filtered: Record<string, ConeEntry[]> = {};
    const nowMs = now.getTime();
    for (const [slot, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter((cone) => {
        if (!isYellowConeVisibleToRole(cone, effectiveRole, presence.myEditorId)) return false;
        if (
          isControlistaOrGerente &&
          !isConeActivatedForControlista(cone, fecha, nowMs, BOARD_TIMEZONE)
        ) {
          return false;
        }
        return true;
      });
      if (kept.length > 0) filtered[slot] = kept;
    }
    return filtered;
  }, [entregas, fecha, effectiveRole, presence.myEditorId, isControlistaOrGerente, now]);

  // Carry over pending yellow (AM) cones from earlier dates within their 82 h retention window
  const pendingCarryOvers = useMemo(
    () =>
      getPendingYellowConesForDate(
        entregas,
        fecha,
        effectiveRole,
        presence.myEditorId,
        now.getTime()
      ),
    [entregas, fecha, effectiveRole, presence.myEditorId, now]
  );

  // Combined display items per slot: fixed pending yellow carry-overs first, then today's cones
  const slotItemsMap = useMemo(() => {
    const map: Record<string, DisplayConeItem[]> = {};
    for (const item of pendingCarryOvers) {
      if (!map[item.slot]) map[item.slot] = [];
      map[item.slot].push({
        sourceFecha: item.sourceFecha,
        isCarryOver: true,
        cone: item.cone,
      });
    }
    for (const [slot, list] of Object.entries(dayMap)) {
      if (!map[slot]) map[slot] = [];
      for (const cone of list) {
        map[slot].push({
          sourceFecha: fecha,
          isCarryOver: false,
          cone,
        });
      }
    }
    return map;
  }, [pendingCarryOvers, dayMap, fecha]);

  const schedule = useMemo(
    () => resolveScheduleForDate(fecha, { specialDeliveriesDates, customSchedules }),
    [fecha, specialDeliveriesDates, customSchedules]
  );
  // Preserve and display any already-registered or carried-over pending cones outside the active window
  const slots = useMemo(() => {
    const baseSet = new Set(schedule.slots);
    const extras = Object.entries(slotItemsMap)
      .filter(([slot, list]) => !baseSet.has(slot) && Array.isArray(list) && list.length > 0)
      .map(([slot]) => slot);
    return extras.length > 0 ? [...schedule.slots, ...extras].sort() : schedule.slots;
  }, [schedule.slots, slotItemsMap]);
  const activeSlotSet = useMemo(() => new Set(schedule.slots), [schedule.slots]);
  const hasOutOfWindowCones = useMemo(
    () =>
      Object.entries(slotItemsMap).some(
        ([slot, list]) => !activeSlotSet.has(slot) && Array.isArray(list) && list.length > 0
      ),
    [slotItemsMap, activeSlotSet]
  );
  const canEditSpecialSchedule =
    !isPublic &&
    Boolean(presence.canManageSpecialSchedules || presence.canToggleSpecialDeliveries) &&
    Boolean(onOpenSpecialSchedule);

  const [addInputs, setAddInputs] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [focusedSlot, setFocusedSlot] = useState<string | null>(null);
  const [editingTarget, setEditingTarget] = useState<EditingConeTarget | null>(null);
  const [editColor, setEditColor] = useState<ConeColor>('blue');
  const [editNumber, setEditNumber] = useState<string>('1');
  const [editSlot, setEditSlot] = useState<string>('');
  const [editServiceTablet, setEditServiceTablet] = useState<boolean>(false);
  const [editWashOnly, setEditWashOnly] = useState<boolean>(false);
  const [editTakumi, setEditTakumi] = useState<boolean>(false);
  const [editDescription, setEditDescription] = useState<string>('');
  const [editError, setEditError] = useState<string | null>(null);
  const [quickAddSlot, setQuickAddSlot] = useState<string | null>(null);
  const [quickColor, setQuickColor] = useState<ConeColor>('blue');
  const [quickNumber, setQuickNumber] = useState<string>('');
  const [quickServiceTablet, setQuickServiceTablet] = useState<boolean>(false);
  const [quickWashOnly, setQuickWashOnly] = useState<boolean>(false);
  const [quickTakumi, setQuickTakumi] = useState<boolean>(false);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [pendingDeleteYellow, setPendingDeleteYellow] = useState<EditingConeTarget | null>(null);
  const [editConfirmDeleteYellow, setEditConfirmDeleteYellow] = useState<boolean>(false);
  const [chatTarget, setChatTarget] = useState<EditingConeTarget | null>(null);
  const [quickChatPrompt, setQuickChatPrompt] = useState<EditingConeTarget | null>(null);
  const [addonPrompt, setAddonPrompt] = useState<NewConeAddonPrompt | null>(null);
  const [addonBarShrinking, setAddonBarShrinking] = useState(false);
  const addonTimerRef = useRef<number | null>(null);
  const addonAutoCloseRef = useRef<number | null>(null);
  const canOpenChat =
    presence.myRole === 'controlista' || (!isPublic && presence.myRole === 'editor');

  const clearAddonTimers = () => {
    if (addonTimerRef.current !== null) {
      window.clearTimeout(addonTimerRef.current);
      addonTimerRef.current = null;
    }
    if (addonAutoCloseRef.current !== null) {
      window.clearTimeout(addonAutoCloseRef.current);
      addonAutoCloseRef.current = null;
    }
  };

  const dismissAddonPrompt = () => {
    clearAddonTimers();
    setAddonPrompt(null);
    setAddonBarShrinking(false);
  };

  useEffect(() => {
    return () => {
      clearAddonTimers();
    };
  }, []);

  useEffect(() => {
    if (!addonPrompt) {
      setAddonBarShrinking(false);
      return;
    }
    setAddonBarShrinking(false);
    const raf = window.requestAnimationFrame(() => {
      setAddonBarShrinking(true);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [addonPrompt?.key]);

  const triggerAddonPrompt = (
    slot: string,
    addedCones: Array<{
      color: ConeColor;
      number: number;
      serviceTablet?: boolean;
      takumi?: boolean;
    }>
  ) => {
    if (!canEdit) return;
    const candidates = addedCones
      .filter((c) => c.color !== 'yellow' && !(c.serviceTablet && c.takumi))
      .map((c) => ({
        color: c.color,
        number: Number(c.number),
        serviceTablet: Boolean(c.serviceTablet),
        takumi: Boolean(c.takumi),
      }));
    if (candidates.length === 0) return;

    clearAddonTimers();
    const rawName = (presence.myDisplayName || '').trim();
    const ownerName = rawName || getEditorDisplayName(presence.myEditorId);
    setAddonPrompt({
      key: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fecha,
      slot,
      cones: candidates,
      ownerName,
    });
    addonTimerRef.current = window.setTimeout(() => {
      addonTimerRef.current = null;
      setAddonPrompt(null);
      setAddonBarShrinking(false);
    }, 12000);
  };

  const applyAddonToPromptCones = (addon: 'serviceTablet' | 'takumi') => {
    if (!addonPrompt) return;
    const slotList = Array.isArray(entregas[addonPrompt.fecha]?.[addonPrompt.slot])
      ? entregas[addonPrompt.fecha][addonPrompt.slot]
      : [];
    let appliedAny = false;
    for (const item of addonPrompt.cones) {
      const liveCone = slotList.find(
        (c) => c.color === item.color && Number(c.number) === Number(item.number)
      );
      if (!liveCone) continue;
      if (addon === 'serviceTablet' && liveCone.serviceTablet) continue;
      if (addon === 'takumi' && liveCone.takumi) continue;
      onEditCone(
        addonPrompt.slot,
        liveCone.id,
        addonPrompt.slot,
        liveCone.color,
        Number(liveCone.number),
        addon === 'serviceTablet' ? true : Boolean(liveCone.serviceTablet),
        liveCone.customName,
        liveCone.description,
        Boolean(liveCone.washOnly),
        addonPrompt.fecha,
        addon === 'takumi' ? true : Boolean(liveCone.takumi)
      );
      appliedAny = true;
    }
    if (appliedAny) {
      hapticTap(12);
    }
    setAddonPrompt((prev) => {
      if (!prev) return null;
      const nextCones = prev.cones.map((c) => ({
        ...c,
        ...(addon === 'serviceTablet' ? { serviceTablet: true } : { takumi: true }),
      }));
      const bothDone = nextCones.every((c) => c.serviceTablet && c.takumi);
      if (bothDone) {
        clearAddonTimers();
        addonAutoCloseRef.current = window.setTimeout(() => {
          addonAutoCloseRef.current = null;
          setAddonPrompt(null);
          setAddonBarShrinking(false);
        }, 700);
      }
      return { ...prev, cones: nextCones };
    });
  };

  useBackHandler(Boolean(addonPrompt), dismissAddonPrompt);
  useBackHandler(Boolean(chatTarget), () => setChatTarget(null));
  useBackHandler(Boolean(quickChatPrompt), () => setQuickChatPrompt(null));
  useBackHandler(Boolean(pendingDeleteYellow), () => setPendingDeleteYellow(null));
  useBackHandler(Boolean(editingTarget), () => {
    setEditConfirmDeleteYellow(false);
    setEditingTarget(null);
  });
  useBackHandler(Boolean(quickAddSlot), () => setQuickAddSlot(null));

  useEffect(() => {
    if (!pendingDeleteYellow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPendingDeleteYellow(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingDeleteYellow]);

  // Long-press (touch) & drag (mouse) cone moving between delivery slots
  interface DragConeState {
    sourceFecha: string;
    sourceSlot: string;
    cone: ConeEntry;
    x: number;
    y: number;
    hoverSlot: string | null;
    canDrop: boolean;
  }
  const [dragCone, setDragCone] = useState<DragConeState | null>(null);
  const dragConeRef = useRef<DragConeState | null>(null);
  dragConeRef.current = dragCone;
  const pressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{
    x: number;
    y: number;
    sourceFecha: string;
    sourceSlot: string;
    cone: ConeEntry;
    isTouch: boolean;
  } | null>(null);
  const suppressClickUntilRef = useRef<number>(0);

  const canMoveConeToSlot = (cone: ConeEntry, sourceSlot: string, targetSlot: string): boolean => {
    if (targetSlot === sourceSlot) return false;
    if (cone.color === 'yellow') return true;
    const destItems = Array.isArray(slotItemsMap[targetSlot]) ? slotItemsMap[targetSlot] : [];
    const regularCount = countRegularCones(destItems.map((i) => i.cone));
    return regularCount < MAX_CONES_PER_SLOT;
  };

  const clearDragPress = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };

  const updateDragPosition = (clientX: number, clientY: number) => {
    const active = dragConeRef.current;
    if (!active) return;
    // Auto-scroll deliveries container when dragging close to top/bottom edges
    const sc = scrollRef.current;
    if (sc) {
      const rect = sc.getBoundingClientRect();
      if (clientY < rect.top + 52) {
        sc.scrollTop -= 9;
      } else if (clientY > rect.bottom - 52) {
        sc.scrollTop += 9;
      }
    }
    let hoverSlot: string | null = null;
    const el = document.elementFromPoint(clientX, clientY) as HTMLElement | null;
    const rowEl = el?.closest('[data-drop-slot]') as HTMLElement | null;
    if (rowEl?.dataset.dropSlot) {
      hoverSlot = rowEl.dataset.dropSlot;
    }
    const canDrop = hoverSlot
      ? canMoveConeToSlot(active.cone, active.sourceSlot, hoverSlot)
      : false;
    setDragCone((prev) =>
      prev ? { ...prev, x: clientX, y: clientY, hoverSlot, canDrop } : null
    );
  };

  const finishDrag = () => {
    const active = dragConeRef.current;
    clearDragPress();
    if (!active) return;
    suppressClickUntilRef.current = Date.now() + 260;
    setDragCone(null);
    if (active.hoverSlot && active.hoverSlot !== active.sourceSlot) {
      if (canMoveConeToSlot(active.cone, active.sourceSlot, active.hoverSlot)) {
        hapticTap([12, 24, 12]);
        onEditCone(
          active.sourceSlot,
          active.cone.id,
          active.hoverSlot,
          active.cone.color,
          Number(active.cone.number),
          Boolean(active.cone.serviceTablet),
          active.cone.customName,
          active.cone.description,
          Boolean(active.cone.washOnly),
          active.sourceFecha,
          Boolean(active.cone.takumi)
        );
      } else {
        hapticTap([30, 40, 30]);
        setErrors((prev) => ({
          ...prev,
          [active.hoverSlot!]: `El horario ${formatSlotLabel(active.hoverSlot!)} ya alcanzó el máximo de ${MAX_CONES_PER_SLOT} conos normales.`,
        }));
        window.setTimeout(() => {
          setErrors((prev) => {
            const next = { ...prev };
            delete next[active.hoverSlot!];
            return next;
          });
        }, 2800);
      }
    }
  };

  useEffect(() => {
    const onTouchMove = (e: TouchEvent) => {
      if (dragConeRef.current) {
        e.preventDefault();
        const t = e.touches[0];
        if (t) updateDragPosition(t.clientX, t.clientY);
        return;
      }
      const start = pressStartRef.current;
      if (start && start.isTouch && e.touches[0]) {
        const dx = Math.abs(e.touches[0].clientX - start.x);
        const dy = Math.abs(e.touches[0].clientY - start.y);
        if (dx > 8 || dy > 8) {
          clearDragPress();
        }
      }
    };
    const onTouchEnd = () => {
      if (dragConeRef.current) {
        finishDrag();
      } else {
        clearDragPress();
      }
    };
    const onMouseMove = (e: MouseEvent) => {
      if (dragConeRef.current) {
        updateDragPosition(e.clientX, e.clientY);
        return;
      }
      const start = pressStartRef.current;
      if (start && !start.isTouch) {
        const dx = Math.abs(e.clientX - start.x);
        const dy = Math.abs(e.clientY - start.y);
        if (dx > 8 || dy > 8) {
          hapticTap(14);
          setDragCone({
            sourceFecha: start.sourceFecha,
            sourceSlot: start.sourceSlot,
            cone: start.cone,
            x: e.clientX,
            y: e.clientY,
            hoverSlot: start.sourceSlot,
            canDrop: false,
          });
        }
      }
    };
    const onMouseUp = () => {
      if (dragConeRef.current) {
        finishDrag();
      } else {
        clearDragPress();
      }
    };
    window.addEventListener('touchmove', onTouchMove, { passive: false });
    window.addEventListener('touchend', onTouchEnd);
    window.addEventListener('touchcancel', onTouchEnd);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('touchmove', onTouchMove);
      window.removeEventListener('touchend', onTouchEnd);
      window.removeEventListener('touchcancel', onTouchEnd);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      if (pressTimerRef.current) window.clearTimeout(pressTimerRef.current);
    };
  });

  const beginConeTouchStart = (
    e: React.TouchEvent<HTMLSpanElement>,
    sourceFecha: string,
    sourceSlot: string,
    cone: ConeEntry
  ) => {
    if (e.touches.length !== 1) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    const t = e.touches[0];
    clearDragPress();
    pressStartRef.current = {
      x: t.clientX,
      y: t.clientY,
      sourceFecha,
      sourceSlot,
      cone,
      isTouch: true,
    };
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      hapticTap(18);
      setDragCone({
        sourceFecha,
        sourceSlot,
        cone,
        x: t.clientX,
        y: t.clientY,
        hoverSlot: sourceSlot,
        canDrop: false,
      });
    }, 420);
  };

  const beginConeMouseDown = (
    e: React.MouseEvent<HTMLSpanElement>,
    sourceFecha: string,
    sourceSlot: string,
    cone: ConeEntry
  ) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest('button')) return;
    pressStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      sourceFecha,
      sourceSlot,
      cone,
      isTouch: false,
    };
  };

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const slotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const manualScrolledRef = useRef(false);
  const highWaterRef = useRef(0);
  const lastProgrammaticRef = useRef(0);
  const lastDateRef = useRef(fecha);

  useEffect(() => {
    setAddInputs({});
    setErrors({});
    setEditingTarget(null);
    setQuickAddSlot(null);

    if (lastDateRef.current !== fecha) {
      lastDateRef.current = fecha;
      manualScrolledRef.current = false;
      highWaterRef.current = 0;
      if (scrollRef.current) {
        lastProgrammaticRef.current = Date.now();
        scrollRef.current.scrollTop = 0;
      }
    }
  }, [fecha]);

  const clearSlotError = (slot: string) => {
    setErrors((prev) => {
      if (!prev[slot]) return prev;
      const next = { ...prev };
      delete next[slot];
      return next;
    });
  };

  const handleAddCones = (slot: string) => {
    if (!canEdit) return;
    const rawText = (addInputs[slot] || '').trim();
    if (!rawText) {
      clearSlotError(slot);
      return;
    }

    const parsed = parseConesInput(rawText);
    if (parsed.error) {
      setErrors((prev) => ({ ...prev, [slot]: parsed.error! }));
      return;
    }
    if (parsed.hasIncompleteTrailing) {
      setErrors((prev) => ({ ...prev, [slot]: 'Completa el color o número del cono (ej. A5 o 5A).' }));
      return;
    }
    if (parsed.cones.length === 0) {
      clearSlotError(slot);
      return;
    }

    const saved = Array.isArray(dayMap[slot]) ? dayMap[slot] : [];
    const otherCones = Object.entries(dayMap)
      .filter(([s]) => s !== slot)
      .flatMap(([, list]) => (Array.isArray(list) ? list : []));

    for (const cone of parsed.cones) {
      if (saved.some((existing) => existing.color === cone.color && Number(existing.number) === cone.number)) {
        setErrors((prev) => ({
          ...prev,
          [slot]: `El cono ${cone.meta.shortCode}${cone.number} ya está en este horario.`,
        }));
        return;
      }
      if (otherCones.some((other) => other.color === cone.color && Number(other.number) === cone.number)) {
        setErrors((prev) => ({
          ...prev,
          [slot]: `El cono ${cone.meta.label} #${cone.number} ya está asignado en otro horario.`,
        }));
        return;
      }
    }

    const incomingRegular = countRegularCones(parsed.cones);
    if (incomingRegular > 0 && countRegularCones(saved) + incomingRegular > MAX_CONES_PER_SLOT) {
      setErrors((prev) => ({
        ...prev,
        [slot]: `Máximo ${MAX_CONES_PER_SLOT} conos normales por horario (los AM fijos no ocupan lugar).`,
      }));
      return;
    }

    clearSlotError(slot);
    setAddInputs((prev) => {
      const next = { ...prev };
      delete next[slot];
      return next;
    });

    const payload = parsed.cones.map((c) => ({
      color: c.color,
      number: c.number,
      ...(c.serviceTablet ? { serviceTablet: true } : {}),
      ...(c.washOnly ? { washOnly: true } : {}),
      ...(c.takumi ? { takumi: true } : {}),
    }));
    onAddCones(slot, payload);
    triggerAddonPrompt(slot, payload);
  };

  const openEditConeModal = (sourceFecha: string, slot: string, cone: ConeEntry) => {
    if (!canEdit) return;
    if (!canEditCone(cone, presence.myEditorId, presence.myRole)) return;
    setEditingTarget({ sourceFecha, slot, cone });
    setEditColor(cone.color);
    setEditNumber(String(cone.number));
    setEditSlot(slot);
    setEditServiceTablet(Boolean(cone.serviceTablet));
    setEditWashOnly(Boolean(cone.washOnly));
    setEditTakumi(Boolean(cone.takumi));
    setEditDescription(cone.description || '');
    setEditError(null);
    setEditConfirmDeleteYellow(false);
  };

  const openQuickAddModal = (slot: string) => {
    if (!canEdit) return;
    setQuickAddSlot(slot);
    setQuickColor('blue');
    setQuickNumber('');
    setQuickServiceTablet(false);
    setQuickWashOnly(false);
    setQuickTakumi(false);
    setQuickError(null);
  };

  const handleSaveQuickAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickAddSlot) return;
    const num = Number(quickNumber);
    if (!quickNumber.trim() || Number.isNaN(num) || num < 1 || num > 99) {
      setQuickError('Ingresa un número válido entre 1 y 99.');
      return;
    }
    const slotList = Array.isArray(dayMap[quickAddSlot]) ? dayMap[quickAddSlot] : [];
    if (quickColor !== 'yellow' && countRegularCones(slotList) >= MAX_CONES_PER_SLOT) {
      setQuickError(`Máximo ${MAX_CONES_PER_SLOT} conos normales por horario.`);
      return;
    }
    const duplicate = Object.entries(dayMap).find(
      ([, list]) =>
        Array.isArray(list) &&
        list.some((existing) => existing.color === quickColor && Number(existing.number) === num)
    );
    if (duplicate) {
      setQuickError(
        `El cono ${CONE_META[quickColor].label} #${num} ya está asignado en las ${formatSlotLabel(duplicate[0])}.`
      );
      return;
    }
    const payload = [
      {
        color: quickColor,
        number: num,
        ...(quickServiceTablet ? { serviceTablet: true } : {}),
        ...(quickWashOnly ? { washOnly: true } : {}),
        ...(quickTakumi ? { takumi: true } : {}),
      },
    ];
    onAddCones(quickAddSlot, payload);
    triggerAddonPrompt(quickAddSlot, payload);
    setQuickAddSlot(null);
  };

  const submitEdit = () => {
    if (!editingTarget) return;
    const num = Number(editNumber);
    if (Number.isNaN(num) || num < 1 || num > 99) {
      setEditError('Ingresa un número de cono válido entre 1 y 99.');
      return;
    }
    const targetDayMap = entregas[editingTarget.sourceFecha] || {};
    const duplicate = Object.entries(targetDayMap).find(
      ([, list]) =>
        Array.isArray(list) &&
        list.some(
          (other) =>
            other.id !== editingTarget.cone.id &&
            other.color === editColor &&
            Number(other.number) === num
        )
    );
    if (duplicate) {
      setEditError(
        `El cono ${CONE_META[editColor].label} #${num} ya está asignado en las ${formatSlotLabel(duplicate[0])}.`
      );
      return;
    }
    const movingSlot = editSlot !== editingTarget.slot;
    const changingYellowToRegular = editingTarget.cone.color === 'yellow' && editColor !== 'yellow';
    if (editColor !== 'yellow' && (movingSlot || changingYellowToRegular)) {
      const destList = Array.isArray(targetDayMap[editSlot]) ? targetDayMap[editSlot] : [];
      const otherDestRegular = destList.filter(
        (c) => c.id !== editingTarget.cone.id && c.color !== 'yellow'
      ).length;
      if (otherDestRegular >= MAX_CONES_PER_SLOT) {
        setEditError(
          `El horario ${formatSlotLabel(editSlot)} ya alcanzó el máximo de ${MAX_CONES_PER_SLOT} conos normales.`
        );
        return;
      }
    }
    onEditCone(
      editingTarget.slot,
      editingTarget.cone.id,
      editSlot,
      editColor,
      num,
      editServiceTablet,
      undefined,
      editDescription.trim().slice(0, 160),
      editWashOnly,
      editingTarget.sourceFecha,
      editTakumi
    );
    setEditingTarget(null);
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    submitEdit();
  };

  const handleModalEnterSubmit = (
    e: React.KeyboardEvent<HTMLFormElement>,
    onSubmitAction: () => void
  ) => {
    if (e.key !== 'Enter' || e.shiftKey) return;
    const target = e.target as HTMLElement | null;
    if (target && target.tagName === 'BUTTON') return;
    e.preventDefault();
    onSubmitAction();
  };

  const handleRemoveCone = (sourceFecha: string, slot: string, cone: ConeEntry) => {
    if (!canEdit) return;
    const check = canDeleteCone(cone, presence.myEditorId, presence.myRole, now.getTime(), isAdmin);
    if (!check.allowed) {
      setErrors((prev) => ({
        ...prev,
        [slot]: check.reason || 'No puedes eliminar este cono.',
      }));
      return;
    }
    clearSlotError(slot);
    if (cone.color === 'yellow') {
      hapticTap(10);
      setPendingDeleteYellow({ sourceFecha, slot, cone });
      return;
    }
    onDeleteCone(slot, cone, isAdmin, sourceFecha);
  };

  const confirmPendingYellowDelete = () => {
    if (!pendingDeleteYellow) return;
    const { sourceFecha, slot, cone } = pendingDeleteYellow;
    hapticTap(14);
    clearSlotError(slot);
    setPendingDeleteYellow(null);
    onDeleteCone(slot, cone, isAdmin, sourceFecha);
  };

  const today = todayIsoDate(now, BOARD_TIMEZONE);
  const isToday = fecha === today;
  const isPastDay = fecha < today;

  const { slotStates, anchorIdx } = useMemo(() => {
    let firstBlocked = -1;
    const states = slots.map((slot, idx) => {
      const saved = Array.isArray(slotItemsMap[slot]) ? slotItemsMap[slot] : [];
      const hasCones = saved.length > 0;
      let timePast = false;
      if (isPastDay) {
        timePast = true;
      } else if (isToday) {
        const [h, m] = slot.split(':').map(Number);
        const slotEnd = new Date(now);
        slotEnd.setHours(h, m + 30, 0, 0);
        timePast = now.getTime() > slotEnd.getTime();
      }
      const canScrollPast = timePast && !hasCones;
      if (!canScrollPast && firstBlocked === -1) firstBlocked = idx;
      return { hasCones, timePast: timePast && !hasCones };
    });
    return { slotStates: states, anchorIdx: firstBlocked };
  }, [slotItemsMap, slots, isPastDay, isToday, now]);

  useEffect(() => {
    if (!isPublic || manualScrolledRef.current || focusedSlot !== null) return;
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 2) return;
    let target = maxScroll;
    if (anchorIdx >= 0) {
      const targetNode = slotRefs.current[anchorIdx];
      if (!targetNode) return;
      const rawTop =
        targetNode.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop;
      target = Math.max(0, Math.min(maxScroll, rawTop));
    }
    if (Math.abs(target - el.scrollTop) > 2) {
      highWaterRef.current = target;
      lastProgrammaticRef.current = Date.now();
      el.scrollTo({ top: target, behavior: 'smooth' });
    }
  }, [anchorIdx, focusedSlot, isPublic]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (Date.now() - lastProgrammaticRef.current < 800) return;
    manualScrolledRef.current = true;
    if (el.scrollTop > highWaterRef.current) {
      highWaterRef.current = el.scrollTop;
    }
  };

  return (
    <aside
      aria-label="Conos de entregas del día"
      className="flex-1 flex flex-col h-full min-h-0 bg-white overflow-hidden"
    >
      {!isPublic && (
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-neutral-200 shrink-0 pb-2 mb-2">
          <div className="min-w-0">
            <h2 className="font-bold tracking-tight text-[#1a1a1a] leading-tight text-lg sm:text-xl">
              Entregas
            </h2>
            <div className="text-xs text-[#6b6b6b] mt-0.5 flex flex-wrap items-center gap-x-1.5">
              <span className={schedule.mode !== 'regular' ? 'font-bold text-[#c3002f]' : ''}>
                {schedule.label}
              </span>
              <span aria-hidden="true">·</span>
              <span>máx {MAX_CONES_PER_SLOT} normales</span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-[#1a1a1a]">AM fijo 82 h</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 shrink-0">
            {isProjector ? (
              <button
                type="button"
                onClick={onReleaseProjector}
                title="Liberar el rol de proyector"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1a1a1a] bg-white border border-neutral-300 rounded-md hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <MonitorOff className="w-3 h-3" />
                Liberar
              </button>
            ) : (
              isAdmin &&
              !presence.projectorClientId && (
                <button
                  type="button"
                  onClick={onClaimProjector}
                  title="Asignar esta PC como proyector"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-white bg-[#c3002f] border border-[#c3002f] rounded-md hover:bg-[#a60027] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Monitor className="w-3 h-3" />
                  Proyectar
                </button>
              )
            )}
            {onClosePanel && (
              <button
                type="button"
                onClick={onClosePanel}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#1a1a1a] bg-white border border-neutral-300 rounded-md hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <X className="w-3 h-3" />
                Cerrar
              </button>
            )}
          </div>
        </div>
      )}

      {!isPublic && (
        <div className="text-[11px] text-[#6b6b6b] mb-2 shrink-0 flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {presence.myDisplayName}
              {presence.myRole === 'editor' ? ' · Solo tus conos' : ''}
              {isAdmin ? ' · Control total' : ''}
            </span>
            {(isAdmin || isProjector) && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {presence.editorCount} APS ·{' '}
                  {presence.publicCount} {presence.publicCount === 1 ? 'TV pública' : 'TVs públicas'}
                </span>
              </>
            )}
          </div>

          {schedule.mode === 'custom' ? (
            <div className="px-2.5 py-1.5 rounded-md border border-[#c3002f]/35 bg-[#fdf3f5] text-[#c3002f] text-[11px] font-bold">
              Horario especial activo ({formatSlotLabel(schedule.startHour)} – {formatSlotLabel(schedule.endHour)}) · Abierto para agregar conos
              {hasOutOfWindowCones ? ' · Conos previos conservados' : ''}
            </div>
          ) : (
            hasOutOfWindowCones && (
              <div className="px-2.5 py-1.5 rounded-md border border-[#CFA500]/50 bg-[#fff9db] text-[#6e5000] text-[11px] font-semibold">
                Conos en horario especial conservados · Abiertos para agregar conos
              </div>
            )
          )}
        </div>
      )}

      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className={`flex-1 min-h-0 overflow-y-auto ${
          isPublic ? 'pub-scroll flex flex-col gap-1.5 h-full' : 'pr-1 pb-2 space-y-1.5'
        }`}
      >
        {slots.map((slot, idx) => {
          const items = Array.isArray(slotItemsMap[slot]) ? slotItemsMap[slot] : [];
          const regularCount = countRegularCones(items.map((item) => item.cone));
          const inputVal = addInputs[slot] ?? '';
          const errorMsg = errors[slot];
          const timePast = slotStates[idx]?.timePast ?? false;

          return (
            <div
              key={slot}
              data-drop-slot={slot}
              ref={(el) => {
                slotRefs.current[idx] = el;
              }}
              className={`grid items-center rounded-md border transition-colors ${
                isPublic
                  ? 'grid-cols-[5.3rem_minmax(0,1fr)] gap-2 px-2.5 py-2 md:py-1 min-h-[54px] md:h-[calc((100%-60px)/11)] md:min-h-[46px] shrink-0'
                  : 'grid-cols-[5.1rem_minmax(0,1fr)] md:grid-cols-[4.65rem_minmax(0,1fr)] gap-2 md:gap-1.5 px-2.5 md:px-2 py-2.5 md:py-1.5'
              } ${
                dragCone && dragCone.hoverSlot === slot && slot !== dragCone.sourceSlot
                  ? dragCone.canDrop
                    ? 'border-[#c3002f] bg-[#fdf3f5] ring-2 ring-[#c3002f]/40'
                    : 'border-amber-500 bg-amber-50 ring-2 ring-amber-400/50'
                  : errorMsg
                  ? 'border-[#c3002f]/60 bg-[#fdf3f5]'
                  : timePast
                  ? 'border-neutral-200 bg-neutral-50 text-[#8b8f98]'
                  : items.length > 0
                  ? 'border-neutral-300 bg-white'
                  : 'border-neutral-200 bg-white'
              }`}
            >
              <div
                className={`tabular-nums font-bold whitespace-nowrap ${
                  isPublic ? 'text-sm md:text-[13px] lg:text-[15px]' : 'text-[13px] md:text-[11.5px] font-semibold'
                }`}
              >
                <div>{formatSlotLabel(slot)}</div>
                {!activeSlotSet.has(slot) && (!isPublic || effectiveRole === 'controlista') && (
                  <div
                    title="Conos previos conservados · abierto para agregar conos"
                    className="text-[9px] font-bold text-[#8a6500] leading-tight"
                  >
                    Conservado
                  </div>
                )}
              </div>

              <div className="min-w-0 flex flex-col gap-1">
                <div
                  className={`flex items-center ${
                    isPublic
                      ? 'flex-wrap md:flex-nowrap gap-1.5 md:gap-[5px] min-h-[36px]'
                      : 'flex-wrap gap-2 min-h-[36px] md:min-h-[28px] pt-0.5 md:pt-1 pr-1'
                  }`}
                >
                  {items.map((item) => {
                    const { cone, sourceFecha, isCarryOver } = item;
                    const meta = CONE_META[cone.color];
                    const owner = cone.ownerLabel || getEditorDisplayName(cone.ownerId);
                    const editable = canEdit && canEditCone(cone, presence.myEditorId, presence.myRole);
                    const delCheck = canDeleteCone(
                      cone,
                      presence.myEditorId,
                      presence.myRole,
                      now.getTime(),
                      isAdmin
                    );
                    const canQuickRemove = canEdit && (isAdmin || delCheck.allowed);

                    const latestComment =
                      Array.isArray(cone.statusComments) && cone.statusComments.length > 0
                        ? cone.statusComments[cone.statusComments.length - 1].text
                        : '';
                    // Time and origin date/days for yellow (AM) cones are hidden from the Entregas bar
                    // and displayed inside the panel that opens when clicking the cone.
                    const extraStatus = [
                      cone.serviceTablet ? 'Lleva Service Tablet' : '',
                      cone.takumi ? 'Lleva Takumi' : '',
                      cone.washOnly ? 'Solo lavado' : '',
                      cone.delayed ? 'Con retardo' : '',
                      cone.releasedToWash ? 'Liberada · Pasó a lavado' : '',
                      cone.noWash ? 'Trabajada · No lleva lavado' : '',
                      cone.released && !cone.releasedToWash ? 'Liberada' : '',
                      cone.workedInShop && !cone.noWash ? 'Trabajada en taller' : '',
                      latestComment ? `Estatus: ${latestComment}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    const tooltip =
                      isPublic && !showStatusIndicators
                        ? undefined
                        : isAdmin
                        ? `Cono ${meta.label} #${cone.number} · ${owner}${extraStatus ? ` · ${extraStatus}` : ''} · Clic para editar o × para eliminar`
                        : editable
                        ? `Cono ${meta.label} #${cone.number} · Tuyo (${owner})${extraStatus ? ` · ${extraStatus}` : ''} · Clic para editar o × para borrar`
                        : canOpenChat
                        ? `Cono ${meta.label} #${cone.number} · ${owner}${extraStatus ? ` · ${extraStatus}` : ''} · Clic para ver información e historial`
                        : `Cono ${meta.label} #${cone.number} · ${owner}${extraStatus ? ` · ${extraStatus}` : ''}`;

                    const isBeingDragged = dragCone?.cone.id === cone.id;
                    return (
                      <span
                        key={`${sourceFecha}-${cone.id || `${slot}-${cone.color}-${cone.number}`}`}
                        onTouchStart={
                          editable ? (e) => beginConeTouchStart(e, sourceFecha, slot, cone) : undefined
                        }
                        onMouseDown={
                          editable ? (e) => beginConeMouseDown(e, sourceFecha, slot, cone) : undefined
                        }
                        className={`inline-flex items-center gap-1 max-w-full transition-opacity ${
                          isBeingDragged ? 'opacity-30 scale-95' : ''
                        }`}
                      >
                        <ConeBadge
                          color={cone.color}
                          number={cone.number}
                          size={isPublic ? 'lg' : 'sm'}
                          delayed={Boolean(cone.delayed)}
                          serviceTablet={Boolean(cone.serviceTablet)}
                          washOnly={Boolean(cone.washOnly)}
                          takumi={Boolean(cone.takumi)}
                          releasedToWash={Boolean(cone.releasedToWash)}
                          workedInShop={Boolean(cone.workedInShop)}
                          noWash={Boolean(cone.noWash)}
                          released={Boolean(cone.released)}
                          showStatusIndicators={showStatusIndicators}
                          titleOverride={tooltip}
                          onClick={
                            editable
                              ? () => {
                                  if (Date.now() < suppressClickUntilRef.current) return;
                                  openEditConeModal(sourceFecha, slot, cone);
                                }
                              : canOpenChat
                              ? () => {
                                  if (Date.now() < suppressClickUntilRef.current) return;
                                  setQuickChatPrompt({ sourceFecha, slot, cone });
                                }
                              : undefined
                          }
                          onRemove={canQuickRemove ? () => handleRemoveCone(sourceFecha, slot, cone) : undefined}
                        />
                      </span>
                    );
                  })}

                  {canEdit && (activeSlotSet.has(slot) || items.length > 0) && regularCount < MAX_CONES_PER_SLOT && (
                    <div className="flex items-center gap-1.5 md:gap-1 flex-1 min-w-[3.4rem]">
                      <input
                        type="text"
                        value={inputVal}
                        onFocus={() => setFocusedSlot(slot)}
                        onBlur={() => {
                          setFocusedSlot((cur) => (cur === slot ? null : cur));
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            handleAddCones(slot);
                          } else if (e.key === 'Escape') {
                            setAddInputs((prev) => {
                              const next = { ...prev };
                              delete next[slot];
                              return next;
                            });
                            clearSlotError(slot);
                            e.currentTarget.blur();
                          }
                        }}
                        onChange={(e) => {
                          const val = e.target.value;
                          setAddInputs((prev) => ({ ...prev, [slot]: val }));
                          if (!val.trim()) {
                            clearSlotError(slot);
                          } else {
                            const parsed = parseConesInput(val);
                            if (parsed.error) {
                              setErrors((prev) => ({ ...prev, [slot]: parsed.error! }));
                            } else {
                              clearSlotError(slot);
                            }
                          }
                        }}
                        placeholder={items.length === 0 ? 'A5 · ST B8 · L A3 · TK A5' : '+ otro'}
                        aria-label={`Agregar cono para las ${formatSlotLabel(slot)} (usa ST para Service Tablet, L para solo lavado o TK para Takumi)`}
                        className="w-full min-w-[3.2rem] min-h-[38px] md:min-h-[26px] px-2.5 md:px-1.5 py-1 md:py-0.5 text-base md:text-xs font-mono-tabular border border-neutral-200 hover:border-neutral-400 focus:border-[#1a1a1a] bg-neutral-50/70 focus:bg-white rounded-md focus:outline-none text-[#1a1a1a] placeholder:text-neutral-400"
                      />
                      {inputVal.trim() !== '' ? (
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => handleAddCones(slot)}
                          title="Agregar cono"
                          aria-label={`Confirmar cono para las ${formatSlotLabel(slot)}`}
                          className="shrink-0 w-9 h-9 md:w-6 md:h-6 inline-flex items-center justify-center rounded-md bg-[#1a1a1a] hover:bg-[#c3002f] text-white transition-colors cursor-pointer"
                        >
                          <Plus className="w-4 h-4 md:w-3.5 md:h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => openQuickAddModal(slot)}
                          title="Elegir color y número de cono"
                          aria-label={`Elegir color y número para las ${formatSlotLabel(slot)}`}
                          className="md:hidden shrink-0 inline-flex items-center justify-center gap-1 h-9 px-2.5 rounded-md bg-[#1a1a1a] hover:bg-[#c3002f] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Cono
                        </button>
                      )}
                    </div>
                  )}

                  {isPublic && items.length === 0 && (
                    <span className="text-sm text-neutral-400">—</span>
                  )}
                </div>

                {!isPublic && errorMsg && (
                  <p className="text-[11px] font-medium text-[#c3002f] leading-snug">{errorMsg}</p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating cone preview while dragging/long-pressing to move between slots */}
      {dragCone && (
        <div
          aria-hidden="true"
          style={{
            left: dragCone.x,
            top: dragCone.y,
            transform: 'translate(-50%, -115%)',
          }}
          className="fixed z-[95] pointer-events-none flex flex-col items-center gap-1"
        >
          <div className="scale-110 drop-shadow-xl">
            <ConeBadge
              color={dragCone.cone.color}
              number={dragCone.cone.number}
              size="lg"
              serviceTablet={Boolean(dragCone.cone.serviceTablet)}
              takumi={Boolean(dragCone.cone.takumi)}
              washOnly={Boolean(dragCone.cone.washOnly)}
              showStatusIndicators
            />
          </div>
          {dragCone.hoverSlot && dragCone.hoverSlot !== dragCone.sourceSlot && (
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-bold shadow-md whitespace-nowrap ${
                dragCone.canDrop
                  ? 'bg-[#1a1a1a] text-white'
                  : 'bg-amber-600 text-white'
              }`}
            >
              {dragCone.canDrop ? `Mover a ${formatSlotLabel(dragCone.hoverSlot)}` : 'Horario lleno'}
            </span>
          )}
        </div>
      )}

      {/* Inline modal for editing or deleting a cone (bottom sheet on phones, strictly respects ownership & 24h lock) */}
      {editingTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setEditConfirmDeleteYellow(false);
              setEditingTarget(null);
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Editar cono de entrega"
            className="w-full sm:max-w-sm max-h-[90dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
          >
            <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200 shrink-0">
              <h3 className="text-sm font-bold text-[#1a1a1a]">
                Editar cono ({editingTarget.cone.ownerLabel || getEditorDisplayName(editingTarget.cone.ownerId)})
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditConfirmDeleteYellow(false);
                  setEditingTarget(null);
                }}
                aria-label="Cerrar edición de cono"
                className="p-1 rounded hover:bg-neutral-100 text-[#6b6b6b] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveEdit}
              onKeyDown={(e) => handleModalEnterSubmit(e, submitEdit)}
              className="p-4 space-y-3.5 overflow-y-auto"
            >
              {(() => {
                const origCone = editingTarget.cone;
                const origMeta = CONE_META[origCone.color] || CONE_META.blue;
                const origOwner = origCone.ownerLabel || getEditorDisplayName(origCone.ownerId);
                const latestCmt =
                  Array.isArray(origCone.statusComments) && origCone.statusComments.length > 0
                    ? origCone.statusComments[origCone.statusComments.length - 1]
                    : null;
                const hasStatusBadge = Boolean(
                  origCone.delayed ||
                    origCone.workedInShop ||
                    origCone.releasedToWash ||
                    origCone.noWash ||
                    origCone.released ||
                    origCone.serviceTablet ||
                    origCone.takumi ||
                    origCone.washOnly
                );
                return (
                  <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50 space-y-1.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ConeBadge
                        color={origCone.color}
                        number={origCone.number}
                        size="sm"
                        delayed={Boolean(origCone.delayed)}
                        serviceTablet={Boolean(origCone.serviceTablet)}
                        washOnly={Boolean(origCone.washOnly)}
                        takumi={Boolean(origCone.takumi)}
                        releasedToWash={Boolean(origCone.releasedToWash)}
                        workedInShop={Boolean(origCone.workedInShop)}
                        noWash={Boolean(origCone.noWash)}
                        released={Boolean(origCone.released)}
                        showStatusIndicators={showStatusIndicators}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-[#1a1a1a] truncate">
                          Cono {origMeta.label} #{origCone.number} · {origOwner}
                        </div>
                        <div className="text-[11px] text-[#525252] tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="inline-flex items-center gap-1 font-semibold text-[#1a1a1a]">
                            <Clock className="w-3 h-3 shrink-0" />
                            Hora de entrega: {formatSlotLabel(editingTarget.slot)}
                          </span>
                          <span>{formatShortSpanishDate(editingTarget.sourceFecha)}</span>
                        </div>
                      </div>
                    </div>
                    {hasStatusBadge && (
                      <div className="flex flex-wrap items-center gap-1 pt-0.5">
                        {origCone.serviceTablet && (
                          <span className="px-1.5 py-0.5 rounded bg-[#1a1a1a] text-white text-[10px] font-bold leading-none">
                            Service Tablet (ST)
                          </span>
                        )}
                        {origCone.takumi && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#6d28d9] text-white text-[10px] font-bold leading-none">
                            <TakumiIcon className="w-3 h-2.5 shrink-0" />
                            Takumi (TK)
                          </span>
                        )}
                        {origCone.washOnly && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0284c7] text-white text-[10px] font-bold leading-none">
                            <CarWashIcon className="w-3 h-3 shrink-0" />
                            Solo lavado (L)
                          </span>
                        )}
                        {origCone.delayed && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#c3002f] text-white text-[10px] font-bold leading-none">
                            <Clock className="w-2.5 h-2.5 shrink-0" />
                            Con retardo
                          </span>
                        )}
                        {origCone.releasedToWash && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0891b2] text-white text-[10px] font-bold leading-none">
                            <CarWashIcon className="w-3 h-3 shrink-0" />
                            Liberada · Pasó a lavado
                          </span>
                        )}
                        {origCone.noWash && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0f766e] text-white text-[10px] font-bold leading-none">
                            <NoWashIcon className="w-2.5 h-2.5 shrink-0" />
                            No lleva lavado
                          </span>
                        )}
                        {origCone.workedInShop && !origCone.noWash && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#159447] text-white text-[10px] font-bold leading-none">
                            <WorkshopIcon className="w-2.5 h-2.5 shrink-0" />
                            Trabajada en taller
                          </span>
                        )}
                        {origCone.released && !origCone.releasedToWash && (
                          <span className="px-1.5 py-0.5 rounded bg-[#159447] text-white text-[10px] font-bold leading-none">
                            Liberada
                          </span>
                        )}
                      </div>
                    )}
                    {latestCmt?.text && (
                      <div className="text-[11px] text-[#404040] bg-white border border-neutral-200 rounded px-2 py-1 leading-snug">
                        <span className="font-semibold text-[#1a1a1a]">Último comentario:</span>{' '}
                        {latestCmt.text}
                      </div>
                    )}
                  </div>
                );
              })()}
              {canOpenChat && (() => {
                const msgCount = countConeChatMessages(
                  editingTarget.cone,
                  editingTarget.sourceFecha,
                  notifications
                );
                return (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingTarget;
                      setEditConfirmDeleteYellow(false);
                      setEditingTarget(null);
                      setChatTarget(target);
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg border border-[#4f46e5]/35 bg-[#eef2ff] hover:bg-[#e0e7ff] text-[#3730a3] text-xs font-bold transition-colors cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>Ver chat / Historial de mensajes</span>
                    {msgCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-[#4f46e5] text-white text-[10px] font-bold tabular-nums leading-none">
                        {msgCount}
                      </span>
                    )}
                  </button>
                );
              })()}
              <div>
                <div className="text-xs font-semibold text-[#1a1a1a] mb-1.5">Color</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {CONE_ORDER.map((c) => {
                    const meta = CONE_META[c];
                    const selected = editColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setEditColor(c)}
                        className={`flex flex-col items-center justify-center py-2 px-1 rounded-lg border text-[10px] font-bold transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#1a1a1a] ring-2 ring-[#c3002f]/40 bg-neutral-50'
                            : 'border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <span
                          className="w-4 h-4 rounded-full border mb-1"
                          style={{
                            backgroundColor: meta.bgHex,
                            borderColor: c === 'white' ? '#52525B' : meta.borderHex,
                          }}
                        />
                        <span>{meta.shortCode}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Número (1–99)
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={99}
                    value={editNumber}
                    onChange={(e) => setEditNumber(e.target.value)}
                    className="mt-1 w-full px-3 py-2.5 md:py-1.5 text-base md:text-sm font-mono-tabular border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                    required
                  />
                </label>

                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Horario
                  <select
                    value={editSlot}
                    onChange={(e) => setEditSlot(e.target.value)}
                    className="mt-1 w-full px-2.5 py-2.5 md:py-1.5 text-base md:text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                  >
                    {slots.map((s) => (
                      <option key={s} value={s}>
                        {formatSlotLabel(s)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-neutral-200 bg-neutral-50 cursor-pointer text-xs font-medium text-[#1a1a1a]">
                <input
                  type="checkbox"
                  checked={editServiceTablet}
                  onChange={(e) => setEditServiceTablet(e.target.checked)}
                  className="accent-[#c3002f] cursor-pointer"
                />
                <span>Lleva Service Tablet (ST)</span>
              </label>

              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#0284c7]/35 bg-[#f0f9ff] cursor-pointer text-xs font-medium text-[#0c4a6e]">
                <input
                  type="checkbox"
                  checked={editWashOnly}
                  onChange={(e) => setEditWashOnly(e.target.checked)}
                  className="accent-[#0284c7] cursor-pointer"
                />
                <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                <span>Solo lavado (L)</span>
              </label>

              <label className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#6d28d9]/35 bg-[#f5f3ff] cursor-pointer text-xs font-medium text-[#4c1d95]">
                <input
                  type="checkbox"
                  checked={editTakumi}
                  onChange={(e) => setEditTakumi(e.target.checked)}
                  className="accent-[#6d28d9] cursor-pointer"
                />
                <TakumiIcon className="w-5 h-4 text-[#6d28d9] shrink-0" />
                <span>Lleva Takumi (TK)</span>
              </label>

              <label className="block text-xs font-semibold text-[#1a1a1a]">
                Descripción
                <textarea
                  rows={2}
                  maxLength={160}
                  enterKeyHint="done"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      submitEdit();
                    }
                  }}
                  placeholder="Anotación para la controlista (opcional)…"
                  className="mt-1 w-full px-3 py-2 md:py-1.5 text-base md:text-sm font-normal border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f] resize-none"
                />
              </label>

              {editingTarget.cone.color === 'yellow' && (() => {
                const cd = getYellowConeCountdown(editingTarget.cone, now.getTime(), BOARD_TIMEZONE);
                if (!cd) return null;
                const active = isActiveYellowCone(editingTarget.cone);
                return (
                  <div className="px-3 py-2 rounded-lg border border-[#CFA500]/50 bg-[#fff9db] text-[11px] text-[#6e5000] space-y-1">
                    <div className="font-bold flex items-center justify-between gap-2">
                      <span>Cono AM fijo (82 h)</span>
                      {active && !cd.expired ? (
                        <span className="tabular-nums">Quedan {cd.remainingLabel}</span>
                      ) : (
                        <span>{active ? 'Vencido' : 'Liberado'}</span>
                      )}
                    </div>
                    <div className="tabular-nums text-[#7a5b00]">
                      Ingreso: {formatShortSpanishDate(cd.startIsoDate)} · Día {cd.dayNumber} de {cd.totalDays}
                    </div>
                    <div className="tabular-nums text-[#7a5b00]">
                      Días: {cd.stayRangeLabel} · Hasta {cd.expiresLabel}
                    </div>
                  </div>
                );
              })()}

              {editError && <p className="text-xs font-medium text-[#c3002f]">{editError}</p>}

              {editConfirmDeleteYellow ? (
                <div className="p-2.5 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] space-y-2">
                  <p className="text-xs font-bold text-[#9b0024]">
                    ¿Seguro que quieres eliminar el cono amarillo AM#{editingTarget.cone.number}?
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditConfirmDeleteYellow(false)}
                      className="px-3 py-1.5 text-xs font-medium bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap(14);
                        onDeleteCone(
                          editingTarget.slot,
                          editingTarget.cone,
                          isAdmin,
                          editingTarget.sourceFecha
                        );
                        setEditConfirmDeleteYellow(false);
                        setEditingTarget(null);
                      }}
                      className="px-3 py-1.5 text-xs font-bold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
                    >
                      Sí, eliminar
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-neutral-200">
                  <button
                    type="button"
                    onClick={() => {
                      if (editingTarget.cone.color === 'yellow') {
                        hapticTap(10);
                        setEditConfirmDeleteYellow(true);
                        return;
                      }
                      onDeleteCone(
                        editingTarget.slot,
                        editingTarget.cone,
                        isAdmin,
                        editingTarget.sourceFecha
                      );
                      setEditingTarget(null);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#c3002f] border border-[#c3002f]/40 rounded-lg hover:bg-[#fdf3f5] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Eliminar
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditConfirmDeleteYellow(false);
                        setEditingTarget(null);
                      }}
                      className="px-3 py-1.5 text-xs font-medium border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#1a1a1a] rounded-lg hover:bg-neutral-800 cursor-pointer"
                    >
                      Guardar
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      )}
      {/* Touch-friendly modal for adding a cone by color + number (great on phones) */}
      {quickAddSlot && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setQuickAddSlot(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Agregar cono de entrega"
            className="w-full sm:max-w-sm bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
          >
            <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
              <span className="w-10 h-1 rounded-full bg-neutral-300" />
            </div>
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
              <h3 className="text-sm font-bold text-[#1a1a1a]">
                Agregar cono · {formatSlotLabel(quickAddSlot)}
              </h3>
              <button
                type="button"
                onClick={() => setQuickAddSlot(null)}
                aria-label="Cerrar selector de cono"
                className="p-1.5 rounded hover:bg-neutral-100 text-[#6b6b6b] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveQuickAdd}
              onKeyDown={(e) =>
                handleModalEnterSubmit(e, () => {
                  const fakeEvent = { preventDefault: () => {} } as React.FormEvent;
                  handleSaveQuickAdd(fakeEvent);
                })
              }
              className="p-4 space-y-4"
            >
              <div>
                <div className="text-xs font-semibold text-[#1a1a1a] mb-2">Color del cono</div>
                <div className="grid grid-cols-5 gap-2">
                  {CONE_ORDER.map((c) => {
                    const meta = CONE_META[c];
                    const selected = quickColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setQuickColor(c);
                          setQuickError(null);
                        }}
                        className={`flex flex-col items-center justify-center py-2.5 px-1 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                          selected
                            ? 'border-[#1a1a1a] ring-2 ring-[#c3002f]/40 bg-neutral-50'
                            : 'border-neutral-200 hover:bg-neutral-50'
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full border mb-1"
                          style={{
                            backgroundColor: meta.bgHex,
                            borderColor: c === 'white' ? '#52525B' : meta.borderHex,
                          }}
                        />
                        <span>{meta.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Número (1–99)
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={99}
                    autoFocus
                    value={quickNumber}
                    onChange={(e) => {
                      setQuickNumber(e.target.value);
                      setQuickError(null);
                    }}
                    placeholder="Ej. 5"
                    className="mt-1 w-full px-3 py-2.5 text-base font-mono-tabular border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                    required
                  />
                </label>

                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Horario
                  <select
                    value={quickAddSlot}
                    onChange={(e) => {
                      setQuickAddSlot(e.target.value);
                      setQuickError(null);
                    }}
                    className="mt-1 w-full px-2.5 py-2.5 text-base border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                  >
                    {slots.map((s) => (
                      <option key={s} value={s}>
                        {formatSlotLabel(s)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-neutral-200 bg-neutral-50 cursor-pointer text-xs font-semibold text-[#1a1a1a]">
                <input
                  type="checkbox"
                  checked={quickServiceTablet}
                  onChange={(e) => setQuickServiceTablet(e.target.checked)}
                  className="w-4 h-4 accent-[#c3002f] cursor-pointer"
                />
                <span>Lleva Service Tablet (ST)</span>
              </label>

              <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-[#0284c7]/35 bg-[#f0f9ff] cursor-pointer text-xs font-semibold text-[#0c4a6e]">
                <input
                  type="checkbox"
                  checked={quickWashOnly}
                  onChange={(e) => setQuickWashOnly(e.target.checked)}
                  className="w-4 h-4 accent-[#0284c7] cursor-pointer"
                />
                <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                <span>Solo lavado (L)</span>
              </label>

              <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-lg border border-[#6d28d9]/35 bg-[#f5f3ff] cursor-pointer text-xs font-semibold text-[#4c1d95]">
                <input
                  type="checkbox"
                  checked={quickTakumi}
                  onChange={(e) => setQuickTakumi(e.target.checked)}
                  className="w-4 h-4 accent-[#6d28d9] cursor-pointer"
                />
                <TakumiIcon className="w-5 h-4 text-[#6d28d9] shrink-0" />
                <span>Lleva Takumi (TK)</span>
              </label>

              {quickError && <p className="text-xs font-medium text-[#c3002f]">{quickError}</p>}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200">
                <button
                  type="button"
                  onClick={() => setQuickAddSlot(null)}
                  className="px-4 py-2.5 text-xs font-medium border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
                >
                  Colocar cono
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Confirmation bar when tapping × on a yellow (AM) cone */}
      {pendingDeleteYellow && (() => {
        const cd = getYellowConeCountdown(pendingDeleteYellow.cone, now.getTime(), BOARD_TIMEZONE);
        const active = isActiveYellowCone(pendingDeleteYellow.cone);
        return (
          <div
            role="alertdialog"
            aria-modal="true"
            aria-label="Confirmar eliminación de cono amarillo"
            className="fixed inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg z-[92] safe-bottom-toast flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3 rounded-xl border-2 border-[#CFA500] bg-[#1a1a1a] text-white shadow-2xl"
          >
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="shrink-0">
                <ConeBadge
                  color="yellow"
                  number={pendingDeleteYellow.cone.number}
                  size="sm"
                />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold leading-snug">
                  ¿Seguro que quieres eliminar este cono amarillo #{pendingDeleteYellow.cone.number}?
                </div>
                {cd && active && !cd.expired && (
                  <div className="text-[11px] text-[#ffd166] tabular-nums mt-0.5">
                    Le quedan {cd.remainingLabel} de las 82 h (hasta {cd.expiresLabel})
                  </div>
                )}
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setPendingDeleteYellow(null)}
                className="px-3 py-2 sm:py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={confirmPendingYellowDelete}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-lg bg-[#c3002f] hover:bg-[#a60027] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                Sí, eliminar
              </button>
            </div>
          </div>
        );
      })()}

      {/* Option prompt with full cone details when Controlista or non-owner APS taps a cone in Entregas */}
      {quickChatPrompt && (() => {
        const qCone = quickChatPrompt.cone;
        const meta = CONE_META[qCone.color] || CONE_META.blue;
        const ownerName = qCone.ownerLabel || getEditorDisplayName(qCone.ownerId);
        const latestCmt =
          Array.isArray(qCone.statusComments) && qCone.statusComments.length > 0
            ? qCone.statusComments[qCone.statusComments.length - 1]
            : null;
        const yellowCd =
          qCone.color === 'yellow'
            ? getYellowConeCountdown(qCone, now.getTime(), BOARD_TIMEZONE)
            : null;
        const yellowActive = isActiveYellowCone(qCone);
        const hasBadges = Boolean(
          qCone.serviceTablet ||
            qCone.takumi ||
            qCone.washOnly ||
            qCone.delayed ||
            qCone.releasedToWash ||
            qCone.noWash ||
            qCone.workedInShop ||
            qCone.released
        );
        const msgCount = countConeChatMessages(
          qCone,
          quickChatPrompt.sourceFecha,
          notifications
        );
        return (
          <div
            className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setQuickChatPrompt(null);
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Opciones del cono ${meta.shortCode}${qCone.number}`}
              className="w-full sm:max-w-sm max-h-[85dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-xl p-4 space-y-3 overflow-y-auto pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-4"
            >
              <div className="sm:hidden flex justify-center -mt-1 shrink-0" aria-hidden="true">
                <span className="w-10 h-1 rounded-full bg-neutral-300" />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ConeBadge
                    color={qCone.color}
                    number={qCone.number}
                    size="sm"
                    delayed={Boolean(qCone.delayed)}
                    serviceTablet={Boolean(qCone.serviceTablet)}
                    washOnly={Boolean(qCone.washOnly)}
                    takumi={Boolean(qCone.takumi)}
                    releasedToWash={Boolean(qCone.releasedToWash)}
                    workedInShop={Boolean(qCone.workedInShop)}
                    noWash={Boolean(qCone.noWash)}
                    released={Boolean(qCone.released)}
                    showStatusIndicators={showStatusIndicators}
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#1a1a1a] truncate">
                      Cono {meta.label} #{qCone.number}
                    </div>
                    <div className="text-[11px] text-[#525252] tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="inline-flex items-center gap-1 font-semibold text-[#1a1a1a]">
                        <Clock className="w-3 h-3 shrink-0" />
                        {formatSlotLabel(quickChatPrompt.slot)}
                      </span>
                      <span>{formatShortSpanishDate(quickChatPrompt.sourceFecha)}</span>
                      <span className="truncate">{ownerName}</span>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQuickChatPrompt(null)}
                  aria-label="Cerrar opciones de cono"
                  className="p-1 rounded hover:bg-neutral-100 text-[#6b6b6b] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-2.5 rounded-lg border border-neutral-200 bg-neutral-50 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 text-[#525252]">
                  <span className="font-semibold text-[#1a1a1a]">Hora de entrega</span>
                  <span className="font-bold text-[#1a1a1a] tabular-nums">
                    {formatSlotLabel(quickChatPrompt.slot)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#525252]">
                  <span className="font-semibold text-[#1a1a1a]">Fecha</span>
                  <span className="tabular-nums">{formatShortSpanishDate(quickChatPrompt.sourceFecha)}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[#525252]">
                  <span className="font-semibold text-[#1a1a1a]">Asesor / APS</span>
                  <span className="truncate">{ownerName}</span>
                </div>
                <div className="pt-1 border-t border-neutral-200 flex flex-wrap items-center gap-1">
                  {hasBadges ? (
                    <>
                      {qCone.serviceTablet && (
                        <span className="px-1.5 py-0.5 rounded bg-[#1a1a1a] text-white text-[10px] font-bold leading-none">
                          Service Tablet (ST)
                        </span>
                      )}
                      {qCone.takumi && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#6d28d9] text-white text-[10px] font-bold leading-none">
                          <TakumiIcon className="w-3 h-2.5 shrink-0" />
                          Takumi (TK)
                        </span>
                      )}
                      {qCone.washOnly && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0284c7] text-white text-[10px] font-bold leading-none">
                          <CarWashIcon className="w-3 h-3 shrink-0" />
                          Solo lavado (L)
                        </span>
                      )}
                      {qCone.delayed && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#c3002f] text-white text-[10px] font-bold leading-none">
                          <Clock className="w-2.5 h-2.5 shrink-0" />
                          Con retardo
                        </span>
                      )}
                      {qCone.releasedToWash && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0891b2] text-white text-[10px] font-bold leading-none">
                          <CarWashIcon className="w-3 h-3 shrink-0" />
                          Liberada · Pasó a lavado
                        </span>
                      )}
                      {qCone.noWash && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#0f766e] text-white text-[10px] font-bold leading-none">
                          <NoWashIcon className="w-2.5 h-2.5 shrink-0" />
                          No lleva lavado
                        </span>
                      )}
                      {qCone.workedInShop && !qCone.noWash && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#159447] text-white text-[10px] font-bold leading-none">
                          <WorkshopIcon className="w-2.5 h-2.5 shrink-0" />
                          Trabajada en taller
                        </span>
                      )}
                      {qCone.released && !qCone.releasedToWash && (
                        <span className="px-1.5 py-0.5 rounded bg-[#159447] text-white text-[10px] font-bold leading-none">
                          Liberada
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-[11px] text-[#6b6b6b]">Sin indicadores adicionales</span>
                  )}
                </div>
              </div>

              {yellowCd && (
                <div className="px-3 py-2 rounded-lg border border-[#CFA500]/50 bg-[#fff9db] text-[11px] text-[#6e5000] space-y-1">
                  <div className="font-bold flex items-center justify-between gap-2">
                    <span>Cono AM fijo (82 h)</span>
                    {yellowActive && !yellowCd.expired ? (
                      <span className="tabular-nums">Quedan {yellowCd.remainingLabel}</span>
                    ) : (
                      <span>{yellowActive ? 'Vencido' : 'Liberado'}</span>
                    )}
                  </div>
                  <div className="tabular-nums text-[#7a5b00]">
                    Ingreso: {formatShortSpanishDate(yellowCd.startIsoDate)} · Día {yellowCd.dayNumber} de {yellowCd.totalDays}
                  </div>
                  <div className="tabular-nums text-[#7a5b00]">
                    Días: {yellowCd.stayRangeLabel} · Hasta {yellowCd.expiresLabel}
                  </div>
                </div>
              )}

              {qCone.description && (
                <div className="px-3 py-2 rounded-lg border border-neutral-200 bg-white text-xs text-[#262626] leading-snug">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-[#6b6b6b] mb-0.5">
                    Descripción
                  </div>
                  <div>{qCone.description}</div>
                </div>
              )}

              {latestCmt?.text && (
                <div className="px-3 py-2 rounded-lg border border-neutral-200 bg-white text-xs text-[#262626] leading-snug">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-[#6b6b6b] mb-0.5">
                    Último comentario
                  </div>
                  <div>{latestCmt.text}</div>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  const target = quickChatPrompt;
                  setQuickChatPrompt(null);
                  setChatTarget(target);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg bg-[#4f46e5] hover:bg-[#4338ca] text-white text-xs sm:text-sm font-bold transition-colors cursor-pointer"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Ver chat / Historial de mensajes</span>
                {msgCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/20 text-white text-[10px] font-bold tabular-nums leading-none">
                    {msgCount}
                  </span>
                )}
              </button>
            </div>
          </div>
        );
      })()}

      {addonPrompt && (() => {
        const needsSt = addonPrompt.cones.some((c) => !c.serviceTablet);
        const needsTk = addonPrompt.cones.some((c) => !c.takumi);
        const stAdded = !needsSt;
        const tkAdded = !needsTk;
        const promptQuestion =
          needsSt && needsTk
            ? `Hola ${addonPrompt.ownerName}, ¿tu cono nuevo no lleva Service Tablet o Takumi?`
            : needsSt
            ? `Hola ${addonPrompt.ownerName}, ¿tu cono nuevo no lleva Service Tablet?`
            : `Hola ${addonPrompt.ownerName}, ¿tu cono nuevo no lleva Takumi?`;
        return (
          <div
            className="fixed inset-0 z-[85] flex items-center justify-center p-4 pointer-events-none"
            role="alertdialog"
            aria-live="assertive"
            aria-label="Confirmar Service Tablet o Takumi para cono nuevo"
          >
            <div className="pointer-events-auto w-full max-w-md bg-white rounded-2xl border-2 border-[#1a1a1a] shadow-2xl overflow-hidden">
              <div className="p-4 sm:p-5 space-y-3.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex items-center gap-1 shrink-0">
                      {addonPrompt.cones.slice(0, 3).map((c) => (
                        <ConeBadge
                          key={`${c.color}-${c.number}`}
                          color={c.color}
                          number={c.number}
                          size="sm"
                        />
                      ))}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm sm:text-[15px] font-bold text-[#1a1a1a] leading-snug">
                        {promptQuestion}
                      </p>
                      <p className="text-[11px] text-[#6b6b6b] tabular-nums mt-0.5">
                        Horario: {formatSlotLabel(addonPrompt.slot)}
                        {addonPrompt.cones.length > 1 ? ` · ${addonPrompt.cones.length} conos` : ''}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={dismissAddonPrompt}
                    aria-label="Cerrar aviso"
                    className="p-1 rounded-lg hover:bg-neutral-100 text-[#6b6b6b] cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={stAdded}
                    onClick={() => applyAddonToPromptCones('serviceTablet')}
                    className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
                      stAdded
                        ? 'bg-[#159447] text-white cursor-default'
                        : 'bg-[#1a1a1a] hover:bg-neutral-800 text-white active:scale-[0.98] cursor-pointer'
                    }`}
                  >
                    {stAdded ? (
                      <Check className="w-4 h-4 shrink-0" />
                    ) : (
                      <Tablet className="w-4 h-4 shrink-0" />
                    )}
                    <span>{stAdded ? 'Service Tablet agregado' : 'Sí, Service Tablet'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={tkAdded}
                    onClick={() => applyAddonToPromptCones('takumi')}
                    className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-colors ${
                      tkAdded
                        ? 'bg-[#159447] text-white cursor-default'
                        : 'bg-[#6d28d9] hover:bg-[#5b21b6] text-white active:scale-[0.98] cursor-pointer'
                    }`}
                  >
                    {tkAdded ? (
                      <Check className="w-4 h-4 shrink-0" />
                    ) : (
                      <TakumiIcon className="w-5 h-4 shrink-0" />
                    )}
                    <span>{tkAdded ? 'Takumi agregado' : 'Sí, Takumi'}</span>
                  </button>
                </div>
              </div>
              <div className="h-1 w-full bg-neutral-200 overflow-hidden" aria-hidden="true">
                <div
                  key={addonPrompt.key}
                  className={`h-full bg-[#c3002f] transition-[width] duration-[12000ms] ease-linear ${
                    addonBarShrinking ? 'w-0' : 'w-full'
                  }`}
                />
              </div>
            </div>
          </div>
        );
      })()}

      {chatTarget && (
        <ConeChatHistoryModal
          fecha={chatTarget.sourceFecha}
          slot={chatTarget.slot}
          cone={chatTarget.cone}
          notifications={notifications}
          currentRole={presence.myRole}
          onReply={onReply}
          onClose={() => setChatTarget(null)}
        />
      )}
    </aside>
  );
});
