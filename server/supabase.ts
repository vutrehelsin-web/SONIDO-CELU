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
export type SupabaseKeyKind =
  | 'service_role'
  | 'secret'
  | 'anon'
  | 'publishable'
  | 'unknown'
  | 'missing';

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
  keyKind: SupabaseKeyKind;
  reachable: boolean;
  schemaReady: boolean;
  missingTables: string[];
  errorCode: string | null;
  message: string;
  lastError: string | null;
  checkedAt: string;
}

const REQUIRED_TABLES = [
  'audio_rooms',
  'audio_stream_states',
  'connected_devices',
  'transmission_events',
] as const;

let cachedClient: SupabaseClient | null = null;
let cachedKeyFingerprint = '';
let writeCooldownUntil = 0;
let lastWarningAt = 0;

function detectSupabaseKeyKind(rawKey: string): SupabaseKeyKind {
  const key = rawKey.trim();
  if (!key) return 'missing';
  if (key.startsWith('sb_secret_')) return 'secret';
  if (key.startsWith('sb_publishable_')) return 'publishable';

  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf-8');
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload.role === 'service_role') return 'service_role';
      if (payload.role === 'anon') return 'anon';
    } catch {
      return 'unknown';
    }
  }
  return 'unknown';
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache') ||
    msg.includes('does not exist')
  );
}

function isPermissionError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code || '';
  const msg = (error.message || '').toLowerCase();
  return code === '42501' || msg.includes('row-level security') || msg.includes('permission denied');
}

function warnOnce(message: string) {
  const now = Date.now();
  if (now - lastWarningAt > 60_000) {
    lastWarningAt = now;
    console.warn(message);
  }
}

function handleWriteError(context: string, error: { code?: string; message?: string }) {
  const now = Date.now();
  if (isMissingTableError(error)) {
    writeCooldownUntil = now + 60_000;
    warnOnce(
      `[Supabase] Faltan tablas en el esquema (${error.code || 'PGRST205'}). Ejecutá supabase/schema.sql en el SQL Editor y recargá el esquema.`,
    );
    return;
  }
  if (isPermissionError(error)) {
    writeCooldownUntil = now + 60_000;
    const keyKind = detectSupabaseKeyKind(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
    if (keyKind === 'anon' || keyKind === 'publishable') {
      warnOnce(
        `[Supabase] Permiso denegado (42501): la clave configurada es "${keyKind}", no service_role/secret. Reemplazala en Settings -> Secrets.`,
      );
    } else {
      warnOnce(
        `[Supabase] Permiso denegado (42501): ejecutá los GRANT a service_role en supabase/schema.sql y verificá la clave.`,
      );
    }
    return;
  }
  warnOnce(`[Supabase] Error al ${context}: ${error.code || 'UNKNOWN'}`);
}

function shouldSkipWrites(options?: { force?: boolean }): boolean {
  if (options?.force) return false;
  const keyKind = detectSupabaseKeyKind(process.env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (keyKind === 'anon' || keyKind === 'publishable' || keyKind === 'missing') {
    return true;
  }
  return Date.now() < writeCooldownUntil;
}

function clearWriteCooldown() {
  writeCooldownUntil = 0;
}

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
  clearWriteCooldown();
  return cachedClient;
}

export function isSupabaseConfigured(): boolean {
  const { url, serviceKey } = getEnvConfig();
  return Boolean(url && serviceKey && getSupabaseClient());
}

export async function checkSupabaseStatus(): Promise<SupabaseStatusResult> {
  const { url, serviceKey } = getEnvConfig();
  const checkedAt = new Date().toISOString();
  const keyKind = detectSupabaseKeyKind(serviceKey);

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
      keyKind,
      reachable: false,
      schemaReady: false,
      missingTables: [],
      errorCode: null,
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
      keyKind,
      reachable: false,
      schemaReady: false,
      missingTables: [],
      errorCode: 'INVALID_URL',
      message: 'SUPABASE_URL no tiene un formato válido.',
      lastError: 'URL inválida',
      checkedAt,
    };
  }

  try {
    // Use real GET queries instead of HEAD so PostgREST reliably reports PGRST205 / 42P01 / 42501
    const missingTables: string[] = [];
    let firstErrorCode: string | null = null;
    let permissionDenied = false;
    let unexpectedError = false;

    const checks = await Promise.all(
      REQUIRED_TABLES.map(async (table) => {
        const res = await client.from(table).select('id').limit(1);
        return { table, error: res.error };
      }),
    );

    for (const check of checks) {
      if (!check.error) continue;
      if (!firstErrorCode && check.error.code) firstErrorCode = check.error.code;

      if (isMissingTableError(check.error)) {
        missingTables.push(check.table);
      } else if (isPermissionError(check.error)) {
        permissionDenied = true;
      } else {
        unexpectedError = true;
      }
    }

    if (missingTables.length > 0) {
      writeCooldownUntil = Date.now() + 60_000;
      return {
        configured: true,
        projectRef,
        urlHost,
        hasServiceKey: true,
        keyKind,
        reachable: true,
        schemaReady: false,
        missingTables,
        errorCode: firstErrorCode || 'PGRST205',
        message: `Conexión activa con Supabase, pero faltan las tablas en el esquema (${missingTables.join(', ')}). Pegá y ejecutá supabase/schema.sql en el SQL Editor de tu proyecto.`,
        lastError: `Tablas faltantes (${firstErrorCode || 'PGRST205'})`,
        checkedAt,
      };
    }

    if (permissionDenied) {
      writeCooldownUntil = Date.now() + 60_000;
      const isPublicKey = keyKind === 'anon' || keyKind === 'publishable';
      return {
        configured: true,
        projectRef,
        urlHost,
        hasServiceKey: true,
        keyKind,
        reachable: true,
        schemaReady: false,
        missingTables: [],
        errorCode: firstErrorCode || '42501',
        message: isPublicKey
          ? `La clave cargada en SUPABASE_SERVICE_ROLE_KEY es de tipo "${keyKind}" (pública). En Settings → Secrets reemplazala por la clave privada service_role / sb_secret_ desde Supabase → Project Settings → API.`
          : 'Permisos insuficientes en Supabase (42501). Ejecutá el bloque actualizado de supabase/schema.sql (incluye los GRANT explícitos a service_role) en el SQL Editor.',
        lastError: isPublicKey ? `Clave incorrecta (${keyKind})` : 'Faltan permisos para service_role (42501)',
        checkedAt,
      };
    }

    if (unexpectedError) {
      return {
        configured: true,
        projectRef,
        urlHost,
        hasServiceKey: true,
        keyKind,
        reachable: false,
        schemaReady: false,
        missingTables: [],
        errorCode: firstErrorCode,
        message: 'No se pudo consultar Supabase. Revisá URL, clave y estado del proyecto.',
        lastError: firstErrorCode || 'Error de consulta',
        checkedAt,
      };
    }

    clearWriteCooldown();
    return {
      configured: true,
      projectRef,
      urlHost,
      hasServiceKey: true,
      keyKind,
      reachable: true,
      schemaReady: true,
      missingTables: [],
      errorCode: null,
      message: 'Conectado a Supabase y todas las tablas están listas para registrar transmisiones y dispositivos.',
      lastError: null,
      checkedAt,
    };
  } catch {
    return {
      configured: true,
      projectRef,
      urlHost,
      hasServiceKey: true,
      keyKind,
      reachable: false,
      schemaReady: false,
      missingTables: [],
      errorCode: 'NETWORK_ERROR',
      message: 'No se pudo alcanzar el servidor de Supabase.',
      lastError: 'Error de red',
      checkedAt,
    };
  }
}

export async function upsertRoomInSupabase(
  room: SupabaseRoomPayload,
  options?: { force?: boolean },
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || shouldSkipWrites(options)) return false;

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
      handleWriteError('guardar sala', error);
      return false;
    }
    clearWriteCooldown();
    return true;
  } catch {
    warnOnce('[Supabase] Excepción al guardar sala');
    return false;
  }
}

export async function recordStreamStateInSupabase(
  state: SupabaseStreamStatePayload,
  options?: { force?: boolean },
): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || shouldSkipWrites(options)) return false;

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
      handleWriteError('registrar estado', error);
      return false;
    }
    clearWriteCooldown();
    return true;
  } catch {
    warnOnce('[Supabase] Excepción al registrar estado');
    return false;
  }
}

export async function upsertDeviceInSupabase(device: SupabaseDevicePayload): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || shouldSkipWrites()) return false;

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
      handleWriteError('registrar dispositivo', error);
      return false;
    }
    clearWriteCooldown();
    return true;
  } catch {
    warnOnce('[Supabase] Excepción al registrar dispositivo');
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
  if (!client || shouldSkipWrites()) return false;

  try {
    const { error } = await client.from('transmission_events').insert({
      room_code: roomCode,
      client_id: clientId ? clientId.slice(0, 128) : null,
      event_type: eventType.slice(0, 64),
      details,
    });
    if (error) {
      handleWriteError('registrar evento', error);
      return false;
    }
    clearWriteCooldown();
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
