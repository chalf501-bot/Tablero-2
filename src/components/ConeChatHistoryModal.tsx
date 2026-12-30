import {
  Bell,
  CheckCircle2,
  Clock,
  MessageCircle,
  MessageSquare,
  Reply,
  RotateCcw,
  Send,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CONE_META, formatShortSpanishDate, formatSlotLabel, getEditorDisplayName } from '../../shared/boardLogic';
import type { ClientRole, ConeEntry, DeliveryNotification, DeliveryNotificationKind } from '../../shared/types';
import { useBackHandler } from '../hooks/useMobileBackNavigation';
import { CarWashIcon, MechanicCheckIcon, NoWashIcon } from './StatusIcons';

export interface ConeChatItem {
  id: string;
  createdAt: number;
  kind: 'reply' | 'status_comment' | 'event';
  eventKind?: DeliveryNotificationKind;
  title: string;
  body?: string;
  author: string;
  isOwn: boolean;
  notif?: DeliveryNotification;
}

const chatTimeFormatter = new Intl.DateTimeFormat('es-MX', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

function formatChatTime(ts: number): string {
  try {
    return chatTimeFormatter.format(ts);
  } catch {
    return '';
  }
}

function formatChatDate(ts: number): string {
  try {
    const d = new Date(ts);
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    return formatShortSpanishDate(iso);
  } catch {
    return '';
  }
}

function getEventTitle(kind: DeliveryNotificationKind | undefined, color: ConeEntry['color'], actorName?: string): string {
  switch (kind) {
    case 'added':
      return 'Cono registrado';
    case 'cone_updated':
      return 'Cono actualizado';
    case 'delayed':
      return 'Entrega con retardo';
    case 'worked_in_shop':
      return 'Trabajada en taller';
    case 'worked_no_wash':
      return 'Trabajada · No lleva lavado';
    case 'released_to_wash':
      return 'Liberada · Pasó a lavado';
    case 'released':
      return 'Cono AM liberado';
    case 'status_reverted':
      return 'Estatus revertido';
    case 'yellow_status_due':
      return 'Estatus diario AM (2:00 p. m.)';
    case 'yellow_status_comment':
      return color === 'yellow' ? 'Estatus AM' : 'Comentario de controlista';
    case 'reminder_75m':
    case 'reminder_60m':
      return 'Próxima a entregar';
    case 'worked_check':
      return '¿Ya se trabajó la unidad?';
    case 'delivery_check':
      return '¿Ya se entregó la unidad?';
    case 'reply':
      return actorName ? `Respuesta de ${actorName}` : 'Respuesta';
    default:
      return 'Notificación';
  }
}

export function getConeRelatedNotifications(
  cone: ConeEntry,
  fecha: string,
  notifications: DeliveryNotification[] | undefined
): DeliveryNotification[] {
  if (!Array.isArray(notifications) || notifications.length === 0) return [];
  return notifications.filter((n) => {
    if (!n?.id) return false;
    if (n.coneId && cone.id) {
      return n.coneId === cone.id;
    }
    return (
      n.fecha === fecha &&
      n.color === cone.color &&
      Number(n.number) === Number(cone.number)
    );
  });
}

export function countConeChatMessages(
  cone: ConeEntry,
  fecha: string,
  notifications: DeliveryNotification[] | undefined
): number {
  const seenIds = new Set<string>();
  const combined: Array<{ createdAt: number; text: string }> = [];

  if (Array.isArray(cone.history)) {
    for (const h of cone.history) {
      if (!h?.id || seenIds.has(h.id)) continue;
      seenIds.add(h.id);
      combined.push({ createdAt: h.createdAt || 0, text: (h.comment || '').trim().toLowerCase() });
    }
  }
  const related = getConeRelatedNotifications(cone, fecha, notifications);
  for (const n of related) {
    if (!n?.id || seenIds.has(n.id)) continue;
    seenIds.add(n.id);
    combined.push({ createdAt: n.createdAt || 0, text: (n.comment || '').trim().toLowerCase() });
  }
  const comments = Array.isArray(cone.statusComments) ? cone.statusComments : [];
  let extraComments = 0;
  for (const c of comments) {
    const clean = (c.text || '').trim().toLowerCase();
    if (!clean) continue;
    const dup = combined.some(
      (entry) =>
        entry.text.includes(clean) && Math.abs(entry.createdAt - (c.createdAt || 0)) < 15000
    );
    if (!dup) extraComments += 1;
  }
  return seenIds.size + extraComments;
}

export function ConeChatHistoryModal({
  fecha,
  slot,
  cone,
  notifications,
  currentRole,
  onReply,
  onClose,
}: {
  fecha: string;
  slot: string;
  cone: ConeEntry;
  notifications: DeliveryNotification[];
  currentRole: ClientRole;
  onReply?: (notificationId: string, message: string) => void;
  onClose: () => void;
}) {
  const meta = CONE_META[cone.color] || CONE_META.blue;
  const [draft, setDraft] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useBackHandler(true, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { items, replyTargetId } = useMemo(() => {
    const related = getConeRelatedNotifications(cone, fecha, notifications);
    const notifById = new Map<string, DeliveryNotification>();
    for (const n of related) {
      if (n?.id) notifById.set(n.id, n);
    }

    const seenIds = new Set<string>();
    const list: ConeChatItem[] = [];

    const pushLogEntry = (entry: {
      id: string;
      kind?: DeliveryNotificationKind;
      createdAt: number;
      actorName?: string;
      editorName?: string;
      comment?: string;
      replySnippet?: string;
      replyFromRole?: ClientRole;
      notif?: DeliveryNotification;
    }) => {
      if (!entry.id || seenIds.has(entry.id)) return;
      seenIds.add(entry.id);
      const isReply = entry.kind === 'reply';
      const isComment = entry.kind === 'yellow_status_comment';
      const fromRole = entry.replyFromRole || (isComment ? 'controlista' : undefined);
      const isOwn = Boolean(
        (currentRole === 'controlista' && fromRole === 'controlista') ||
          (currentRole === 'editor' && fromRole === 'editor')
      );
      list.push({
        id: entry.id,
        createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : 0,
        kind: isReply ? 'reply' : isComment ? 'status_comment' : 'event',
        eventKind: entry.kind,
        title: getEventTitle(entry.kind, cone.color, entry.actorName),
        body: entry.comment || (isReply ? entry.replySnippet : undefined),
        author:
          entry.actorName ||
          (fromRole === 'controlista' ? 'Sabrina' : entry.editorName || getEditorDisplayName(cone.ownerId)),
        isOwn,
        notif: entry.notif,
      });
    };

    // 1. Permanent per-cone chronological history (preserves every notification & reminder ever sent)
    if (Array.isArray(cone.history)) {
      for (const h of cone.history) {
        pushLogEntry({
          id: h.id,
          kind: h.kind,
          createdAt: h.createdAt,
          actorName: h.actorName,
          editorName: h.editorName,
          comment: h.comment,
          replySnippet: h.replySnippet,
          replyFromRole: h.replyFromRole,
          notif: notifById.get(h.id),
        });
      }
    }

    // 2. Fallback live notifications (for cones created before permanent cone.history existed)
    for (const n of related) {
      pushLogEntry({
        id: n.id,
        kind: n.kind,
        createdAt: n.createdAt,
        actorName: n.actorName,
        editorName: n.editorName,
        comment: n.comment,
        replySnippet: n.replySnippet,
        replyFromRole: n.replyFromRole,
        notif: n,
      });
    }

    // 3. Any statusComments not already represented in the log
    const comments = Array.isArray(cone.statusComments) ? cone.statusComments : [];
    for (const c of comments) {
      const clean = (c.text || '').trim().toLowerCase();
      if (!clean) continue;
      const dup = list.some(
        (item) =>
          (item.body || '').trim().toLowerCase().includes(clean) &&
          Math.abs(item.createdAt - (c.createdAt || 0)) < 15000
      );
      if (dup) continue;
      const author = c.author || 'Sabrina';
      list.push({
        id: c.id || `cmt-${c.createdAt}`,
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
        kind: 'status_comment',
        title: cone.color === 'yellow' ? 'Estatus AM' : 'Comentario de controlista',
        body: c.text,
        author,
        isOwn: currentRole === 'controlista',
      });
    }

    list.sort((a, b) => a.createdAt - b.createdAt);

    // Reply against the latest real notification belonging to this cone
    const sortedNotifs = [...related]
      .filter((n) => n.kind !== 'delivery_check')
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    const latestId = sortedNotifs[0]?.id || null;

    return { items: list, replyTargetId: latestId };
  }, [cone, fecha, notifications, currentRole]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [items.length]);

  const handleSend = () => {
    const clean = draft.trim();
    if (!clean || !onReply || !replyTargetId) return;
    onReply(replyTargetId, clean);
    setDraft('');
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/50 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Historial de mensajes del cono ${meta.shortCode}${cone.number}`}
        className="w-full sm:max-w-md max-h-[88dvh] flex flex-col bg-white rounded-t-2xl sm:rounded-xl border border-neutral-300 shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)]"
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0" aria-hidden="true">
          <span className="w-10 h-1 rounded-full bg-neutral-300" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-neutral-200 bg-neutral-50 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className="w-9 h-9 rounded-lg border flex flex-col items-center justify-center shrink-0 leading-none font-bold"
              style={{
                backgroundColor: meta.bgHex,
                borderColor: cone.color === 'white' ? '#52525B' : meta.borderHex,
                color: meta.textHex,
              }}
            >
              <span className="text-[8px] opacity-90">{meta.shortCode}</span>
              <span className="text-xs font-extrabold tabular-nums">{cone.number}</span>
            </span>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-[#1a1a1a] flex items-center gap-1.5 truncate">
                <MessageCircle className="w-4 h-4 text-[#4f46e5] shrink-0" />
                Chat e historial · {meta.shortCode}
                {cone.number}
              </h3>
              <p className="text-[11px] text-[#6b6b6b] tabular-nums truncate">
                {formatSlotLabel(slot)} · {formatShortSpanishDate(fecha)} ·{' '}
                {cone.ownerLabel || getEditorDisplayName(cone.ownerId)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar historial de mensajes"
            className="p-1.5 rounded-lg text-[#6b6b6b] hover:bg-neutral-200/70 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Messages */}
        <div className="flex-1 min-h-[180px] overflow-y-auto px-4 py-3 space-y-2.5 bg-[#f7f7f8]">
          {cone.description && (
            <div className="px-3 py-2 rounded-lg bg-[#fdf8ec] border border-[#e6d3a3] text-xs text-[#1a1a1a]">
              <div className="text-[10px] font-bold text-[#7a5b00] uppercase tracking-wide mb-0.5">
                Descripción inicial del APS
              </div>
              <p className="break-words">{cone.description}</p>
            </div>
          )}

          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6b6b6b] space-y-1">
              <MessageSquare className="w-6 h-6 mx-auto text-neutral-300" />
              <p className="font-semibold text-[#1a1a1a]">Sin mensajes todavía</p>
              <p>Aquí aparecerá toda la comunicación y avisos de este cono.</p>
            </div>
          ) : (
            items.map((item) => {
              const timeStr = `${formatChatDate(item.createdAt)} · ${formatChatTime(item.createdAt)}`;
              const isChatBubble = item.kind === 'reply' || item.kind === 'status_comment';

              if (isChatBubble) {
                return (
                  <div
                    key={item.id}
                    className={`flex flex-col ${item.isOwn ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm shadow-xs border ${
                        item.isOwn
                          ? 'bg-[#4f46e5] border-[#4338ca] text-white rounded-br-sm'
                          : 'bg-white border-neutral-200 text-[#1a1a1a] rounded-bl-sm'
                      }`}
                    >
                      <div
                        className={`text-[10px] font-bold mb-0.5 flex items-center gap-1 ${
                          item.isOwn ? 'text-white/80' : 'text-[#4f46e5]'
                        }`}
                      >
                        {item.kind === 'reply' ? (
                          <Reply className="w-3 h-3 shrink-0" />
                        ) : (
                          <MessageSquare className="w-3 h-3 shrink-0" />
                        )}
                        <span>{item.author}</span>
                      </div>
                      <p className="break-words leading-snug">{item.body || item.title}</p>
                    </div>
                    <span className="text-[10px] text-[#6b6b6b] mt-0.5 px-1 tabular-nums">
                      {timeStr}
                    </span>
                  </div>
                );
              }

              const ek = item.eventKind || item.notif?.kind;
              const eventIcon =
                ek === 'released_to_wash' ? (
                  <CarWashIcon className="w-3.5 h-3.5 text-[#0284c7] shrink-0" />
                ) : ek === 'worked_in_shop' ? (
                  <MechanicCheckIcon className="w-4 h-3.5 text-[#159447] shrink-0" />
                ) : ek === 'worked_no_wash' ? (
                  <NoWashIcon className="w-3.5 h-3.5 text-[#0f766e] shrink-0" />
                ) : ek === 'released' ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#159447] shrink-0" />
                ) : ek === 'status_reverted' ? (
                  <RotateCcw className="w-3.5 h-3.5 text-[#52525b] shrink-0" />
                ) : ek === 'delayed' ||
                  ek === 'reminder_75m' ||
                  ek === 'reminder_60m' ||
                  ek === 'worked_check' ||
                  ek === 'delivery_check' ? (
                  <Clock className="w-3.5 h-3.5 text-[#c3002f] shrink-0" />
                ) : (
                  <Bell className="w-3.5 h-3.5 text-[#6b6b6b] shrink-0" />
                );

              return (
                <div
                  key={item.id}
                  className="mx-auto max-w-[94%] rounded-lg bg-white border border-neutral-200 px-3 py-2 text-xs shadow-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-[#1a1a1a]">
                      {eventIcon}
                      {item.title}
                    </span>
                    <span className="text-[10px] text-[#6b6b6b] tabular-nums shrink-0">
                      {timeStr}
                    </span>
                  </div>
                  {item.body && (
                    <p className="mt-1 text-[#374151] leading-snug break-words">{item.body}</p>
                  )}
                  {item.author && (
                    <p className="mt-1 text-[10px] font-medium text-[#6b6b6b]">{item.author}</p>
                  )}
                </div>
              );
            })
          )}
          <div ref={endRef} />
        </div>

        {/* Reply input */}
        {onReply && replyTargetId && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="flex items-center gap-2 px-3 py-2.5 border-t border-neutral-200 bg-white shrink-0"
          >
            <input
              type="text"
              maxLength={300}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Escribe un mensaje..."
              className="flex-1 min-w-0 px-3 py-2 text-base sm:text-xs bg-neutral-50 border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#4f46e5]"
            />
            <button
              type="submit"
              disabled={!draft.trim()}
              aria-label="Enviar mensaje"
              className="shrink-0 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#4f46e5] hover:bg-[#4338ca] disabled:opacity-40 text-white text-xs font-bold transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Enviar</span>
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
