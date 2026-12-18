import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  Copy,
  Headphones,
  MonitorSpeaker,
  Pause,
  Play,
  RefreshCw,
  Square,
  Volume2,
} from 'lucide-react';
import {
  STREAM_STATUS_LABELS,
  type LiveRoomSnapshot,
  type SourceType,
  type StreamStatus,
} from '../types';
import { WaveformCanvas } from './WaveformCanvas';

const WINDOWS_OUTPUT_PRESETS = [
  'AOC LCD-4 (NVIDIA High Definition Audio)',
  'Realtek Digital Output (Realtek(R) Audio)',
  'Otra salida de audio HDMI / sistema',
];

interface SenderViewProps {
  roomCode: string;
  onChangeRoomCode: (code: string) => void;
  roomSnapshot: LiveRoomSnapshot | null;
  wsConnected: boolean;
  localStatus: StreamStatus;
  sourceType: SourceType;
  onSourceTypeChange: (src: SourceType) => void;
  selectedDeviceId: string;
  onDeviceIdChange: (id: string) => void;
  outputLabel: string;
  onOutputLabelChange: (label: string) => void;
  sampleRate: 24000 | 44100 | 48000;
  onSampleRateChange: (sr: 24000 | 44100 | 48000) => void;
  channels: 1 | 2;
  onChannelsChange: (ch: 1 | 2) => void;
  bufferMs: number;
  onBufferMsChange: (ms: number) => void;
  gain: number;
  onGainChange: (gain: number) => void;
  waveform: Float32Array | null;
  peakDb: number;
  rmsDb: number;
  bitrateKbps: number;
  errorMessage: string | null;
  onStartCapture: () => void;
  onTogglePause: () => void;
  onStopCapture: () => void;
  onOpenReceiverTab: () => void;
}

export const SenderView: React.FC<SenderViewProps> = ({
  roomCode,
  onChangeRoomCode,
  roomSnapshot,
  wsConnected,
  localStatus,
  sourceType,
  onSourceTypeChange,
  selectedDeviceId,
  onDeviceIdChange,
  outputLabel,
  onOutputLabelChange,
  sampleRate,
  onSampleRateChange,
  channels,
  onChannelsChange,
  bufferMs,
  onBufferMsChange,
  gain,
  onGainChange,
  waveform,
  peakDb,
  rmsDb,
  bitrateKbps,
  errorMessage,
  onStartCapture,
  onTogglePause,
  onStopCapture,
  onOpenReceiverTab,
}) => {
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [copied, setCopied] = useState(false);
  const [roomInput, setRoomInput] = useState(roomCode);

  useEffect(() => {
    setRoomInput(roomCode);
  }, [roomCode]);

  const loadAudioInputs = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'audioinput'));
    } catch {
      setDevices([]);
    }
  };

  useEffect(() => {
    if (sourceType === 'device') {
      void loadAudioInputs();
    }
  }, [sourceType]);

  const receiverUrl = `${window.location.origin}/?mode=receiver&room=${encodeURIComponent(roomCode)}`;
  const isCapturing = localStatus === 'streaming' || localStatus === 'capturing' || localStatus === 'paused';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(receiverUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Silencio si el portapapeles está bloqueado
    }
  };

  const applyRoomCode = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomInput.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
    if (cleaned.length >= 4) {
      onChangeRoomCode(cleaned);
    }
  };

  const connectedReceivers = roomSnapshot?.devices.filter((d) => d.role === 'receiver') ?? [];

  return (
    <div className="space-y-8">
      {/* Encabezado de consola */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 border-b border-[#1d222c] pb-6">
        <div className="space-y-2 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50 text-balance">
            Emisor PC de audio HDMI
          </h1>
          <p className="text-sm sm:text-base text-slate-400 leading-relaxed">
            Capturá el sonido que sale por <span className="text-slate-200">{outputLabel}</span> y envialo en tiempo real al navegador de tu celular vinculado por Bluetooth.
          </p>
        </div>

        {/* Estado real del enlace */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300 font-mono tabular-nums shrink-0">
          <span className={wsConnected ? 'text-emerald-400' : 'text-amber-400'}>
            {wsConnected ? 'Servidor conectado' : 'Reconectando servidor'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>{STREAM_STATUS_LABELS[localStatus]}</span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>{connectedReceivers.length} {connectedReceivers.length === 1 ? 'celular' : 'celulares'}</span>
        </div>
      </div>

      {/* Dos columnas balanceadas */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Columna izquierda: Fuente y Controles en vivo */}
        <div className="lg:col-span-7 flex flex-col gap-6">
          <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-slate-100">
                01. Fuente de captura
              </h2>

              <form onSubmit={applyRoomCode} className="flex items-center gap-2">
                <label htmlFor="room-code-input" className="text-xs text-slate-400 whitespace-nowrap">
                  Sala
                </label>
                <input
                  id="room-code-input"
                  value={roomInput}
                  onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                  maxLength={24}
                  className="w-32 px-2.5 py-1.5 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 rounded-lg bg-[#1d2330] text-xs font-medium text-slate-200 hover:bg-[#262d3d] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cambiar
                </button>
              </form>
            </div>

            {/* Selector segmentado de fuente */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#0d1015] border border-[#1f2430]">
              {(
                [
                  { id: 'system', label: 'HDMI / Sistema' },
                  { id: 'device', label: 'Entrada / Loopback' },
                  { id: 'test_tone', label: 'Tono de prueba' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  disabled={isCapturing}
                  onClick={() => onSourceTypeChange(item.id)}
                  className={`min-h-[42px] px-3 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                    sourceType === item.id
                      ? 'bg-[#1c222d] text-slate-50 border border-[#2e3748]'
                      : 'text-slate-400 hover:text-slate-200 border border-transparent'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {/* Dispositivo de salida de Windows (referencia) */}
            <div className="space-y-2">
              <label htmlFor="windows-output" className="block text-xs font-medium text-slate-300">
                Salida de reproducción activa en Windows (registrada en Supabase)
              </label>
              <div className="flex items-center gap-2">
                <MonitorSpeaker className="w-4 h-4 text-slate-400 shrink-0" />
                <select
                  id="windows-output"
                  value={outputLabel}
                  onChange={(e) => onOutputLabelChange(e.target.value)}
                  className="flex-1 min-h-[42px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  {WINDOWS_OUTPUT_PRESETS.map((preset) => (
                    <option key={preset} value={preset}>
                      {preset}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Guía específica según fuente */}
            {sourceType === 'system' && (
              <div className="rounded-lg bg-[#0e1218] border border-[#202633] p-4 space-y-2 text-xs text-slate-300 leading-relaxed">
                <p className="font-medium text-slate-100">
                  Cómo capturar el sonido de AOC LCD-4 (NVIDIA High Definition Audio)
                </p>
                <ol className="list-decimal list-inside space-y-1 text-slate-400">
                  <li>Usá Chrome o Edge en tu PC con Windows.</li>
                  <li>Tocá <strong>Iniciar captura</strong> y elegí la pestaña <strong>Pantalla completa</strong>.</li>
                  <li>Activá la casilla <strong>Compartir también el audio del sistema</strong> antes de confirmar.</li>
                </ol>
              </div>
            )}

            {sourceType === 'device' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="audio-input-select" className="text-xs font-medium text-slate-300">
                    Dispositivo de entrada / Loopback virtual
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadAudioInputs()}
                    className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Actualizar lista
                  </button>
                </div>
                <select
                  id="audio-input-select"
                  value={selectedDeviceId}
                  onChange={(e) => onDeviceIdChange(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg bg-[#0d1015] border border-[#262c38] text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">Predeterminado del sistema (ej. VB-Cable o Mezcla estéreo)</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId || `dev_${i}`} value={d.deviceId}>
                      {d.label || `Entrada de audio ${i + 1}`}
                    </option>
                  ))}
                </select>
                <p className="text-xs text-slate-400">
                  Si tu driver NVIDIA HDMI no aparece como entrada, usá el modo <strong>HDMI / Sistema</strong> o instalá un cable virtual (VB-Cable) en Windows.
                </p>
              </div>
            )}

            {sourceType === 'test_tone' && (
              <p className="text-xs text-slate-400 leading-relaxed">
                Genera un acorde suave estéreo (261 Hz + 392 Hz) para probar de punta a punta el enlace PC → servidor → celular → Bluetooth sin depender todavía del HDMI.
              </p>
            )}

            {errorMessage && (
              <div className="rounded-lg bg-red-950/50 border border-red-800/70 p-3.5 text-xs text-red-200 leading-relaxed">
                {errorMessage}
              </div>
            )}

            {/* Botonera principal */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              {!isCapturing ? (
                <button
                  type="button"
                  onClick={onStartCapture}
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-sm hover:bg-emerald-400 active:scale-[0.99] transition-all whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  Iniciar captura
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onTogglePause}
                    className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-lg bg-[#1d2430] border border-[#30394a] text-slate-100 font-medium text-sm hover:bg-[#252d3c] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {localStatus === 'paused' ? (
                      <>
                        <Play className="w-4 h-4" />
                        Reanudar
                      </>
                    ) : (
                      <>
                        <Pause className="w-4 h-4" />
                        Pausar
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onStopCapture}
                    className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-200 font-medium text-sm hover:bg-red-500/25 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    Detener
                  </button>
                </>
              )}
            </div>
          </section>

          {/* Monitor de señal en vivo */}
          <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-5 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-slate-100">
                02. Monitor de señal y ajustes
              </h2>
              <div className="flex items-center gap-3 text-xs font-mono tabular-nums text-slate-400">
                <span>RMS {localStatus === 'streaming' && rmsDb > -90 ? `${rmsDb.toFixed(1)} dB` : '--'}</span>
                <span aria-hidden="true" className="text-slate-600">·</span>
                <span>{localStatus === 'streaming' ? `${bitrateKbps} kbps` : '0 kbps'}</span>
              </div>
            </div>

            <WaveformCanvas
              waveform={waveform}
              peakDb={peakDb}
              active={localStatus === 'streaming'}
              height={112}
            />

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2 border-t border-[#1e232e]">
              <div className="space-y-1.5">
                <label htmlFor="sample-rate" className="text-xs text-slate-400 block">
                  Frecuencia
                </label>
                <select
                  id="sample-rate"
                  disabled={isCapturing}
                  value={sampleRate}
                  onChange={(e) => onSampleRateChange(Number(e.target.value) as 24000 | 44100 | 48000)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100 disabled:opacity-50"
                >
                  <option value={48000}>48 kHz (HDMI)</option>
                  <option value={44100}>44.1 kHz</option>
                  <option value={24000}>24 kHz (ahorro red)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="channels" className="text-xs text-slate-400 block">
                  Canales
                </label>
                <select
                  id="channels"
                  disabled={isCapturing}
                  value={channels}
                  onChange={(e) => onChannelsChange(Number(e.target.value) as 1 | 2)}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100 disabled:opacity-50"
                >
                  <option value={2}>Estéreo (2 ch)</option>
                  <option value={1}>Mono (1 ch)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="buffer-ms" className="text-xs text-slate-400 block">
                  Buffer objetivo
                </label>
                <select
                  id="buffer-ms"
                  value={bufferMs}
                  onChange={(e) => onBufferMsChange(Number(e.target.value))}
                  className="w-full min-h-[40px] px-2.5 rounded-lg bg-[#0d1015] border border-[#262c38] text-xs font-mono text-slate-100"
                >
                  <option value={80}>80 ms (baja latencia)</option>
                  <option value={120}>120 ms (equilibrado)</option>
                  <option value={200}>200 ms (estable Wi-Fi)</option>
                  <option value={320}>320 ms (máx. estabilidad)</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <Volume2 className="w-3.5 h-3.5 text-slate-400" />
                  Ganancia de envío
                </span>
                <span className="font-mono tabular-nums text-slate-300">{Math.round(gain * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={2}
                step={0.05}
                value={gain}
                onChange={(e) => onGainChange(Number(e.target.value))}
                className="w-full studio-slider"
                aria-label="Ganancia de envío"
              />
            </div>
          </section>
        </div>

        {/* Columna derecha: QR móvil y dispositivos conectados */}
        <div className="lg:col-span-5 flex flex-col gap-6">
          <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-5">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-100">
                03. Abrir en el celular
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                Escaneá el QR con tu teléfono, vinculá tu auricular o parlante Bluetooth en los ajustes del celular y tocá <strong>Escuchar audio</strong>.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-5">
              <div className="p-3 rounded-xl bg-white shrink-0">
                <QRCodeSVG
                  value={receiverUrl}
                  size={136}
                  bgColor="#ffffff"
                  fgColor="#0b0d10"
                  level="M"
                />
              </div>
              <div className="space-y-3 w-full min-w-0">
                <div>
                  <span className="text-xs text-slate-400 block">Código de sala</span>
                  <span className="font-mono text-lg font-semibold text-emerald-400 tracking-wide">
                    {roomCode}
                  </span>
                </div>
                <p className="text-xs text-slate-400 font-mono break-all leading-relaxed bg-[#0d1015] border border-[#1f2430] rounded-lg px-2.5 py-2">
                  {receiverUrl}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg bg-[#1d2430] text-xs font-medium text-slate-100 hover:bg-[#252d3c] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copiado' : 'Copiar enlace'}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenReceiverTab}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-lg border border-[#2a3242] text-xs font-medium text-slate-300 hover:text-slate-100 hover:bg-[#1a1f29] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Headphones className="w-3.5 h-3.5" />
                    Probar receptor aquí
                  </button>
                </div>
              </div>
            </div>
          </section>

          <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-100">
                Dispositivos conectados
              </h2>
              <span className="font-mono tabular-nums text-xs text-slate-400">
                {roomSnapshot?.devices.length ?? 0} activos
              </span>
            </div>

            {!roomSnapshot || roomSnapshot.devices.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-400 space-y-1">
                <p className="text-slate-300 font-medium">Todavía no hay celulares conectados</p>
                <p>Cuando escanees el QR desde el teléfono va a aparecer acá con su estado y latencia.</p>
              </div>
            ) : (
              <div className="divide-y divide-[#1f2430]">
                {roomSnapshot.devices.map((dev) => (
                  <div key={dev.clientId} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-100 truncate">
                        {dev.deviceLabel}
                      </p>
                      <p className="text-xs text-slate-400 truncate">
                        {dev.role === 'sender' ? 'Emisor PC' : 'Receptor móvil'} · {dev.browserInfo}
                        {dev.wakeLockActive ? ' · Pantalla activa' : ''}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs font-mono tabular-nums text-emerald-400">
                        {dev.latencyMs !== null ? `${dev.latencyMs} ms` : 'En línea'}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {dev.role === 'receiver' ? 'Bluetooth SO' : 'HDMI / Sistema'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
