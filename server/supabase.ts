import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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

export interface SupabaseRoomPayload {
  code: string;
  name: string;
  ownerUid?: string | null;
  sourceType: 'system' | 'device' | 'test_tone';
  sampleRate: 24000 | 44100 | 48000;
  channels: 1 | 2;
  bufferMs: number;
  gain: number;
  isActive: boolean;
  keepAliveEnabled: boolean;
}

export interface SupabaseStreamStatePayload {
  roomCode: string;
  status: StreamStatus;
  sourceLabel?: string;
  sampleRate: 24000 | 44100 | 48000;
  channels: 1 | 2;
  bufferMs: number;
  bitrateKbps?: number;
  peakDb?: number;
  senderConnected: boolean;
  activeReceivers: number;
  errorMessage?: string | null;
}

export interface SupabaseDevicePayload {
  roomCode: string;
  clientId: string;
  role: DeviceRole;
  deviceLabel: string;
  browserInfo?: string | null;
  outputSinkLabel?: string | null;
  bluetoothReady?: boolean;
  wakeLockActive?: boolean;
  connectionState: ConnectionState;
  latencyMs?: number | null;
}

export interface SupabaseStatusResult {
  configured: boolean;
  projectRef: string | null;
  urlHost: string | null;
  hasServiceKey: boolean;
  reachable: boolean;
  schemaReady: boolean;
  message: string;
  lastError: string | null;
  checkedAt: string;
}

let cachedClient: SupabaseClient | null = null;
let cachedKeyFingerprint = '';

function getEnvConfig() {
  const url = (process.env.SUPABASE_URL || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

function extractProjectRef(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.endsWith('.supabase.co')) {
      return parsed.hostname.replace('.supabase.co', '');
    }
    return null;
  } catch {
    return null;
  }
}

export function getSupabaseClient(): SupabaseClient | null {
  const { url, serviceKey } = getEnvConfig();
  if (!url || !serviceKey) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
  } catch {
    return null;
  }

  const fingerprint = `${parsed.origin}:${serviceKey.length}`;
  if (cachedClient && cachedKeyFingerprint === fingerprint) {
    return cachedClient;
  }

  cachedClient = createClient(parsed.origin, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedKeyFingerprint = fingerprint;
  return cachedClient;
}

export function isSupabaseConfigured(): boolean {
  const { url, serviceKey } = getEnvConfig();
  return Boolean(url && serviceKey && getSupabaseClient());
}

export async function checkSupabaseStatus(): Promise<SupabaseStatusResult> {
  const { url, serviceKey } = getEnvConfig();
  const checkedAt = new Date().toISOString();

  let urlHost: string | null = null;
  try {
    if (url) urlHost = new URL(url).hostname;
  } catch {
    urlHost = null;
  }

  const projectRef = url ? extractProjectRef(url) : null;

  if (!url || !serviceKey) {
    return {
      configured: false,
      projectRef,
      urlHost,
      hasServiceKey: Boolean(serviceKey),
      reachable: false,
      schemaReady: false,
      message: 'Faltan SUPABASE_URL y/o SUPABASE_SERVICE_ROLE_KEY en los secretos del servidor.',
      lastError: null,
      checkedAt,
    };
  }

  const client = getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      projectRef,
      urlHost,
      hasServiceKey: true,
      reachable: false,
      schemaReady: false,
      message: 'SUPABASE_URL no tiene un formato válido.',
      lastError: 'URL inválida',
      checkedAt,
    };
  }

  try {
    const { error } = await client
      .from('audio_rooms')
      .select('code', { count: 'exact', head: true })
      .limit(1);

    if (error) {
      const missingTable =
        error.code === '42P01' ||
        error.message.includes('does not exist') ||
        error.message.includes('Could not find the table');

      return {
        configured: true,
        projectRef,
        urlHost,
        hasServiceKey: true,
        reachable: missingTable,
        schemaReady: false,
        message: missingTable
          ? 'Conexión activa, pero falta ejecutar supabase/schema.sql en el SQL Editor.'
          : 'No se pudo consultar Supabase.',
        lastError: missingTable ? 'Tablas no creadas aún' : 'Error de conexión o permisos',
        checkedAt,
      };
    }

    return {
      configured: true,
      projectRef,
      urlHost,
      hasServiceKey: true,
      reachable: true,
      schemaReady: true,
      message: 'Conectado a Supabase y tablas listas para registrar transmisiones y dispositivos.',
      lastError: null,
      checkedAt,
    };
  } catch {
    return {
      configured: true,
      projectRef,
      urlHost,
      hasServiceKey: true,
      reachable: false,
      schemaReady: false,
      message: 'No se pudo alcanzar el servidor de Supabase.',
      lastError: 'Error de red',
      checkedAt,
    };
  }
}

export async function upsertRoomInSupabase(room: SupabaseRoomPayload): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('audio_rooms').upsert(
      {
        code: room.code,
        name: room.name.slice(0, 80),
        owner_uid: room.ownerUid ?? null,
        source_type: room.sourceType,
        sample_rate: room.sampleRate,
        channels: room.channels,
        buffer_ms: room.bufferMs,
        gain: room.gain,
        is_active: room.isActive,
        keep_alive_enabled: room.keepAliveEnabled,
        last_active_at: new Date().toISOString(),
      },
      { onConflict: 'code' },
    );

    if (error) {
      console.warn('[Supabase] Error al guardar sala:', error.code);
      return false;
    }
    return true;
  } catch {
    console.warn('[Supabase] Excepción al guardar sala');
    return false;
  }
}

export async function recordStreamStateInSupabase(
  state: SupabaseStreamStatePayload,
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('audio_stream_states').insert({
      room_code: state.roomCode,
      status: state.status,
      source_label: (state.sourceLabel || 'Audio HDMI / Sistema').slice(0, 120),
      sample_rate: state.sampleRate,
      channels: state.channels,
      buffer_ms: state.bufferMs,
      bitrate_kbps: Number.isFinite(state.bitrateKbps) ? state.bitrateKbps : 0,
      peak_db: Number.isFinite(state.peakDb) ? state.peakDb : -96,
      sender_connected: state.senderConnected,
      active_receivers: Math.max(0, Math.floor(state.activeReceivers)),
      error_message: state.errorMessage ? state.errorMessage.slice(0, 240) : null,
      recorded_at: new Date().toISOString(),
    });

    if (error) {
      console.warn('[Supabase] Error al registrar estado:', error.code);
      return false;
    }
    return true;
  } catch {
    console.warn('[Supabase] Excepción al registrar estado');
    return false;
  }
}

export async function upsertDeviceInSupabase(device: SupabaseDevicePayload): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  const now = new Date().toISOString();
  try {
    const { error } = await client.from('connected_devices').upsert(
      {
        room_code: device.roomCode,
        client_id: device.clientId.slice(0, 128),
        role: device.role,
        device_label: device.deviceLabel.slice(0, 120),
        browser_info: device.browserInfo ? device.browserInfo.slice(0, 160) : null,
        output_sink_label: device.outputSinkLabel ? device.outputSinkLabel.slice(0, 120) : null,
        bluetooth_ready: Boolean(device.bluetoothReady),
        wake_lock_active: Boolean(device.wakeLockActive),
        connection_state: device.connectionState,
        latency_ms:
          typeof device.latencyMs === 'number' && Number.isFinite(device.latencyMs) && device.latencyMs >= 0
            ? Math.round(device.latencyMs)
            : null,
        last_seen_at: now,
        disconnected_at: device.connectionState === 'disconnected' ? now : null,
      },
      { onConflict: 'room_code,client_id' },
    );

    if (error) {
      console.warn('[Supabase] Error al registrar dispositivo:', error.code);
      return false;
    }
    return true;
  } catch {
    console.warn('[Supabase] Excepción al registrar dispositivo');
    return false;
  }
}

export async function recordEventInSupabase(
  roomCode: string,
  eventType: string,
  details: Record<string, unknown>,
  clientId?: string | null,
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;

  try {
    const { error } = await client.from('transmission_events').insert({
      room_code: roomCode,
      client_id: clientId ? clientId.slice(0, 128) : null,
      event_type: eventType.slice(0, 64),
      details,
    });
    if (error) {
      console.warn('[Supabase] Error al registrar evento:', error.code);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function fetchSupabaseOverview(roomCode?: string) {
  const client = getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      rooms: [],
      states: [],
      devices: [],
      events: [],
    };
  }

  try {
    let roomsQuery = client
      .from('audio_rooms')
      .select('code,name,source_type,sample_rate,channels,buffer_ms,gain,is_active,keep_alive_enabled,last_active_at,updated_at')
      .order('last_active_at', { ascending: false })
      .limit(20);

    let statesQuery = client
      .from('audio_stream_states')
      .select('id,room_code,status,source_label,sample_rate,channels,buffer_ms,bitrate_kbps,peak_db,sender_connected,active_receivers,error_message,recorded_at')
      .order('recorded_at', { ascending: false })
      .limit(30);

    let devicesQuery = client
      .from('connected_devices')
      .select('id,room_code,client_id,role,device_label,browser_info,output_sink_label,bluetooth_ready,wake_lock_active,connection_state,latency_ms,connected_at,last_seen_at,disconnected_at')
      .order('last_seen_at', { ascending: false })
      .limit(40);

    let eventsQuery = client
      .from('transmission_events')
      .select('id,room_code,client_id,event_type,details,created_at')
      .order('created_at', { ascending: false })
      .limit(25);

    if (roomCode) {
      roomsQuery = roomsQuery.eq('code', roomCode);
      statesQuery = statesQuery.eq('room_code', roomCode);
      devicesQuery = devicesQuery.eq('room_code', roomCode);
      eventsQuery = eventsQuery.eq('room_code', roomCode);
    }

    const [roomsRes, statesRes, devicesRes, eventsRes] = await Promise.all([
      roomsQuery,
      statesQuery,
      devicesQuery,
      eventsQuery,
    ]);

    return {
      configured: true,
      rooms: roomsRes.error ? [] : roomsRes.data ?? [],
      states: statesRes.error ? [] : statesRes.data ?? [],
      devices: devicesRes.error ? [] : devicesRes.data ?? [],
      events: eventsRes.error ? [] : eventsRes.data ?? [],
    };
  } catch {
    return {
      configured: true,
      rooms: [],
      states: [],
      devices: [],
      events: [],
    };
  }
}
