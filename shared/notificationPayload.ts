import { CONE_META, getRepeatingNotificationTopicKey } from './boardLogic.ts';
import type { DeliveryNotification } from './types.ts';

export interface NotificationActionButton {
  action: string;
  title: string;
}

export interface NotificationDisplayPayload {
  title: string;
  body: string;
  tag: string;
  timestamp: number;
  actions: NotificationActionButton[];
  renotify: boolean;
  requireInteraction: boolean;
  silent: boolean;
  data: {
    notificationId: string;
    fecha: string;
    slot: string;
    coneId?: string;
    kind?: DeliveryNotification['kind'];
    openUrl: string;
  };
}

/**
 * Shared notification copy and action builder used identically by both the
 * browser client (in-page/local OS alerts) and server-side Web Push so closed
 * tabs/PWAs show the exact same natural operational messages and buttons.
 */
export function buildNotificationDisplayPayload(
  notif: DeliveryNotification,
  openUrl = '/'
): NotificationDisplayPayload {
  const meta = CONE_META[notif.color] || CONE_META.blue;
  const stLine = notif.serviceTablet ? '\nLleva Service Tablet' : '';
  const tkLine = notif.takumi ? '\nLleva Takumi' : '';
  const washLine = notif.washOnly ? '\nSolo lavado' : '';
  const extraLines = `${stLine}${tkLine}${washLine}`;
  const commentLine = notif.comment ? `\nComentario: ${notif.comment}` : '';
  let title = `Nueva entrega · ${notif.shortCode}${notif.number} (${meta.label})`;
  let body = `Horario: ${notif.slotLabel}\nAPS: ${notif.editorName}\nFecha: ${notif.fecha}${commentLine}${extraLines}`;

  if (notif.kind === 'cone_updated') {
    title = `Entrega actualizada · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `${notif.actorName || notif.editorName} actualizó esta orden (${notif.slotLabel}).${notif.comment ? `\n${notif.comment}` : ''}${extraLines}`;
  } else if (notif.kind === 'status_reverted') {
    title = `Estatus actualizado · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `${notif.actorName || 'Sabrina'}: ${notif.comment || 'Se revirtió el estado anterior de la orden.'}${extraLines}`;
  } else if (notif.kind === 'reply') {
    title = `Respuesta de ${notif.actorName || notif.editorName} · ${notif.shortCode}${notif.number}`;
    const quoteLine = notif.replySnippet ? `\nEn respuesta a: “${notif.replySnippet}”` : '';
    body = `${notif.comment || ''}${quoteLine}\nEntrega: ${notif.slotLabel}${extraLines}`;
  } else if (notif.kind === 'reminder_75m' || notif.kind === 'reminder_60m') {
    title = `Próxima a entregar · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `Cono ${meta.label} #${notif.number} · Entrega: ${notif.slotLabel}\nAPS: ${notif.editorName}${extraLines}`;
  } else if (notif.kind === 'worked_check') {
    title = `¿Ya se trabajó la unidad? · ${notif.shortCode}${notif.number} (${meta.label})`;
    body =
      (notif.comment ||
        `Entrega: ${notif.slotLabel} · Indica si pasó a lavado o no lleva lavado.`) +
      `\nAPS: ${notif.editorName}${extraLines}`;
  } else if (notif.kind === 'delayed') {
    title = `Entrega con retardo · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `La unidad lleva retraso en taller (${notif.slotLabel}). Avísale a tu cliente.\nAviso de ${notif.actorName || 'Sabrina'}${extraLines}`;
  } else if (notif.kind === 'worked_in_shop') {
    title = `Unidad trabajada en taller · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `Tu orden (${meta.label} #${notif.number} · ${notif.slotLabel}) ya fue trabajada en taller.\nAviso enviado por ${notif.actorName || 'Sabrina'}${commentLine}${extraLines}`;
  } else if (notif.kind === 'worked_no_wash') {
    title = `Trabajada en taller · No lleva lavado · ${notif.shortCode}${notif.number}`;
    body = `Tu orden (${meta.label} #${notif.number} · ${notif.slotLabel}) fue trabajada en taller y no lleva lavado.\nAviso enviado por ${notif.actorName || 'Sabrina'}${commentLine}${extraLines}`;
  } else if (notif.kind === 'released_to_wash') {
    title = `Liberada en taller · Se pasa a lavado · ${notif.shortCode}${notif.number}`;
    body = `Unidad liberada en taller, se pasa a lavado (${meta.label} #${notif.number} · ${notif.slotLabel}).\nAviso enviado por ${notif.actorName || 'Sabrina'}${commentLine}${extraLines}`;
  } else if (notif.kind === 'delivery_check') {
    title = `¿Ya se entregó la unidad? · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `La entrega de las ${notif.slotLabel} ya pasó.\nSi ya se entregó, elimina el cono de la barra de entregas.${extraLines}`;
  } else if (notif.kind === 'yellow_status_due') {
    title = `Actualización diaria (2:00 p. m.) · Cono AM #${notif.number}`;
    body = `Agrega un comentario de estatus para el cono Amarillo #${notif.number} (${notif.slotLabel} · ${notif.fecha}).\nAPS: ${notif.editorName}${extraLines}`;
  } else if (notif.kind === 'yellow_status_comment') {
    title =
      notif.color === 'yellow'
        ? `Estatus actualizado · AM #${notif.number}`
        : `Comentario en orden · ${notif.shortCode}${notif.number} (${meta.label})`;
    body = `${notif.actorName || 'Sabrina'} agregó un comentario a la orden ${notif.shortCode}${notif.number}.${commentLine}\nAPS: ${notif.editorName}${extraLines}`;
  } else if (notif.kind === 'released') {
    title = `Cono AM liberado · AM #${notif.number}`;
    body = `${notif.actorName || 'Sabrina'} liberó el cono Amarillo #${notif.number} (${notif.slotLabel}).${commentLine}\nAPS: ${notif.editorName}${extraLines}`;
  }

  const topicTag = getRepeatingNotificationTopicKey(notif);
  const tag = topicTag || notif.id;
  const timestamp =
    typeof notif.createdAt === 'number' && notif.createdAt > 0
      ? Math.min(notif.createdAt, Date.now())
      : Date.now();

  const actions: NotificationActionButton[] =
    notif.kind === 'delivery_check' && notif.coneId
      ? [
          { action: 'confirm_delivery', title: 'Confirmar entrega' },
          { action: 'open', title: 'Ver tablero' },
        ]
      : notif.kind === 'worked_check' && notif.coneId
      ? notif.washOnly
        ? [
            { action: 'release_to_wash', title: 'Pasó a lavado' },
            { action: 'open', title: 'Ver orden' },
          ]
        : [
            { action: 'release_to_wash', title: 'Pasó a lavado' },
            { action: 'no_wash', title: 'No lleva lavado' },
          ]
      : [];

  const requireInteraction =
    notif.kind === 'reminder_75m' ||
    notif.kind === 'reminder_60m' ||
    notif.kind === 'worked_check' ||
    notif.kind === 'worked_in_shop' ||
    notif.kind === 'worked_no_wash' ||
    notif.kind === 'released_to_wash' ||
    notif.kind === 'delivery_check' ||
    notif.kind === 'delayed' ||
    notif.kind === 'cone_updated' ||
    notif.kind === 'status_reverted' ||
    notif.kind === 'reply' ||
    notif.kind === 'yellow_status_due' ||
    notif.kind === 'released';

  return {
    title,
    body,
    tag,
    timestamp,
    actions,
    renotify: Boolean(topicTag),
    requireInteraction,
    silent: false,
    data: {
      notificationId: notif.id,
      fecha: notif.fecha,
      slot: notif.slot,
      coneId: notif.coneId,
      kind: notif.kind,
      openUrl,
    },
  };
}
