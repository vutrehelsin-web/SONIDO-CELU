import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { Database, FolderOpen, Headphones, LogOut, MonitorSpeaker, WifiOff } from 'lucide-react';
import {
  auth,
  createOrSaveRoom,
  listUserRooms,
  logStreamStateToFirestore,
  removeUserRoom,
  sanitizeRoomCode,
  signInWithGoogle,
  signOutUser,
  upsertDeviceToFirestore,
} from './lib/firebase';
import {
  detectBrowserSummary,
  detectFriendlyDeviceLabel,
  getPersistentClientId,
  MobileAudioPlayerEngine,
  PcAudioCaptureEngine,
} from './lib/audioEngine';
import { useOnlineStatus } from './lib/useOnlineStatus';
import { SenderView } from './components/SenderView';
import { ReceiverView } from './components/ReceiverView';
import { RoomsView } from './components/RoomsView';
import { SupabaseView } from './components/SupabaseView';
import type {
  AppView,
  LiveRoomSnapshot,
  PersistentAudioRoom,
  SourceType,
  StreamStatus,
} from './types';

function readInitialParams(): { view: AppView; roomCode: string } {
  const params = new URLSearchParams(window.location.search);
  const modeParam = params.get('mode');
  const roomParam = sanitizeRoomCode(params.get('room') || '');
  const storedRoom = (() => {
    try {
      return sanitizeRoomCode(localStorage.getItem('sonidohdmi_last_room') || '');
    } catch {
      return '';
    }
  })();

  const isNarrowMobile = typeof window !== 'undefined' && window.innerWidth < 768;
  const view: AppView =
    modeParam === 'receiver'
      ? 'receiver'
      : modeParam === 'supabase'
        ? 'supabase'
        : modeParam === 'rooms'
          ? 'rooms'
          : isNarrowMobile
            ? 'receiver'
            : 'sender';

  return {
    view,
    roomCode: roomParam.length >= 4 ? roomParam : storedRoom.length >= 4 ? storedRoom : 'SALA-HDMI',
  };
}

export default function App() {
  const initial = useRef(readInitialParams());
  const isOnline = useOnlineStatus();

  const [activeView, setActiveView] = useState<AppView>(initial.current.view);
  const [roomCode, setRoomCode] = useState<string>(initial.current.roomCode);

  // Firebase Auth & Rooms
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [savedRooms, setSavedRooms] = useState<PersistentAudioRoom[]>([]);
  const [roomsLoading, setRoomsLoading] = useState(false);
  const [globalNotice, setGlobalNotice] = useState<string | null>(null);

  // Live room & WebSocket state
  const [wsConnected, setWsConnected] = useState(false);
  const [roomSnapshot, setRoomSnapshot] = useState<LiveRoomSnapshot | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  // Sender state
  const [sourceType, setSourceType] = useState<SourceType>('system');
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [outputLabel, setOutputLabel] = useState('AOC LCD-4 (NVIDIA High Definition Audio)');
  const [sampleRate, setSampleRate] = useState<24000 | 44100 | 48000>(48000);
  const [channels, setChannels] = useState<1 | 2>(2);
  const [bufferMs, setBufferMs] = useState(120);
  const [gain, setGain] = useState(1);
  const [localStatus, setLocalStatus] = useState<StreamStatus>('idle');
  const [senderWaveform, setSenderWaveform] = useState<Float32Array | null>(null);
  const [senderPeakDb, setSenderPeakDb] = useState(-96);
  const [senderRmsDb, setSenderRmsDb] = useState(-96);
  const [bitrateKbps, setBitrateKbps] = useState(0);
  const [senderError, setSenderError] = useState<string | null>(null);

  // Receiver state
  const [isListening, setIsListening] = useState(false);
  const [rxVolume, setRxVolume] = useState(1);
  const [rxBufferMs, setRxBufferMs] = useState(140);
  const [rxWaveform, setRxWaveform] = useState<Float32Array | null>(null);
  const [rxPeakDb, setRxPeakDb] = useState(-96);
  const [rxError, setRxError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [outputSinkId, setOutputSinkId] = useState('');
  const [outputSinkLabel, setOutputSinkLabel] = useState('Salida Bluetooth / Sistema');

  // Refs for real-time audio & socket engines
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingIntervalRef = useRef<number | null>(null);
  const senderEngineRef = useRef<PcAudioCaptureEngine>(new PcAudioCaptureEngine());
  const receiverEngineRef = useRef<MobileAudioPlayerEngine>(new MobileAudioPlayerEngine());
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);
  const lastMeterSendRef = useRef(0);
  const activeRole = activeView === 'receiver' ? 'receiver' : 'sender';

  // Persist last room code locally
  useEffect(() => {
    try {
      localStorage.setItem('sonidohdmi_last_room', roomCode);
    } catch {
      // Ignorar si localStorage está bloqueado
    }
  }, [roomCode]);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Load saved Firestore rooms when signed in
  const refreshRooms = useCallback(async (uid: string) => {
    setRoomsLoading(true);
    try {
      const list = await listUserRooms(uid);
      setSavedRooms(list);
    } catch {
      setSavedRooms([]);
    } finally {
      setRoomsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      setSavedRooms([]);
      return;
    }
    void refreshRooms(user.uid);
  }, [authReady, user, refreshRooms]);

  const sendWsJson = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }, []);

  // Persistent WebSocket with automatic exponential reconnect
  useEffect(() => {
    let disposed = false;
    let attempt = 0;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const clientId = getPersistentClientId(activeRole);
      const url = `${proto}//${window.location.host}/ws/audio?room=${encodeURIComponent(roomCode)}&role=${activeRole}&clientId=${encodeURIComponent(clientId)}`;

      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) return;
        attempt = 0;
        setWsConnected(true);

        const deviceLabel = detectFriendlyDeviceLabel(activeRole);
        const browserInfo = detectBrowserSummary();
        sendWsJson({
          type: 'device:meta',
          deviceLabel,
          browserInfo,
          outputSinkLabel: activeRole === 'sender' ? outputLabel : outputSinkLabel,
          bluetoothReady: activeRole === 'receiver',
          wakeLockActive,
        });

        // Mirror device connection to Firestore when signed in & room exists
        if (user?.emailVerified) {
          const matchedRoom = savedRooms.find((r) => r.code === roomCode);
          if (matchedRoom) {
            void upsertDeviceToFirestore(user, matchedRoom.id, {
              roomCode,
              clientId,
              role: activeRole,
              deviceLabel,
              browserInfo,
              bluetoothReady: activeRole === 'receiver',
              wakeLockActive,
              connectionState: 'connected',
            }).catch(() => undefined);
          }
        }

        if (pingIntervalRef.current) window.clearInterval(pingIntervalRef.current);
        pingIntervalRef.current = window.setInterval(() => {
          sendWsJson({ type: 'ping', ts: Date.now() });
        }, 4000);
        sendWsJson({ type: 'ping', ts: Date.now() });
      };

      ws.onmessage = (event) => {
        if (event.data instanceof ArrayBuffer) {
          if (activeRole === 'receiver' && receiverEngineRef.current.isPlaying()) {
            const sample = receiverEngineRef.current.enqueuePacket(event.data);
            if (sample) {
              setRxPeakDb(sample.peakDb);
              setRxWaveform(new Float32Array(sample.waveform));
            }
          }
          return;
        }

        try {
          const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          if (msg.type === 'pong' && typeof msg.ts === 'number') {
            const rtt = Math.max(1, Date.now() - msg.ts);
            setLatencyMs(rtt);
            sendWsJson({
              type: 'device:meta',
              deviceLabel: detectFriendlyDeviceLabel(activeRole),
              browserInfo: detectBrowserSummary(),
              outputSinkLabel: activeRole === 'sender' ? outputLabel : outputSinkLabel,
              bluetoothReady: activeRole === 'receiver',
              wakeLockActive,
              latencyMs: rtt,
            });
          } else if (msg.type === 'room:snapshot' && msg.room) {
            setRoomSnapshot(msg.room as LiveRoomSnapshot);
          }
        } catch {
          // Ignorar mensaje malformado
        }
      };

      ws.onclose = () => {
        if (pingIntervalRef.current) {
          window.clearInterval(pingIntervalRef.current);
          pingIntervalRef.current = null;
        }
        if (disposed) return;
        setWsConnected(false);
        attempt = Math.min(attempt + 1, 6);
        const delayMs = Math.min(10000, 600 * Math.pow(1.6, attempt));
        reconnectTimerRef.current = window.setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      disposed = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pingIntervalRef.current) window.clearInterval(pingIntervalRef.current);
      if (wsRef.current) {
        wsRef.current.close(1000, 'Cambio de vista o sala');
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, activeRole]);

  // Cleanup audio engines on unmount
  useEffect(() => {
    const sender = senderEngineRef.current;
    const receiver = receiverEngineRef.current;
    return () => {
      sender.stop();
      receiver.stop();
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => undefined);
      }
    };
  }, []);

  // Sync gain & volume changes live
  useEffect(() => {
    senderEngineRef.current.setGain(gain);
  }, [gain]);

  useEffect(() => {
    receiverEngineRef.current.setVolume(rxVolume);
  }, [rxVolume]);

  useEffect(() => {
    receiverEngineRef.current.setBufferMs(rxBufferMs);
  }, [rxBufferMs]);

  // Broadcast Windows output label update
  useEffect(() => {
    if (wsConnected && activeRole === 'sender') {
      sendWsJson({
        type: 'device:meta',
        deviceLabel: detectFriendlyDeviceLabel('sender'),
        browserInfo: detectBrowserSummary(),
        outputSinkLabel: outputLabel,
        bluetoothReady: false,
        wakeLockActive,
        latencyMs,
      });
    }
  }, [outputLabel, wsConnected, activeRole, sendWsJson, wakeLockActive, latencyMs]);

  const recordStateInFirestoreIfSaved = useCallback(
    (status: StreamStatus, sourceLabel: string, errorMessage?: string) => {
      if (!user?.emailVerified) return;
      const matched = savedRooms.find((r) => r.code === roomCode);
      if (!matched) return;
      void logStreamStateToFirestore(user, matched.id, {
        roomCode,
        status,
        sourceLabel,
        sampleRate,
        channels,
        bufferMs,
        peakDb: senderPeakDb,
        activeReceivers: roomSnapshot?.activeReceivers ?? 0,
        errorMessage,
      }).catch(() => undefined);
    },
    [user, savedRooms, roomCode, sampleRate, channels, bufferMs, senderPeakDb, roomSnapshot?.activeReceivers],
  );

  // ---- Sender Handlers ----
  const handleStartCapture = async () => {
    setSenderError(null);
    setLocalStatus('capturing');
    sendWsJson({
      type: 'stream:state',
      status: 'capturing',
      sourceLabel: outputLabel,
      sampleRate,
      channels,
      bufferMs,
    });

    try {
      const { sourceLabel } = await senderEngineRef.current.start({
        sourceType,
        deviceId: selectedDeviceId || undefined,
        sampleRate,
        channels,
        gain,
        onFrame: (packet) => {
          const ws = wsRef.current;
          if (ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 256 * 1024) {
            ws.send(packet);
          }
        },
        onMeter: (sample) => {
          setSenderPeakDb(sample.peakDb);
          setSenderRmsDb(sample.rmsDb);
          setBitrateKbps(sample.bitrateKbps);
          setSenderWaveform(sample.waveform);

          const now = Date.now();
          if (now - lastMeterSendRef.current > 1500) {
            lastMeterSendRef.current = now;
            sendWsJson({
              type: 'stream:state',
              status: 'streaming',
              sourceLabel: outputLabel,
              sampleRate,
              channels,
              bufferMs,
              bitrateKbps: sample.bitrateKbps,
              peakDb: Math.round(sample.peakDb * 10) / 10,
            });
          }
        },
        onEnded: (reason) => {
          setLocalStatus('stopped');
          setSenderError(reason);
          setSenderPeakDb(-96);
          setBitrateKbps(0);
          sendWsJson({
            type: 'stream:state',
            status: 'stopped',
            sourceLabel: outputLabel,
            errorMessage: reason,
          });
          recordStateInFirestoreIfSaved('stopped', outputLabel, reason);
        },
      });

      const resolvedLabel = sourceType === 'system' ? outputLabel : sourceLabel;
      setLocalStatus('streaming');
      sendWsJson({
        type: 'room:config',
        sourceType,
        sampleRate,
        channels,
        bufferMs,
        gain,
      });
      sendWsJson({
        type: 'stream:state',
        status: 'streaming',
        sourceLabel: resolvedLabel,
        sampleRate,
        channels,
        bufferMs,
      });
      recordStateInFirestoreIfSaved('streaming', resolvedLabel);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'No se pudo iniciar la captura de audio.';
      setLocalStatus('error');
      setSenderError(message);
      sendWsJson({
        type: 'stream:state',
        status: 'error',
        sourceLabel: outputLabel,
        errorMessage: message.slice(0, 240),
      });
      recordStateInFirestoreIfSaved('error', outputLabel, message);
    }
  };

  const handleTogglePause = () => {
    const nextPaused = localStatus !== 'paused';
    senderEngineRef.current.setPaused(nextPaused);
    const nextStatus: StreamStatus = nextPaused ? 'paused' : 'streaming';
    setLocalStatus(nextStatus);
    sendWsJson({
      type: 'stream:state',
      status: nextStatus,
      sourceLabel: outputLabel,
    });
    recordStateInFirestoreIfSaved(nextStatus, outputLabel);
  };

  const handleStopCapture = () => {
    senderEngineRef.current.stop();
    setLocalStatus('stopped');
    setSenderPeakDb(-96);
    setSenderRmsDb(-96);
    setBitrateKbps(0);
    setSenderWaveform(null);
    sendWsJson({
      type: 'stream:state',
      status: 'stopped',
      sourceLabel: outputLabel,
      bitrateKbps: 0,
      peakDb: -96,
    });
    recordStateInFirestoreIfSaved('stopped', outputLabel);
  };

  // ---- Receiver Handlers ----
  const requestWakeLock = async () => {
    const nav = navigator as unknown as {
      wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> };
    };
    if (!nav.wakeLock) return false;
    try {
      const sentinel = await nav.wakeLock.request('screen');
      wakeLockRef.current = sentinel;
      setWakeLockActive(true);
      sentinel.addEventListener('release', () => {
        setWakeLockActive(false);
        wakeLockRef.current = null;
      });
      return true;
    } catch {
      return false;
    }
  };

  const handleToggleWakeLock = async () => {
    if (wakeLockRef.current) {
      await wakeLockRef.current.release().catch(() => undefined);
      wakeLockRef.current = null;
      setWakeLockActive(false);
    } else {
      await requestWakeLock();
    }
  };

  const updateMediaSession = useCallback((playing: boolean) => {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: `SonidoHDMI · Sala ${roomCode}`,
      artist: roomSnapshot?.sourceLabel || 'Audio PC HDMI',
      album: 'Receptor móvil Bluetooth',
    });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        void handleStartListening();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        handleStopListening();
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        handleStopListening();
      });
    } catch {
      // Algunos navegadores móviles no soportan todos los handlers
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomCode, roomSnapshot?.sourceLabel]);

  const handleStartListening = async () => {
    setRxError(null);
    try {
      await receiverEngineRef.current.start({
        volume: rxVolume,
        bufferMs: rxBufferMs,
        sinkId: outputSinkId || undefined,
      });
      setIsListening(true);
      updateMediaSession(true);
      if (!wakeLockActive) {
        void requestWakeLock();
      }
      sendWsJson({
        type: 'device:meta',
        deviceLabel: detectFriendlyDeviceLabel('receiver'),
        browserInfo: detectBrowserSummary(),
        outputSinkLabel,
        bluetoothReady: true,
        wakeLockActive: true,
        latencyMs,
      });
    } catch (err) {
      setRxError(
        err instanceof Error ? err.message : 'No se pudo activar el audio del navegador móvil.',
      );
    }
  };

  const handleStopListening = () => {
    receiverEngineRef.current.stop();
    setIsListening(false);
    setRxPeakDb(-96);
    setRxWaveform(null);
    updateMediaSession(false);
  };

  const handleOutputSinkChange = async (sinkId: string, label: string) => {
    setOutputSinkId(sinkId);
    setOutputSinkLabel(label);
    if (receiverEngineRef.current.isPlaying()) {
      await receiverEngineRef.current.setSinkId(sinkId);
    }
    sendWsJson({
      type: 'device:meta',
      deviceLabel: detectFriendlyDeviceLabel('receiver'),
      browserInfo: detectBrowserSummary(),
      outputSinkLabel: label,
      bluetoothReady: true,
      wakeLockActive,
      latencyMs,
    });
  };

  // ---- Auth & Room CRUD ----
  const handleSignIn = async () => {
    setGlobalNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setGlobalNotice(
        err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.',
      );
    }
  };

  const handleCreateRoom = async (input: {
    name: string;
    code: string;
    sourceType: SourceType;
    sampleRate: 24000 | 44100 | 48000;
    channels: 1 | 2;
    bufferMs: number;
    gain: number;
    keepAliveEnabled: boolean;
    supabaseSync: boolean;
  }) => {
    if (!user) return;
    const saved = await createOrSaveRoom(user, { ...input, isActive: false });
    await refreshRooms(user.uid);
    setRoomCode(saved.code);
    setSourceType(saved.sourceType);
    setSampleRate(saved.sampleRate);
    setChannels(saved.channels);
    setBufferMs(saved.bufferMs);
    setGain(saved.gain);

    // Sync to server / Supabase
    await fetch('/api/supabase/sync-room', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: saved.code,
        name: saved.name,
        ownerUid: user.uid,
        sourceType: saved.sourceType,
        sampleRate: saved.sampleRate,
        channels: saved.channels,
        bufferMs: saved.bufferMs,
        gain: saved.gain,
        isActive: false,
        keepAliveEnabled: saved.keepAliveEnabled,
      }),
    }).catch(() => undefined);
  };

  const handleDeleteRoom = async (roomId: string) => {
    if (!user) return;
    await removeUserRoom(roomId);
    await refreshRooms(user.uid);
  };

  const handleSyncRoomToSupabase = async (room: PersistentAudioRoom) => {
    setGlobalNotice(null);
    try {
      const res = await fetch('/api/supabase/sync-room', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: room.code,
          name: room.name,
          ownerUid: user?.uid ?? null,
          sourceType: room.sourceType,
          sampleRate: room.sampleRate,
          channels: room.channels,
          bufferMs: room.bufferMs,
          gain: room.gain,
          isActive: room.isActive,
          keepAliveEnabled: room.keepAliveEnabled,
        }),
      });
      const data = (await res.json()) as { synced?: boolean };
      setGlobalNotice(
        data.synced
          ? `Sala ${room.code} sincronizada en Supabase.`
          : `Sala ${room.code} actualizada en memoria (falta configurar secretos de Supabase).`,
      );
    } catch {
      setGlobalNotice('No se pudo sincronizar la sala con el servidor.');
    }
  };

  const navItems: Array<{ id: AppView; label: string; icon: typeof MonitorSpeaker }> = [
    { id: 'sender', label: 'Emisor PC', icon: MonitorSpeaker },
    { id: 'receiver', label: 'Receptor Móvil', icon: Headphones },
    { id: 'rooms', label: 'Salas', icon: FolderOpen },
    { id: 'supabase', label: 'Supabase', icon: Database },
  ];

  return (
    <div className="min-h-screen bg-[#0b0d10] text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zonas exactas separadas por gap-8 */}
      <header className="sticky top-0 z-30 h-14 bg-[#0b0d10]/95 backdrop-blur-md border-b border-[#1c212b]">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zona 1: Wordmark único */}
          <button
            type="button"
            onClick={() => setActiveView('sender')}
            className="text-base font-bold tracking-tight text-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            SonidoHDMI
          </button>

          {/* Zona 2: Enlaces de navegación de una sola línea */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium" aria-label="Navegación principal">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors border-b cursor-pointer ${
                  activeView === item.id
                    ? 'text-slate-50 border-emerald-400'
                    : 'text-slate-400 border-transparent hover:text-slate-100'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Zona 3: Acción principal única */}
          <div className="flex items-center shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="inline-flex items-center gap-2 min-h-[38px] px-3.5 rounded-lg bg-[#161a22] border border-[#262d3a] text-xs font-medium text-slate-200 hover:bg-[#1e2430] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span className="max-w-[110px] truncate">{user.displayName || user.email}</span>
                <LogOut className="w-3.5 h-3.5 text-slate-400" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="min-h-[38px] px-4 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Iniciar sesión
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Contenido principal */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 pb-20 md:pb-12 space-y-6">
        {!isOnline && (
          <div className="rounded-lg bg-amber-950/60 border border-amber-700/60 px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            Sin conexión a internet. La aplicación intentará reconectar automáticamente apenas vuelva la red.
          </div>
        )}

        {globalNotice && (
          <div className="rounded-lg bg-[#131922] border border-[#273244] px-4 py-2.5 text-xs text-slate-200 flex items-center justify-between gap-4">
            <span>{globalNotice}</span>
            <button
              type="button"
              onClick={() => setGlobalNotice(null)}
              className="text-slate-400 hover:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}

        {activeView === 'sender' && (
          <SenderView
            roomCode={roomCode}
            onChangeRoomCode={setRoomCode}
            roomSnapshot={roomSnapshot}
            wsConnected={wsConnected}
            localStatus={localStatus}
            sourceType={sourceType}
            onSourceTypeChange={setSourceType}
            selectedDeviceId={selectedDeviceId}
            onDeviceIdChange={setSelectedDeviceId}
            outputLabel={outputLabel}
            onOutputLabelChange={setOutputLabel}
            sampleRate={sampleRate}
            onSampleRateChange={setSampleRate}
            channels={channels}
            onChannelsChange={setChannels}
            bufferMs={bufferMs}
            onBufferMsChange={setBufferMs}
            gain={gain}
            onGainChange={setGain}
            waveform={senderWaveform}
            peakDb={senderPeakDb}
            rmsDb={senderRmsDb}
            bitrateKbps={bitrateKbps}
            errorMessage={senderError}
            onStartCapture={() => void handleStartCapture()}
            onTogglePause={handleTogglePause}
            onStopCapture={handleStopCapture}
            onOpenReceiverTab={() => setActiveView('receiver')}
          />
        )}

        {activeView === 'receiver' && (
          <ReceiverView
            roomCode={roomCode}
            onChangeRoomCode={setRoomCode}
            roomSnapshot={roomSnapshot}
            wsConnected={wsConnected}
            latencyMs={latencyMs}
            isListening={isListening}
            volume={rxVolume}
            onVolumeChange={setRxVolume}
            bufferMs={rxBufferMs}
            onBufferMsChange={setRxBufferMs}
            wakeLockActive={wakeLockActive}
            onToggleWakeLock={() => void handleToggleWakeLock()}
            outputSinkId={outputSinkId}
            onOutputSinkChange={(id, label) => void handleOutputSinkChange(id, label)}
            waveform={rxWaveform}
            peakDb={rxPeakDb}
            errorMessage={rxError}
            onStartListening={() => void handleStartListening()}
            onStopListening={handleStopListening}
          />
        )}

        {activeView === 'rooms' && (
          <RoomsView
            user={user}
            rooms={savedRooms}
            activeRoomCode={roomCode}
            loading={roomsLoading}
            onSignIn={() => void handleSignIn()}
            onSelectRoom={(room) => {
              setRoomCode(room.code);
              setSourceType(room.sourceType);
              setSampleRate(room.sampleRate);
              setChannels(room.channels);
              setBufferMs(room.bufferMs);
              setGain(room.gain);
              setActiveView('sender');
            }}
            onCreateRoom={handleCreateRoom}
            onDeleteRoom={handleDeleteRoom}
            onSyncRoomToSupabase={handleSyncRoomToSupabase}
          />
        )}

        {activeView === 'supabase' && <SupabaseView activeRoomCode={roomCode} />}
      </main>

      {/* Barra inferior móvil compacta (56px, dentro del 15% con header de 56px) */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-[#0b0d10]/95 backdrop-blur-md border-t border-[#1c212b] grid grid-cols-4"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeView === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveView(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium cursor-pointer ${
                active ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
