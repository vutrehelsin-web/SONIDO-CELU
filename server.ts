import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { z } from 'zod';
import {
  checkSupabaseStatus,
  fetchSupabaseOverview,
  isSupabaseConfigured,
  recordEventInSupabase,
  recordStreamStateInSupabase,
  upsertDeviceInSupabase,
  upsertRoomInSupabase,
  type ConnectionState,
  type DeviceRole,
  type StreamStatus,
} from './server/supabase.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ROOM_CODE_REGEX = /^[A-Z0-9-]{4,24}$/;
const CLIENT_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;

const ControlMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('stream:state'),
    status: z.enum(['idle', 'capturing', 'streaming', 'paused', 'reconnecting', 'stopped', 'error']),
    sourceLabel: z.string().min(1).max(120).optional(),
    sampleRate: z.union([z.literal(24000), z.literal(44100), z.literal(48000)]).optional(),
    channels: z.union([z.literal(1), z.literal(2)]).optional(),
    bufferMs: z.number().int().min(40).max(1000).optional(),
    bitrateKbps: z.number().min(0).max(10000).optional(),
    peakDb: z.number().min(-120).max(12).optional(),
    errorMessage: z.string().max(240).nullable().optional(),
  }),
  z.object({
    type: z.literal('device:meta'),
    deviceLabel: z.string().min(1).max(120),
    browserInfo: z.string().max(160).optional(),
    outputSinkLabel: z.string().max(120).optional(),
    bluetoothReady: z.boolean().optional(),
    wakeLockActive: z.boolean().optional(),
    latencyMs: z.number().min(0).max(10000).nullable().optional(),
  }),
  z.object({
    type: z.literal('room:config'),
    name: z.string().min(1).max(80).optional(),
    sourceType: z.enum(['system', 'device', 'test_tone']).optional(),
    sampleRate: z.union([z.literal(24000), z.literal(44100), z.literal(48000)]).optional(),
    channels: z.union([z.literal(1), z.literal(2)]).optional(),
    bufferMs: z.number().int().min(40).max(1000).optional(),
    gain: z.number().min(0).max(2).optional(),
    keepAliveEnabled: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('ping'),
    ts: z.number(),
  }),
]);

const SyncRoomBodySchema = z.object({
  code: z.string().regex(ROOM_CODE_REGEX),
  name: z.string().min(1).max(80),
  ownerUid: z.string().max(128).nullable().optional(),
  sourceType: z.enum(['system', 'device', 'test_tone']).default('system'),
  sampleRate: z.union([z.literal(24000), z.literal(44100), z.literal(48000)]).default(48000),
  channels: z.union([z.literal(1), z.literal(2)]).default(2),
  bufferMs: z.number().int().min(40).max(1000).default(120),
  gain: z.number().min(0).max(2).default(1),
  isActive: z.boolean().default(false),
  keepAliveEnabled: z.boolean().default(true),
});

interface ConnectedClient {
  ws: WebSocket;
  clientId: string;
  role: DeviceRole;
  roomCode: string;
  deviceLabel: string;
  browserInfo: string;
  outputSinkLabel: string;
  bluetoothReady: boolean;
  wakeLockActive: boolean;
  connectionState: ConnectionState;
  latencyMs: number | null;
  connectedAt: string;
  lastSeenAt: string;
  lastPersistedAt: number;
}

interface RoomState {
  code: string;
  name: string;
  sourceType: 'system' | 'device' | 'test_tone';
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
  updatedAt: string;
  lastStateLogAt: number;
  clients: Map<string, ConnectedClient>;
}

const rooms = new Map<string, RoomState>();

function getOrCreateRoom(roomCode: string): RoomState {
  let room = rooms.get(roomCode);
  if (!room) {
    room = {
      code: roomCode,
      name: `Sala ${roomCode}`,
      sourceType: 'system',
      sourceLabel: 'AOC LCD-4 (NVIDIA High Definition Audio)',
      status: 'idle',
      sampleRate: 48000,
      channels: 2,
      bufferMs: 120,
      gain: 1,
      bitrateKbps: 0,
      peakDb: -96,
      keepAliveEnabled: true,
      errorMessage: null,
      updatedAt: new Date().toISOString(),
      lastStateLogAt: 0,
      clients: new Map(),
    };
    rooms.set(roomCode, room);
  }
  return room;
}

function serializeRoom(room: RoomState) {
  const devices = Array.from(room.clients.values()).map((c) => ({
    clientId: c.clientId,
    role: c.role,
    deviceLabel: c.deviceLabel,
    browserInfo: c.browserInfo,
    outputSinkLabel: c.outputSinkLabel,
    bluetoothReady: c.bluetoothReady,
    wakeLockActive: c.wakeLockActive,
    connectionState: c.connectionState,
    latencyMs: c.latencyMs,
    connectedAt: c.connectedAt,
    lastSeenAt: c.lastSeenAt,
  }));

  const senderConnected = devices.some((d) => d.role === 'sender');
  const activeReceivers = devices.filter((d) => d.role === 'receiver').length;

  return {
    code: room.code,
    name: room.name,
    sourceType: room.sourceType,
    sourceLabel: room.sourceLabel,
    status: room.status,
    sampleRate: room.sampleRate,
    channels: room.channels,
    bufferMs: room.bufferMs,
    gain: room.gain,
    bitrateKbps: room.bitrateKbps,
    peakDb: room.peakDb,
    keepAliveEnabled: room.keepAliveEnabled,
    errorMessage: room.errorMessage,
    senderConnected,
    activeReceivers,
    devices,
    updatedAt: room.updatedAt,
  };
}

function broadcastJson(room: RoomState, payload: Record<string, unknown>, excludeClientId?: string) {
  const raw = JSON.stringify(payload);
  for (const [id, client] of room.clients.entries()) {
    if (excludeClientId && id === excludeClientId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(raw);
    }
  }
}

function broadcastRoomSnapshot(room: RoomState) {
  broadcastJson(room, {
    type: 'room:snapshot',
    room: serializeRoom(room),
  });
}

function isAllowedOrigin(origin: string | undefined, hostHeader: string | undefined): boolean {
  if (!origin) return true; // Non-browser / same-origin fallback
  try {
    const parsedOrigin = new URL(origin);
    if (hostHeader && parsedOrigin.host === hostHeader) return true;
    const allowlist = (process.env.ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (allowlist.includes(parsedOrigin.origin)) return true;
    if (
      parsedOrigin.hostname === 'localhost' ||
      parsedOrigin.hostname === '127.0.0.1' ||
      parsedOrigin.hostname.endsWith('.run.app')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '128kb' }));

app.use((req, res, next) => {
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
  if (origin && isAllowedOrigin(origin, host)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  }
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});

// ---- REST API ----
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    activeRooms: rooms.size,
    supabaseConfigured: isSupabaseConfigured(),
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/rooms', (_req, res) => {
  const list = Array.from(rooms.values()).map(serializeRoom);
  res.json({ rooms: list });
});

app.get('/api/rooms/:code', (req, res) => {
  const code = req.params.code.toUpperCase();
  if (!ROOM_CODE_REGEX.test(code)) {
    res.status(400).json({ error: 'Código de sala inválido.' });
    return;
  }
  const room = rooms.get(code);
  if (!room) {
    res.json({ room: serializeRoom(getOrCreateRoom(code)) });
    return;
  }
  res.json({ room: serializeRoom(room) });
});

app.get('/api/supabase/status', async (_req, res) => {
  const status = await checkSupabaseStatus();
  res.json(status);
});

app.post('/api/supabase/test', async (_req, res) => {
  const status = await checkSupabaseStatus();
  if (!status.configured || !status.schemaReady) {
    res.status(status.configured ? 503 : 400).json(status);
    return;
  }
  const testCode = 'SALA-TEST';
  const okRoom = await upsertRoomInSupabase(
    {
      code: testCode,
      name: 'Verificación SonidoHDMI',
      sourceType: 'test_tone',
      sampleRate: 48000,
      channels: 2,
      bufferMs: 120,
      gain: 1,
      isActive: false,
      keepAliveEnabled: true,
    },
    { force: true },
  );
  const okState = okRoom
    ? await recordStreamStateInSupabase(
        {
          roomCode: testCode,
          status: 'idle',
          sourceLabel: 'Prueba de conexión',
          sampleRate: 48000,
          channels: 2,
          bufferMs: 120,
          bitrateKbps: 0,
          peakDb: -96,
          senderConnected: false,
          activeReceivers: 0,
        },
        { force: true },
      )
    : false;

  res.json({
    ...status,
    writeVerified: okRoom && okState,
    message:
      okRoom && okState
        ? 'Lectura y escritura verificadas en Supabase correctamente.'
        : 'Conectado a Supabase, pero falló la escritura de prueba.',
  });
});

app.get('/api/supabase/overview', async (req, res) => {
  const rawRoom = typeof req.query.room === 'string' ? req.query.room.toUpperCase() : undefined;
  const roomCode = rawRoom && ROOM_CODE_REGEX.test(rawRoom) ? rawRoom : undefined;
  const overview = await fetchSupabaseOverview(roomCode);
  res.json(overview);
});

app.post('/api/supabase/sync-room', async (req, res) => {
  const parsed = SyncRoomBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Datos de sala inválidos.' });
    return;
  }
  const data = parsed.data;
  const room = getOrCreateRoom(data.code);
  room.name = data.name;
  room.sourceType = data.sourceType;
  room.sampleRate = data.sampleRate;
  room.channels = data.channels;
  room.bufferMs = data.bufferMs;
  room.gain = data.gain;
  room.keepAliveEnabled = data.keepAliveEnabled;
  room.updatedAt = new Date().toISOString();
  broadcastRoomSnapshot(room);

  const synced = await upsertRoomInSupabase({
    code: data.code,
    name: data.name,
    ownerUid: data.ownerUid ?? null,
    sourceType: data.sourceType,
    sampleRate: data.sampleRate,
    channels: data.channels,
    bufferMs: data.bufferMs,
    gain: data.gain,
    isActive: data.isActive,
    keepAliveEnabled: data.keepAliveEnabled,
  });

  res.json({ ok: true, synced, room: serializeRoom(room) });
});

app.get('/api/supabase/schema', (_req, res) => {
  const schemaPath = path.resolve(__dirname, 'supabase', 'schema.sql');
  if (!fs.existsSync(schemaPath)) {
    res.status(404).json({ error: 'Archivo schema.sql no encontrado.' });
    return;
  }
  res.type('text/plain; charset=utf-8').send(fs.readFileSync(schemaPath, 'utf-8'));
});

// ---- HTTP + WebSocket Server ----
const server = http.createServer(app);
const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 256 * 1024, // 256 KB max per PCM audio frame
});

server.on('upgrade', (request, socket, head) => {
  try {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (reqUrl.pathname !== '/ws/audio') {
      socket.destroy();
      return;
    }

    const origin = request.headers.origin;
    const host = (request.headers['x-forwarded-host'] as string) || request.headers.host;
    if (!isAllowedOrigin(origin, host)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request, reqUrl);
    });
  } catch {
    socket.destroy();
  }
});

wss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, reqUrl: URL) => {
  const roomCode = (reqUrl.searchParams.get('room') || 'SALA-HDMI').toUpperCase();
  const roleParam = reqUrl.searchParams.get('role');
  const clientId = reqUrl.searchParams.get('clientId') || '';

  if (
    !ROOM_CODE_REGEX.test(roomCode) ||
    !CLIENT_ID_REGEX.test(clientId) ||
    (roleParam !== 'sender' && roleParam !== 'receiver')
  ) {
    ws.close(1008, 'Parámetros de conexión inválidos');
    return;
  }

  const role: DeviceRole = roleParam;
  const room = getOrCreateRoom(roomCode);
  const now = new Date().toISOString();

  // Replace stale connection with same clientId
  const existingClient = room.clients.get(clientId);
  if (existingClient && existingClient.ws !== ws && existingClient.ws.readyState === WebSocket.OPEN) {
    existingClient.ws.close(1000, 'Reemplazado por reconexión');
  }

  const client: ConnectedClient = {
    ws,
    clientId,
    role,
    roomCode,
    deviceLabel: role === 'sender' ? 'PC Emisora' : 'Celular Receptor',
    browserInfo: 'Navegador web',
    outputSinkLabel: role === 'sender' ? 'AOC LCD-4 (NVIDIA High Definition Audio)' : 'Salida Bluetooth / Sistema',
    bluetoothReady: role === 'receiver',
    wakeLockActive: false,
    connectionState: 'connected',
    latencyMs: null,
    connectedAt: now,
    lastSeenAt: now,
    lastPersistedAt: Date.now(),
  };

  room.clients.set(clientId, client);
  room.updatedAt = now;

  // Send immediate snapshot to joining client and notify room
  broadcastRoomSnapshot(room);

  // Mirror room + connected device asynchronously to Supabase (no-op if not configured)
  void (async () => {
    await upsertRoomInSupabase({
      code: room.code,
      name: room.name,
      sourceType: room.sourceType,
      sampleRate: room.sampleRate,
      channels: room.channels,
      bufferMs: room.bufferMs,
      gain: room.gain,
      isActive: room.status === 'streaming' || room.status === 'capturing',
      keepAliveEnabled: room.keepAliveEnabled,
    });
    await upsertDeviceInSupabase({
      roomCode: room.code,
      clientId: client.clientId,
      role: client.role,
      deviceLabel: client.deviceLabel,
      browserInfo: client.browserInfo,
      outputSinkLabel: client.outputSinkLabel,
      bluetoothReady: client.bluetoothReady,
      wakeLockActive: client.wakeLockActive,
      connectionState: 'connected',
      latencyMs: client.latencyMs,
    });
    await recordEventInSupabase(
      room.code,
      role === 'sender' ? 'sender_connected' : 'receiver_connected',
      { deviceLabel: client.deviceLabel },
      client.clientId,
    );
  })();

  ws.on('message', (data, isBinary) => {
    client.lastSeenAt = new Date().toISOString();

    if (isBinary) {
      // Binary PCM audio relay: only accepted from sender
      if (role !== 'sender') return;
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
      if (buf.byteLength < 8 || buf.byteLength > 256 * 1024) return;

      for (const peer of room.clients.values()) {
        if (peer.role === 'receiver' && peer.ws.readyState === WebSocket.OPEN) {
          // Backpressure protection: skip frame if slow mobile socket queues > 256 KB
          if (peer.ws.bufferedAmount < 256 * 1024) {
            peer.ws.send(buf, { binary: true });
          }
        }
      }
      return;
    }

    // Text control message
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(data.toString('utf-8'));
    } catch {
      return;
    }

    const parsed = ControlMessageSchema.safeParse(parsedJson);
    if (!parsed.success) return;
    const msg = parsed.data;

    if (msg.type === 'ping') {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'pong', ts: msg.ts, serverTs: Date.now() }));
      }
      return;
    }

    if (msg.type === 'device:meta') {
      client.deviceLabel = msg.deviceLabel;
      if (msg.browserInfo !== undefined) client.browserInfo = msg.browserInfo;
      if (msg.outputSinkLabel !== undefined) client.outputSinkLabel = msg.outputSinkLabel;
      if (msg.bluetoothReady !== undefined) client.bluetoothReady = msg.bluetoothReady;
      if (msg.wakeLockActive !== undefined) client.wakeLockActive = msg.wakeLockActive;
      if (msg.latencyMs !== undefined) client.latencyMs = msg.latencyMs;
      broadcastRoomSnapshot(room);

      const nowMs = Date.now();
      if (nowMs - client.lastPersistedAt > 4000) {
        client.lastPersistedAt = nowMs;
        void upsertDeviceInSupabase({
          roomCode: room.code,
          clientId: client.clientId,
          role: client.role,
          deviceLabel: client.deviceLabel,
          browserInfo: client.browserInfo,
          outputSinkLabel: client.outputSinkLabel,
          bluetoothReady: client.bluetoothReady,
          wakeLockActive: client.wakeLockActive,
          connectionState: 'connected',
          latencyMs: client.latencyMs,
        });
      }
      return;
    }

    if (msg.type === 'room:config' && role === 'sender') {
      if (msg.name) room.name = msg.name;
      if (msg.sourceType) room.sourceType = msg.sourceType;
      if (msg.sampleRate) room.sampleRate = msg.sampleRate;
      if (msg.channels) room.channels = msg.channels;
      if (msg.bufferMs) room.bufferMs = msg.bufferMs;
      if (msg.gain !== undefined) room.gain = msg.gain;
      if (msg.keepAliveEnabled !== undefined) room.keepAliveEnabled = msg.keepAliveEnabled;
      room.updatedAt = new Date().toISOString();
      broadcastRoomSnapshot(room);

      void upsertRoomInSupabase({
        code: room.code,
        name: room.name,
        sourceType: room.sourceType,
        sampleRate: room.sampleRate,
        channels: room.channels,
        bufferMs: room.bufferMs,
        gain: room.gain,
        isActive: room.status === 'streaming' || room.status === 'capturing',
        keepAliveEnabled: room.keepAliveEnabled,
      });
      return;
    }

    if (msg.type === 'stream:state' && role === 'sender') {
      const statusChanged = room.status !== msg.status;
      room.status = msg.status;
      if (msg.sourceLabel) room.sourceLabel = msg.sourceLabel;
      if (msg.sampleRate) room.sampleRate = msg.sampleRate;
      if (msg.channels) room.channels = msg.channels;
      if (msg.bufferMs) room.bufferMs = msg.bufferMs;
      if (msg.bitrateKbps !== undefined) room.bitrateKbps = msg.bitrateKbps;
      if (msg.peakDb !== undefined) room.peakDb = msg.peakDb;
      room.errorMessage = msg.errorMessage ?? null;
      room.updatedAt = new Date().toISOString();

      broadcastRoomSnapshot(room);

      const nowMs = Date.now();
      if (statusChanged || nowMs - room.lastStateLogAt > 15000) {
        room.lastStateLogAt = nowMs;
        const activeReceivers = Array.from(room.clients.values()).filter((c) => c.role === 'receiver').length;
        void (async () => {
          await upsertRoomInSupabase({
            code: room.code,
            name: room.name,
            sourceType: room.sourceType,
            sampleRate: room.sampleRate,
            channels: room.channels,
            bufferMs: room.bufferMs,
            gain: room.gain,
            isActive: room.status === 'streaming' || room.status === 'capturing',
            keepAliveEnabled: room.keepAliveEnabled,
          });
          await recordStreamStateInSupabase({
            roomCode: room.code,
            status: room.status,
            sourceLabel: room.sourceLabel,
            sampleRate: room.sampleRate,
            channels: room.channels,
            bufferMs: room.bufferMs,
            bitrateKbps: room.bitrateKbps,
            peakDb: room.peakDb,
            senderConnected: true,
            activeReceivers,
            errorMessage: room.errorMessage,
          });
          if (statusChanged) {
            await recordEventInSupabase(
              room.code,
              `stream_${room.status}`,
              {
                sourceLabel: room.sourceLabel,
                activeReceivers,
                errorMessage: room.errorMessage,
              },
              client.clientId,
            );
          }
        })();
      }
    }
  });

  ws.on('close', () => {
    const current = room.clients.get(clientId);
    if (current && current.ws === ws) {
      room.clients.delete(clientId);
    }
    const activeReceivers = Array.from(room.clients.values()).filter((c) => c.role === 'receiver').length;
    const senderConnected = Array.from(room.clients.values()).some((c) => c.role === 'sender');

    if (role === 'sender' && !senderConnected && (room.status === 'streaming' || room.status === 'capturing')) {
      room.status = 'stopped';
      room.peakDb = -96;
      room.bitrateKbps = 0;
    }
    room.updatedAt = new Date().toISOString();
    broadcastRoomSnapshot(room);

    void (async () => {
      await upsertDeviceInSupabase({
        roomCode: room.code,
        clientId: client.clientId,
        role: client.role,
        deviceLabel: client.deviceLabel,
        browserInfo: client.browserInfo,
        outputSinkLabel: client.outputSinkLabel,
        bluetoothReady: client.bluetoothReady,
        wakeLockActive: false,
        connectionState: 'disconnected',
        latencyMs: client.latencyMs,
      });
      await recordEventInSupabase(
        room.code,
        role === 'sender' ? 'sender_disconnected' : 'receiver_disconnected',
        { deviceLabel: client.deviceLabel },
        client.clientId,
      );
      if (role === 'sender' && !senderConnected) {
        await recordStreamStateInSupabase({
          roomCode: room.code,
          status: 'stopped',
          sourceLabel: room.sourceLabel,
          sampleRate: room.sampleRate,
          channels: room.channels,
          bufferMs: room.bufferMs,
          bitrateKbps: 0,
          peakDb: -96,
          senderConnected: false,
          activeReceivers,
        });
      }
    })();
  });
});

// ---- Vite Middleware (dev) or Static Dist (prod) ----
async function start() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SonidoHDMI servidor activo en http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Error iniciando servidor SonidoHDMI:', err);
  process.exit(1);
});
