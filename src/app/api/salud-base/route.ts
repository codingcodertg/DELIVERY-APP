import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 15;

/** Cuánto esperamos a la base antes de darla por caída. */
const ESPERA_DE_LA_BASE_MS = 6000;

/**
 * ¿Contesta la base? (2026-12-10). La vigila un monitor de fuera (UptimeRobot, cada 5 min): si esto no da 200, le
 * avisa al dueño. Tiene que vivir FUERA de Supabase porque pg_cron se muere con la base cuando el proyecto se cuelga.
 *
 * Una lectura mínima por la API REST (una fila de `cron_tickets`, solo la cabecera) con la llave de servicio, cortada a
 * los 6 s. No pasa por el middleware de sesión (las rutas /api se saltan en `updateSession`), así
 * que un cuelgue de Supabase se ve aquí como 503 y no como el 504 del middleware. No devuelve ningún dato de la base.
 */
export async function GET() {
  const inicio = Date.now();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return responde(false, inicio, "sin-config");
  try {
    const base = createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await base.from("cron_tickets").select("token", { head: true }).limit(1)
      .abortSignal(AbortSignal.timeout(ESPERA_DE_LA_BASE_MS));
    return responde(!error, inicio, error ? "error" : undefined);
  } catch {
    return responde(false, inicio, "sin-respuesta");
  }
}

function responde(ok: boolean, inicio: number, motivo?: string) {
  return NextResponse.json(
    { ok, ms: Date.now() - inicio, ...(motivo ? { motivo } : {}) },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
