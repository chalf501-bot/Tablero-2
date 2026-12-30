import { Bell, BellOff, BellRing, CheckCircle2, ExternalLink, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import type { DesktopNotifStatus } from '../utils/desktopNotifications';

function getBrowserHint(): { name: string; steps: string[] } {
  if (typeof navigator === 'undefined') {
    return {
      name: 'tu navegador',
      steps: [
        'Haz clic en el icono de candado o configuración junto a la dirección web.',
        'Busca "Notificaciones" y cámbialo a "Permitir".',
        'Vuelve aquí y presiona "Ya las permití · Verificar".',
      ],
    };
  }
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);
  const isSafari = /Safari/i.test(ua) && !/Chrome|CriOS|Edg|Brave/i.test(ua);
  const isFirefox = /Firefox/i.test(ua);
  const isEdge = /Edg\//i.test(ua);

  if (isIos) {
    return {
      name: 'Safari / iPhone / iPad',
      steps: [
        'Agrega la app a tu Pantalla de inicio (botón Compartir → Agregar a inicio) para recibir avisos PWA.',
        'Luego abre Ajustes → Notificaciones → selecciona esta app y activa "Permitir notificaciones".',
        'Regresa a la app y presiona "Ya las permití · Verificar".',
      ],
    };
  }
  if (isAndroid) {
    return {
      name: 'Android / Chrome / PWA',
      steps: [
        'Toca el icono de candado o ajustes junto a la barra de dirección → Permisos → Notificaciones → Permitir.',
        'Si la usas como app instalada (PWA), mantén presionado su icono → Info de la app → Notificaciones → Activar.',
        'Regresa aquí y presiona "Ya las permití · Verificar".',
      ],
    };
  }
  if (isSafari) {
    return {
      name: 'Safari (Mac)',
      steps: [
        'En la barra superior abre Safari → Ajustes → Sitios web → Notificaciones.',
        'Busca este sitio web y cámbialo de "Rechazar" a "Permitir".',
        'Vuelve aquí y presiona "Ya las permití · Verificar".',
      ],
    };
  }
  if (isFirefox) {
    return {
      name: 'Firefox (PC)',
      steps: [
        'Haz clic en el icono de candado junto a la dirección web.',
        'En "Permisos → Enviar notificaciones", borra el bloqueo ("Bloqueada").',
        'Presiona "Reintentar permiso" o recarga la página.',
      ],
    };
  }
  return {
    name: isEdge ? 'Edge (PC)' : 'Chrome / Brave (PC)',
    steps: [
      'Haz clic en el icono de candado o controles deslizantes a la izquierda de la dirección web.',
      'Busca "Notificaciones" y cámbialo a "Permitir" (si no aparece, entra a "Configuración del sitio").',
      'Regresa aquí y presiona "Ya las permití · Verificar" (o recarga la pestaña si tu navegador lo pide).',
    ],
  };
}

export function NotificationPermissionModal({
  status,
  roleLabel,
  lastTestFailed = false,
  onClose,
  onRequestPermission,
  onRecheckStatus,
  onTestAlert,
}: {
  status: DesktopNotifStatus;
  roleLabel: string;
  lastTestFailed?: boolean;
  onClose: () => void;
  onRequestPermission: () => Promise<DesktopNotifStatus>;
  onRecheckStatus: () => Promise<DesktopNotifStatus>;
  onTestAlert: () => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const browser = getBrowserHint();

  const handleRequest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = await onRequestPermission();
      if (next === 'granted') {
        setFeedback('Notificaciones permitidas y probadas en pantalla.');
      } else if (next === 'denied') {
        setFeedback(
          'El navegador sigue bloqueando las notificaciones. Sigue los pasos de abajo para desbloquearlas manualmente.'
        );
      } else if (next === 'iframe-blocked') {
        setFeedback(
          'Esta vista previa bloquea las alertas del sistema. Abre el enlace en una pestaña nueva.'
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRecheck = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = await onRecheckStatus();
      if (next === 'granted') {
        setFeedback('¡Listo! Ya quedaron activadas las alertas en la PC y en la página.');
      } else if (next === 'denied') {
        setFeedback(
          'Todavía aparecen bloqueadas en el navegador. Verifica que cambiaste "Notificaciones" a "Permitir" y recarga la página.'
        );
      } else if (next === 'default') {
        setFeedback('El permiso quedó pendiente. Presiona "Activar alertas" para aceptarlo.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const ok = await onTestAlert();
      setFeedback(
        ok
          ? 'Alerta de prueba enviada a la barra de notificaciones de la PC y al centro inferior de la página.'
          : 'Se mostró la alerta dentro de la página, pero el sistema/navegador no mostró la alerta en la PC. Revisa "No molestar" o los permisos.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notif-help-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-white rounded-2xl border border-neutral-200 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-neutral-200 bg-neutral-50">
          <div className="flex items-center gap-2 min-w-0">
            {status === 'granted' ? (
              <BellRing className="w-5 h-5 text-[#159447] shrink-0" />
            ) : status === 'denied' || status === 'iframe-blocked' ? (
              <ShieldAlert className="w-5 h-5 text-[#c3002f] shrink-0" />
            ) : (
              <BellOff className="w-5 h-5 text-[#6b6b6b] shrink-0" />
            )}
            <h3 id="notif-help-title" className="text-sm sm:text-base font-bold text-[#1a1a1a] truncate">
              Estado de alertas · {roleLabel}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1 rounded-md text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-200/70 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3.5 text-sm text-[#1a1a1a]">
          <div
            className={`px-3 py-2.5 rounded-xl border text-xs sm:text-sm font-medium ${
              status === 'granted'
                ? 'border-[#159447]/30 bg-[#159447]/10 text-[#107638]'
                : status === 'denied' || status === 'iframe-blocked'
                ? 'border-[#c3002f]/30 bg-[#fdf3f5] text-[#c3002f]'
                : 'border-neutral-300 bg-neutral-50 text-[#1a1a1a]'
            }`}
          >
            {status === 'granted' && (
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                Permiso del navegador activo para PC y PWA.
              </span>
            )}
            {status === 'denied' && (
              <span>
                El navegador bloqueó las notificaciones de este sitio. Para que vuelvan a salir en
                la PC / celular / PWA debes habilitarlas en la configuración del navegador.
              </span>
            )}
            {status === 'iframe-blocked' && (
              <span>
                Esta vista previa (marco embebido) bloquea las notificaciones de la PC. Abre el
                enlace en una pestaña nueva o instálala como PWA.
              </span>
            )}
            {status === 'default' && (
              <span>
                Aún no se ha concedido permiso en este navegador. Presiona el botón para activarlas.
              </span>
            )}
            {status === 'unsupported' && (
              <span>
                Este navegador no admite notificaciones del sistema operativo en este modo.
              </span>
            )}
          </div>

          <p className="text-xs text-[#6b6b6b] leading-relaxed">
            Las <strong className="text-[#1a1a1a]">alertas dentro de la página web y PWA</strong>{' '}
            siempre se muestran automáticamente en la parte inferior central aunque el navegador
            tenga bloqueados los avisos de la barra de notificaciones de la PC.
          </p>

          {(status === 'denied' || (status === 'granted' && lastTestFailed)) && (
            <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50 space-y-2">
              <div className="text-xs font-bold text-[#1a1a1a]">
                {status === 'denied'
                  ? `Cómo desbloquearlas en ${browser.name}:`
                  : 'Si el navegador marca activo pero no sale el globo en la PC:'}
              </div>
              {status === 'denied' ? (
                <ol className="list-decimal list-inside space-y-1 text-xs text-[#1a1a1a] leading-relaxed">
                  {browser.steps.map((step, i) => (
                    <li key={i}>{step}</li>
                  ))}
                </ol>
              ) : (
                <ul className="list-disc list-inside space-y-1 text-xs text-[#1a1a1a] leading-relaxed">
                  <li>Revisa que Windows / Mac no esté en modo <strong>No molestar</strong> o concentración.</li>
                  <li>En Windows: Configuración → Sistema → Notificaciones → activa las de tu navegador (Chrome/Edge/Brave).</li>
                  <li>Si la app está instalada como PWA, verifica sus notificaciones en el sistema operativo.</li>
                </ul>
              )}
            </div>
          )}

          {feedback && (
            <p className="text-xs font-medium px-3 py-2 rounded-lg bg-neutral-100 text-[#1a1a1a] border border-neutral-200">
              {feedback}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {status === 'iframe-blocked' && (
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-lg transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Abrir en pestaña nueva
              </a>
            )}
            {status === 'denied' && (
              <button
                type="button"
                disabled={busy}
                onClick={handleRecheck}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Ya las permití · Verificar
              </button>
            )}
            {status === 'default' && (
              <button
                type="button"
                disabled={busy}
                onClick={handleRequest}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                Activar alertas ahora
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={handleTest}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#1a1a1a] bg-white hover:bg-neutral-100 border border-neutral-300 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              <BellRing className="w-3.5 h-3.5 text-[#159447]" />
              Probar alerta
            </button>
            {status === 'denied' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-100 rounded-lg transition-colors cursor-pointer"
              >
                Recargar página
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
