import React, { useEffect, useState } from 'react';
import { Bluetooth, Play, RefreshCw, ShieldCheck, Square, Volume2 } from 'lucide-react';
import { STREAM_STATUS_LABELS, type LiveRoomSnapshot } from '../types';
import { WaveformCanvas } from './WaveformCanvas';
import { PWAInstallButton } from './PWAInstallButton';

interface ReceiverViewProps {
  roomCode: string;
  onChangeRoomCode: (code: string) => void;
  roomSnapshot: LiveRoomSnapshot | null;
  wsConnected: boolean;
  latencyMs: number | null;
  isListening: boolean;
  volume: number;
  onVolumeChange: (v: number) => void;
  bufferMs: number;
  onBufferMsChange: (ms: number) => void;
  wakeLockActive: boolean;
  onToggleWakeLock: () => void;
  outputSinkId: string;
  onOutputSinkChange: (sinkId: string, label: string) => void;
  waveform: Float32Array | null;
  peakDb: number;
  errorMessage: string | null;
  onStartListening: () => void;
  onStopListening: () => void;
}

export const ReceiverView: React.FC<ReceiverViewProps> = ({
  roomCode,
  onChangeRoomCode,
  roomSnapshot,
  wsConnected,
  latencyMs,
  isListening,
  volume,
  onVolumeChange,
  bufferMs,
  onBufferMsChange,
  wakeLockActive,
  onToggleWakeLock,
  outputSinkId,
  onOutputSinkChange,
  waveform,
  peakDb,
  errorMessage,
  onStartListening,
  onStopListening,
}) => {
  const [roomInput, setRoomInput] = useState(roomCode);
  const [outputs, setOutputs] = useState<MediaDeviceInfo[]>([]);
  const [supportsSinkId, setSupportsSinkId] = useState(false);

  useEffect(() => {
    setRoomInput(roomCode);
  }, [roomCode]);

  const loadOutputs = async () => {
    const canSelect =
      typeof AudioContext !== 'undefined' &&
      'setSinkId' in AudioContext.prototype;
    setSupportsSinkId(canSelect);
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setOutputs(list.filter((d) => d.kind === 'audiooutput'));
    } catch {
      setOutputs([]);
    }
  };

  useEffect(() => {
    void loadOutputs();
  }, []);

  const applyRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
    if (cleaned.length >= 4) onChangeRoomCode(cleaned);
  };

  const remoteStatus = roomSnapshot?.status ?? 'idle';
  const senderConnected = roomSnapshot?.senderConnected ?? false;

  return (
    <div className="space-y-6 pb-8">
      {/* Encabezado receptor */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#1d222c] pb-5">
        <div className="space-y-1.5">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">
            Receptor móvil Bluetooth
          </h1>
          <p className="text-sm text-slate-400">
            Conectá tu auricular o parlante Bluetooth al teléfono y reproducí el audio que transmite tu PC.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-mono tabular-nums text-slate-300 shrink-0">
          <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
            {wsConnected ? 'En línea' : 'Reconectando'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>{latencyMs !== null ? `${latencyMs} ms` : 'Midendo...'}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>Sala {roomCode}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Panel principal táctil */}
        <section className="lg:col-span-7 rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs text-slate-400">Estado del emisor PC</p>
              <p className="text-base font-semibold text-slate-100">
                {senderConnected ? STREAM_STATUS_LABELS[remoteStatus] : 'Esperando que la PC inicie transmisión'}
              </p>
              <p className="text-xs text-slate-400">
                {roomSnapshot?.sourceLabel || 'AOC LCD-4 (NVIDIA High Definition Audio)'}
              </p>
            </div>

            <form onSubmit={applyRoom} className="flex items-center gap-2">
              <input
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                maxLength={24}
                aria-label="Código de sala"
                className="w-28 min-h-[44px] px-2.5 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[44px] px-3.5 rounded-lg bg-[#1d2430] text-xs font-medium text-slate-100 hover:bg-[#252d3c] transition-colors cursor-pointer"
              >
                Unirse
              </button>
            </form>
          </div>

          <WaveformCanvas
            waveform={waveform}
            peakDb={peakDb}
            active={isListening && remoteStatus === 'streaming'}
            height={120}
          />

          {errorMessage && (
            <div className="rounded-lg bg-red-950/50 border border-red-800/70 p-3.5 text-xs text-red-200">
              {errorMessage}
            </div>
          )}

          {/* Botón principal grande para pulgar */}
          <div className="flex flex-col sm:flex-row gap-3">
            {!isListening ? (
              <button
                type="button"
                onClick={onStartListening}
                className="flex-1 inline-flex items-center justify-center gap-2.5 min-h-[56px] px-6 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-base hover:bg-emerald-400 active:scale-[0.99] transition-all cursor-pointer"
              >
                <Play className="w-5 h-5 fill-current" />
                Escuchar audio por Bluetooth
              </button>
            ) : (
              <button
                type="button"
                onClick={onStopListening}
                className="flex-1 inline-flex items-center justify-center gap-2.5 min-h-[56px] px-6 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 font-semibold text-base hover:bg-red-500/25 active:scale-[0.99] transition-all cursor-pointer"
              >
                <Square className="w-5 h-5 fill-current" />
                Detener reproducción
              </button>
            )}
          </div>

          {/* Volumen y buffer */}
          <div className="space-y-4 pt-2 border-t border-[#1f2430]">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <Volume2 className="w-4 h-4 text-slate-400" />
                  Volumen del receptor
                </span>
                <span className="font-mono tabular-nums text-slate-200">
                  {Math.round(volume * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="w-full studio-slider"
                aria-label="Volumen del receptor"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label htmlFor="rx-buffer" className="text-xs text-slate-400 block">
                  Estabilidad / Latencia de red
                </label>
                <select
                  id="rx-buffer"
                  value={bufferMs}
                  onChange={(e) => onBufferMsChange(Number(e.target.value))}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100"
                >
                  <option value={80}>80 ms (Wi-Fi excelente)</option>
                  <option value={140}>140 ms (recomendado)</option>
                  <option value={220}>220 ms (estable)</option>
                  <option value={350}>350 ms (evita cortes)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-slate-400 block">Persistencia en pantalla</span>
                <button
                  type="button"
                  onClick={onToggleWakeLock}
                  className={`w-full min-h-[44px] px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
                    wakeLockActive
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-[#0d1015] border-[#262c38] text-slate-300 hover:bg-[#1a1f29]'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  {wakeLockActive ? 'Pantalla activa (Wake Lock)' : 'Mantener pantalla activa'}
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Panel derecho: Guía Bluetooth real y selector de salida */}
        <aside className="lg:col-span-5 rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-5 flex flex-col justify-between">
          <div className="space-y-5">
            <div className="flex items-start gap-3">
              <Bluetooth className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-slate-100">
                  Salida Bluetooth del celular
                </h2>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Los navegadores móviles no permiten emparejar audio Bluetooth A2DP directamente desde la web. El flujo seguro es emparejar tu dispositivo en los ajustes del teléfono y dejar que el navegador reproduzca hacia esa salida.
                </p>
              </div>
            </div>

            <ol className="text-xs text-slate-300 space-y-2 list-decimal list-inside leading-relaxed bg-[#0d1015] border border-[#1f2430] rounded-lg p-4">
              <li>Emparejá tus auriculares o parlante Bluetooth desde <strong>Ajustes → Bluetooth</strong>.</li>
              <li>Volvé a esta pantalla y tocá <strong>Escuchar audio por Bluetooth</strong>.</li>
              <li>Activá <strong>Mantener pantalla activa</strong> para evitar cortes si bloqueás o dejás quieto el teléfono.</li>
            </ol>

            {supportsSinkId && outputs.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="rx-sink" className="text-xs font-medium text-slate-300">
                    Salida de audio detectada
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadOutputs()}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Actualizar
                  </button>
                </div>
                <select
                  id="rx-sink"
                  value={outputSinkId}
                  onChange={(e) => {
                    const selected = outputs.find((o) => o.deviceId === e.target.value);
                    onOutputSinkChange(e.target.value, selected?.label || 'Salida predeterminada');
                  }}
                  className="w-full min-h-[44px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs text-slate-100"
                >
                  <option value="">Predeterminada del teléfono / Bluetooth activo</option>
                  {outputs.map((o, i) => (
                    <option key={o.deviceId || `out_${i}`} value={o.deviceId}>
                      {o.label || `Salida ${i + 1}`}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#1f2430] flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-400">
              Agregala a tu pantalla de inicio para reconectar en un toque.
            </span>
            <PWAInstallButton />
          </div>
        </aside>
      </div>
    </div>
  );
};
