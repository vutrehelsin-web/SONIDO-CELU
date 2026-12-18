-- SonidoHDMI — Esquema PostgreSQL para Supabase
-- Ejecutá este script en el SQL Editor de tu proyecto Supabase.
-- Proyecto de referencia informado: phmmgiavkdnfdqnolfda
-- Seguridad: todas las tablas tienen Row Level Security (RLS) activado.
-- El servidor Express accede únicamente desde el backend con SUPABASE_SERVICE_ROLE_KEY.

create extension if not exists pgcrypto;

-- 1. Salas persistentes de transmisión de audio
create table if not exists public.audio_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9-]{4,24}$'),
  name text not null check (char_length(name) between 1 and 80),
  owner_uid text,
  source_type text not null default 'system' check (source_type in ('system', 'device', 'test_tone')),
  sample_rate integer not null default 48000 check (sample_rate in (24000, 44100, 48000)),
  channels smallint not null default 2 check (channels in (1, 2)),
  buffer_ms integer not null default 120 check (buffer_ms between 40 and 1000),
  gain numeric(4,2) not null default 1.00 check (gain between 0 and 2),
  is_active boolean not null default false,
  keep_alive_enabled boolean not null default true,
  last_active_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Historial de estados de transmisión de audio
create table if not exists public.audio_stream_states (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.audio_rooms(code) on delete cascade,
  status text not null check (status in ('idle', 'capturing', 'streaming', 'paused', 'reconnecting', 'stopped', 'error')),
  source_label text,
  sample_rate integer not null default 48000 check (sample_rate in (24000, 44100, 48000)),
  channels smallint not null default 2 check (channels in (1, 2)),
  buffer_ms integer not null default 120 check (buffer_ms between 40 and 1000),
  bitrate_kbps numeric(8,2) default 0,
  peak_db numeric(6,2) default -96,
  sender_connected boolean not null default false,
  active_receivers integer not null default 0 check (active_receivers >= 0),
  error_message text,
  recorded_at timestamptz not null default now()
);

-- 3. Dispositivos conectados (PC emisora y celulares receptores)
create table if not exists public.connected_devices (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.audio_rooms(code) on delete cascade,
  client_id text not null check (char_length(client_id) between 4 and 128),
  role text not null check (role in ('sender', 'receiver')),
  device_label text not null check (char_length(device_label) between 1 and 120),
  browser_info text,
  output_sink_label text,
  bluetooth_ready boolean not null default false,
  wake_lock_active boolean not null default false,
  connection_state text not null default 'connected' check (connection_state in ('connected', 'reconnecting', 'disconnected')),
  latency_ms integer check (latency_ms is null or latency_ms >= 0),
  connected_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  disconnected_at timestamptz,
  unique (room_code, client_id)
);

-- 4. Registro de eventos operativos
create table if not exists public.transmission_events (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.audio_rooms(code) on delete cascade,
  client_id text,
  event_type text not null check (char_length(event_type) between 2 and 64),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Índices para consultas rápidas desde el panel
create index if not exists idx_audio_stream_states_room_time
  on public.audio_stream_states (room_code, recorded_at desc);

create index if not exists idx_connected_devices_room_state
  on public.connected_devices (room_code, connection_state, last_seen_at desc);

create index if not exists idx_transmission_events_room_time
  on public.transmission_events (room_code, created_at desc);

-- Trigger automático para updated_at
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_audio_rooms_updated_at on public.audio_rooms;
create trigger trg_audio_rooms_updated_at
  before update on public.audio_rooms
  for each row execute function public.set_updated_at();

-- Row Level Security (RLS)
alter table public.audio_rooms enable row level security;
alter table public.audio_stream_states enable row level security;
alter table public.connected_devices enable row level security;
alter table public.transmission_events enable row level security;

-- Políticas de denegación por defecto para clientes públicos (anon).
-- El acceso operativo pasa por el servidor Express autenticado con SUPABASE_SERVICE_ROLE_KEY.
-- Si más adelante usás Supabase Auth directo desde un cliente, agregá políticas por auth.uid().
drop policy if exists "deny_anon_audio_rooms" on public.audio_rooms;
create policy "deny_anon_audio_rooms" on public.audio_rooms
  for all to anon using (false) with check (false);

drop policy if exists "deny_anon_stream_states" on public.audio_stream_states;
create policy "deny_anon_stream_states" on public.audio_stream_states
  for all to anon using (false) with check (false);

drop policy if exists "deny_anon_connected_devices" on public.connected_devices;
create policy "deny_anon_connected_devices" on public.connected_devices
  for all to anon using (false) with check (false);

drop policy if exists "deny_anon_transmission_events" on public.transmission_events;
create policy "deny_anon_transmission_events" on public.transmission_events
  for all to anon using (false) with check (false);

-- Permisos explícitos para service_role (backend Express) — RLS sigue bloqueando a anon
grant usage on schema public to service_role;
grant all on table public.audio_rooms to service_role;
grant all on table public.audio_stream_states to service_role;
grant all on table public.connected_devices to service_role;
grant all on table public.transmission_events to service_role;
grant usage, select on all sequences in schema public to service_role;

drop policy if exists "allow_service_role_audio_rooms" on public.audio_rooms;
create policy "allow_service_role_audio_rooms" on public.audio_rooms
  for all to service_role using (true) with check (true);

drop policy if exists "allow_service_role_stream_states" on public.audio_stream_states;
create policy "allow_service_role_stream_states" on public.audio_stream_states
  for all to service_role using (true) with check (true);

drop policy if exists "allow_service_role_connected_devices" on public.connected_devices;
create policy "allow_service_role_connected_devices" on public.connected_devices
  for all to service_role using (true) with check (true);

drop policy if exists "allow_service_role_transmission_events" on public.transmission_events;
create policy "allow_service_role_transmission_events" on public.transmission_events
  for all to service_role using (true) with check (true);

-- Fuerza a PostgREST a recargar el caché de esquema inmediatamente (evita PGRST205)
notify pgrst, 'reload schema';
