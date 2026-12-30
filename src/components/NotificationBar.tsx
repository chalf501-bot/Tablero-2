import { Bell, ChevronDown, ChevronUp, Reply, Send, Trash2, X } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { useBackHandler } from '../hooks/useMobileBackNavigation';
import { hapticTap } from '../utils/haptics';
import { CONE_META } from '../../shared/boardLogic';
import type { ConeEntry, DeliveryNotification } from '../../shared/types';
import { CarWashIcon, MechanicCheckIcon, NoWashIcon } from './StatusIcons';

const notifTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
});

function formatNotifTime(ts: number): string {
  try {
    return notifTimeFormatter.format(ts);
  } catch {
    return '';
  }
}

export const NotificationBar = memo(function NotificationBar({
  notifications,
  activeToasts,
  entregas,
  unreadCount = 0,
  onDismissToast,
  onOpenAll,
  onDeleteCone,
  onDeleteNotification,
  onMarkReleasedToWash,
  onMarkWorkedInShop,
  onReply,
  hideHistoryButton = false,
}: {
  notifications: DeliveryNotification[];
  activeToasts: DeliveryNotification[];
  entregas?: Record<string, Record<string, ConeEntry[]>>;
  unreadCount?: number;
  onDismissToast: (id: string) => void;
  onOpenAll?: () => void;
  onDeleteCone?: (fecha: string, slot: string, cone: ConeEntry) => void;
  onDeleteNotification?: (notificationId: string) => void;
  onMarkReleasedToWash?: (fecha: string, slot: string, coneId: string) => void;
  onMarkWorkedInShop?: (fecha: string, slot: string, coneId: string, comment?: string, noWash?: boolean) => void;
  onReply?: (notificationId: string, message: string) => void;
  hideHistoryButton?: boolean;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [replyingToast, setReplyingToast] = useState<DeliveryNotification | null>(null);
  const [replyingHistId, setReplyingHistId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState('');
  const [swipeState, setSwipeState] = useState<{ id: string; dx: number; dy: number } | null>(null);

  useBackHandler(historyOpen, () => setHistoryOpen(false));

  const toastTouchStart = (id: string, e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea')) return;
    const t = e.touches[0];
    e.currentTarget.dataset.swipeX = String(t.clientX);
    e.currentTarget.dataset.swipeY = String(t.clientY);
    setSwipeState({ id, dx: 0, dy: 0 });
  };
  const toastTouchMove = (id: string, e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const sx = Number(e.currentTarget.dataset.swipeX);
    const sy = Number(e.currentTarget.dataset.swipeY);
    if (!Number.isFinite(sx) || !Number.isFinite(sy)) return;
    const dx = Math.max(0, e.touches[0].clientX - sx);
    const dy = Math.min(0, e.touches[0].clientY - sy);
    if (dx > 6 || dy < -6) {
      setSwipeState({ id, dx, dy });
    }
  };
  const toastTouchEnd = (id: string, e: React.TouchEvent<HTMLDivElement>) => {
    delete e.currentTarget.dataset.swipeX;
    delete e.currentTarget.dataset.swipeY;
    if (swipeState && swipeState.id === id) {
      if (swipeState.dx > 76 || swipeState.dy < -36) {
        hapticTap(10);
        onDismissToast(id);
      }
    }
    setSwipeState(null);
  };

  const sendReplyAndClear = (notifId: string, text: string) => {
    const clean = text.trim();
    if (!clean || !onReply) return;
    onReply(notifId, clean);
    setReplyDraft('');
    setReplyingToast(null);
    setReplyingHistId(null);
    onDismissToast(notifId);
  };

  const displayedToasts = useMemo(() => {
    if (!replyingToast) return activeToasts;
    if (activeToasts.some((t) => t.id === replyingToast.id)) return activeToasts;
    return [replyingToast, ...activeToasts];
  }, [activeToasts, replyingToast]);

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

  return (
    <>
      {/* Live toast notifications in bottom-center (web page & PWA) */}
      {displayedToasts.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed ${
            hideHistoryButton ? 'bottom-4' : 'bottom-16 sm:bottom-4'
          } inset-x-3 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 z-[60] pointer-events-none flex flex-col items-center gap-2 sm:w-[min(92vw,520px)]`}
        >
          <div className="w-full flex flex-col gap-2 pointer-events-auto">
          {displayedToasts.map((notif) => {
            const meta = CONE_META[notif.color] || CONE_META.blue;
            const isTestToast = notif.id.startsWith('local-test-');
            return (
              <div
                key={notif.id}
                onTouchStart={(e) => toastTouchStart(notif.id, e)}
                onTouchMove={(e) => toastTouchMove(notif.id, e)}
                onTouchEnd={(e) => toastTouchEnd(notif.id, e)}
                onTouchCancel={() => setSwipeState(null)}
                style={
                  swipeState?.id === notif.id
                    ? {
                        transform: `translate3d(${swipeState.dx}px, ${swipeState.dy}px, 0)`,
                        opacity: Math.max(0.25, 1 - Math.max(swipeState.dx / 180, -swipeState.dy / 90)),
                      }
                    : undefined
                }
                className={`flex items-center gap-3 px-4 py-3 rounded-xl bg-[#1a1a1a] text-white border border-white/15 shadow-2xl ${
                  swipeState?.id === notif.id ? '' : 'transition-transform duration-150'
                }`}
              >
                <span
                  className={`shrink-0 w-8 h-8 rounded-full flex items-center justify-center ${
                    isTestToast
                      ? 'bg-[#159447]'
                      : notif.kind === 'released_to_wash'
                      ? 'bg-[#0284c7]'
                      : notif.kind === 'worked_in_shop'
                      ? 'bg-[#159447]'
                      : notif.kind === 'worked_no_wash'
                      ? 'bg-[#0f766e]'
                      : notif.kind === 'cone_updated'
                      ? 'bg-[#d97706]'
                      : notif.kind === 'status_reverted'
                      ? 'bg-[#52525b]'
                      : notif.kind === 'reply'
                      ? 'bg-[#4f46e5]'
                      : 'bg-[#c3002f]'
                  }`}
                >
                  {notif.kind === 'released_to_wash' ? (
                    <CarWashIcon className="w-4 h-4 text-white" />
                  ) : notif.kind === 'worked_in_shop' ? (
                    <MechanicCheckIcon className="w-5 h-4 text-white" />
                  ) : notif.kind === 'worked_no_wash' ? (
                    <NoWashIcon className="w-4 h-4 text-white" />
                  ) : notif.kind === 'reply' ? (
                    <Reply className="w-4 h-4 text-white" />
                  ) : (
                    <Bell className="w-4 h-4 text-white" />
                  )}
                </span>
                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm sm:text-[15px]">
                  <span className="font-semibold">
                    {isTestToast
                      ? 'Alerta de prueba · Página web y PWA'
                      : notif.kind === 'reply'
                      ? `Respuesta de ${notif.actorName || notif.editorName} · ${notif.slotLabel}`
                      : notif.kind === 'cone_updated'
                      ? `Entrega actualizada · ${notif.slotLabel}`
                      : notif.kind === 'status_reverted'
                      ? `Estatus actualizado · ${notif.slotLabel}`
                      : notif.kind === 'reminder_75m' || notif.kind === 'reminder_60m'
                      ? `Próxima a entregar · ${notif.slotLabel}`
                      : notif.kind === 'worked_check'
                      ? `¿Ya se trabajó la unidad? · ${notif.slotLabel}`
                      : notif.kind === 'delayed'
                      ? `Entrega con retardo · ${notif.slotLabel}`
                      : notif.kind === 'worked_in_shop'
                      ? `Trabajada en taller · ${notif.slotLabel}`
                      : notif.kind === 'worked_no_wash'
                      ? `Trabajada en taller · No lleva lavado · ${notif.slotLabel}`
                      : notif.kind === 'released_to_wash'
                      ? `Liberada en taller, se pasa a lavado · ${notif.slotLabel}`
                      : notif.kind === 'delivery_check'
                      ? `¿Ya se entregó la unidad? · ${notif.slotLabel}`
                      : notif.kind === 'yellow_status_due'
                      ? `Estatus diario (2:00 p. m.) pendiente · AM #${notif.number}`
                      : notif.kind === 'yellow_status_comment'
                      ? notif.color === 'yellow'
                        ? `Estatus AM actualizado · ${notif.slotLabel}`
                        : `Comentario en orden · ${notif.slotLabel}`
                      : notif.kind === 'released'
                      ? `Cono AM liberado · ${notif.slotLabel}`
                      : `Entrega programada a las ${notif.slotLabel}`}
                  </span>
                  <span className="text-white/40" aria-hidden="true">
                    |
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono-tabular font-bold">
                    <span
                      className="w-3.5 h-3.5 rounded-full border shrink-0"
                      style={{
                        backgroundColor: meta.bgHex,
                        borderColor: notif.color === 'white' ? '#a1a1aa' : meta.bgHex,
                      }}
                      aria-hidden="true"
                    />
                    {notif.shortCode}
                    {notif.number}
                  </span>
                  <span className="text-white/40" aria-hidden="true">
                    |
                  </span>
                  <span className="font-medium text-white/90">
                    {notif.kind === 'worked_in_shop' ||
                    notif.kind === 'worked_no_wash' ||
                    notif.kind === 'released_to_wash' ||
                    notif.kind === 'delayed' ||
                    notif.kind === 'status_reverted' ||
                    notif.kind === 'yellow_status_comment' ||
                    notif.kind === 'released' ? (
                      <>
                        Aviso de <strong className="text-white">{notif.actorName || 'Sabrina'}</strong>
                      </>
                    ) : notif.kind === 'cone_updated' ? (
                      <>
                        Editado por <strong className="text-white">{notif.actorName || notif.editorName}</strong>
                      </>
                    ) : notif.kind === 'delivery_check' ? (
                      <span className="text-[#ffd166] font-semibold">Entrega pendiente</span>
                    ) : (
                      <>
                        APS: <strong className="text-white">{notif.editorName}</strong>
                      </>
                    )}
                    {notif.createdAt ? (
                      <span className="ml-1.5 text-xs text-white/65 tabular-nums">
                        · {formatNotifTime(notif.createdAt)}
                      </span>
                    ) : null}
                  </span>
                  {(notif.comment || notif.kind === 'delayed') && (
                    <span className="w-full text-xs text-white/90 truncate">
                      {notif.kind === 'delayed' && !notif.comment
                        ? 'Entrega con retardo en taller. Avísale a tu cliente.'
                        : notif.comment}
                    </span>
                  )}
                  {notif.serviceTablet && (
                    <span className="text-xs font-bold text-[#ffd166]">
                      · Lleva Service Tablet
                    </span>
                  )}
                  {notif.takumi && (
                    <span className="text-xs font-bold text-[#ddd6fe]">
                      · Lleva Takumi
                    </span>
                  )}
                  {notif.washOnly && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#7dd3fc]">
                      <CarWashIcon className="w-4 h-4 shrink-0" />
                      Solo lavado
                    </span>
                  )}
                  {notif.kind === 'delivery_check' &&
                    notif.coneId &&
                    onDeleteCone &&
                    (() => {
                      const liveCone = coneById.get(notif.coneId);
                      if (!liveCone) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteCone(notif.fecha, notif.slot, liveCone);
                            onDeleteNotification?.(notif.id);
                            onDismissToast(notif.id);
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#c3002f] hover:bg-[#a60027] text-white text-xs font-bold transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          Confirmar entrega
                        </button>
                      );
                    })()}
                  {notif.kind === 'worked_check' &&
                    notif.coneId &&
                    (onMarkReleasedToWash || onMarkWorkedInShop) &&
                    (() => {
                      const liveCone = coneById.get(notif.coneId);
                      if (!liveCone || liveCone.releasedToWash || liveCone.noWash || liveCone.workedInShop || liveCone.released) {
                        return null;
                      }
                      return (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onMarkReleasedToWash && (
                            <button
                              type="button"
                              onClick={() => {
                                onMarkReleasedToWash(notif.fecha, notif.slot, liveCone.id);
                                onDismissToast(notif.id);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0284c7] hover:bg-[#0369a1] text-white text-xs font-bold transition-colors cursor-pointer"
                            >
                              <CarWashIcon className="w-3.5 h-3.5 shrink-0" />
                              Pasó a lavado
                            </button>
                          )}
                          {onMarkWorkedInShop && !liveCone.washOnly && (
                            <button
                              type="button"
                              onClick={() => {
                                onMarkWorkedInShop(notif.fecha, notif.slot, liveCone.id, undefined, true);
                                onDismissToast(notif.id);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#0f766e] hover:bg-[#115e59] text-white text-xs font-bold transition-colors cursor-pointer"
                            >
                              <NoWashIcon className="w-3.5 h-3.5 shrink-0" />
                              No lleva lavado
                            </button>
                          )}
                        </div>
                      );
                    })()}
                  {onReply && notif.kind !== 'delivery_check' && !isTestToast && (
                    replyingToast?.id === notif.id ? (
                      <div className="w-full flex items-center gap-1.5 pt-1">
                        <input
                          type="text"
                          autoFocus
                          maxLength={300}
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              sendReplyAndClear(notif.id, replyDraft);
                            } else if (e.key === 'Escape') {
                              setReplyingToast(null);
                              setReplyDraft('');
                            }
                          }}
                          placeholder="Escribe tu respuesta..."
                          className="flex-1 min-w-0 px-2.5 py-1 text-xs text-[#1a1a1a] bg-white rounded-md focus:outline-none focus:ring-2 focus:ring-[#4f46e5]"
                        />
                        <button
                          type="button"
                          disabled={!replyDraft.trim()}
                          onClick={() => sendReplyAndClear(notif.id, replyDraft)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#4f46e5] hover:bg-[#4338ca] disabled:opacity-40 text-white text-xs font-bold cursor-pointer shrink-0"
                        >
                          <Send className="w-3 h-3" />
                          Enviar respuesta
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setReplyingToast(notif);
                          setReplyDraft('');
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/15 hover:bg-white/25 text-white text-xs font-semibold transition-colors cursor-pointer"
                      >
                        <Reply className="w-3 h-3" />
                        Responder
                      </button>
                    )
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (replyingToast?.id === notif.id) {
                      setReplyingToast(null);
                      setReplyDraft('');
                    }
                    onDismissToast(notif.id);
                  }}
                  aria-label="Cerrar notificación"
                  className="shrink-0 p-1 rounded-md text-white/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            );
          })}
          </div>
        </div>
      )}

      {/* Compact history drawer anchor bottom-right (hidden when full Notifications view is open) */}
      {!hideHistoryButton && (
      <div className="fixed bottom-4 right-4 z-40 flex justify-end pointer-events-none">
        <div className="pointer-events-auto flex flex-col items-end gap-2">
          {historyOpen && (
            <div className="w-[min(92vw,420px)] max-h-72 flex flex-col bg-white rounded-xl border border-neutral-300 shadow-2xl overflow-hidden">
              <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-neutral-200 bg-neutral-50 shrink-0 gap-2">
                <span className="text-xs font-bold text-[#1a1a1a] flex items-center gap-1.5 min-w-0 truncate">
                  <Bell className="w-3.5 h-3.5 text-[#c3002f] shrink-0" />
                  Notificaciones ({notifications.length})
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {onOpenAll && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistoryOpen(false);
                        onOpenAll();
                      }}
                      className="text-[11px] font-bold text-[#c3002f] hover:text-[#a60027] underline underline-offset-2 cursor-pointer whitespace-nowrap"
                    >
                      Consultar todas
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(false)}
                    aria-label="Ocultar historial"
                    className="p-1 rounded text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-200/70 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="overflow-y-auto divide-y divide-neutral-200">
                {notifications.length === 0 ? (
                  <p className="px-4 py-6 text-xs text-center text-[#6b6b6b]">
                    Aún no se han registrado notificaciones.
                  </p>
                ) : (
                  notifications.map((n) => {
                    const meta = CONE_META[n.color] || CONE_META.blue;
                    return (
                      <div key={n.id} className="px-3.5 py-2.5 flex items-center gap-2.5 text-xs">
                        <span
                          className="relative shrink-0 w-8 h-8 rounded-md border flex flex-col items-center justify-center leading-none font-extrabold tabular-nums text-[10px]"
                          style={{
                            backgroundColor: meta.bgHex,
                            borderColor: n.color === 'white' ? '#52525B' : meta.borderHex,
                            color: meta.textHex,
                          }}
                          aria-hidden="true"
                        >
                          {(n.washOnly || n.kind === 'released_to_wash') && (
                            <span
                              className={`absolute -bottom-1 -left-1 w-3.5 h-3.5 rounded-full text-white border border-white flex items-center justify-center ${
                                n.washOnly ? 'bg-[#0284c7]' : 'bg-[#0891b2]'
                              }`}
                            >
                              <CarWashIcon className="w-2.5 h-2.5" />
                            </span>
                          )}
                          {n.kind === 'worked_no_wash' ? (
                            <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#0f766e] text-white border border-white flex items-center justify-center">
                              <NoWashIcon className="w-2 h-2" />
                            </span>
                          ) : n.kind === 'worked_in_shop' ? (
                            <span className="absolute -bottom-1 -right-1 w-4 h-3.5 rounded-full bg-[#159447] text-white border border-white flex items-center justify-center">
                              <MechanicCheckIcon className="w-3 h-2.5" />
                            </span>
                          ) : null}
                          <span className="text-[7px] font-bold opacity-90">{n.shortCode}</span>
                          <span>{n.number}</span>
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-[#1a1a1a] truncate">
                            {n.kind === 'reply'
                              ? `Respuesta (${n.actorName || n.editorName}) · `
                              : n.kind === 'cone_updated'
                              ? 'Actualizada · '
                              : n.kind === 'status_reverted'
                              ? 'Estatus revertido · '
                              : n.kind === 'reminder_75m' || n.kind === 'reminder_60m'
                              ? 'Próxima a entregar · '
                              : n.kind === 'worked_check'
                              ? '¿Ya se trabajó? · '
                              : n.kind === 'delayed'
                              ? 'Entrega con retardo · '
                              : n.kind === 'worked_in_shop'
                              ? 'Trabajada en taller · '
                              : n.kind === 'worked_no_wash'
                              ? 'Trabajada · No lleva lavado · '
                              : n.kind === 'released_to_wash'
                              ? 'Liberada, se pasa a lavado · '
                              : n.kind === 'delivery_check'
                              ? '¿Ya se entregó? · '
                              : n.kind === 'yellow_status_due'
                              ? 'Estatus 2:00 p. m. · '
                              : n.kind === 'yellow_status_comment'
                              ? n.color === 'yellow'
                                ? 'Estatus AM · '
                                : 'Comentario · '
                              : n.kind === 'released'
                              ? 'Cono AM liberado · '
                              : ''}
                            {n.slotLabel} ·{' '}
                            <span className="font-mono-tabular">
                              {n.shortCode}
                              {n.number}
                            </span>{' '}
                            · {n.editorName}
                            {n.serviceTablet ? ' · Lleva Service Tablet' : ''}
                            {n.takumi ? ' · Lleva Takumi' : ''}
                            {n.washOnly ? ' · Solo lavado' : ''}
                          </div>
                          {n.comment && (
                            <div className="text-[11px] text-[#1a1a1a] truncate">
                              “{n.comment}”
                            </div>
                          )}
                          <div className="text-[11px] text-[#6b6b6b] tabular-nums flex flex-wrap items-center justify-between gap-2">
                            <span>{n.fecha} · recibido {formatNotifTime(n.createdAt)}</span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {n.kind === 'delivery_check' &&
                                n.coneId &&
                                onDeleteCone &&
                                (() => {
                                  const liveCone = coneById.get(n.coneId);
                                  if (!liveCone) return null;
                                  return (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onDeleteCone(n.fecha, n.slot, liveCone);
                                        onDeleteNotification?.(n.id);
                                        onDismissToast(n.id);
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#c3002f] hover:bg-[#a60027] text-white text-[10px] font-bold cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3 shrink-0" />
                                      Confirmar entrega
                                    </button>
                                  );
                                })()}
                              {n.kind === 'worked_check' &&
                                n.coneId &&
                                (onMarkReleasedToWash || onMarkWorkedInShop) &&
                                (() => {
                                  const liveCone = coneById.get(n.coneId);
                                  if (!liveCone || liveCone.releasedToWash || liveCone.noWash || liveCone.workedInShop || liveCone.released) {
                                    return null;
                                  }
                                  return (
                                    <>
                                      {onMarkReleasedToWash && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onMarkReleasedToWash(n.fecha, n.slot, liveCone.id);
                                            onDismissToast(n.id);
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0284c7] hover:bg-[#0369a1] text-white text-[10px] font-bold cursor-pointer"
                                        >
                                          <CarWashIcon className="w-3 h-3 shrink-0" />
                                          Pasó a lavado
                                        </button>
                                      )}
                                      {onMarkWorkedInShop && !liveCone.washOnly && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onMarkWorkedInShop(n.fecha, n.slot, liveCone.id, undefined, true);
                                            onDismissToast(n.id);
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0f766e] hover:bg-[#115e59] text-white text-[10px] font-bold cursor-pointer"
                                        >
                                          <NoWashIcon className="w-3 h-3 shrink-0" />
                                          No lleva lavado
                                        </button>
                                      )}
                                    </>
                                  );
                                })()}
                              {onReply && n.kind !== 'delivery_check' && replyingHistId !== n.id && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReplyingHistId(n.id);
                                    setReplyDraft('');
                                  }}
                                  className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#4f46e5] hover:text-[#3730a3] cursor-pointer"
                                >
                                  <Reply className="w-3 h-3" />
                                  Responder
                                </button>
                              )}
                            </div>
                          </div>
                          {onReply && replyingHistId === n.id && (
                            <div className="mt-1.5 flex items-center gap-1">
                              <input
                                type="text"
                                autoFocus
                                maxLength={300}
                                value={replyDraft}
                                onChange={(e) => setReplyDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    sendReplyAndClear(n.id, replyDraft);
                                  } else if (e.key === 'Escape') {
                                    setReplyingHistId(null);
                                    setReplyDraft('');
                                  }
                                }}
                                placeholder="Escribe una respuesta..."
                                className="flex-1 min-w-0 px-2 py-1 text-[11px] bg-white border border-neutral-300 rounded focus:outline-none focus:ring-1 focus:ring-[#4f46e5]"
                              />
                              <button
                                type="button"
                                disabled={!replyDraft.trim()}
                                onClick={() => sendReplyAndClear(n.id, replyDraft)}
                                className="px-2 py-1 rounded bg-[#4f46e5] hover:bg-[#4338ca] disabled:opacity-40 text-white text-[11px] font-bold cursor-pointer shrink-0"
                              >
                                Enviar respuesta
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#1a1a1a] bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg shadow-md transition-colors cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5 text-[#c3002f]" />
            Notificaciones
            <span
              className={`tabular-nums px-1.5 py-0.5 rounded text-white text-[10px] leading-none ${
                unreadCount > 0 ? 'bg-[#c3002f]' : 'bg-[#1a1a1a]'
              }`}
            >
              {unreadCount > 0 ? unreadCount : notifications.length}
            </span>
            {historyOpen ? (
              <ChevronDown className="w-3.5 h-3.5 text-[#6b6b6b]" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-[#6b6b6b]" />
            )}
          </button>
        </div>
      </div>
      )}
    </>
  );
});
