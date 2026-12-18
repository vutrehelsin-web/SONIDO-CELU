export type SourceType = 'system' | 'device' | 'test_tone';

export type StreamStatus =
  | 'idle'
  | 'capturing'
  | 'streaming'
  | 'paused'
  | 'reconnecting'
  | 'stopped'
  | 'error';

export type DeviceRole = 'sender' | 'receiver';
export type ConnectionState = 'connected' | 'reconnecting' | 'disconnected';
export type AppView = 'sender' | 'receiver' | 'rooms' | 'supabase';

export interface ConnectedDevice {
  clientId: string;
  role: DeviceRole;
  deviceLabel: string;
  browserInfo: string;
  outputSinkLabel: string;
  bluetoothReady: boolean;
  wakeLockActive: boolean;
  connectionState: ConnectionState;
  latencyMs: number | null;
  connectedAt: string;
  lastSeenAt: string;
}

export interface LiveRoomSnapshot {
  code: string;
  name: string;
  sourceType: SourceType;
  sourceLabel: string;
  status: StreamStatus;
  sampleRate: 24000 | 44100 | 48000;
  channels: 1 | 2;
  bufferMs: number;
  gain: number;
  bitrateKbps: number;
  peakDb: number;
  keepAliveEnabled: boolean;
  errorMessage: string | null;
  senderConnected: boolean;
  activeReceivers: number;
  devices: ConnectedDevice[];
  updatedAt: string;
}

export interface PersistentAudioRoom {
  id: string;
  ownerId: string;
  name: string;
  code: string;
  sourceType: SourceType;
  sampleRate: 24000 | 44100 | 48000;
  channels: 1 | 2;
  bufferMs: number;
  gain: number;
  isActive: boolean;
  keepAliveEnabled: boolean;
  supabaseSync: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SupabaseStatus {
  configured: boolean;
  projectRef: string | null;
  urlHost: string | null;
  hasServiceKey: boolean;
  keyKind?: 'service_role' | 'secret' | 'anon' | 'publishable' | 'unknown' | 'missing';
  reachable: boolean;
  schemaReady: boolean;
  missingTables?: string[];
  errorCode?: string | null;
  message: string;
  lastError: string | null;
  checkedAt: string;
  writeVerified?: boolean;
}

export interface SupabaseStateRow {
  id: string;
  room_code: string;
  status: StreamStatus;
  source_label: string | null;
  sample_rate: number;
  channels: number;
  buffer_ms: number;
  bitrate_kbps: number | null;
  peak_db: number | null;
  sender_connected: boolean;
  active_receivers: number;
  error_message: string | null;
  recorded_at: string;
}

export interface SupabaseDeviceRow {
  id: string;
  room_code: string;
  client_id: string;
  role: DeviceRole;
  device_label: string;
  browser_info: string | null;
  output_sink_label: string | null;
  bluetooth_ready: boolean;
  wake_lock_active: boolean;
  connection_state: ConnectionState;
  latency_ms: number | null;
  connected_at: string;
  last_seen_at: string;
  disconnected_at: string | null;
}

export interface SupabaseEventRow {
  id: string;
  room_code: string;
  client_id: string | null;
  event_type: string;
  details: Record<string, unknown>;
  created_at: string;
}

export interface SupabaseOverview {
  configured: boolean;
  rooms: Array<{
    code: string;
    name: string;
    source_type: SourceType;
    sample_rate: number;
    channels: number;
    buffer_ms: number;
    gain: number;
    is_active: boolean;
    keep_alive_enabled: boolean;
    last_active_at: string;
    updated_at: string;
  }>;
  states: SupabaseStateRow[];
  devices: SupabaseDeviceRow[];
  events: SupabaseEventRow[];
}

export const STREAM_STATUS_LABELS: Record<StreamStatus, string> = {
  idle: 'En espera',
  capturing: 'Capturando fuente',
  streaming: 'Transmitiendo en vivo',
  paused: 'Pausado',
  reconnecting: 'Reconectando',
  stopped: 'Detenido',
  error: 'Error de captura',
};

export const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  system: 'Audio HDMI / Sistema (Chrome/Edge)',
  device: 'Entrada / Loopback (VB-Cable / Mezcla estéreo)',
  test_tone: 'Tono de prueba interno',
};
