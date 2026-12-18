import type { SourceType } from '../types';

/**
 * Formato de paquete binario de audio (little-endian):
 * Bytes 0..3 : Magic "SHDA" (0x41444853)
 * Bytes 4..7 : sampleRate (uint32)
 * Byte  8    : channels (uint8: 1 o 2)
 * Byte  9    : bitDepth (uint8: 16)
 * Bytes 10..11: frameCount (uint16, muestras por canal)
 * Bytes 12.. : PCM Int16 intercalado
 */
const MAGIC_HEADER = 0x41444853;
const HEADER_BYTES = 12;

export function encodePcmFrame(
  channelData: Float32Array[],
  sampleRate: number,
  channels: 1 | 2,
): ArrayBuffer {
  const frameCount = channelData[0].length;
  const buffer = new ArrayBuffer(HEADER_BYTES + frameCount * channels * 2);
  const view = new DataView(buffer);

  view.setUint32(0, MAGIC_HEADER, true);
  view.setUint32(4, sampleRate, true);
  view.setUint8(8, channels);
  view.setUint8(9, 16);
  view.setUint16(10, frameCount, true);

  let offset = HEADER_BYTES;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const sample = channelData[Math.min(ch, channelData.length - 1)][i];
      const clamped = Math.max(-1, Math.min(1, sample));
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
      offset += 2;
    }
  }
  return buffer;
}

export interface DecodedPcmFrame {
  sampleRate: number;
  channels: 1 | 2;
  frameCount: number;
  channelData: Float32Array[];
  peakDb: number;
}

export function decodePcmFrame(buffer: ArrayBuffer): DecodedPcmFrame | null {
  if (buffer.byteLength <= HEADER_BYTES) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== MAGIC_HEADER) return null;

  const sampleRate = view.getUint32(4, true);
  const channels = view.getUint8(8) === 1 ? 1 : 2;
  const frameCount = view.getUint16(10, true);
  const expectedBytes = HEADER_BYTES + frameCount * channels * 2;
  if (buffer.byteLength < expectedBytes || frameCount === 0) return null;

  const channelData: Float32Array[] =
    channels === 1
      ? [new Float32Array(frameCount)]
      : [new Float32Array(frameCount), new Float32Array(frameCount)];

  let offset = HEADER_BYTES;
  let peak = 0;
  for (let i = 0; i < frameCount; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const s = view.getInt16(offset, true) / 32768;
      channelData[ch][i] = s;
      const abs = Math.abs(s);
      if (abs > peak) peak = abs;
      offset += 2;
    }
  }

  const peakDb = peak > 0.00001 ? 20 * Math.log10(peak) : -96;
  return { sampleRate, channels, frameCount, channelData, peakDb };
}

export interface AudioMeterSample {
  peakDb: number;
  rmsDb: number;
  waveform: Float32Array;
  bitrateKbps: number;
}

export class PcAudioCaptureEngine {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: AudioNode | null = null;
  private gainNode: GainNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private oscNodes: OscillatorNode[] = [];
  private silentSink: GainNode | null = null;
  private active = false;
  private paused = false;
  private channels: 1 | 2 = 2;
  private sampleRate: 24000 | 44100 | 48000 = 48000;
  private bytesSentWindow = 0;
  private lastBitrateTs = performance.now();
  private currentBitrateKbps = 0;

  async start(options: {
    sourceType: SourceType;
    deviceId?: string;
    sampleRate: 24000 | 44100 | 48000;
    channels: 1 | 2;
    gain: number;
    onFrame: (packet: ArrayBuffer) => void;
    onMeter: (sample: AudioMeterSample) => void;
    onEnded?: (reason: string) => void;
  }): Promise<{ sourceLabel: string }> {
    this.stop();

    this.sampleRate = options.sampleRate;
    this.channels = options.channels;
    this.paused = false;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ sampleRate: options.sampleRate, latencyHint: 'interactive' });
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    let sourceLabel = 'Audio HDMI / Sistema';

    if (options.sourceType === 'system') {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error('Tu navegador no soporta captura de audio del sistema. Usá Chrome o Edge en la PC.');
      }

      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 1, max: 5 },
          width: { ideal: 320 },
          height: { ideal: 180 },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: options.channels,
          sampleRate: options.sampleRate,
        },
      });

      const audioTracks = displayStream.getAudioTracks();
      if (audioTracks.length === 0) {
        displayStream.getTracks().forEach((t) => t.stop());
        throw new Error(
          'No se compartió ninguna pista de audio. En el diálogo de Chrome/Edge, activá la casilla "Compartir también el audio del sistema" (salida AOC LCD-4 / HDMI).',
        );
      }

      // Detener video para no consumir ancho de banda si el navegador permite mantener vivo el audio
      // Nota: algunos builds de Chrome matan el audio si se detiene el video, así que lo mantenemos muteado/deshabilitado.
      displayStream.getVideoTracks().forEach((t) => {
        t.enabled = false;
      });

      this.stream = displayStream;
      sourceLabel = audioTracks[0].label || 'Audio del sistema / HDMI (AOC LCD-4)';
      this.sourceNode = this.ctx.createMediaStreamSource(new MediaStream(audioTracks));

      audioTracks[0].addEventListener('ended', () => {
        if (this.active) {
          this.stop();
          options.onEnded?.('Se detuvo el uso compartido del audio HDMI en el navegador.');
        }
      });
    } else if (options.sourceType === 'device') {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Tu navegador no permite capturar dispositivos de entrada.');
      }
      const constraints: MediaStreamConstraints = {
        audio: {
          deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: options.channels,
          sampleRate: options.sampleRate,
        },
      };
      const micStream = await navigator.mediaDevices.getUserMedia(constraints);
      const track = micStream.getAudioTracks()[0];
      this.stream = micStream;
      sourceLabel = track?.label || 'Entrada Loopback / Dispositivo de audio';
      this.sourceNode = this.ctx.createMediaStreamSource(micStream);
      track?.addEventListener('ended', () => {
        if (this.active) {
          this.stop();
          options.onEnded?.('Se desconectó el dispositivo de captura de audio.');
        }
      });
    } else {
      // Generador de tono de prueba estéreo suave para validar punta a punta PC -> Celular BT
      const masterOscGain = this.ctx.createGain();
      masterOscGain.gain.value = 0.22;

      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sine';
      osc1.frequency.value = 261.63; // C4

      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.value = 392.0; // G4

      const lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.frequency.value = 0.35;
      lfoGain.gain.value = 0.1;
      lfo.connect(lfoGain);
      lfoGain.connect(masterOscGain.gain);

      osc1.connect(masterOscGain);
      osc2.connect(masterOscGain);
      osc1.start();
      osc2.start();
      lfo.start();

      this.oscNodes = [osc1, osc2, lfo];
      this.sourceNode = masterOscGain;
      sourceLabel = 'Tono de prueba estéreo (261/392 Hz)';
    }

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = options.gain;

    const bufferSize = this.sampleRate >= 44100 ? 2048 : 1024;
    this.processor = this.ctx.createScriptProcessor(bufferSize, this.channels, this.channels);

    this.silentSink = this.ctx.createGain();
    this.silentSink.gain.value = 0;

    this.processor.onaudioprocess = (event) => {
      if (!this.active || this.paused) return;

      const input = event.inputBuffer;
      const ch0 = input.getChannelData(0);
      const ch1 = input.numberOfChannels > 1 ? input.getChannelData(1) : ch0;
      const channelData = this.channels === 1 ? [ch0] : [ch0, ch1];

      // Métricas locales en vivo
      let peak = 0;
      let sumSq = 0;
      const step = Math.max(1, Math.floor(ch0.length / 64));
      const waveform = new Float32Array(64);
      for (let i = 0; i < ch0.length; i++) {
        const s = ch0[i];
        const abs = Math.abs(s);
        if (abs > peak) peak = abs;
        sumSq += s * s;
      }
      for (let i = 0; i < 64; i++) {
        waveform[i] = ch0[Math.min(ch0.length - 1, i * step)];
      }
      const peakDb = peak > 0.00001 ? 20 * Math.log10(peak) : -96;
      const rms = Math.sqrt(sumSq / ch0.length);
      const rmsDb = rms > 0.00001 ? 20 * Math.log10(rms) : -96;

      const packet = encodePcmFrame(channelData, this.ctx?.sampleRate || this.sampleRate, this.channels);
      this.bytesSentWindow += packet.byteLength;
      const now = performance.now();
      const elapsed = now - this.lastBitrateTs;
      if (elapsed >= 1000) {
        this.currentBitrateKbps = Math.round(((this.bytesSentWindow * 8) / elapsed));
        this.bytesSentWindow = 0;
        this.lastBitrateTs = now;
      }

      options.onFrame(packet);
      options.onMeter({
        peakDb,
        rmsDb,
        waveform,
        bitrateKbps: this.currentBitrateKbps,
      });
    };

    this.sourceNode.connect(this.gainNode);
    this.gainNode.connect(this.processor);
    this.processor.connect(this.silentSink);
    this.silentSink.connect(this.ctx.destination);

    this.active = true;
    this.lastBitrateTs = performance.now();
    this.bytesSentWindow = 0;

    return { sourceLabel };
  }

  setGain(gain: number) {
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(2, gain)), this.ctx.currentTime, 0.03);
    }
  }

  setPaused(paused: boolean) {
    this.paused = paused;
  }

  isRunning() {
    return this.active;
  }

  stop() {
    this.active = false;
    this.paused = false;

    this.oscNodes.forEach((o) => {
      try {
        o.stop();
        o.disconnect();
      } catch {
        // Ignorar
      }
    });
    this.oscNodes = [];

    if (this.processor) {
      this.processor.onaudioprocess = null;
      try {
        this.processor.disconnect();
      } catch {
        // Ignorar
      }
      this.processor = null;
    }

    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignorar
      }
      this.gainNode = null;
    }

    if (this.sourceNode) {
      try {
        this.sourceNode.disconnect();
      } catch {
        // Ignorar
      }
      this.sourceNode = null;
    }

    if (this.silentSink) {
      try {
        this.silentSink.disconnect();
      } catch {
        // Ignorar
      }
      this.silentSink = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }

    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}

export class MobileAudioPlayerEngine {
  private ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;
  private nextStartTime = 0;
  private bufferSec = 0.12;
  private playing = false;
  private outputSinkId = '';
  private waveform = new Float32Array(64);
  private keepAliveOsc: OscillatorNode | null = null;
  private keepAliveGain: GainNode | null = null;

  async start(options: { volume: number; bufferMs: number; sinkId?: string }) {
    this.stop();
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    this.bufferSec = Math.max(0.04, Math.min(1.0, options.bufferMs / 1000));

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = options.volume;
    this.gainNode.connect(this.ctx.destination);

    // Keep-alive ultra-silencioso para evitar que el SO móvil suspenda la sesión Bluetooth A2DP
    this.keepAliveOsc = this.ctx.createOscillator();
    this.keepAliveGain = this.ctx.createGain();
    this.keepAliveGain.gain.value = 0.00001;
    this.keepAliveOsc.connect(this.keepAliveGain);
    this.keepAliveGain.connect(this.ctx.destination);
    this.keepAliveOsc.start();

    if (options.sinkId) {
      await this.setSinkId(options.sinkId);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    this.nextStartTime = this.ctx.currentTime + this.bufferSec;
    this.playing = true;
  }

  async setSinkId(sinkId: string): Promise<boolean> {
    this.outputSinkId = sinkId;
    const ctxAny = this.ctx as unknown as { setSinkId?: (id: string) => Promise<void> } | null;
    if (ctxAny && typeof ctxAny.setSinkId === 'function') {
      try {
        await ctxAny.setSinkId(sinkId);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  getSinkId() {
    return this.outputSinkId;
  }

  setVolume(volume: number) {
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(Math.max(0, Math.min(1.5, volume)), this.ctx.currentTime, 0.03);
    }
  }

  setBufferMs(bufferMs: number) {
    this.bufferSec = Math.max(0.04, Math.min(1.0, bufferMs / 1000));
  }

  isPlaying() {
    return this.playing;
  }

  enqueuePacket(packet: ArrayBuffer): { peakDb: number; waveform: Float32Array } | null {
    if (!this.playing || !this.ctx || !this.gainNode) return null;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }

    const decoded = decodePcmFrame(packet);
    if (!decoded) return null;

    const audioBuffer = this.ctx.createBuffer(
      decoded.channels,
      decoded.frameCount,
      decoded.sampleRate,
    );
    for (let ch = 0; ch < decoded.channels; ch++) {
      audioBuffer.copyToChannel(decoded.channelData[ch] as Float32Array<ArrayBuffer>, ch);
    }

    const source = this.ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.gainNode);

    const now = this.ctx.currentTime;
    // Evitar atraso acumulado (resync si el reloj se alejó demasiado)
    if (this.nextStartTime < now || this.nextStartTime > now + this.bufferSec + 0.45) {
      this.nextStartTime = now + this.bufferSec;
    }

    source.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;

    const ch0 = decoded.channelData[0];
    const step = Math.max(1, Math.floor(ch0.length / 64));
    for (let i = 0; i < 64; i++) {
      this.waveform[i] = ch0[Math.min(ch0.length - 1, i * step)];
    }

    return {
      peakDb: decoded.peakDb,
      waveform: this.waveform,
    };
  }

  stop() {
    this.playing = false;
    if (this.keepAliveOsc) {
      try {
        this.keepAliveOsc.stop();
        this.keepAliveOsc.disconnect();
      } catch {
        // Ignorar
      }
      this.keepAliveOsc = null;
    }
    if (this.keepAliveGain) {
      try {
        this.keepAliveGain.disconnect();
      } catch {
        // Ignorar
      }
      this.keepAliveGain = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {
        // Ignorar
      }
      this.gainNode = null;
    }
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
    this.nextStartTime = 0;
  }
}

export function getPersistentClientId(role: 'sender' | 'receiver'): string {
  const key = `sonidohdmi_client_${role}`;
  try {
    const existing = localStorage.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{4,128}$/.test(existing)) {
      return existing;
    }
    const generated = `${role}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
    localStorage.setItem(key, generated);
    return generated;
  } catch {
    return `${role}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function detectFriendlyDeviceLabel(role: 'sender' | 'receiver'): string {
  const ua = navigator.userAgent;
  if (role === 'sender') {
    if (/Windows/i.test(ua)) return 'PC Windows (HDMI)';
    if (/Macintosh|Mac OS/i.test(ua)) return 'Mac Emisora';
    if (/Linux/i.test(ua)) return 'PC Linux Emisora';
    return 'PC Emisora';
  }
  if (/iPhone/i.test(ua)) return 'iPhone (Receptor BT)';
  if (/iPad/i.test(ua)) return 'iPad (Receptor BT)';
  if (/Android/i.test(ua)) return 'Celular Android (Receptor BT)';
  return 'Navegador Receptor';
}

export function detectBrowserSummary(): string {
  const ua = navigator.userAgent;
  if (/Edg\//i.test(ua)) return 'Microsoft Edge';
  if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) return 'Google Chrome';
  if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) return 'Safari';
  if (/Firefox\//i.test(ua)) return 'Firefox';
  return 'Navegador Web';
}
