# Configuración de Supabase MCP y variables del servidor

Este entorno de construcción no ejecuta un cliente MCP interactivo ni autentica tu cuenta externa de Supabase. Podés usar los comandos que copiaste **en tu computadora local** con Gemini CLI si querés administrar tablas desde la terminal.

## 1. Conectar esta app al proyecto Supabase (servidor)

Cargá estas variables en **Settings → Secrets** (o en tu entorno privado del servidor; nunca con prefijo `VITE_` ni en el repositorio):

- `SUPABASE_URL`: `https://phmmgiavkdnfdqnolfda.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: copiá la clave `service_role` desde **Supabase Dashboard → Project Settings → API**.

Luego abrí **SQL Editor** en Supabase, pegá el contenido de `supabase/schema.sql` y ejecutalo.

## 2. Configurar MCP en Gemini CLI local (opcional)

```bash
gemini mcp add -t http supabase "https://mcp.supabase.com/mcp?project_ref=phmmgiavkdnfdqnolfda&features=docs%2Caccount%2Cdatabase%2Cdebugging%2Cdevelopment%2Cfunctions%2Cbranching%2Cfeedback%2Cnotebooks"
```

O en `.gemini/settings.json` local:

```json
{
  "mcpServers": {
    "supabase": {
      "httpUrl": "https://mcp.supabase.com/mcp?project_ref=phmmgiavkdnfdqnolfda&features=docs%2Caccount%2Cdatabase%2Cdebugging%2Cdevelopment%2Cfunctions%2Cbranching%2Cfeedback%2Cnotebooks"
    }
  }
}
```

Luego dentro de Gemini CLI ejecutá:

```
/mcp auth supabase
```
