import {
  CalendarClock,
  Check,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Lock,
  MessageCircle,
  Pencil,
  RefreshCw,
  Share2,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { formatSlotLabel, normalizeMxPhone } from '../../shared/boardLogic';
import type {
  AccessConfigPublicView,
  ControlistaPermissionConfig,
  EditorPermissionConfig,
  GerentePermissionConfig,
  PresenceInfo,
  SpecialScheduleEntry,
  WhatsappContact,
} from '../../shared/types';
import type { CloudBackupSummary } from '../services/cloudBackup';
import { CloudBackupSection } from './CloudBackupSection';

function CopyableLinkCard({
  title,
  subtitle,
  url,
  onRotate,
  rotating = false,
  badge,
}: {
  title: string;
  subtitle: string;
  url: string;
  onRotate?: () => void;
  rotating?: boolean;
  badge?: string;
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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-bold text-[#1a1a1a] truncate">{title}</span>
          {badge && (
            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-neutral-200 text-[#1a1a1a] whitespace-nowrap">
              {badge}
            </span>
          )}
        </div>
        {onRotate && (
          <button
            type="button"
            disabled={rotating}
            onClick={onRotate}
            title="Regenerar token (invalida inmediatamente el enlace anterior)"
            className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-[#6b6b6b] hover:text-[#c3002f] border border-neutral-300 bg-white rounded-md cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3 h-3 ${rotating ? 'animate-spin' : ''}`} />
            Renovar
          </button>
        )}
      </div>
      <div className="text-[11px] text-[#6b6b6b]">{subtitle}</div>
      <div className="flex items-center gap-2 pt-0.5">
        <input
          type="text"
          readOnly
          value={url}
          onFocus={(e) => e.currentTarget.select()}
          className="flex-1 min-w-0 px-2.5 py-1.5 text-[11px] font-mono-tabular bg-white border border-neutral-300 rounded-md text-[#1a1a1a]"
        />
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 rounded-md cursor-pointer whitespace-nowrap shrink-0"
        >
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
    </div>
  );
}

export function AdminAuthModal({
  boardId,
  onAuthenticated,
  onClose,
}: {
  boardId: string;
  onAuthenticated: (sessionToken: string, access: AccessConfigPublicView) => void;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [adminConfigured, setAdminConfigured] = useState(true);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/admin/status?boardId=${encodeURIComponent(boardId)}`)
      .then((r) => r.json())
      .then((data) => {
        if (!active) return;
        setAdminConfigured(Boolean(data.adminConfigured));
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError('No se pudo conectar con el servidor.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [boardId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!adminConfigured) {
      if (password.trim().length < 6) {
        setError('La contraseña debe tener al menos 6 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Las contraseñas no coinciden.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const endpoint = adminConfigured ? '/api/admin/login' : '/api/admin/setup';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ boardId, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudo verificar el acceso.');
        setSubmitting(false);
        return;
      }
      onAuthenticated(data.sessionToken, data.access);
    } catch {
      setError('Error de conexión con el servidor.');
      setSubmitting(false);
    }
  };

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
        aria-label="Acceso de Administrador"
        className="w-full max-w-md bg-white rounded-xl border border-neutral-300 shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#c3002f]" />
            <h3 className="text-base font-bold text-[#1a1a1a]">
              {adminConfigured ? 'Acceso de Administrador' : 'Configurar Administrador'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-lg text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          {loading ? (
            <p className="text-sm text-[#6b6b6b] text-center py-4">Verificando configuración…</p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <p className="text-xs text-[#6b6b6b] leading-relaxed">
                {adminConfigured
                  ? 'Ingresa la contraseña de Administrador para gestionar todos los enlaces, usuarios, permisos y respaldos.'
                  : 'Primer uso: crea la contraseña de Administrador para proteger el sistema y generar los enlaces privados de Feliciana, Orlando, Beatriz, Bryan, Controlista y PC principal.'}
              </p>

              <label className="block text-xs font-semibold text-[#1a1a1a]">
                Contraseña
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={adminConfigured ? 'Ingresa tu contraseña' : 'Mínimo 6 caracteres'}
                  className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                  autoFocus
                  required
                />
              </label>

              {!adminConfigured && (
                <label className="block text-xs font-semibold text-[#1a1a1a]">
                  Confirmar contraseña
                  <input
                    type="password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Repite la contraseña"
                    className="mt-1 w-full px-3 py-2 text-sm border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                    required
                  />
                </label>
              )}

              {error && <p className="text-xs font-medium text-[#c3002f]">{error}</p>}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#c3002f] rounded-lg hover:bg-[#a60027] disabled:opacity-60 cursor-pointer"
                >
                  {submitting
                    ? 'Validando…'
                    : adminConfigured
                    ? 'Entrar como Administrador'
                    : 'Guardar y entrar'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

export function AdminPanelModal({
  boardId,
  adminSessionToken,
  accessTokenFromUrl,
  presence,
  totalPermanentCones,
  customSchedules,
  whatsappDirectory,
  currentFecha,
  onSetCustomSchedule,
  onRemoveCustomSchedule,
  onUpsertWhatsappContact,
  onDeleteWhatsappContact,
  autoBackupEnabled,
  onToggleAutoBackup,
  lastCloudSummary,
  onCloudSummaryChange,
  onClose,
}: {
  boardId: string;
  adminSessionToken: string | null;
  accessTokenFromUrl: string | null;
  presence: PresenceInfo;
  totalPermanentCones: number;
  customSchedules?: Record<string, SpecialScheduleEntry>;
  whatsappDirectory?: WhatsappContact[];
  currentFecha: string;
  onSetCustomSchedule: (fecha: string, startHour: string, endHour: string) => void;
  onRemoveCustomSchedule: (fecha: string) => void;
  onUpsertWhatsappContact: (payload: {
    id?: string;
    name: string;
    phone: string;
    editorId?: string | null;
    defaultMessage?: string;
  }) => void;
  onDeleteWhatsappContact: (id: string) => void;
  autoBackupEnabled: boolean;
  onToggleAutoBackup: (enabled: boolean) => void;
  lastCloudSummary: CloudBackupSummary | null;
  onCloudSummaryChange: (summary: CloudBackupSummary | null) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'links' | 'users' | 'schedules' | 'whatsapp' | 'memory'>('links');
  const [access, setAccess] = useState<AccessConfigPublicView | null>(null);
  const [editorsDraft, setEditorsDraft] = useState<EditorPermissionConfig[]>([]);
  const [extraControlistasDraft, setExtraControlistasDraft] = useState<ControlistaPermissionConfig[]>([]);
  const [extraGerentesDraft, setExtraGerentesDraft] = useState<GerentePermissionConfig[]>([]);
  const [projExcelDraft, setProjExcelDraft] = useState(false);
  const [ctrlSchedDraft, setCtrlSchedDraft] = useState(true);
  const [ctrlNotifsDraft, setCtrlNotifsDraft] = useState(true);
  const [gerenteNotifsDraft, setGerenteNotifsDraft] = useState(true);
  const [projNotifsDraft, setProjNotifsDraft] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [creatingUser, setCreatingUser] = useState(false);
  const [deletingUserId, setDeletingUserId] = useState<string | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<string | null>(null);
  const [showAddUserForm, setShowAddUserForm] = useState(false);
  const [newUserName, setNewUserName] = useState('');
  const [newUserRole, setNewUserRole] = useState<'editor' | 'controlista' | 'gerente'>('editor');
  const [newUserEnabled, setNewUserEnabled] = useState(true);
  const [newUserCanPlaceCones, setNewUserCanPlaceCones] = useState(true);
  const [newUserCanUploadExcel, setNewUserCanUploadExcel] = useState(false);
  const [newUserCanToggleSpecial, setNewUserCanToggleSpecial] = useState(false);
  const [newUserCanManageSchedules, setNewUserCanManageSchedules] = useState(true);
  const [newUserNotifsEnabled, setNewUserNotifsEnabled] = useState(true);
  const [lastCreatedLink, setLastCreatedLink] = useState<{
    name: string;
    role: 'editor' | 'controlista' | 'gerente';
    url: string;
  } | null>(null);
  const [rotatingKey, setRotatingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Special schedule form state
  const [schedDate, setSchedDate] = useState(currentFecha);
  const [schedStart, setSchedStart] = useState(customSchedules?.[currentFecha]?.startHour || '12:00');
  const [schedEnd, setSchedEnd] = useState(customSchedules?.[currentFecha]?.endHour || '18:00');

  // WhatsApp directory form state
  const [waEditId, setWaEditId] = useState<string | null>(null);
  const [waName, setWaName] = useState('');
  const [waPhone, setWaPhone] = useState('');
  const [waEditorId, setWaEditorId] = useState<string>('');
  const [waMessage, setWaMessage] = useState('');
  const [waCopiedId, setWaCopiedId] = useState<string | null>(null);

  const buildWhatsappLink = (phoneRaw: string, contactName: string, customMsg?: string): string | null => {
    const cleanPhone = normalizeMxPhone(phoneRaw);
    if (!cleanPhone) return null;
    const baseMsg =
      (customMsg && customMsg.trim()) ||
      `Hola ${contactName.trim() || ''}, te compartimos una actualización de tu entrega en Nissan.`.replace(/\s+,/, ',');
    return `https://wa.me/52${cleanPhone}?text=${encodeURIComponent(baseMsg)}`;
  };

  const hasUnsavedWaChanges = Boolean(
    waEditId !== null || waName.trim() || waPhone.trim() || waMessage.trim()
  );

  const hasUnsavedPermChanges = useMemo(() => {
    if (!access) return false;
    const serializeEditors = (list: EditorPermissionConfig[]) =>
      JSON.stringify(
        list.map((e) => ({
          id: e.id,
          name: e.name,
          enabled: Boolean(e.enabled),
          canPlaceCones: Boolean(e.canPlaceCones),
          canUploadExcel: Boolean(e.canUploadExcel),
          canToggleSpecialDeliveries: Boolean(e.canToggleSpecialDeliveries),
          notificationsEnabled: e.notificationsEnabled !== false,
        }))
      );
    const serializeCtrl = (list: ControlistaPermissionConfig[]) =>
      JSON.stringify(
        list.map((c) => ({
          id: c.id,
          name: c.name,
          enabled: Boolean(c.enabled),
          canManageSchedules: Boolean(c.canManageSchedules),
          notificationsEnabled: c.notificationsEnabled !== false,
        }))
      );
    const serializeGerentes = (list: GerentePermissionConfig[]) =>
      JSON.stringify(
        list.map((g) => ({
          id: g.id,
          name: g.name,
          enabled: Boolean(g.enabled),
          notificationsEnabled: g.notificationsEnabled !== false,
        }))
      );
    return (
      serializeEditors(editorsDraft) !== serializeEditors(access.editors || []) ||
      serializeCtrl(extraControlistasDraft) !== serializeCtrl(access.extraControlistas || []) ||
      serializeGerentes(extraGerentesDraft) !== serializeGerentes(access.extraGerentes || []) ||
      projExcelDraft !== Boolean(access.projectorCanUploadExcel) ||
      ctrlSchedDraft !== (access.controlistaCanManageSchedules !== false) ||
      ctrlNotifsDraft !== (access.controlistaNotificationsEnabled !== false) ||
      gerenteNotifsDraft !== (access.gerenteNotificationsEnabled !== false) ||
      projNotifsDraft !== (access.projectorNotificationsEnabled !== false)
    );
  }, [
    access,
    editorsDraft,
    extraControlistasDraft,
    extraGerentesDraft,
    projExcelDraft,
    ctrlSchedDraft,
    ctrlNotifsDraft,
    gerenteNotifsDraft,
    projNotifsDraft,
  ]);

  const handleCopyWaLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setWaCopiedId(id);
      window.setTimeout(() => setWaCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = url;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setWaCopiedId(id);
      window.setTimeout(() => setWaCopiedId((prev) => (prev === id ? null : prev)), 1800);
    }
  };

  const handleShareWaLink = async (id: string, contactName: string, url: string) => {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `WhatsApp · ${contactName}`,
          text: `Enlace de WhatsApp para ${contactName}`,
          url,
        });
        return;
      } catch {
        // Fall through to copy on cancel or unsupported share target
      }
    }
    await handleCopyWaLink(id, url);
  };

  const authHeaders = useCallback((): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (adminSessionToken) h.Authorization = `Bearer ${adminSessionToken}`;
    if (accessTokenFromUrl) h['x-admin-token'] = accessTokenFromUrl;
    return h;
  }, [adminSessionToken, accessTokenFromUrl]);

  const loadAccess = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/admin/access?boardId=${encodeURIComponent(boardId)}`, {
        headers: authHeaders(),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudieron cargar los enlaces.');
      } else {
        setAccess(data);
        setEditorsDraft(data.editors || []);
        setExtraControlistasDraft(data.extraControlistas || []);
        setExtraGerentesDraft(data.extraGerentes || []);
        setProjExcelDraft(Boolean(data.projectorCanUploadExcel));
        setCtrlSchedDraft(data.controlistaCanManageSchedules !== false);
        setCtrlNotifsDraft(data.controlistaNotificationsEnabled !== false);
        setGerenteNotifsDraft(data.gerenteNotificationsEnabled !== false);
        setProjNotifsDraft(data.projectorNotificationsEnabled !== false);
      }
    } catch {
      setError('Error de conexión con el servidor.');
    } finally {
      setLoading(false);
    }
  }, [boardId, authHeaders]);

  useEffect(() => {
    loadAccess();
  }, [loadAccess]);

  const handleRotate = async (target: string, label: string) => {
    setRotatingKey(target);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/rotate-token', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ boardId, target }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudo renovar el enlace.');
      } else {
        setAccess(data);
        setFeedback(`Enlace de ${label} renovado. El enlace anterior quedó desactivado.`);
      }
    } catch {
      setError('Error al renovar el enlace.');
    } finally {
      setRotatingKey(null);
    }
  };

  const handleSavePermissions = async () => {
    setSaving(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/permissions', {
        method: 'PUT',
        headers: authHeaders(),
        body: JSON.stringify({
          boardId,
          editors: editorsDraft,
          extraControlistas: extraControlistasDraft,
          extraGerentes: extraGerentesDraft,
          projectorCanUploadExcel: projExcelDraft,
          controlistaCanManageSchedules: ctrlSchedDraft,
          controlistaNotificationsEnabled: ctrlNotifsDraft,
          gerenteNotificationsEnabled: gerenteNotifsDraft,
          projectorNotificationsEnabled: projNotifsDraft,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudieron guardar los permisos.');
      } else {
        setAccess(data);
        setEditorsDraft(data.editors || []);
        setExtraControlistasDraft(data.extraControlistas || []);
        setExtraGerentesDraft(data.extraGerentes || []);
        setProjExcelDraft(Boolean(data.projectorCanUploadExcel));
        setCtrlSchedDraft(data.controlistaCanManageSchedules !== false);
        setCtrlNotifsDraft(data.controlistaNotificationsEnabled !== false);
        setGerenteNotifsDraft(data.gerenteNotificationsEnabled !== false);
        setProjNotifsDraft(data.projectorNotificationsEnabled !== false);
        setFeedback(
          'Cambios guardados y sincronizados permanentemente. Los enlaces individuales no se modificaron.'
        );
      }
    } catch {
      setError('Error al guardar permisos.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newUserName.trim();
    if (!cleanName) {
      setError('Escribe un nombre para el nuevo usuario.');
      return;
    }
    setCreatingUser(true);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch('/api/admin/users', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({
          boardId,
          role: newUserRole,
          name: cleanName,
          enabled: newUserEnabled,
          canPlaceCones: newUserCanPlaceCones,
          canUploadExcel: newUserCanUploadExcel,
          canToggleSpecialDeliveries: newUserCanToggleSpecial,
          canManageSchedules: newUserCanManageSchedules,
          notificationsEnabled: newUserNotifsEnabled,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudo crear el usuario.');
      } else {
        const nextAccess: AccessConfigPublicView = data.access;
        setAccess(nextAccess);
        setEditorsDraft(nextAccess.editors || []);
        setExtraControlistasDraft(nextAccess.extraControlistas || []);
        setExtraGerentesDraft(nextAccess.extraGerentes || []);
        setLastCreatedLink({
          name: cleanName,
          role: newUserRole,
          url: data.url,
        });
        setNewUserName('');
        setNewUserEnabled(true);
        setNewUserCanPlaceCones(true);
        setNewUserCanUploadExcel(false);
        setNewUserCanToggleSpecial(false);
        setNewUserCanManageSchedules(true);
        setNewUserNotifsEnabled(true);
        const roleText =
          newUserRole === 'editor'
            ? 'APS'
            : newUserRole === 'gerente'
            ? 'Gerente · Solo lectura'
            : 'Controlista';
        setFeedback(`Usuario "${cleanName}" (${roleText}) creado. Copia su enlace abajo.`);
      }
    } catch {
      setError('Error al crear el nuevo usuario.');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleDeleteUser = async (userId: string, label: string) => {
    setDeletingUserId(userId);
    setFeedback(null);
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/users/${encodeURIComponent(userId)}?boardId=${encodeURIComponent(boardId)}`,
        {
          method: 'DELETE',
          headers: authHeaders(),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'No se pudo eliminar el usuario.');
      } else {
        setAccess(data);
        setEditorsDraft(data.editors || []);
        setExtraControlistasDraft(data.extraControlistas || []);
        setExtraGerentesDraft(data.extraGerentes || []);
        setConfirmDeleteUserId(null);
        setFeedback(`Usuario "${label}" eliminado y su enlace quedó revocado.`);
      }
    } catch {
      setError('Error al eliminar usuario.');
    } finally {
      setDeletingUserId(null);
    }
  };

  const handleDownloadBackup = async () => {
    setError(null);
    try {
      const res = await fetch(
        `/api/admin/backup/entregas?boardId=${encodeURIComponent(boardId)}`,
        { headers: authHeaders() }
      );
      if (!res.ok) {
        setError('No se pudo descargar el respaldo.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `respaldo-entregas-${boardId}-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Error al descargar respaldo.');
    }
  };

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
        aria-label="Panel de Administración"
        className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white rounded-xl border border-neutral-300 shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-neutral-200 shrink-0">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-[#c3002f]" />
            <h3 className="text-base sm:text-lg font-bold text-[#1a1a1a]">
              Panel de Administración · Enlaces y Permisos
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel"
            className="p-1.5 rounded-lg text-[#6b6b6b] hover:text-[#1a1a1a] hover:bg-neutral-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 px-5 pt-3 border-b border-neutral-200 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setTab('links')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'links'
                ? 'border-[#c3002f] text-[#c3002f]'
                : 'border-transparent text-[#6b6b6b] hover:text-[#1a1a1a]'
            }`}
          >
            Enlaces de acceso
          </button>
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1.5 ${
              tab === 'users'
                ? 'border-[#c3002f] text-[#c3002f]'
                : 'border-transparent text-[#6b6b6b] hover:text-[#1a1a1a]'
            }`}
          >
            <span>Usuarios y permisos</span>
            {hasUnsavedPermChanges && (
              <span
                className="w-2 h-2 rounded-full bg-amber-500"
                title="Cambios pendientes por guardar"
                aria-label="Cambios pendientes por guardar"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setTab('schedules')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'schedules'
                ? 'border-[#c3002f] text-[#c3002f]'
                : 'border-transparent text-[#6b6b6b] hover:text-[#1a1a1a]'
            }`}
          >
            Horarios especiales
          </button>
          <button
            type="button"
            onClick={() => setTab('whatsapp')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'whatsapp'
                ? 'border-[#c3002f] text-[#c3002f]'
                : 'border-transparent text-[#6b6b6b] hover:text-[#1a1a1a]'
            }`}
          >
            Directorio WhatsApp
          </button>
          <button
            type="button"
            onClick={() => setTab('memory')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
              tab === 'memory'
                ? 'border-[#c3002f] text-[#c3002f]'
                : 'border-transparent text-[#6b6b6b] hover:text-[#1a1a1a]'
            }`}
          >
            Respaldo y memoria
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {feedback && (
            <div className="px-3 py-2 rounded-lg border border-[#159447]/30 bg-[#159447]/10 text-xs font-medium text-[#107638]">
              {feedback}
            </div>
          )}
          {error && (
            <div className="px-3 py-2 rounded-lg border border-[#c3002f]/40 bg-[#fdf3f5] text-xs font-medium text-[#c3002f]">
              {error}
            </div>
          )}

          {loading ? (
            <p className="text-sm text-[#6b6b6b] text-center py-8">Cargando configuración…</p>
          ) : (
            <>
              {tab === 'links' && access && (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                      Pantalla pública (sin límite de pantallas)
                    </h4>
                    <CopyableLinkCard
                      title="Pantalla pública (TV / HDMI / Monitores)"
                      subtitle="Enlace único y reutilizable. Puedes abrirlo simultáneamente en 10, 20, 50 o más pantallas sin permisos de edición."
                      url={access.links.publicUrl}
                      badge="Público"
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                        APS individuales (acceso privado con token)
                      </h4>
                      <span className="text-[11px] text-[#6b6b6b]">
                        Enlaces permanentes: no cambian al editar nombre, rol o permisos.
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {access.links.editorLinks.map((ed) => (
                        <CopyableLinkCard
                          key={ed.id}
                          title={`${ed.name} (${ed.id.replace('editor-', 'APS ')})`}
                          subtitle={
                            `${
                              ed.canUploadExcel
                                ? 'Coloca, edita y elimina solo sus propios conos (24 h · AM 82 h) · Autorizado para subir Excel.'
                                : 'Coloca, edita y elimina solo sus propios conos (24 h · AM 82 h) · Sin acceso a Excel.'
                            }${ed.notificationsEnabled === false ? ' · Notificaciones desactivadas por Admin.' : ''}`
                          }
                          url={ed.url}
                          badge={
                            ed.enabled === false
                              ? 'Desactivado'
                              : ed.notificationsEnabled === false
                              ? 'Sin notif.'
                              : ed.canUploadExcel
                              ? 'Excel Sí'
                              : 'Solo conos'
                          }
                          rotating={rotatingKey === ed.id}
                          onRotate={
                            ed.locked ? undefined : () => handleRotate(ed.id, ed.name)
                          }
                        />
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                      Enlaces restringidos de operación y control
                    </h4>
                    <CopyableLinkCard
                      title="Controlista · Sabrina (Notificaciones + Retardos + Taller)"
                      subtitle="Vista dedicada para Sabrina con notificaciones de entregas (incluye Service Tablet), botón de Retardos (mín. 1 h 15 min antes), botón Trabajada en taller y alertas directas en PC."
                      url={access.links.controlistaUrl}
                      badge="Sabrina · Fijo"
                    />
                    {(access.links.extraControlistaLinks || []).map((ctrl) => (
                      <CopyableLinkCard
                        key={ctrl.id}
                        title={`Controlista · ${ctrl.name}`}
                        subtitle={`Vista dedicada de Controlista${ctrl.canManageSchedules ? ' · Con horarios especiales' : ' · Sin horarios especiales'}${ctrl.notificationsEnabled === false ? ' · Notificaciones desactivadas por Admin.' : ''}`}
                        url={ctrl.url}
                        badge={
                          ctrl.enabled === false
                            ? 'Desactivado'
                            : ctrl.notificationsEnabled === false
                            ? 'Sin notif.'
                            : 'Controlista'
                        }
                        rotating={rotatingKey === ctrl.id}
                        onRotate={() => handleRotate(ctrl.id, ctrl.name)}
                      />
                    ))}
                    <CopyableLinkCard
                      title="Gerente (Solo lectura · Vista Controlista)"
                      subtitle="Misma vista operativa que Controlista para consultar conos, horarios, avances, órdenes y notificaciones, sin permisos para editar, eliminar o cambiar estatus."
                      url={access.links.gerenteUrl}
                      badge="Solo lectura"
                      rotating={rotatingKey === 'gerente'}
                      onRotate={() => handleRotate('gerente', 'Gerente')}
                    />
                    {(access.links.extraGerenteLinks || []).map((ger) => (
                      <CopyableLinkCard
                        key={ger.id}
                        title={`Gerente · ${ger.name}`}
                        subtitle={`Vista de Gerente (Solo lectura)${ger.notificationsEnabled === false ? ' · Notificaciones desactivadas por Admin.' : ''}`}
                        url={ger.url}
                        badge={
                          ger.enabled === false
                            ? 'Desactivado'
                            : ger.notificationsEnabled === false
                            ? 'Sin notif.'
                            : 'Solo lectura'
                        }
                        rotating={rotatingKey === ger.id}
                        onRotate={() => handleRotate(ger.id, ger.name)}
                      />
                    ))}
                    <CopyableLinkCard
                      title="PC Principal (Proyector y edición)"
                      subtitle="Enlace restringido bajo control del Administrador para proyección HDMI/TV, columnas y sonido."
                      url={access.links.projectorUrl}
                      badge="Restringido"
                      rotating={rotatingKey === 'projector'}
                      onRotate={() => handleRotate('projector', 'PC Principal')}
                    />
                    <CopyableLinkCard
                      title="Administrador (Acceso total)"
                      subtitle="Control absoluto sobre conos, citas, Excel, usuarios, permisos y enlaces. No compartas este enlace."
                      url={access.links.adminUrl}
                      badge="Admin"
                      rotating={rotatingKey === 'admin'}
                      onRotate={() => handleRotate('admin', 'Administrador')}
                    />
                  </div>
                </div>
              )}

              {tab === 'users' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                      Usuarios registrados
                    </h4>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAddUserForm((prev) => !prev);
                        setError(null);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-[#c3002f] rounded-lg transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      {showAddUserForm ? 'Ocultar formulario' : 'Agregar nuevo usuario'}
                    </button>
                  </div>

                  {showAddUserForm && (
                    <form
                      onSubmit={handleCreateUser}
                      className="p-4 rounded-xl border border-neutral-300 bg-neutral-50 space-y-3"
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-[#1a1a1a]">
                        <UserPlus className="w-4 h-4 text-[#c3002f]" />
                        Agregar nuevo usuario
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="block text-xs font-semibold text-[#1a1a1a]">
                          Nombre del usuario *
                          <input
                            type="text"
                            value={newUserName}
                            maxLength={32}
                            onChange={(e) => setNewUserName(e.target.value)}
                            placeholder="Ej. Carlos o María"
                            className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                            required
                          />
                        </label>
                        <label className="block text-xs font-semibold text-[#1a1a1a]">
                          Tipo de usuario (Rol)
                          <select
                            value={newUserRole}
                            onChange={(e) => {
                              const v = e.target.value;
                              setNewUserRole(
                                v === 'controlista' ? 'controlista' : v === 'gerente' ? 'gerente' : 'editor'
                              );
                            }}
                            className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#c3002f]"
                          >
                            <option value="editor">APS (Asesor de Servicio)</option>
                            <option value="controlista">Controlista</option>
                            <option value="gerente">Gerente (Solo lectura)</option>
                          </select>
                        </label>
                      </div>

                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#6b6b6b]">
                          Permisos iniciales
                        </div>
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={newUserEnabled}
                              onChange={(e) => setNewUserEnabled(e.target.checked)}
                            />
                            <span>Activo</span>
                          </label>
                          {newUserRole === 'editor' ? (
                            <>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newUserCanPlaceCones}
                                  onChange={(e) => setNewUserCanPlaceCones(e.target.checked)}
                                />
                                <span>Colocar conos</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newUserCanUploadExcel}
                                  onChange={(e) => setNewUserCanUploadExcel(e.target.checked)}
                                />
                                <span>Subir Excel</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={newUserCanToggleSpecial}
                                  onChange={(e) => setNewUserCanToggleSpecial(e.target.checked)}
                                />
                                <span>Horario especial</span>
                              </label>
                            </>
                          ) : newUserRole === 'controlista' ? (
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={newUserCanManageSchedules}
                                onChange={(e) => setNewUserCanManageSchedules(e.target.checked)}
                              />
                              <span>Horarios especiales</span>
                            </label>
                          ) : (
                            <span className="text-[11px] font-medium text-[#6b6b6b]">
                              Solo lectura (misma vista que Controlista, sin permisos de edición)
                            </span>
                          )}
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={newUserNotifsEnabled}
                              onChange={(e) => setNewUserNotifsEnabled(e.target.checked)}
                            />
                            <span>Notificaciones</span>
                          </label>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowAddUserForm(false)}
                          className="px-3 py-1.5 text-xs font-medium bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="submit"
                          disabled={creatingUser}
                          className="px-4 py-1.5 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg disabled:opacity-60 cursor-pointer"
                        >
                          {creatingUser ? 'Creando…' : 'Crear usuario y generar enlace'}
                        </button>
                      </div>
                    </form>
                  )}

                  {lastCreatedLink && (
                    <CopyableLinkCard
                      title={`Nuevo enlace creado · ${lastCreatedLink.name}`}
                      subtitle={`Rol: ${
                        lastCreatedLink.role === 'editor'
                          ? 'APS'
                          : lastCreatedLink.role === 'gerente'
                          ? 'Gerente (Solo lectura)'
                          : 'Controlista'
                      } · Comparte este enlace privado únicamente con esta persona.`}
                      url={lastCreatedLink.url}
                      badge="Nuevo"
                    />
                  )}

                  <div className="space-y-2">
                    {editorsDraft.map((ed) => {
                      const slotNum = Number(ed.id.replace('editor-', ''));
                      const isCustomEditor = Number.isFinite(slotNum) && slotNum > 4;
                      return (
                        <div
                          key={ed.id}
                          className="p-3 rounded-lg border border-neutral-200 flex flex-wrap items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2 min-w-[160px]">
                            <span className="text-[11px] font-mono-tabular font-semibold text-[#6b6b6b]">
                              {ed.id.replace('editor-', 'E')}
                            </span>
                            <input
                              type="text"
                              value={ed.name}
                              maxLength={32}
                              onChange={(e) =>
                                setEditorsDraft((prev) =>
                                  prev.map((item) =>
                                    item.id === ed.id ? { ...item, name: e.target.value } : item
                                  )
                                )
                              }
                              className="px-2.5 py-1 text-sm font-semibold border border-neutral-300 rounded-md text-[#1a1a1a] w-40"
                            />
                            {isCustomEditor && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-neutral-100 text-[#525252]">
                                APS
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-4 text-xs">
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ed.enabled}
                                onChange={(e) =>
                                  setEditorsDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ed.id ? { ...item, enabled: e.target.checked } : item
                                    )
                                  )
                                }
                              />
                              <span>Activo</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ed.canPlaceCones}
                                onChange={(e) =>
                                  setEditorsDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ed.id
                                        ? { ...item, canPlaceCones: e.target.checked }
                                        : item
                                    )
                                  )
                                }
                              />
                              <span>Colocar conos</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ed.canUploadExcel}
                                onChange={(e) =>
                                  setEditorsDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ed.id
                                        ? { ...item, canUploadExcel: e.target.checked }
                                        : item
                                    )
                                  )
                                }
                              />
                              <span>Subir Excel</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(ed.canToggleSpecialDeliveries)}
                                onChange={(e) =>
                                  setEditorsDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ed.id
                                        ? { ...item, canToggleSpecialDeliveries: e.target.checked }
                                        : item
                                    )
                                  )
                                }
                              />
                              <span>Horario especial</span>
                            </label>
                            <label className="inline-flex items-center gap-1.5 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={ed.notificationsEnabled !== false}
                                onChange={(e) =>
                                  setEditorsDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ed.id
                                        ? { ...item, notificationsEnabled: e.target.checked }
                                        : item
                                    )
                                  )
                                }
                              />
                              <span>Notificaciones</span>
                            </label>
                            {isCustomEditor &&
                              (confirmDeleteUserId === ed.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={deletingUserId === ed.id}
                                    onClick={() => handleDeleteUser(ed.id, ed.name)}
                                    className="px-2 py-1 text-[11px] font-bold text-white bg-[#c3002f] rounded hover:bg-[#a60027] cursor-pointer disabled:opacity-60"
                                  >
                                    {deletingUserId === ed.id ? 'Eliminando…' : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="px-2 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded hover:bg-neutral-100 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(ed.id)}
                                  title={`Eliminar usuario ${ed.name}`}
                                  aria-label={`Eliminar usuario ${ed.name}`}
                                  className="p-1 rounded text-[#6b6b6b] hover:text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ))}
                          </div>
                        </div>
                      );
                    })}

                    {extraControlistasDraft.length > 0 && (
                      <div className="pt-2 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#6b6b6b]">
                          Controlistas adicionales
                        </div>
                        {extraControlistasDraft.map((ctrl) => (
                          <div
                            key={ctrl.id}
                            className="p-3 rounded-lg border border-neutral-200 bg-neutral-50/60 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2 min-w-[160px]">
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#4f46e5]/10 text-[#4338ca]">
                                Controlista
                              </span>
                              <input
                                type="text"
                                value={ctrl.name}
                                maxLength={32}
                                onChange={(e) =>
                                  setExtraControlistasDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ctrl.id ? { ...item, name: e.target.value } : item
                                    )
                                  )
                                }
                                className="px-2.5 py-1 text-sm font-semibold border border-neutral-300 rounded-md text-[#1a1a1a] w-40 bg-white"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-4 text-xs">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={ctrl.enabled}
                                  onChange={(e) =>
                                    setExtraControlistasDraft((prev) =>
                                      prev.map((item) =>
                                        item.id === ctrl.id ? { ...item, enabled: e.target.checked } : item
                                      )
                                    )
                                  }
                                />
                                <span>Activo</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={ctrl.canManageSchedules}
                                  onChange={(e) =>
                                    setExtraControlistasDraft((prev) =>
                                      prev.map((item) =>
                                        item.id === ctrl.id
                                          ? { ...item, canManageSchedules: e.target.checked }
                                          : item
                                      )
                                    )
                                  }
                                />
                                <span>Horarios especiales</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={ctrl.notificationsEnabled !== false}
                                  onChange={(e) =>
                                    setExtraControlistasDraft((prev) =>
                                      prev.map((item) =>
                                        item.id === ctrl.id
                                          ? { ...item, notificationsEnabled: e.target.checked }
                                          : item
                                      )
                                    )
                                  }
                                />
                                <span>Notificaciones</span>
                              </label>
                              {confirmDeleteUserId === ctrl.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={deletingUserId === ctrl.id}
                                    onClick={() => handleDeleteUser(ctrl.id, ctrl.name)}
                                    className="px-2 py-1 text-[11px] font-bold text-white bg-[#c3002f] rounded hover:bg-[#a60027] cursor-pointer disabled:opacity-60"
                                  >
                                    {deletingUserId === ctrl.id ? 'Eliminando…' : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="px-2 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded hover:bg-neutral-100 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(ctrl.id)}
                                  title={`Eliminar usuario ${ctrl.name}`}
                                  aria-label={`Eliminar usuario ${ctrl.name}`}
                                  className="p-1 rounded text-[#6b6b6b] hover:text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {extraGerentesDraft.length > 0 && (
                      <div className="pt-2 space-y-2">
                        <div className="text-[11px] font-bold uppercase tracking-wide text-[#6b6b6b]">
                          Gerentes adicionales (Solo lectura)
                        </div>
                        {extraGerentesDraft.map((ger) => (
                          <div
                            key={ger.id}
                            className="p-3 rounded-lg border border-neutral-200 bg-neutral-50/60 flex flex-wrap items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2 min-w-[160px]">
                              <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-neutral-200 text-[#1a1a1a]">
                                Gerente
                              </span>
                              <input
                                type="text"
                                value={ger.name}
                                maxLength={32}
                                onChange={(e) =>
                                  setExtraGerentesDraft((prev) =>
                                    prev.map((item) =>
                                      item.id === ger.id ? { ...item, name: e.target.value } : item
                                    )
                                  )
                                }
                                className="px-2.5 py-1 text-sm font-semibold border border-neutral-300 rounded-md text-[#1a1a1a] w-40 bg-white"
                              />
                            </div>
                            <div className="flex flex-wrap items-center gap-4 text-xs">
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={ger.enabled}
                                  onChange={(e) =>
                                    setExtraGerentesDraft((prev) =>
                                      prev.map((item) =>
                                        item.id === ger.id ? { ...item, enabled: e.target.checked } : item
                                      )
                                    )
                                  }
                                />
                                <span>Activo</span>
                              </label>
                              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={ger.notificationsEnabled !== false}
                                  onChange={(e) =>
                                    setExtraGerentesDraft((prev) =>
                                      prev.map((item) =>
                                        item.id === ger.id
                                          ? { ...item, notificationsEnabled: e.target.checked }
                                          : item
                                      )
                                    )
                                  }
                                />
                                <span>Notificaciones</span>
                              </label>
                              {confirmDeleteUserId === ger.id ? (
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    disabled={deletingUserId === ger.id}
                                    onClick={() => handleDeleteUser(ger.id, ger.name)}
                                    className="px-2 py-1 text-[11px] font-bold text-white bg-[#c3002f] rounded hover:bg-[#a60027] cursor-pointer disabled:opacity-60"
                                  >
                                    {deletingUserId === ger.id ? 'Eliminando…' : 'Confirmar'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteUserId(null)}
                                    className="px-2 py-1 text-[11px] font-medium bg-white border border-neutral-300 rounded hover:bg-neutral-100 cursor-pointer"
                                  >
                                    No
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteUserId(ger.id)}
                                  title={`Eliminar usuario ${ger.name}`}
                                  aria-label={`Eliminar usuario ${ger.name}`}
                                  className="p-1 rounded text-[#6b6b6b] hover:text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50 flex items-center justify-between gap-3 text-xs">
                      <span className="font-semibold text-[#1a1a1a]">
                        Permitir a la PC Principal subir archivos Excel
                      </span>
                      <input
                        type="checkbox"
                        checked={projExcelDraft}
                        onChange={(e) => setProjExcelDraft(e.target.checked)}
                        className="cursor-pointer"
                      />
                    </div>

                    <div className="p-3 rounded-lg border border-neutral-200 bg-neutral-50 flex items-center justify-between gap-3 text-xs">
                      <span className="font-semibold text-[#1a1a1a]">
                        Permitir a Sabrina (Controlista) configurar Horarios especiales
                      </span>
                      <input
                        type="checkbox"
                        checked={ctrlSchedDraft}
                        onChange={(e) => setCtrlSchedDraft(e.target.checked)}
                        className="cursor-pointer"
                      />
                    </div>

                    <div className="p-3 rounded-lg border border-[#c3002f]/25 bg-[#fdf3f5]/60 space-y-2.5">
                      <div className="text-[11px] font-bold uppercase tracking-wide text-[#9b0024]">
                        Control exclusivo de notificaciones (solo Administrador)
                      </div>
                      <p className="text-[11px] text-[#525252] leading-snug">
                        Las notificaciones siempre están activas para todos los usuarios. Nadie puede desactivarlas desde su cuenta; solo el Administrador puede apagarlas o reactivarlas por persona.
                      </p>
                      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                        <span className="font-semibold text-[#1a1a1a]">
                          Notificaciones activas para Sabrina (Controlista)
                        </span>
                        <input
                          type="checkbox"
                          checked={ctrlNotifsDraft}
                          onChange={(e) => setCtrlNotifsDraft(e.target.checked)}
                          className="cursor-pointer accent-[#c3002f]"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                        <span className="font-semibold text-[#1a1a1a]">
                          Notificaciones activas para Gerente (Solo lectura)
                        </span>
                        <input
                          type="checkbox"
                          checked={gerenteNotifsDraft}
                          onChange={(e) => setGerenteNotifsDraft(e.target.checked)}
                          className="cursor-pointer accent-[#c3002f]"
                        />
                      </label>
                      <label className="flex items-center justify-between gap-3 text-xs cursor-pointer">
                        <span className="font-semibold text-[#1a1a1a]">
                          Notificaciones activas para PC Principal (Proyector)
                        </span>
                        <input
                          type="checkbox"
                          checked={projNotifsDraft}
                          onChange={(e) => setProjNotifsDraft(e.target.checked)}
                          className="cursor-pointer accent-[#c3002f]"
                        />
                      </label>
                    </div>
                  </div>

                  {hasUnsavedPermChanges && (
                    <div className="px-3 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-medium text-amber-900">
                      Tienes cambios pendientes por guardar. Presiona <strong>Guardar cambios</strong> para aplicarlos permanentemente.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {hasUnsavedPermChanges && access && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditorsDraft(access.editors || []);
                          setExtraControlistasDraft(access.extraControlistas || []);
                          setExtraGerentesDraft(access.extraGerentes || []);
                          setProjExcelDraft(Boolean(access.projectorCanUploadExcel));
                          setCtrlSchedDraft(access.controlistaCanManageSchedules !== false);
                          setCtrlNotifsDraft(access.controlistaNotificationsEnabled !== false);
                          setGerenteNotifsDraft(access.gerenteNotificationsEnabled !== false);
                          setProjNotifsDraft(access.projectorNotificationsEnabled !== false);
                        }}
                        className="px-3 py-2 text-xs font-medium bg-white border border-neutral-300 rounded-lg hover:bg-neutral-100 cursor-pointer"
                      >
                        Descartar cambios
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={handleSavePermissions}
                      className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 cursor-pointer transition-colors ${
                        hasUnsavedPermChanges
                          ? 'bg-[#c3002f] hover:bg-[#a60027] ring-2 ring-[#c3002f]/25'
                          : 'bg-[#1a1a1a] hover:bg-[#c3002f]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      {saving ? 'Guardando…' : 'Guardar cambios'}
                    </button>
                  </div>

                  <div className="pt-3 border-t border-neutral-200 space-y-2">
                    <div className="flex items-center gap-2 text-xs font-bold text-[#1a1a1a]">
                      <Users className="w-4 h-4 text-[#c3002f]" />
                      Dispositivos conectados en vivo ({presence.users.length})
                    </div>
                    <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg max-h-48 overflow-y-auto">
                      {presence.users.map((u) => (
                        <div
                          key={`${u.clientId}-${u.role}`}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-[#1a1a1a] truncate">{u.label}</span>
                          <span className="text-[11px] text-[#6b6b6b] uppercase font-semibold">
                            {u.role === 'editor'
                              ? 'APS'
                              : u.role === 'gerente'
                              ? 'Gerente (Solo lectura)'
                              : u.role}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'schedules' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1a1a1a]">
                      <CalendarClock className="w-4 h-4 text-[#c3002f]" />
                      Configurar horario especial personalizado
                    </div>
                    <p className="text-xs text-[#6b6b6b]">
                      Elige la hora de apertura y cierre para la fecha indicada. Prioridad: 1) Horario especial · 2) Horario habitual (lun–vie 12:00 p. m. – 6:00 p. m. · sáb 10:00 a. m. – 2:00 p. m.). Si ya hay conos cargados, se conservarán intactos.
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Fecha específica
                        <input
                          type="date"
                          value={schedDate}
                          onChange={(e) => setSchedDate(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Apertura de Entregas
                        <input
                          type="time"
                          value={schedStart}
                          onChange={(e) => setSchedStart(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Última hora permitida
                        <input
                          type="time"
                          value={schedEnd}
                          onChange={(e) => setSchedEnd(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setFeedback(null);
                        if (!/^\d{4}-\d{2}-\d{2}$/.test(schedDate)) {
                          setError('Selecciona una fecha válida.');
                          return;
                        }
                        if (!schedStart || !schedEnd || schedEnd < schedStart) {
                          setError('La última hora debe ser igual o posterior a la apertura.');
                          return;
                        }
                        onSetCustomSchedule(schedDate, schedStart, schedEnd);
                        setFeedback(`Horario especial guardado para ${schedDate} (${formatSlotLabel(schedStart)} – ${formatSlotLabel(schedEnd)}).`);
                      }}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] rounded-lg cursor-pointer"
                    >
                      Guardar y activar horario
                    </button>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                      Fechas especiales registradas
                    </h4>
                    {Object.keys(customSchedules || {}).length === 0 ? (
                      <p className="text-xs text-[#6b6b6b]">No hay horarios personalizados registrados todavía.</p>
                    ) : (
                      <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg overflow-hidden">
                        {Object.values(customSchedules || {})
                          .sort((a, b) => a.date.localeCompare(b.date))
                          .map((entry) => (
                            <div
                              key={entry.date}
                              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs bg-white"
                            >
                              <div>
                                <div className="font-bold text-[#1a1a1a]">{entry.date}</div>
                                <div className="text-[#6b6b6b] tabular-nums">
                                  {formatSlotLabel(entry.startHour)} – {formatSlotLabel(entry.endHour)}
                                  {entry.updatedBy ? ` · por ${entry.updatedBy}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setSchedDate(entry.date);
                                    setSchedStart(entry.startHour);
                                    setSchedEnd(entry.endHour);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-[#1a1a1a] cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    onRemoveCustomSchedule(entry.date);
                                    setFeedback(`Horario especial del ${entry.date} cancelado.`);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#c3002f]/30 text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  Cancelar
                                </button>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'whatsapp' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-3">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1a1a1a]">
                      <MessageCircle className="w-4 h-4 text-[#25D366]" />
                      {waEditId ? 'Editar contacto del directorio' : 'Agregar contacto de WhatsApp'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Nombre del APS
                        <input
                          type="text"
                          maxLength={40}
                          value={waName}
                          onChange={(e) => setWaName(e.target.value)}
                          placeholder="Ej. Beatriz"
                          className="mt-1 w-full px-3 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Teléfono WhatsApp (10 dígitos)
                        <input
                          type="tel"
                          inputMode="numeric"
                          value={waPhone}
                          onChange={(e) => setWaPhone(e.target.value)}
                          placeholder="Ej. 9984017468"
                          className="mt-1 w-full px-3 py-2 text-sm font-mono-tabular bg-white border border-neutral-300 rounded-lg"
                        />
                      </label>
                      <label className="block text-xs font-semibold text-[#1a1a1a]">
                        Vínculo APS (opcional)
                        <select
                          value={waEditorId}
                          onChange={(e) => setWaEditorId(e.target.value)}
                          className="mt-1 w-full px-2.5 py-2 text-sm bg-white border border-neutral-300 rounded-lg"
                        >
                          <option value="">Sin vínculo específico</option>
                          {editorsDraft.map((ed) => (
                            <option key={ed.id} value={ed.id}>
                              {ed.name} ({ed.id.replace('editor-', 'APS ')})
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className="block text-xs font-semibold text-[#1a1a1a]">
                      Mensaje precargado (opcional — listo para enviar, no se envía automáticamente)
                      <textarea
                        rows={2}
                        maxLength={500}
                        value={waMessage}
                        onChange={(e) => setWaMessage(e.target.value)}
                        placeholder={`Hola ${waName.trim() || 'APS'}, te compartimos una actualización de tu entrega en Nissan.`}
                        className="mt-1 w-full px-3 py-2 text-xs bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#25D366]"
                      />
                    </label>
                    {(() => {
                      const previewUrl = buildWhatsappLink(waPhone, waName, waMessage);
                      if (!previewUrl) return null;
                      return (
                        <div className="p-2.5 rounded-lg bg-white border border-[#25D366]/40 space-y-1.5">
                          <div className="text-[11px] font-bold text-[#15803d]">
                            Enlace de WhatsApp generado automáticamente:
                          </div>
                          <div className="text-[11px] font-mono text-[#525252] break-all select-all">
                            {previewUrl}
                          </div>
                        </div>
                      );
                    })()}
                    {hasUnsavedWaChanges && (
                      <div className="text-[11px] font-medium text-amber-800">
                        {waEditId
                          ? 'Editando contacto: presiona «Actualizar contacto» para guardar los cambios y actualizar su enlace.'
                          : 'Presiona «Guardar contacto» para conservar este contacto y su enlace.'}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setFeedback(null);
                          const cleanName = waName.trim();
                          const cleanPhone = normalizeMxPhone(waPhone);
                          if (!cleanName) {
                            setError('El nombre del contacto es obligatorio.');
                            return;
                          }
                          if (!cleanPhone) {
                            setError('Ingresa un número válido de 10 dígitos.');
                            return;
                          }
                          const normalizedLowerName = cleanName.toLowerCase();
                          const duplicate = (whatsappDirectory || []).find(
                            (c) =>
                              c.id !== waEditId &&
                              (normalizeMxPhone(c.phone) === cleanPhone ||
                                c.name.trim().toLowerCase() === normalizedLowerName)
                          );
                          if (duplicate) {
                            setError(
                              normalizeMxPhone(duplicate.phone) === cleanPhone
                                ? `El número ${cleanPhone} ya está registrado para ${duplicate.name}.`
                                : `Ya existe un contacto registrado con el nombre "${duplicate.name}".`
                            );
                            return;
                          }
                          onUpsertWhatsappContact({
                            ...(waEditId ? { id: waEditId } : {}),
                            name: cleanName,
                            phone: cleanPhone,
                            editorId: waEditorId || null,
                            defaultMessage: waMessage.trim(),
                          });
                          setWaEditId(null);
                          setWaName('');
                          setWaPhone('');
                          setWaEditorId('');
                          setWaMessage('');
                          setFeedback(
                            `Contacto "${cleanName}" guardado con enlace de WhatsApp actualizado.`
                          );
                        }}
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-[#c3002f] rounded-lg cursor-pointer"
                      >
                        {waEditId ? 'Actualizar contacto' : 'Guardar contacto'}
                      </button>
                      {waEditId && (
                        <button
                          type="button"
                          onClick={() => {
                            setWaEditId(null);
                            setWaName('');
                            setWaPhone('');
                            setWaEditorId('');
                            setWaMessage('');
                          }}
                          className="px-3 py-2 text-xs font-medium border border-neutral-300 rounded-lg hover:bg-white cursor-pointer"
                        >
                          Cancelar edición
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-[#6b6b6b]">
                      Contactos registrados ({(whatsappDirectory || []).length})
                    </h4>
                    <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-lg overflow-hidden">
                      {(whatsappDirectory || []).map((contact) => {
                        const waUrl = buildWhatsappLink(
                          contact.phone,
                          contact.name,
                          contact.defaultMessage
                        );
                        return (
                          <div
                            key={contact.id}
                            className="p-3.5 text-xs bg-white space-y-2"
                          >
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="font-bold text-[#1a1a1a]">
                                  {contact.name}
                                  {contact.editorId ? (
                                    <span className="ml-2 text-[10px] font-semibold text-[#6b6b6b]">
                                      {contact.editorId.replace('editor-', 'APS ')}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="text-[#6b6b6b] font-mono-tabular">
                                  {contact.phone}
                                </div>
                                {contact.defaultMessage && (
                                  <div className="mt-1 text-[11px] text-[#525252] break-words">
                                    Mensaje: “{contact.defaultMessage}”
                                  </div>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {waUrl && (
                                  <>
                                    <a
                                      href={waUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#25D366] hover:bg-[#1fb858] text-white font-semibold cursor-pointer"
                                    >
                                      <ExternalLink className="w-3 h-3" />
                                      Abrir WhatsApp
                                    </a>
                                    <button
                                      type="button"
                                      onClick={() => void handleCopyWaLink(contact.id, waUrl)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-[#1a1a1a] cursor-pointer"
                                    >
                                      {waCopiedId === contact.id ? (
                                        <>
                                          <Check className="w-3 h-3 text-[#159447]" />
                                          Copiado
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="w-3 h-3" />
                                          Copiar enlace
                                        </>
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void handleShareWaLink(contact.id, contact.name, waUrl)
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-[#1a1a1a] cursor-pointer"
                                    >
                                      <Share2 className="w-3 h-3" />
                                      Compartir
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setWaEditId(contact.id);
                                    setWaName(contact.name);
                                    setWaPhone(contact.phone);
                                    setWaEditorId(contact.editorId || '');
                                    setWaMessage(contact.defaultMessage || '');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 bg-white hover:bg-neutral-50 text-[#1a1a1a] cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3" />
                                  Editar
                                </button>
                                {!contact.editorId && (
                                  <button
                                    type="button"
                                    onClick={() => onDeleteWhatsappContact(contact.id)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#c3002f]/30 text-[#c3002f] hover:bg-[#fdf3f5] cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    Quitar
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {tab === 'memory' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-2">
                    <div className="flex items-center gap-2 text-sm font-bold text-[#1a1a1a]">
                      <Lock className="w-4 h-4 text-[#159447]" />
                      Protección permanente de Entregas activa
                    </div>
                    <p className="text-xs text-[#6b6b6b] leading-relaxed">
                      Actualmente hay{' '}
                      <strong className="text-[#1a1a1a] tabular-nums">{totalPermanentCones}</strong>{' '}
                      conos activos en el servidor. Al conectar tu cuenta de Google abajo,{' '}
                      <strong>todo se respalda automáticamente en la nube (Firebase Firestore)</strong>{' '}
                      para sobrevivir cualquier actualización o publicación.
                    </p>
                  </div>

                  <CloudBackupSection
                    boardId={boardId}
                    authHeaders={authHeaders}
                    autoBackupEnabled={autoBackupEnabled}
                    onToggleAutoBackup={onToggleAutoBackup}
                    lastCloudSummary={lastCloudSummary}
                    onCloudSummaryChange={onCloudSummaryChange}
                  />

                  <button
                    type="button"
                    onClick={handleDownloadBackup}
                    className="inline-flex items-center gap-2 px-3 py-1.5 text-[11px] font-medium text-[#4a4a4a] border border-neutral-300 bg-white hover:bg-neutral-50 rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Solo respaldo rápido de Entregas (.json)
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
