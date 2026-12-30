import {
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Maximize2,
  Monitor,
  MonitorOff,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  canModifyAppointment,
  formatSlotLabel,
  getEditorDisplayName,
  normalizePubColumns,
  resolveScheduleForDate,
  todayIsoDate,
} from '../../shared/boardLogic';
import type {
  Appointment,
  ClientRole,
  ImportSummary,
  PresenceInfo,
  RescheduleRecord,
  SpecialScheduleEntry,
} from '../../shared/types';
import { getPublicUrl } from '../utils/audioAndScreen';
import { APPOINTMENT_COLUMNS } from './AppointmentsBoard';

function ModalFrame({
  title,
  onClose,
  maxWidth = 'max-w-lg',
  children,
}: {
  title: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`w-full ${maxWidth} max-h-[90vh] flex flex-col bg-white rounded-xl border border-neutral-300 shadow-xl overflow-hidden`}
      >
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-neutral-200 shrink-0">
          <h3 className="text-base sm:text-lg font-bold tracking-tight text-[#1a1a1a]">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="p-1.5 rounded-lg text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function AddAppointmentModal({
  defaultFecha,
  onAdd,
  onClose,
}: {
  defaultFecha: string;
  onAdd: (cita: Appointment) => void;
  onClose: () => void;
}) {
  const [fecha, setFecha] = useState(defaultFecha);
  const [hora, setHora] = useState('09:00');
  const [cliente, setCliente] = useState('');
  const [modelo, setModelo] = useState('');
  const [color, setColor] = useState('');
  const [anio, setAnio] = useState('');
  const [placa, setPlaca] = useState('');
  const [referencia, setReferencia] = useState('');
  const [servicio, setServicio] = useState('');
  const [asesor, setAsesor] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!cliente.trim()) {
      setError('Escribe el nombre del cliente.');
      return;
    }
    if (!hora) {
      setError('Selecciona la hora de la cita.');
      return;
    }
    onAdd({
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fecha,
      t: hora,
      cliente: cliente.trim(),
      modelo: modelo.trim(),
      color: color.trim() || undefined,
      anio: anio.trim(),
      placa: placa.trim().toUpperCase(),
      referencia: referencia.trim().toUpperCase() || undefined,
      servicio: servicio.trim(),
      asesor: asesor.trim(),
    });
    onClose();
  };

  return (
    <ModalFrame title="Añadir cita" onClose={onClose}>
      <form onSubmit={handleSubmit} className="space-y-3.5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Fecha
            <input
              type="date"
              value={fecha}
              onChange={(e) => setFecha(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
              required
            />
          </label>
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Hora
            <input
              type="time"
              value={hora}
              onChange={(e) => setHora(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
              required
            />
          </label>
        </div>

        <label className="block text-xs font-semibold text-[#1a1a1a]">
          Cliente *
          <input
            type="text"
            value={cliente}
            onChange={(e) => setCliente(e.target.value)}
            placeholder="Nombre completo del cliente"
            className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            required
          />
        </label>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <label className="block text-xs font-semibold text-[#1a1a1a] sm:col-span-2">
            Vehículo / Modelo
            <input
              type="text"
              value={modelo}
              onChange={(e) => setModelo(e.target.value)}
              placeholder="Ej. Sentra Sense CVT"
              className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Color
            <input
              type="text"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              placeholder="Ej. Gris Oxford"
              className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Año
            <input
              type="text"
              value={anio}
              onChange={(e) => setAnio(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="2025"
              className="mt-1 w-full px-3 py-2 text-sm tabular-nums border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Placa
            <input
              type="text"
              value={placa}
              onChange={(e) => setPlaca(e.target.value.toUpperCase())}
              placeholder="Ej. XTS944E"
              className="mt-1 w-full px-3 py-2 text-sm font-mono-tabular uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            OR (Referencia)
            <input
              type="text"
              value={referencia}
              onChange={(e) => setReferencia(e.target.value.toUpperCase())}
              placeholder="Opcional"
              className="mt-1 w-full px-3 py-2 text-sm font-mono-tabular uppercase border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Asesor
            <input
              type="text"
              value={asesor}
              onChange={(e) => setAsesor(e.target.value)}
              placeholder="Nombre del asesor"
              className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>
        </div>

        <label className="block text-xs font-semibold text-[#1a1a1a]">
          Servicio
          <input
            type="text"
            value={servicio}
            onChange={(e) => setServicio(e.target.value)}
            placeholder="Ej. Servicio de 20 mil km"
            className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
          />
        </label>

        {error && <p className="text-xs font-medium text-[#c3002f]">{error}</p>}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium border border-neutral-300 rounded-lg bg-white hover:bg-neutral-100 cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="px-4 py-2 text-sm font-semibold text-white bg-[#c3002f] rounded-lg hover:bg-[#a60027] cursor-pointer"
          >
            Guardar cita
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

export function RescheduleModal({
  citas,
  reprog,
  fechaActual,
  myEditorId,
  myRole,
  onReschedule,
  onRevert,
  onClearRecords,
  onDeleteAppointments,
  onClose,
}: {
  citas: Appointment[];
  reprog: RescheduleRecord[];
  fechaActual: string;
  myEditorId: string | null;
  myRole: ClientRole;
  onReschedule: (citaId: string, targetFecha: string, targetTime: string) => void;
  onRevert: (reprogId: string) => void;
  onClearRecords: () => void;
  onDeleteAppointments: (ids: string[]) => void;
  onClose: () => void;
}) {
  const [selectedId, setSelectedId] = useState('');
  const dayCitas = citas
    .filter((c) => c.fecha === fechaActual)
    .sort((a, b) => a.t.localeCompare(b.t));

  const now = new Date();
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const today = todayIsoDate(now);

  const handleMove = () => {
    if (!selectedId) return;
    onReschedule(selectedId, today, currentHHMM);
    setSelectedId('');
  };

  return (
    <ModalFrame title="Reprogramaciones" onClose={onClose} maxWidth="max-w-2xl">
      <div className="space-y-5">
        <div className="pb-4 border-b border-neutral-200">
          <h4 className="text-sm font-semibold text-[#1a1a1a] mb-2">
            Mover cita a hoy ({today}) a las {currentHHMM}
          </h4>
          <p className="text-xs text-[#6b6b6b] mb-2">
            Solo el Administrador puede modificar, reprogramar o eliminar citas del tablero.
          </p>
          <div className="flex flex-col sm:flex-row gap-2">
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="flex-1 px-3 py-2 text-sm border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            >
              <option value="">Selecciona una cita del {fechaActual}...</option>
              {dayCitas.map((c) => {
                const mine = canModifyAppointment(c, myEditorId, myRole);
                const owner = c.createdByLabel || getEditorDisplayName(c.createdBy);
                return (
                  <option key={c.id} value={c.id} disabled={!mine}>
                    {c.t} — {c.cliente} {c.placa ? `(${c.placa})` : ''} · {mine ? 'Tuya' : `De ${owner}`}
                  </option>
                );
              })}
            </select>
            <button
              type="button"
              onClick={handleMove}
              disabled={!selectedId}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#c3002f] rounded-lg hover:bg-[#a60027] disabled:bg-neutral-200 disabled:text-neutral-500 cursor-pointer whitespace-nowrap"
            >
              Reprogramar ahora
            </button>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <h4 className="text-sm font-semibold text-[#1a1a1a]">
              Historial ({reprog.length})
            </h4>
            {reprog.length > 0 && myRole === 'admin' && (
              <button
                type="button"
                onClick={onClearRecords}
                className="text-xs font-medium text-[#6b6b6b] hover:text-[#1a1a1a] cursor-pointer"
              >
                Limpiar historial
              </button>
            )}
          </div>

          {reprog.length === 0 ? (
            <p className="text-sm text-[#6b6b6b] py-6 text-center border border-neutral-200 rounded-lg">
              Aún no hay citas reprogramadas.
            </p>
          ) : (
            <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg">
              {reprog.map((rec) => {
                const targetCita = citas.find((c) => c.id === rec.citaId);
                const canModify = targetCita
                  ? canModifyAppointment(targetCita, myEditorId, myRole)
                  : myRole === 'admin';
                const owner =
                  targetCita?.createdByLabel || getEditorDisplayName(targetCita?.createdBy || rec.createdBy);
                return (
                  <div key={rec.id} className="p-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#1a1a1a] truncate">
                        {rec.cliente} {rec.placa ? `· ${rec.placa}` : ''}
                      </p>
                      <p className="text-xs text-[#6b6b6b] tabular-nums mt-0.5">
                        {rec.fechaAnterior} {rec.horaAnterior} → {rec.fechaNueva} {rec.horaNueva}
                        {` · ${owner}`}
                      </p>
                    </div>
                    {canModify ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onRevert(rec.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 rounded-md hover:bg-neutral-100 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Revertir
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAppointments([rec.citaId])}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-[#c3002f] border border-[#c3002f]/40 rounded-md hover:bg-[#fdf3f5] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Eliminar
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] font-medium text-[#6b6b6b] shrink-0">
                        Solo {owner}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </ModalFrame>
  );
}

function LinkRow({
  title,
  description,
  url,
}: {
  title: string;
  description: string;
  url: string;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50/70 space-y-1.5">
      <div className="text-xs font-bold text-[#1a1a1a]">{title}</div>
      <div className="text-xs text-[#6b6b6b]">{description}</div>
      <div className="flex items-center gap-2 pt-0.5">
        <input
          type="text"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono-tabular bg-white border border-neutral-300 rounded-md text-[#1a1a1a]"
        />
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

function CompactEditorLinkRow({ label, url }: { label: string; url: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] font-bold text-[#1a1a1a] w-16 shrink-0">{label}</span>
      <input
        type="text"
        readOnly
        value={url}
        onFocus={(e) => e.currentTarget.select()}
        className="flex-1 min-w-0 px-2 py-1 text-[11px] font-mono-tabular bg-white border border-neutral-300 rounded-md text-[#1a1a1a]"
      />
      <button
        type="button"
        onClick={handleCopy}
        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
      >
        {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
        {copied ? 'Copiado' : 'Copiar'}
      </button>
    </div>
  );
}

export function ShareModal({
  boardId,
  presence,
  pubColumns,
  operatorLabel,
  popupBlocked,
  onSetPubColumns,
  onSavePubColumnsHttp,
  onUpdateLabel,
  onClaimProjector,
  onReleaseProjector,
  onOpenAdminPanel,
  onClose,
}: {
  boardId: string;
  presence: PresenceInfo;
  pubColumns: number[];
  operatorLabel: string;
  popupBlocked: boolean;
  onSetPubColumns: (pub: number[]) => void;
  onSavePubColumnsHttp?: (pub: number[]) => Promise<{ ok: boolean; pub?: number[]; error?: string }>;
  onUpdateLabel: (label: string) => void;
  onClaimProjector: () => void;
  onReleaseProjector: () => void;
  onOpenAdminPanel?: () => void;
  onClose: () => void;
}) {
  const [nameDraft, setNameDraft] = useState(operatorLabel);
  const savedPub = useMemo(() => normalizePubColumns(pubColumns), [pubColumns]);
  const savedPubKey = savedPub.join(',');
  const [pubDraft, setPubDraft] = useState<number[]>(savedPub);
  const [pubSavedFeedback, setPubSavedFeedback] = useState<string | null>(null);
  const [pubSaveError, setPubSaveError] = useState<string | null>(null);
  const [savingPub, setSavingPub] = useState(false);
  const hasUnsavedPubChanges = pubDraft.join(',') !== savedPubKey;

  useEffect(() => {
    setPubDraft(savedPub);
  }, [savedPubKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const publicUrl = getPublicUrl(boardId, true);
  const isAdmin = presence.myRole === 'admin';
  const isProjector = presence.myRole === 'projector';
  const canConfigDisplay = isAdmin || isProjector;

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    if (nameDraft.trim()) onUpdateLabel(nameDraft.trim());
  };

  const handleSavePubConfig = async () => {
    const normalized = normalizePubColumns(pubDraft);
    setPubSavedFeedback(null);
    setPubSaveError(null);
    if (onSavePubColumnsHttp) {
      setSavingPub(true);
      try {
        const res = await onSavePubColumnsHttp(normalized);
        if (!res.ok) {
          setPubSaveError(res.error || 'No se pudo guardar la configuración en el servidor.');
          return;
        }
        const confirmed = normalizePubColumns(res.pub || normalized);
        setPubDraft(confirmed);
        setPubSavedFeedback(
          `Configuración guardada (${confirmed[6] ? 'O.R.' : confirmed[3] ? 'Placa' : 'Sin Placa/O.R.'}) y sincronizada en las pantallas públicas.`
        );
      } catch {
        setPubSaveError('Error de conexión al guardar la configuración.');
      } finally {
        setSavingPub(false);
      }
      return;
    }
    onSetPubColumns(normalized);
    setPubDraft(normalized);
    setPubSavedFeedback(
      `Configuración guardada (${normalized[6] ? 'O.R.' : normalized[3] ? 'Placa' : 'Sin Placa/O.R.'}) y sincronizada en las pantallas públicas.`
    );
  };

  return (
    <ModalFrame
      title={isAdmin ? 'Compartir pantalla pública y ajustes' : 'Compartir pantalla pública'}
      onClose={onClose}
      maxWidth="max-w-xl"
    >
      <div className="space-y-5">
        {popupBlocked && (
          <div className="p-3 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs text-[#c3002f]">
            El navegador bloqueó la ventana emergente de proyección. Copia el enlace de pantalla pública abajo y ábrelo en el monitor HDMI (Win + P → Extender, luego pulsa F).
          </div>
        )}

        <div className="space-y-2.5">
          <LinkRow
            title="Pantalla pública (TV / HDMI / Monitores)"
            description="Enlace único y reutilizable, sin límite de pantallas simultáneas (5, 10, 20, 50 o más). Vista solo lectura sin controles de edición."
            url={publicUrl}
          />
          {typeof window !== 'undefined' && window.location.origin.includes('://ais-dev-') && (
            <p className="text-[11px] text-[#6b6b6b] leading-relaxed">
              Estás en la vista previa de desarrollo. Para proyectar en este mismo equipo con tus cambios al instante, usa el botón <strong>Proyectar HDMI</strong>; para que el enlace compartido muestre los mismos conos en otras pantallas, publica la app.
            </p>
          )}

          {isAdmin && onOpenAdminPanel ? (
            <div className="p-3 rounded-lg border border-[#c3002f]/30 bg-[#fdf3f5]/60 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#1a1a1a] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-[#c3002f]" />
                  Enlaces privados y permisos de usuarios
                </div>
                <p className="text-[11px] text-[#6b6b6b] mt-0.5">
                  Solo el Administrador puede consultar, copiar o renovar los enlaces de Feliciana, Orlando, Beatriz, Bryan, Controlista y PC Principal.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAdminPanel();
                }}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-md cursor-pointer whitespace-nowrap"
              >
                Abrir Panel Admin
              </button>
            </div>
          ) : (
            <p className="text-[11px] text-[#6b6b6b] leading-relaxed">
              Por seguridad, únicamente el enlace de la pantalla pública puede compartirse. Los enlaces individuales de APS, Controlista, PC Principal y Administrador son administrados exclusivamente por el Administrador.
            </p>
          )}
        </div>

        {canConfigDisplay && (
          <>
            <div className="pt-3 border-t border-neutral-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-[#1a1a1a]">Nombre de esta PC</h4>
                {isProjector ? (
                  <button
                    type="button"
                    onClick={onReleaseProjector}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 rounded-md hover:bg-neutral-100 cursor-pointer"
                  >
                    <MonitorOff className="w-3.5 h-3.5" />
                    Liberar proyección
                  </button>
                ) : (
                  isAdmin &&
                  !presence.projectorClientId && (
                    <button
                      type="button"
                      onClick={onClaimProjector}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-white bg-[#c3002f] rounded-md hover:bg-[#a60027] cursor-pointer"
                    >
                      <Monitor className="w-3.5 h-3.5" />
                      Tomar proyección
                    </button>
                  )
                )}
              </div>

              <form onSubmit={handleSaveName} className="flex gap-2">
                <input
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  maxLength={48}
                  className="flex-1 px-3 py-1.5 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                  placeholder="Ej. Recepción Principal"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold border border-[#1a1a1a] rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  Guardar
                </button>
              </form>
            </div>

            <div className="pt-3 border-t border-neutral-200 space-y-3">
              <div className="flex flex-col gap-0.5">
                <h4 className="text-sm font-semibold text-[#1a1a1a]">
                  Columnas visibles en pantalla pública
                </h4>
                <p className="text-[11px] text-[#6b6b6b]">
                  Elige mostrar Placa u O.R. (tomada de la columna &quot;Referencia&quot; del Excel) y presiona <strong>Guardar configuración</strong>.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {APPOINTMENT_COLUMNS.map((col, idx) => {
                  const showOr = Boolean(pubDraft[6]);
                  const checked =
                    idx === 0 ||
                    (idx === 3 ? !showOr && Boolean(pubDraft[3]) : Boolean(pubDraft[idx]));
                  return (
                    <label
                      key={col.label}
                      className={`flex items-center gap-2 text-xs px-2.5 py-2 rounded-md border ${
                        idx === 0
                          ? 'border-neutral-200 bg-neutral-50 text-[#6b6b6b]'
                          : 'border-neutral-300 bg-white text-[#1a1a1a] cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={idx === 0}
                        onChange={(e) => {
                          const isChecked = e.target.checked;
                          const next = APPOINTMENT_COLUMNS.map((_, i) => {
                            if (i === 0) return 1;
                            if (i === idx) return isChecked ? 1 : 0;
                            // Placa (3) and OR (6) are mutually exclusive on the public screen
                            if (isChecked && idx === 3 && i === 6) return 0;
                            if (isChecked && idx === 6 && i === 3) return 0;
                            return pubDraft[i] ? 1 : 0;
                          });
                          setPubDraft(next);
                          setPubSavedFeedback(null);
                        }}
                      />
                      <span>{col.label}</span>
                    </label>
                  );
                })}
              </div>

              {pubSaveError && (
                <div className="px-3 py-2 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs font-medium text-[#c3002f]">
                  {pubSaveError}
                </div>
              )}

              {hasUnsavedPubChanges && (
                <div className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-medium text-amber-900">
                  Tienes cambios pendientes por guardar en las columnas de pantalla pública.
                </div>
              )}

              {pubSavedFeedback && !hasUnsavedPubChanges && !pubSaveError && (
                <div className="px-3 py-2 rounded-lg border border-[#159447]/30 bg-[#159447]/10 text-xs font-medium text-[#107638] flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>{pubSavedFeedback}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2">
                {hasUnsavedPubChanges && (
                  <button
                    type="button"
                    disabled={savingPub}
                    onClick={() => {
                      setPubDraft(savedPub);
                      setPubSavedFeedback(null);
                      setPubSaveError(null);
                    }}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer disabled:opacity-50"
                  >
                    Descartar
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleSavePubConfig()}
                  disabled={!hasUnsavedPubChanges || savingPub}
                  className={`inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                    hasUnsavedPubChanges && !savingPub
                      ? 'bg-[#c3002f] hover:bg-[#a60027] text-white'
                      : 'bg-neutral-200 text-neutral-500 cursor-default'
                  }`}
                >
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  {savingPub ? 'Guardando…' : 'Guardar configuración'}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </ModalFrame>
  );
}

export function ImportSummaryModal({
  summary,
  onUndo,
  onClose,
}: {
  summary: ImportSummary;
  onUndo: (snapshot: Appointment[]) => void;
  onClose: () => void;
}) {
  return (
    <ModalFrame title="Resumen de importación" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-[#6b6b6b] truncate">Archivo: {summary.fileName}</p>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-center">
          <div className="p-2.5 rounded-lg border border-neutral-200">
            <div className="text-xl font-bold tabular-nums text-[#159447]">{summary.added}</div>
            <div className="text-xs text-[#6b6b6b]">Nuevas</div>
          </div>
          <div className="p-2.5 rounded-lg border border-neutral-200">
            <div className="text-xl font-bold tabular-nums text-[#1769C2]">{summary.updated}</div>
            <div className="text-xs text-[#6b6b6b]">Actualizadas</div>
          </div>
          <div className="p-2.5 rounded-lg border border-neutral-200">
            <div className="text-xl font-bold tabular-nums text-[#1a1a1a]">{summary.unchanged}</div>
            <div className="text-xs text-[#6b6b6b]">Sin cambios</div>
          </div>
          <div className="p-2.5 rounded-lg border border-neutral-200">
            <div className="text-xl font-bold tabular-nums text-[#6b6b6b]">{summary.duplicates}</div>
            <div className="text-xs text-[#6b6b6b]">Duplicadas</div>
          </div>
          <div className="p-2.5 rounded-lg border border-neutral-200">
            <div className="text-xl font-bold tabular-nums text-[#c3002f]">{summary.rejected}</div>
            <div className="text-xs text-[#6b6b6b]">Rechazadas</div>
          </div>
        </div>

        <div className="text-xs text-[#6b6b6b] space-y-1">
          <p>
            <strong className="text-[#1a1a1a]">Columnas detectadas:</strong>{' '}
            {summary.recognizedColumns.join(', ') || 'Ninguna'}
          </p>
          {summary.missingColumns.length > 0 && (
            <p>
              <strong className="text-[#1a1a1a]">No encontradas:</strong>{' '}
              {summary.missingColumns.join(', ')}
            </p>
          )}
          {summary.importedDates && summary.importedDates.length > 0 && (
            <p>
              <strong className="text-[#1a1a1a]">Fechas detectadas:</strong>{' '}
              {summary.importedDates.join(', ')}
            </p>
          )}
          {summary.switchedDate && (
            <p className="text-[#1769C2] font-medium">
              El tablero se cambió automáticamente al {summary.switchedDate} para mostrar las citas importadas.
            </p>
          )}
        </div>

        {summary.warnings.length > 0 && (
          <div className="p-3 rounded-lg border border-[#c3002f]/30 bg-[#fdf3f5] text-xs text-[#c3002f] space-y-1">
            {summary.warnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-2">
          <button
            type="button"
            onClick={() => {
              onUndo(summary.snapshot);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
          >
            <Undo2 className="w-3.5 h-3.5" />
            Deshacer importación
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-semibold text-white bg-[#1a1a1a] rounded-lg hover:bg-neutral-800 cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </ModalFrame>
  );
}

export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ModalFrame title={title} onClose={onClose} maxWidth="max-w-md">
      <p className="text-sm text-[#1a1a1a] leading-relaxed mb-5">{message}</p>
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 text-sm font-medium border border-neutral-300 rounded-lg bg-white hover:bg-neutral-100 cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => {
            onConfirm();
            onClose();
          }}
          className="px-4 py-2 text-sm font-semibold text-white bg-[#c3002f] rounded-lg hover:bg-[#a60027] cursor-pointer"
        >
          {confirmLabel}
        </button>
      </div>
    </ModalFrame>
  );
}

export function ProjectModal({
  boardId,
  popupBlocked,
  onProjectHere,
  onOpenWindow,
  onClose,
}: {
  boardId: string;
  popupBlocked: boolean;
  onProjectHere: () => void;
  onOpenWindow: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const externalUrl = getPublicUrl(boardId, true);
  const directTabUrl = getPublicUrl(boardId, false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(externalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <ModalFrame title="Proyectar pantalla pública" onClose={onClose} maxWidth="max-w-lg">
      <div className="space-y-4">
        {popupBlocked && (
          <div className="p-3 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs text-[#c3002f] leading-relaxed">
            El navegador o vista previa bloqueó la ventana emergente. Usa <strong>Proyectar en esta pantalla</strong> o abre el enlace directo en una pestaña nueva.
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={() => {
              onProjectHere();
              onClose();
            }}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left rounded-lg bg-[#c3002f] hover:bg-[#a60027] text-white transition-colors cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold">Proyectar en esta pantalla</div>
              <div className="text-xs text-white/85 mt-0.5">
                Cambia al modo limpio de TV al instante (sin bloqueos de ventana emergente).
              </div>
            </div>
            <Maximize2 className="w-5 h-5 shrink-0" />
          </button>

          <button
            type="button"
            onClick={onOpenWindow}
            className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left rounded-lg border border-[#1a1a1a] bg-white hover:bg-neutral-50 text-[#1a1a1a] transition-colors cursor-pointer"
          >
            <div>
              <div className="text-sm font-bold">Abrir en ventana aparte (HDMI)</div>
              <div className="text-xs text-[#6b6b6b] mt-0.5">
                Intenta abrir la vista pública en un segundo monitor (Win + P → Extender).
              </div>
            </div>
            <Monitor className="w-5 h-5 shrink-0" />
          </button>

          <a
            href={directTabUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left rounded-lg border border-neutral-300 bg-neutral-50 hover:bg-neutral-100 text-[#1a1a1a] transition-colors"
          >
            <div>
              <div className="text-xs font-semibold">Abrir en pestaña nueva</div>
              <div className="text-[11px] text-[#6b6b6b]">
                Útil para arrastrarla manualmente a la TV o monitor HDMI.
              </div>
            </div>
            <ExternalLink className="w-4 h-4 shrink-0 text-[#6b6b6b]" />
          </a>
        </div>

        <div className="pt-3 border-t border-neutral-200 space-y-1.5">
          <div className="text-xs font-semibold text-[#1a1a1a]">
            Enlace directo para abrir en otra PC / TV
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={externalUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono-tabular bg-white border border-neutral-300 rounded-md text-[#1a1a1a]"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiado' : 'Copiar'}
            </button>
          </div>
        </div>
      </div>
    </ModalFrame>
  );
}

export function SpecialScheduleModal({
  fecha,
  customSchedules,
  existingConeCount,
  onSave,
  onResetToRegular,
  onClose,
}: {
  fecha: string;
  customSchedules?: Record<string, SpecialScheduleEntry>;
  existingConeCount: number;
  onSave: (targetFecha: string, startHour: string, endHour: string) => void;
  onResetToRegular: (targetFecha: string) => void;
  onClose: () => void;
}) {
  const [targetDate, setTargetDate] = useState(fecha);
  const resolved = resolveScheduleForDate(targetDate, { customSchedules });
  const existingCustom = customSchedules?.[targetDate];
  const [startHour, setStartHour] = useState(resolved.startHour);
  const [endHour, setEndHour] = useState(resolved.endHour);
  const [error, setError] = useState<string | null>(null);

  const handleDateChange = (nextDate: string) => {
    setTargetDate(nextDate);
    setError(null);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      const nextResolved = resolveScheduleForDate(nextDate, { customSchedules });
      setStartHour(nextResolved.startHour);
      setEndHour(nextResolved.endHour);
    }
  };

  return (
    <ModalFrame title="Horario especial" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-xs text-[#6b6b6b] leading-relaxed">
          Elige a qué hora abrirán y cerrarán Entregas para esta fecha.{' '}
          {targetDate === fecha && existingConeCount > 0 ? (
            <strong className="text-[#1a1a1a]">
              Los {existingConeCount} {existingConeCount === 1 ? 'cono ya cargado se conservará' : 'conos ya cargados se conservarán'} intactos
            </strong>
          ) : (
            'Si ya hay conos cargados, se conservarán intactos'
          )}{' '}
          y solo se actualizará el horario de recepción.
        </p>

        <div className="space-y-3 p-3.5 rounded-lg border border-neutral-200 bg-neutral-50">
          <label className="block text-xs font-semibold text-[#1a1a1a]">
            Fecha
            <input
              type="date"
              value={targetDate}
              onChange={(e) => handleDateChange(e.target.value)}
              className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold text-[#1a1a1a]">
              Hora de apertura
              <input
                type="time"
                value={startHour}
                onChange={(e) => {
                  setStartHour(e.target.value);
                  setError(null);
                }}
                className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
              />
            </label>

            <label className="block text-xs font-semibold text-[#1a1a1a]">
              Última hora de entrega
              <input
                type="time"
                value={endHour}
                onChange={(e) => {
                  setEndHour(e.target.value);
                  setError(null);
                }}
                className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
              />
            </label>
          </div>

          {existingCustom && (
            <div className="text-[11px] text-[#c3002f] font-semibold">
              Activo actualmente: {formatSlotLabel(existingCustom.startHour)} – {formatSlotLabel(existingCustom.endHour)}
            </div>
          )}

          {error && <p className="text-xs font-semibold text-[#c3002f]">{error}</p>}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {existingCustom ? (
            <button
              type="button"
              onClick={() => {
                onResetToRegular(targetDate);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#c3002f] border border-[#c3002f]/35 bg-white hover:bg-[#fdf3f5] rounded-lg cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Horario habitual
            </button>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-[#6b6b6b]">
              <CalendarClock className="w-3.5 h-3.5" />
              Se sincroniza en todas las pantallas
            </span>
          )}

          <div className="flex items-center gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium border border-neutral-300 rounded-lg bg-white hover:bg-neutral-100 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={() => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
                  setError('Selecciona una fecha válida.');
                  return;
                }
                if (!startHour || !endHour || endHour < startHour) {
                  setError('La última hora debe ser igual o posterior a la hora de apertura.');
                  return;
                }
                onSave(targetDate, startHour, endHour);
                onClose();
              }}
              className="px-4 py-2 text-xs font-bold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
            >
              Guardar horario
            </button>
          </div>
        </div>
      </div>
    </ModalFrame>
  );
}

