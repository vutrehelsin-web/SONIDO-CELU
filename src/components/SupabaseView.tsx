import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Database, RefreshCw, ShieldAlert } from 'lucide-react';
import {
  STREAM_STATUS_LABELS,
  type SupabaseOverview,
  type SupabaseStatus,
} from '../types';

const SUPABASE_PROJECT_REF = 'phmmgiavkdnfdqnolfda';
const SUPABASE_URL_VALUE = `https://${SUPABASE_PROJECT_REF}.supabase.co`;

export const SupabaseView: React.FC<{ activeRoomCode: string }> = ({ activeRoomCode }) => {
  const [status, setStatus] = useState<SupabaseStatus | null>(null);
  const [overview, setOverview] = useState<SupabaseOverview | null>(null);
  const [schemaSql, setSchemaSql] = useState('');
  const [loading, setLoading] = useState(true);
  const [testing, setTesting] = useState(false);
  const [testNote, setTestNote] = useState<string | null>(null);
  const [copiedSchema, setCopiedSchema] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, overviewRes, schemaRes] = await Promise.all([
        fetch('/api/supabase/status'),
        fetch(`/api/supabase/overview?room=${encodeURIComponent(activeRoomCode)}`),
        fetch('/api/supabase/schema'),
      ]);
      if (statusRes.ok) {
        setStatus((await statusRes.json()) as SupabaseStatus);
      }
      if (overviewRes.ok) {
        setOverview((await overviewRes.json()) as SupabaseOverview);
      }
      if (schemaRes.ok) {
        setSchemaSql(await schemaRes.text());
      }
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [activeRoomCode]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleTestWrite = async () => {
    setTesting(true);
    setTestNote(null);
    try {
      const res = await fetch('/api/supabase/test', { method: 'POST' });
      const data = (await res.json()) as SupabaseStatus;
      setStatus(data);
      setTestNote(data.message);
      if (data.writeVerified) {
        await loadData();
      }
    } catch {
      setTestNote('No se pudo ejecutar la verificación contra el servidor.');
    } finally {
      setTesting(false);
    }
  };

  const copyText = async (text: string, type: 'sql' | 'url') => {
    try {
      await navigator.clipboard.writeText(text);
      if (type === 'sql') {
        setCopiedSchema(true);
        window.setTimeout(() => setCopiedSchema(false), 2000);
      } else {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2000);
      }
    } catch {
      // Ignorar si falla clipboard
    }
  };

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleString('es-AR', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#1d222c] pb-5">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-50">
            Integración con Supabase
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            Registro persistente desde el servidor de cada estado de transmisión de audio y de los dispositivos conectados (PC emisora y celulares Bluetooth).
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-[#1d2430] text-xs font-medium text-slate-100 hover:bg-[#252d3c] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          <button
            type="button"
            disabled={testing || !status?.schemaReady}
            onClick={() => void handleTestWrite()}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-lg bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Database className="w-3.5 h-3.5" />
            {testing ? 'Probando...' : 'Probar escritura'}
          </button>
        </div>
      </div>

      {/* Estado actual y guía de secretos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        <section className="lg:col-span-6 rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-100">Estado de la conexión</h2>

          <dl className="divide-y divide-[#1f2430] text-sm">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-400">Variables en servidor</dt>
              <dd className={status?.configured ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {loading ? 'Consultando...' : status?.configured ? 'Configuradas' : 'Pendientes'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-400">Proyecto detectado</dt>
              <dd className="font-mono text-xs text-slate-200">
                {status?.projectRef || `Referencia: ${SUPABASE_PROJECT_REF}`}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-400">Tipo de clave en servidor</dt>
              <dd
                className={`font-mono text-xs font-medium ${
                  status?.keyKind === 'service_role' || status?.keyKind === 'secret'
                    ? 'text-emerald-400'
                    : status?.keyKind === 'anon' || status?.keyKind === 'publishable'
                      ? 'text-amber-400'
                      : 'text-slate-300'
                }`}
              >
                {status?.keyKind === 'service_role'
                  ? 'service_role (válida)'
                  : status?.keyKind === 'secret'
                    ? 'sb_secret (válida)'
                    : status?.keyKind === 'anon'
                      ? 'anon (pública — cambiar)'
                      : status?.keyKind === 'publishable'
                        ? 'publishable (pública — cambiar)'
                        : status?.keyKind === 'missing'
                          ? 'Sin configurar'
                          : 'No reconocida'}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-slate-400">Tablas del esquema</dt>
              <dd className={status?.schemaReady ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                {status?.schemaReady
                  ? 'Listas y verificadas'
                  : status?.missingTables && status.missingTables.length > 0
                    ? `Faltan ${status.missingTables.length} tablas (${status.errorCode || 'PGRST205'})`
                    : status?.errorCode === '42501'
                      ? 'Bloqueado por RLS (42501)'
                      : 'Falta ejecutar schema.sql'}
              </dd>
            </div>
          </dl>

          <p className="text-xs text-slate-300 leading-relaxed">
            {testNote || status?.message || 'Cargando estado de Supabase...'}
          </p>

          {status?.missingTables && status.missingTables.length > 0 && (
            <p className="text-[11px] font-mono text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-md px-3 py-2">
              Tablas pendientes: {status.missingTables.join(', ')}
            </p>
          )}

          <div className="rounded-lg bg-[#0d1015] border border-[#202633] p-4 space-y-2.5 text-xs text-slate-300 leading-relaxed">
            <p className="font-semibold text-slate-100 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
              Dónde cargar las claves de forma segura
            </p>
            <p className="text-slate-400">
              Abrí <strong>Settings → Secrets</strong> en AI Studio (o tus variables privadas del servidor) y cargá estas dos claves sin prefijo <code className="text-slate-200">VITE_</code>:
            </p>
            <div className="flex items-center justify-between gap-2 bg-[#13161c] border border-[#262c38] rounded-md px-3 py-2">
              <code className="font-mono text-[11px] text-slate-200 break-all">
                SUPABASE_URL={SUPABASE_URL_VALUE}
              </code>
              <button
                type="button"
                onClick={() => void copyText(SUPABASE_URL_VALUE, 'url')}
                className="text-emerald-400 hover:text-emerald-300 shrink-0 cursor-pointer"
                aria-label="Copiar URL de Supabase"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
            <p className="font-mono text-[11px] text-slate-300 bg-[#13161c] border border-[#262c38] rounded-md px-3 py-2">
              SUPABASE_SERVICE_ROLE_KEY=tu_clave_service_role
            </p>
            <p className="text-[11px] text-slate-500">
              Nota honesta sobre MCP: este entorno web no autentica servidores MCP externos. Los comandos <code className="text-slate-400">gemini mcp add</code> que pegaste son para tu Gemini CLI local y quedaron documentados en <code className="text-slate-400">supabase/mcp-setup.md</code>.
            </p>
          </div>
        </section>

        {/* Script SQL listo para copiar */}
        <section className="lg:col-span-6 rounded-xl bg-[#13161c] border border-[#222733] p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-100">Esquema SQL con RLS</h2>
              <p className="text-xs text-slate-400">
                Pegalo en <strong>SQL Editor</strong> dentro de tu proyecto Supabase y ejecutalo.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copyText(schemaSql, 'sql')}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-lg bg-[#1d2430] text-xs font-medium text-slate-100 hover:bg-[#252d3c] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {copiedSchema ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedSchema ? 'Copiado' : 'Copiar SQL'}
            </button>
          </div>

          <pre className="flex-1 max-h-[320px] overflow-auto rounded-lg bg-[#0d1015] border border-[#1f2430] p-4 text-[11px] font-mono text-slate-300 leading-relaxed whitespace-pre">
            {schemaSql || 'Cargando supabase/schema.sql...'}
          </pre>
        </section>
      </div>

      {/* Tablas en vivo de estados y dispositivos */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">
              Estados de transmisión ({activeRoomCode})
            </h2>
            <span className="font-mono tabular-nums text-xs text-slate-400">
              {overview?.states.length ?? 0} registros
            </span>
          </div>

          {!overview?.configured || !status?.schemaReady ? (
            <p className="text-xs text-slate-400 py-6">
              Cuando configures las variables de servidor y ejecutes <code className="text-slate-200">schema.sql</code>, acá se mostrarán todos los estados grabados en <code className="text-slate-200">audio_stream_states</code>.
            </p>
          ) : overview.states.length === 0 ? (
            <p className="text-xs text-slate-400 py-6">
              Todavía no hay registros para la sala {activeRoomCode}. Iniciá una captura o presioná <strong>Probar escritura</strong>.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-[#1f2430]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Estado</th>
                    <th className="py-2 pr-3 font-medium">Fuente</th>
                    <th className="py-2 pr-3 font-medium text-right">Celulares</th>
                    <th className="py-2 font-medium text-right">Fecha</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a1f29] text-slate-300">
                  {overview.states.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3 font-medium text-slate-100 whitespace-nowrap">
                        {STREAM_STATUS_LABELS[row.status] ?? row.status}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400 truncate max-w-[160px]">
                        {row.source_label || 'Sistema'}
                      </td>
                      <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                        {row.active_receivers}
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                        {formatTime(row.recorded_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-xl bg-[#13161c] border border-[#222733] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-100">
              Dispositivos registrados ({activeRoomCode})
            </h2>
            <span className="font-mono tabular-nums text-xs text-slate-400">
              {overview?.devices.length ?? 0} registros
            </span>
          </div>

          {!overview?.configured || !status?.schemaReady ? (
            <p className="text-xs text-slate-400 py-6">
              Los equipos emisores y celulares receptores quedarán registrados en <code className="text-slate-200">connected_devices</code> automáticamente en cada conexión y desconexión.
            </p>
          ) : overview.devices.length === 0 ? (
            <p className="text-xs text-slate-400 py-6">
              Aún no hay dispositivos registrados en la sala {activeRoomCode}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 border-b border-[#1f2430]">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Dispositivo</th>
                    <th className="py-2 pr-3 font-medium">Rol</th>
                    <th className="py-2 pr-3 font-medium">Estado</th>
                    <th className="py-2 font-medium text-right">Latencia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a1f29] text-slate-300">
                  {overview.devices.map((row) => (
                    <tr key={row.id}>
                      <td className="py-2.5 pr-3">
                        <div className="text-slate-100 font-medium truncate max-w-[160px]">
                          {row.device_label}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                          {row.output_sink_label || row.browser_info || 'Navegador'}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-400 whitespace-nowrap">
                        {row.role === 'sender' ? 'Emisor PC' : 'Receptor BT'}
                      </td>
                      <td className="py-2.5 pr-3 whitespace-nowrap">
                        <span className={row.connection_state === 'connected' ? 'text-emerald-400' : 'text-slate-500'}>
                          {row.connection_state === 'connected' ? 'Conectado' : 'Desconectado'}
                        </span>
                      </td>
                      <td className="py-2.5 text-right font-mono tabular-nums text-slate-300 whitespace-nowrap">
                        {row.latency_ms !== null ? `${row.latency_ms} ms` : '--'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
