import React, { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  CloudOff,
  Download,
  LogIn,
  LogOut,
  RefreshCw,
  Upload,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import {
  exportBackupJsonFile,
  fetchServerBackupSnapshot,
  getCloudBackupMeta,
  parseBackupJsonFile,
  restoreServerBackupSnapshot,
  uploadBackupToCloud,
  downloadBackupFromCloud,
  type CloudBackupSummary,
} from '../services/cloudBackup';

interface CloudBackupSectionProps {
  boardId: string;
  authHeaders: () => Record<string, string>;
  autoBackupEnabled: boolean;
  onToggleAutoBackup: (enabled: boolean) => void;
  lastCloudSummary: CloudBackupSummary | null;
  onCloudSummaryChange: (summary: CloudBackupSummary | null) => void;
}

export const CloudBackupSection: React.FC<CloudBackupSectionProps> = ({
  boardId,
  authHeaders,
  autoBackupEnabled,
  onToggleAutoBackup,
  lastCloudSummary,
  onCloudSummaryChange,
}) => {
  const [fbUser, setFbUser] = useState<User | null>(() => auth.currentUser);
  const [busy, setBusy] = useState<'auth' | 'upload' | 'restore' | 'export' | 'import' | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setFbUser(u);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!fbUser || !fbUser.emailVerified) return;
    let active = true;
    void (async () => {
      try {
        const meta = await getCloudBackupMeta(boardId);
        if (active && meta) onCloudSummaryChange(meta);
      } catch {
        // Non-fatal: permission or first-time empty state
      }
    })();
    return () => {
      active = false;
    };
  }, [fbUser, boardId, onCloudSummaryChange]);

  const handleSignIn = async () => {
    setErr(null);
    setMsg(null);
    setBusy('auth');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (!cred.user.emailVerified) {
        await signOut(auth);
        setErr('Tu cuenta de Google debe tener el correo verificado para usar el respaldo en la nube.');
        return;
      }
      setMsg(`Conectado como ${cred.user.email || 'Administrador'}. Ya puedes respaldar en la nube.`);
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      if (!raw.includes('popup-closed-by-user')) {
        setErr('No se pudo iniciar sesión con Google para el respaldo en la nube.');
      }
    } finally {
      setBusy(null);
    }
  };

  const handleSignOut = async () => {
    setErr(null);
    setMsg(null);
    try {
      await signOut(auth);
      onCloudSummaryChange(null);
      setMsg('Sesión de respaldo en la nube cerrada.');
    } catch {
      setErr('No se pudo cerrar sesión.');
    }
  };

  const handleBackupNow = async () => {
    if (!fbUser) return;
    setErr(null);
    setMsg(null);
    setBusy('upload');
    try {
      const snap = await fetchServerBackupSnapshot(boardId, authHeaders());
      if (!snap.ok) {
        setErr(snap.error);
        return;
      }
      const summary = await uploadBackupToCloud(boardId, snap.backup, fbUser.uid);
      onCloudSummaryChange(summary);
      setMsg(
        `Respaldo guardado en la nube: ${summary.coneCount} conos, ${summary.citaCount} citas, historial de órdenes, horarios y contactos.`
      );
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setErr(
        text.includes('Quota exceeded')
          ? 'Se alcanzó el límite diario gratuito de Firebase Firestore. Se reinicia mañana.'
          : text.includes('Missing or insufficient permissions')
          ? 'Tu cuenta de Google no tiene permiso para escribir en este respaldo en la nube.'
          : 'No se pudo subir el respaldo a la nube. Verifica tu conexión.'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleRestoreFromCloud = async () => {
    if (!fbUser) return;
    setErr(null);
    setMsg(null);
    setBusy('restore');
    try {
      const backup = await downloadBackupFromCloud(boardId, fbUser.uid);
      if (!backup) {
        setErr('Todavía no hay ningún respaldo guardado en la nube para este tablero.');
        return;
      }
      const res = await restoreServerBackupSnapshot(boardId, backup, authHeaders());
      if (!res.ok) {
        setErr(res.error);
        return;
      }
      setMsg(
        `Restauración completada: ${res.restored.cones} conos, ${res.restored.citas} citas, ${res.restored.dailyOrderDays} días de órdenes y ${res.restored.notifications} notificaciones.`
      );
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      setErr(
        text.includes('Missing or insufficient permissions')
          ? 'Tu cuenta de Google no tiene permiso para leer este respaldo en la nube.'
          : 'No se pudo restaurar el respaldo desde la nube.'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleExportFullJson = async () => {
    setErr(null);
    setMsg(null);
    setBusy('export');
    try {
      const snap = await fetchServerBackupSnapshot(boardId, authHeaders());
      if (!snap.ok) {
        setErr(snap.error);
        return;
      }
      exportBackupJsonFile(snap.backup);
      setMsg('Respaldo completo descargado en tu equipo.');
    } catch {
      setErr('No se pudo generar el archivo de respaldo.');
    } finally {
      setBusy(null);
    }
  };

  const handleImportFullJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(null);
    setMsg(null);
    setBusy('import');
    try {
      const parsed = await parseBackupJsonFile(file);
      const res = await restoreServerBackupSnapshot(boardId, parsed, authHeaders());
      if (!res.ok) {
        setErr(res.error);
        return;
      }
      setMsg(
        `Archivo restaurado: ${res.restored.cones} conos, ${res.restored.citas} citas, ${res.restored.dailyOrderDays} días de órdenes y ${res.restored.notifications} notificaciones.`
      );
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'El archivo no es un respaldo válido.');
    } finally {
      setBusy(null);
    }
  };

  const lastFormatted = lastCloudSummary?.updatedAtMs
    ? new Date(lastCloudSummary.updatedAtMs).toLocaleString('es-MX', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : null;

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-xl border border-neutral-200 bg-white space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 text-sm font-bold text-[#1a1a1a]">
              {fbUser ? (
                <Cloud className="w-4 h-4 text-[#159447]" />
              ) : (
                <CloudOff className="w-4 h-4 text-neutral-400" />
              )}
              Respaldo permanente en la nube
            </div>
            <p className="text-xs text-[#6b6b6b] leading-relaxed">
              Guarda conos, citas, conteo diario de órdenes, eliminaciones, horarios especiales,
              configuración O.R./Placa, notificaciones y directorio de WhatsApp en Firebase Firestore
              para que nunca se pierdan al actualizar o publicar la app.
            </p>
          </div>
          {fbUser ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium border border-neutral-300 bg-white hover:bg-neutral-50 rounded-lg cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Salir
            </button>
          ) : (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleSignIn()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[#c3002f] hover:bg-[#a60027] disabled:opacity-50 rounded-lg cursor-pointer shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" />
              {busy === 'auth' ? 'Conectando…' : 'Conectar con Google'}
            </button>
          )}
        </div>

        {fbUser && (
          <>
            <div className="text-[11px] text-[#4a4a4a] bg-neutral-50 border border-neutral-200 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span>
                Cuenta conectada: <strong className="text-[#1a1a1a]">{fbUser.email}</strong>
              </span>
              {lastFormatted ? (
                <span className="tabular-nums text-[#159447] font-semibold">
                  Último respaldo: {lastFormatted} ({lastCloudSummary?.coneCount || 0} conos ·{' '}
                  {lastCloudSummary?.citaCount || 0} citas)
                </span>
              ) : (
                <span className="text-[#6b6b6b]">Sin respaldo en la nube aún</span>
              )}
            </div>

            <label className="flex items-center gap-2 text-xs font-medium text-[#1a1a1a] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoBackupEnabled}
                onChange={(e) => onToggleAutoBackup(e.target.checked)}
                className="w-4 h-4 accent-[#c3002f] rounded"
              />
              Respaldar automáticamente en la nube cada vez que cambie el tablero
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleBackupNow()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-[#c3002f] disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${busy === 'upload' ? 'animate-spin' : ''}`} />
                {busy === 'upload' ? 'Respaldando…' : 'Respaldar ahora en la nube'}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleRestoreFromCloud()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1a1a1a] border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5 text-[#159447]" />
                {busy === 'restore' ? 'Restaurando…' : 'Restaurar desde la nube'}
              </button>
            </div>
          </>
        )}

        {msg && (
          <div className="flex items-start gap-2 px-3 py-2 text-xs text-[#0f5f2d] bg-[#effaf3] border border-[#159447]/30 rounded-lg">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#159447]" />
            <span>{msg}</span>
          </div>
        )}
        {err && (
          <div className="flex items-start gap-2 px-3 py-2 text-xs text-[#8f0022] bg-[#fdf3f5] border border-[#c3002f]/30 rounded-lg">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#c3002f]" />
            <span>{err}</span>
          </div>
        )}
      </div>

      <div className="p-4 rounded-xl border border-neutral-200 bg-neutral-50 space-y-2.5">
        <div className="text-xs font-bold uppercase tracking-wide text-[#4a4a4a]">
          Respaldo completo en archivo (.json)
        </div>
        <p className="text-xs text-[#6b6b6b] leading-relaxed">
          Descarga una copia completa en tu computadora o recupera todo al instante cargando un
          respaldo previo.
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleExportFullJson()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1a1a1a] hover:bg-neutral-800 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {busy === 'export' ? 'Descargando…' : 'Descargar respaldo completo'}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#1a1a1a] border border-neutral-300 bg-white hover:bg-neutral-50 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            {busy === 'import' ? 'Cargando…' : 'Cargar respaldo'}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportFullJson(e)}
            className="hidden"
          />
        </div>
      </div>
    </div>
  );
};
