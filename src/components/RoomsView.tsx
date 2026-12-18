import React, { useState } from 'react';
import { Cloud, Plus, Radio, Trash2 } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { PersistentAudioRoom, SourceType } from '../types';
import { sanitizeRoomCode } from '../lib/firebase';

interface RoomsViewProps {
  user: User | null;
  rooms: PersistentAudioRoom[];
  activeRoomCode: string;
  loading: boolean;
  onSignIn: () => void;
  onSelectRoom: (room: PersistentAudioRoom) => void;
  onCreateRoom: (room: {
    name: string;
    code: string;
    sourceType: SourceType;
    sampleRate: 24000 | 44100 | 48000;
    channels: 1 | 2;
    bufferMs: number;
    gain: number;
    keepAliveEnabled: boolean;
    supabaseSync: boolean;
  }) => Promise<void>;
  onDeleteRoom: (roomId: string) => Promise<void>;
  onSyncRoomToSupabase: (room: PersistentAudioRoom) => Promise<void>;
}

export const RoomsView: React.FC<RoomsViewProps> = ({
  user,
  rooms,
  activeRoomCode,
  loading,
  onSignIn,
  onSelectRoom,
  onCreateRoom,
  onDeleteRoom,
  onSyncRoomToSupabase,
}) => {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [sourceType, setSourceType] = useState<SourceType>('system');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setFeedback(null);
    const cleaned = sanitizeRoomCode(code || name.replace(/\s+/g, '-'));
    if (cleaned.length < 4) {
      setError('Ingresá un código de al menos 4 caracteres (letras, números o guión).');
      return;
    }
    if (!name.trim()) {
      setError('Ingresá un nombre para identificar la sala.');
      return;
    }

    setSaving(true);
    try {
      await onCreateRoom({
        name: name.trim(),
        code: cleaned,
        sourceType,
        sampleRate: 48000,
        channels: 2,
        bufferMs: 120,
        gain: 1,
        keepAliveEnabled: true,
        supabaseSync: true,
      });
      setName('');
      setCode('');
      setFeedback(`Sala ${cleaned} guardada correctamente.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo guardar la sala.');
    } finally {
      setSaving(false);
    }
  };

  if (!user) {
    return (
      <section className="rounded-xl bg-[#13161c] border border-[#222733] p-8 max-w-2xl mx-auto text-center space-y-4">
        <h1 className="text-xl font-semibold text-slate-100">Salas persistentes</h1>
        <p className="text-sm text-slate-400 leading-relaxed">
          Iniciá sesión con tu cuenta de Google para guardar tus salas, ajustes de audio HDMI y sincronizarlos con Firebase Firestore y Supabase.
        </p>
        <p className="text-xs text-slate-500">
          Para escuchar audio desde un celular sin iniciar sesión, usá directamente el enlace o código QR del emisor.
        </p>
        <button
          type="button"
          onClick={onSignIn}
          className="min-h-[44px] px-6 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 transition-colors cursor-pointer"
        >
          Iniciar sesión con Google
        </button>
      </section>
    );
  }

  return (
    <div className="space-y-8">
      <div className="border-b border-[#1d222c] pb-5 space-y-1.5">
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">
          Salas persistentes
        </h1>
        <p className="text-sm text-slate-400">
          Cada sala mantiene su código QR, parámetros de captura HDMI y registro histórico entre sesiones.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="lg:col-span-5 rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4"
        >
          <h2 className="text-base font-semibold text-slate-100">Crear o actualizar sala</h2>

          <div className="space-y-1.5">
            <label htmlFor="new-room-name" className="text-xs text-slate-300 block">
              Nombre
            </label>
            <input
              id="new-room-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. PC Escritorio HDMI"
              maxLength={80}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="new-room-code" className="text-xs text-slate-300 block">
              Código único (para enlace y QR)
            </label>
            <input
              id="new-room-code"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Ej. SALA-HDMI"
              maxLength={24}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-sm font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="new-room-source" className="text-xs text-slate-300 block">
              Fuente predeterminada
            </label>
            <select
              id="new-room-source"
              value={sourceType}
              onChange={(e) => setSourceType(e.target.value as SourceType)}
              className="w-full min-h-[42px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-sm text-slate-100"
            >
              <option value="system">Audio HDMI / Sistema (Chrome/Edge)</option>
              <option value="device">Entrada / Loopback (VB-Cable)</option>
              <option value="test_tone">Tono de prueba</option>
            </select>
          </div>

          {error && <p className="text-xs text-red-300">{error}</p>}
          {feedback && <p className="text-xs text-emerald-400">{feedback}</p>}

          <button
            type="submit"
            disabled={saving}
            className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Guardando...' : 'Guardar sala'}
          </button>
        </form>

        <section className="lg:col-span-7 rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">Tus salas guardadas</h2>
            <span className="font-mono tabular-nums text-xs text-slate-400">{rooms.length}</span>
          </div>

          {loading ? (
            <div className="py-8 text-center text-xs text-slate-400">Cargando salas...</div>
          ) : rooms.length === 0 ? (
            <div className="py-10 text-center space-y-1 text-xs text-slate-400">
              <p className="text-slate-300 font-medium">Aún no guardaste ninguna sala</p>
              <p>Creá una a la izquierda para conservar su código y sincronizarla con Supabase.</p>
            </div>
          ) : (
            <div className="divide-y divide-[#1f2430]">
              {rooms.map((room) => {
                const isSelected = room.code === activeRoomCode;
                return (
                  <div
                    key={room.id}
                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <p className="text-sm font-semibold text-slate-100 truncate">
                        {room.name}
                      </p>
                      <p className="text-xs text-slate-400 font-mono tabular-nums">
                        {room.code} · {room.sampleRate / 1000} kHz · {room.channels === 2 ? 'Estéreo' : 'Mono'} · {room.bufferMs} ms
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onSelectRoom(room)}
                        className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                            : 'bg-[#1d2430] text-slate-200 hover:bg-[#252d3c]'
                        }`}
                      >
                        <Radio className="w-3.5 h-3.5" />
                        {isSelected ? 'Activa' : 'Usar sala'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onSyncRoomToSupabase(room)}
                        title="Sincronizar con Supabase"
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#2a3242] text-xs text-slate-300 hover:text-slate-100 hover:bg-[#1a1f29] cursor-pointer"
                      >
                        <Cloud className="w-3.5 h-3.5" />
                        Supabase
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteRoom(room.id)}
                        aria-label={`Eliminar sala ${room.name}`}
                        className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border border-[#2a3242] text-slate-400 hover:text-red-300 hover:border-red-500/40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
