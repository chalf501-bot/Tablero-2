import {
  Bell,
  BellOff,
  BellRing,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  Lock,
  MessageSquare,
  Reply,
  Send,
  Tablet,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import {
  BOARD_TIMEZONE,
  CONE_META,
  CONE_RETENTION_MS,
  formatRemainingDuration,
  getActiveYellowConeIds,
  getYellowConeCountdown,
} from '../../shared/boardLogic';
import type { ConeEntry, DailyOrderRecord, DeliveryNotification } from '../../shared/types';
import type { DesktopNotifStatus } from '../utils/desktopNotifications';
import { CarWashIcon, MechanicCheckIcon, NoWashIcon, TakumiIcon, WorkshopIcon } from './StatusIcons';
import { OrderProgressStrip, computeOrderCounts } from './OrderProgressStrip';

type FilterTab = 'all' | 'yellow' | 'other';

const apsShortTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
});
const apsReadableDateFormatter = new Intl.DateTimeFormat('es-MX', {
  day: '2-digit',
  month: 'short',
});

function formatShortTime(ts: number): string {
  try {
    return apsShortTimeFormatter.format(ts);
  } catch {
    return '';
  }
}

function formatReadableDate(iso: string): string {
  try {
    const [y, m, d] = iso.split('-').map(Number);
    if (!y || !m || !d) return iso;
    return apsReadableDateFormatter.format(new Date(y, m - 1, d));
  } catch {
    return iso;
  }
}

function getKindLabel(kind?: DeliveryNotification['kind'], color?: DeliveryNotification['color']): string {
  switch (kind) {
    case 'worked_in_shop':
      return 'Trabajada en taller';
    case 'worked_no_wash':
      return 'Trabajada en taller · No lleva lavado';
    case 'released_to_wash':
      return 'Unidad liberada en taller · Se pasa a lavado';
    case 'delivery_check':
      return '¿Ya se entregó esta unidad?';
    case 'delayed':
      return 'Entrega con retardo';
    case 'yellow_status_comment':
      return color === 'yellow' ? 'Estatus de cono AM' : 'Comentario de controlista';
    case 'released':
      return 'Cono AM liberado';
    case 'cone_updated':
      return 'Entrega actualizada';
    case 'status_reverted':
      return 'Estatus actualizado';
    case 'reply':
      return 'Respuesta';
    case 'yellow_status_due':
      return 'Estatus diario 2:00 p. m.';
    case 'reminder_75m':
    case 'reminder_60m':
      return 'Próxima a entregar';
    case 'worked_check':
      return '¿Ya se trabajó la unidad?';
    default:
      return 'Actualización de entrega';
  }
}

export const ApsNotificationsView = memo(function ApsNotificationsView({
  notifications,
  entregas,
  now,
  ownerLabel,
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
  onDeleteNotification,
  onReply,
  onDeleteCone,
  onOpenBoard,
  fecha,
  ownerId,
  dailyOrderLog,
}: {
  notifications: DeliveryNotification[];
  entregas: Record<string, Record<string, ConeEntry[]>>;
  now: Date;
  ownerLabel: string;
  unreadIds?: Set<string>;
  desktopStatus?: DesktopNotifStatus;
  soundEnabled?: boolean;
  soundLocked?: boolean;
  notificationsDisabledByAdmin?: boolean;
  onEnableDesktop?: () => void;
  onTestDesktop?: () => void;
  onOpenNotifHelp?: () => void;
  onToggleSound?: () => void;
  onMarkAllRead?: () => void;
  onDeleteNotification: (notificationId: string) => void;
  onReply?: (notificationId: string, message: string) => void;
  onDeleteCone?: (fecha: string, slot: string, cone: ConeEntry) => void;
  onOpenBoard?: () => void;
  fecha?: string;
  ownerId?: string | null;
  dailyOrderLog?: Record<string, Record<string, DailyOrderRecord>>;
}) {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [testing, setTesting] = useState(false);
  const [replyingId, setReplyingId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const QUICK_REPLIES = [
    'Enterado, gracias.',
    'Ya se le avisó al cliente.',
    'El cliente está en camino.',
    '¿En cuánto tiempo queda lista?',
  ];
  const submitReply = (notificationId: string, text: string) => {
    const clean = text.trim();
    if (!clean || !onReply) return;
    onReply(notificationId, clean);
    setReplyingId(null);
    setReplyDraft('');
  };
  const nowMs = now.getTime();
  const unreadCount = useMemo(
    () => (unreadIds ? notifications.filter((n) => unreadIds.has(n.id)).length : 0),
    [notifications, unreadIds]
  );

  const handleTest = async () => {
    if (!onTestDesktop) return;
    setTesting(true);
    try {
      await onTestDesktop();
    } finally {
      window.setTimeout(() => setTesting(false), 600);
    }
  };

  const activeYellowIds = useMemo(() => getActiveYellowConeIds({ entregas }), [entregas]);

  const apsOrderCounts = useMemo(
    () =>
      ownerId && fecha
        ? computeOrderCounts(entregas, fecha, nowMs, ownerId, dailyOrderLog)
        : null,
    [entregas, fecha, nowMs, ownerId, dailyOrderLog]
  );

  // Build quick lookup for live custom names on cones
  const coneById = useMemo(() => {
    const map = new Map<string, ConeEntry>();
    for (const dayMap of Object.values(entregas || {})) {
      for (const list of Object.values(dayMap || {})) {
        if (!Array.isArray(list)) continue;
        for (const c of list) {
          if (c?.id) map.set(c.id, c);
        }
      }
    }
    return map;
  }, [entregas]);

  // Sort strictly newest -> oldest
  const sorted = useMemo(() => {
    return [...notifications].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }, [notifications]);

  const counts = useMemo(() => {
    let yellow = 0;
    let other = 0;
    for (const n of sorted) {
      if (n.color === 'yellow') yellow += 1;
      else other += 1;
    }
    return { all: sorted.length, yellow, other };
  }, [sorted]);

  const filtered = useMemo(() => {
    if (filter === 'yellow') return sorted.filter((n) => n.color === 'yellow');
    if (filter === 'other') return sorted.filter((n) => n.color !== 'yellow');
    return sorted;
  }, [sorted, filter]);

  return (
    <section
      aria-label="Mis notificaciones"
      className="flex-1 min-h-0 flex flex-col bg-white rounded-xl border border-neutral-200 overflow-hidden"
    >
      {/* Top alert toolbar: horizontally scrollable icon-only strip on phones, full labels on tablet/desktop */}
      {desktopStatus && onEnableDesktop && (
        <div className="flex flex-nowrap overflow-x-auto no-scrollbar sm:flex-wrap sm:overflow-visible items-center justify-between gap-2 sm:gap-2.5 px-3 sm:px-4 py-2 sm:py-2.5 border-b border-neutral-200 bg-white shrink-0">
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
                {onTestDesktop && (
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
                )}
              </>
            ) : desktopStatus === 'unsupported' ? (
              <button
                type="button"
                onClick={onOpenNotifHelp || onEnableDesktop}
                title="Alertas no compatibles con este navegador (clic para detalles)"
                aria-label="Alertas no compatibles"
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-2 sm:py-1 rounded-lg bg-neutral-100 hover:bg-neutral-200/70 text-xs sm:text-sm font-medium text-[#6b6b6b] cursor-pointer shrink-0"
              >
                <BellOff className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Alertas no compatibles con este navegador</span>
              </button>
            ) : desktopStatus === 'denied' || desktopStatus === 'iframe-blocked' ? (
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={onOpenNotifHelp || onEnableDesktop}
                  title={
                    desktopStatus === 'iframe-blocked'
                      ? 'Abre este enlace en una pestaña nueva para activar alertas'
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
                aria-label="Activar alertas en pantalla"
                title="Activar alertas en pantalla"
                onClick={onEnableDesktop}
                className="inline-flex items-center justify-center gap-1.5 w-9 h-9 sm:w-auto sm:h-auto sm:px-3 sm:py-1.5 text-xs sm:text-[13px] font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Bell className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Activar alertas en pantalla</span>
              </button>
            )}
          </div>

          <div className="flex flex-nowrap sm:flex-wrap items-center gap-2 shrink-0">
            {unreadCount > 0 && onMarkAllRead && (
              <button
                type="button"
                aria-label={`Marcar leídas (${unreadCount})`}
                title={`Marcar leídas (${unreadCount})`}
                onClick={onMarkAllRead}
                className="relative inline-flex items-center justify-center gap-1 w-9 h-9 sm:w-auto sm:h-auto sm:px-2.5 sm:py-1.5 text-xs font-medium text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 rounded-lg transition-colors active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
              >
                <CheckCheck className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-[#c3002f] shrink-0" />
                <span className="hidden sm:inline">Marcar leídas ({unreadCount})</span>
                <span className="sm:hidden absolute -top-1 -right-1 min-w-[16px] h-[16px] px-1 rounded-full bg-[#c3002f] text-white text-[9px] font-bold tabular-nums flex items-center justify-center">
                  {unreadCount}
                </span>
              </button>
            )}
            {onToggleSound && (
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
                aria-pressed={Boolean(soundEnabled)}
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
            )}
          </div>
        </div>
      )}

      {/* Filter bar + concise retention note (no duplicate "Ir al Tablero" button since Tablero lives in main nav) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3 sm:px-4 py-2 sm:py-2.5 border-b border-neutral-200 bg-neutral-50/70 shrink-0">
        <div className="flex items-center gap-1 p-0.5 bg-neutral-200/70 rounded-lg overflow-x-auto no-scrollbar max-w-full">
          {(
            [
              { id: 'all', label: `Todas (${counts.all})` },
              { id: 'yellow', label: `Amarillas AM (${counts.yellow})` },
              { id: 'other', label: `Otras · 24 h (${counts.other})` },
            ] as Array<{ id: FilterTab; label: string }>
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                  active
                    ? 'bg-white text-[#1a1a1a] shadow-sm'
                    : 'text-[#52525b] hover:text-[#1a1a1a]'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-[#6b6b6b] hidden sm:block">
          {ownerLabel} · Vigencia: 24 h (órdenes AM permanecen abiertas hasta su cierre)
        </p>
      </div>

      {apsOrderCounts && (
        <OrderProgressStrip counts={apsOrderCounts} label="Tus conos" />
      )}

      {/* Notifications list */}
      <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-neutral-200">
        {filtered.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center text-center px-6 py-12">
            <Bell className="w-9 h-9 text-neutral-300 mb-3" />
            <p className="text-sm sm:text-base font-semibold text-[#1a1a1a]">
              {filter === 'all'
                ? 'No tienes notificaciones pendientes'
                : filter === 'yellow'
                ? 'No hay notificaciones de conos amarillos (AM)'
                : 'No hay notificaciones de otros colores'}
            </p>
            <p className="text-xs text-[#6b6b6b] mt-1 max-w-sm">
              Los avisos de tus unidades aparecerán aquí guardados aunque cierres la alerta emergente.
            </p>
          </div>
        ) : (
          filtered.map((n) => {
            const meta = CONE_META[n.color] || CONE_META.blue;
            const liveCone = n.coneId ? coneById.get(n.coneId) : undefined;
            const isYellow = n.color === 'yellow';
            const isYellowOpen = Boolean(isYellow && n.coneId && activeYellowIds.has(n.coneId));
            const remainingMs = Math.max(0, CONE_RETENTION_MS - (nowMs - (n.createdAt || nowMs)));
            const kindLabel = getKindLabel(n.kind, n.color);
            const isDeliveryCheck = n.kind === 'delivery_check';
            const isReleasedToWash = n.kind === 'released_to_wash';
            const isOwnReply =
              n.kind === 'reply' &&
              (n.replyFromRole === 'editor' || n.replyFromRole === 'projector');
            const isIncomingReply = n.kind === 'reply' && !isOwnReply;
            const isUnread = Boolean(unreadIds?.has(n.id));

            return (
              <div
                key={n.id}
                className={`flex items-start gap-3.5 px-4 py-3.5 transition-colors hover:bg-neutral-50 ${
                  isUnread
                    ? 'bg-[#fdf3f5]'
                    : isIncomingReply
                    ? 'bg-[#eef2ff]/60'
                    : isDeliveryCheck
                    ? 'bg-[#fdf3f5]/60'
                    : isReleasedToWash
                    ? 'bg-[#f0f9ff]/60'
                    : isYellowOpen
                    ? 'bg-[#fff9db]/40'
                    : 'bg-white'
                }`}
              >
                {/* Cone badge square */}
                <div
                  className="relative shrink-0 w-11 h-11 rounded-lg border-2 flex flex-col items-center justify-center leading-none mt-0.5"
                  style={{
                    backgroundColor: meta.bgHex,
                    borderColor: n.color === 'white' ? '#52525B' : meta.borderHex,
                    color: meta.textHex,
                  }}
                >
                  {((liveCone?.washOnly || n.washOnly) || liveCone?.releasedToWash || n.kind === 'released_to_wash') && (
                    <span
                      title={
                        liveCone?.releasedToWash || n.kind === 'released_to_wash'
                          ? 'Unidad liberada en taller · Se pasa a lavado'
                          : 'Solo lavado'
                      }
                      className={`absolute -bottom-1.5 -left-1.5 w-4 h-4 rounded-full ${
                        liveCone?.releasedToWash || n.kind === 'released_to_wash'
                          ? 'bg-[#0891b2]'
                          : 'bg-[#0284c7]'
                      } text-white border border-white flex items-center justify-center shadow-sm`}
                    >
                      <CarWashIcon className="w-3 h-3" />
                    </span>
                  )}
                  {(liveCone?.noWash || n.kind === 'worked_no_wash') ? (
                    <span
                      title="Trabajada en taller · No lleva lavado"
                      className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#0f766e] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <NoWashIcon className="w-2.5 h-2.5" />
                    </span>
                  ) : (liveCone?.workedInShop || n.kind === 'worked_in_shop') ? (
                    <span
                      title="Trabajada en taller"
                      className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center shadow-sm"
                    >
                      <WorkshopIcon className="w-2.5 h-2.5" />
                    </span>
                  ) : null}
                  <span className="text-[9px] font-bold opacity-90">{n.shortCode}</span>
                  <span className="text-base font-extrabold tabular-nums">{n.number}</span>
                </div>

                {/* Main body */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-[#1a1a1a]">
                      {n.kind === 'released_to_wash' && (
                        <CarWashIcon className="w-4 h-4 text-[#0284c7] shrink-0" />
                      )}
                      {n.kind === 'worked_in_shop' && (
                        <MechanicCheckIcon className="w-5 h-4 text-[#159447] shrink-0" />
                      )}
                      {n.kind === 'worked_no_wash' && (
                        <NoWashIcon className="w-4 h-4 text-[#0f766e] shrink-0" />
                      )}
                      {kindLabel}
                    </span>
                    {isUnread && (
                      <span className="text-[11px] font-bold text-[#c3002f]">
                        · Nueva
                      </span>
                    )}
                    {(liveCone?.serviceTablet || n.serviceTablet) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#c3002f]">
                        <Tablet className="w-3 h-3" />
                        ST
                      </span>
                    )}
                    {(liveCone?.takumi || n.takumi) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#4c1d95]">
                        <TakumiIcon className="w-4 h-3 text-[#6d28d9]" />
                        TK
                      </span>
                    )}
                    {(liveCone?.washOnly || n.washOnly) && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0369a1]">
                        <CarWashIcon className="w-3.5 h-3.5 text-[#0284c7]" />
                        Solo lavado
                      </span>
                    )}
                    {liveCone?.releasedToWash && n.kind !== 'released_to_wash' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0369a1]">
                        <CarWashIcon className="w-3.5 h-3.5 text-[#0284c7]" />
                        Liberada · Pasó a lavado
                      </span>
                    )}
                    {liveCone?.noWash && n.kind !== 'worked_no_wash' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#0f766e]">
                        <NoWashIcon className="w-3.5 h-3.5" />
                        Trabajada · No lleva lavado
                      </span>
                    )}
                    {liveCone?.workedInShop && !liveCone?.noWash && n.kind !== 'worked_in_shop' && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#159447]">
                        <MechanicCheckIcon className="w-4 h-3.5" />
                        Trabajada en taller
                      </span>
                    )}
                  </div>

                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#6b6b6b]">
                    <span>
                      Entrega: <strong className="text-[#1a1a1a]">{n.slotLabel}</strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {formatReadableDate(n.fecha)} · {formatShortTime(n.createdAt)}
                    </span>
                    {n.actorName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Por {n.actorName}</span>
                      </>
                    )}
                  </div>

                  {isOwnReply && (
                    <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-[#159447]">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      Tu respuesta · Enviada a Sabrina
                    </div>
                  )}

                  {n.replySnippet && (
                    <div className="mt-1 text-[11px] text-[#6b6b6b] italic truncate">
                      En respuesta a: “{n.replySnippet}”
                    </div>
                  )}

                  {(n.comment || n.kind === 'delayed') && (
                    <div
                      className={`mt-1.5 flex items-start gap-1.5 text-xs text-[#1a1a1a] border rounded-md px-2.5 py-1.5 ${
                        isIncomingReply
                          ? 'bg-[#eef2ff] border-[#c7d2fe]'
                          : 'bg-neutral-100/90 border-neutral-200'
                      }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-[#6b6b6b] shrink-0 mt-0.5" />
                      <span className="break-words">
                        {n.comment || 'Entrega con retardo en taller. Avísale a tu cliente.'}
                      </span>
                    </div>
                  )}

                  {isDeliveryCheck && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {liveCone && onDeleteCone ? (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteCone(n.fecha, n.slot, liveCone);
                            onDeleteNotification(n.id);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#c3002f] hover:bg-[#a60027] text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          Confirmar entrega y quitar cono
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#159447]">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          Cono ya retirado de Entregas
                        </span>
                      )}
                    </div>
                  )}

                  {onReply && !isDeliveryCheck && (
                    <div className="mt-2">
                      {replyingId === n.id ? (
                        <div className="space-y-1.5 p-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
                          <div className="flex flex-wrap gap-1.5">
                            {QUICK_REPLIES.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => submitReply(n.id, preset)}
                                className="px-2 py-1 text-[11px] font-semibold text-[#1a1a1a] bg-white hover:bg-[#1a1a1a] hover:text-white border border-neutral-300 rounded-md transition-colors cursor-pointer"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              maxLength={300}
                              value={replyDraft}
                              onChange={(e) => setReplyDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  submitReply(n.id, replyDraft);
                                } else if (e.key === 'Escape') {
                                  setReplyingId(null);
                                  setReplyDraft('');
                                }
                              }}
                              placeholder="Escribe una respuesta para Sabrina..."
                              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white border border-neutral-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                            />
                            <button
                              type="button"
                              disabled={!replyDraft.trim()}
                              onClick={() => submitReply(n.id, replyDraft)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#1a1a1a] hover:bg-[#c3002f] disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                            >
                              <Send className="w-3 h-3" />
                              Enviar respuesta
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setReplyingId(null);
                                setReplyDraft('');
                              }}
                              className="px-2 py-1.5 text-xs font-medium text-[#6b6b6b] hover:text-[#1a1a1a] cursor-pointer shrink-0"
                            >
                              Cancelar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyingId(n.id);
                            setReplyDraft('');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 bg-white hover:bg-neutral-100 text-[11px] font-semibold text-[#1a1a1a] transition-colors cursor-pointer"
                        >
                          <Reply className="w-3 h-3 text-[#4f46e5]" />
                          {isOwnReply ? 'Enviar seguimiento' : 'Responder'}
                        </button>
                      )}
                    </div>
                  )}

                  {/* Retention indicator */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                    {isYellowOpen ? (() => {
                      const cd = liveCone
                        ? getYellowConeCountdown(liveCone, now.getTime(), BOARD_TIMEZONE)
                        : null;
                      return (
                        <span className="inline-flex items-center gap-1 text-[#8a6500] tabular-nums">
                          <Clock className="w-3 h-3 shrink-0" />
                          {cd && !cd.expired
                            ? `Orden AM abierta · Quedan ${cd.remainingLabel} de 82 h (hasta ${cd.expiresLabel})`
                            : 'Orden AM abierta · Permanece guardada hasta cierre'}
                        </span>
                      );
                    })() : isYellow ? (
                      <span className="inline-flex items-center gap-1 text-[#159447]">
                        <CheckCircle2 className="w-3 h-3 shrink-0" />
                        Orden cerrada · Expira en {formatRemainingDuration(remainingMs)}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[#6b6b6b]">
                        <Clock className="w-3 h-3 shrink-0" />
                        Vigencia 24 h · Expira en {formatRemainingDuration(remainingMs)}
                      </span>
                    )}
                  </div>
                </div>

                {/* Delete button (strictly removes ONLY this notification for this APS) */}
                <button
                  type="button"
                  onClick={() => onDeleteNotification(n.id)}
                  title="Eliminar únicamente este aviso (no elimina el cono ni la orden)"
                  aria-label={`Eliminar aviso de ${meta.shortCode}${n.number}`}
                  className="shrink-0 p-2 rounded-lg text-[#6b6b6b] hover:text-[#c3002f] hover:bg-[#fdf3f5] border border-transparent hover:border-[#c3002f]/25 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
});
