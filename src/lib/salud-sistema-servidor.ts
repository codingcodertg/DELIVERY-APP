import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { emailConfigured } from "@/lib/email";
import {
  CHEQUEOS, MAPS_CACHE_FALLO_MS, MAPS_CACHE_OK_MS, esChequeo, evaluaAuth, evaluaBase, evaluaConexiones, evaluaCorreo,
  evaluaCron, evaluaErrores, evaluaMaps, evaluaTamano, peorNivel, type Chequeo, type IdDeChequeo, type Nivel, type ResumenDeLaBase,
} from "@/lib/salud-sistema";

// ============================================================
// Bot de salud (D-NEXT): las lecturas de verdad. SOLO SERVIDOR (llave de servicio, llave de Google).
//
// Pensado para el peor caso: Supabase colgado. Cada lectura tiene su propio tiempo máximo y nunca lanza, así que la
// ruta contesta en ~8 s con «base: fail» en vez de colgarse con la base. La caché de Google Maps vive en la base
// (fila «maps» de salud_sistema_estado, 397) para que valga entre instancias de Vercel; si la base no contesta, en
// memoria.
// ============================================================

/** 10 s: una función fría de Vercel más la base tardan a veces 4 s; 6 s daba falsas alarmas. */
const ESPERA_MS = 10_000;
const ESPERA_RESUMEN_MS = 10_000;
/** Lugar fijo y barato para geocodificar (una llamada «Geocoding», dentro de la cuota gratis de Google al mes). */
const LUGAR_DE_PRUEBA = "McAllen, TX";

export interface LecturaDeSalud {
  leidoEn: string;
  nivel: Nivel;
  chequeos: Chequeo[];
}

/** Cliente con la llave de servicio, sin el fetch de «modo enseñanza» (esto lo llama un bot, no una persona). */
export function clienteDeServicio(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return null;
  return createClient(url, llave, { auth: { persistSession: false, autoRefreshToken: false } });
}

const motivoDe = (e: unknown) => {
  const n = (e as { name?: string })?.name;
  if (n === "TimeoutError" || n === "AbortError") return "no respondió en 10 s";
  return "sin respuesta";
};

async function mideBase(sb: SupabaseClient | null) {
  const inicio = Date.now();
  if (!sb) return { ok: false, ms: 0, motivo: "faltan las variables de Supabase" };
  try {
    const { error } = await sb.from("cron_tickets").select("token", { head: true }).limit(1).abortSignal(AbortSignal.timeout(ESPERA_MS));
    const lento = !!error && /abort|timeout/i.test(`${error.message ?? ""} ${(error as { details?: string }).details ?? ""}`);
    return { ok: !error, ms: Date.now() - inicio, motivo: error ? (lento ? "no respondió en 10 s" : "error al leer") : null };
  } catch (e) {
    return { ok: false, ms: Date.now() - inicio, motivo: motivoDe(e) };
  }
}

async function mideAuth() {
  const inicio = Date.now();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return { ok: false, ms: 0, motivo: "faltan las variables de Supabase" };
  try {
    const r = await fetch(`${url.replace(/\/$/, "")}/auth/v1/health`, { headers: { apikey: llave }, cache: "no-store", signal: AbortSignal.timeout(ESPERA_MS) });
    return { ok: r.ok, ms: Date.now() - inicio, motivo: r.ok ? null : `respondió ${r.status}` };
  } catch (e) {
    return { ok: false, ms: Date.now() - inicio, motivo: motivoDe(e) };
  }
}

async function leeResumen(sb: SupabaseClient | null): Promise<{ datos: ResumenDeLaBase | null; motivo: string | null }> {
  if (!sb) return { datos: null, motivo: "faltan las variables de Supabase" };
  try {
    const { data, error } = await sb.rpc("salud_bot_resumen").abortSignal(AbortSignal.timeout(ESPERA_RESUMEN_MS));
    if (error) {
      const falta = error.code === "PGRST202" || /could not find the function|does not exist/i.test(error.message ?? "");
      return { datos: null, motivo: falta ? "falta aplicar la migración 397" : "la base no dio el resumen" };
    }
    const d = data as Partial<ResumenDeLaBase> | null;
    if (!d) return { datos: null, motivo: "la base no dio el resumen" };
    return {
      motivo: null,
      datos: {
        db_bytes: Number(d.db_bytes ?? 0), conexiones: Number(d.conexiones ?? 0), conexiones_max: Number(d.conexiones_max ?? 0),
        tablas: d.tablas ?? [], cron_fallas: d.cron_fallas ?? [], http_fallas: d.http_fallas ?? [], errores_hora: Number(d.errores_hora ?? 0),
      },
    };
  } catch (e) {
    return { datos: null, motivo: motivoDe(e) === "sin respuesta" ? "sin respuesta" : "no respondió en 10 s" };
  }
}

// ---- Google Maps, con caché -----------------------------------------------------------------------------------
let mapsEnMemoria: { chequeo: Chequeo; medidoEn: number } | null = null;
const vigente = (c: Chequeo, medidoEn: number) => Date.now() - medidoEn < (c.nivel === "ok" ? MAPS_CACHE_OK_MS : MAPS_CACHE_FALLO_MS);

async function mideMaps(sb: SupabaseClient | null, baseViva: boolean, forzar: boolean): Promise<Chequeo> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return evaluaMaps({ configurado: false });
  if (!forzar && mapsEnMemoria && vigente(mapsEnMemoria.chequeo, mapsEnMemoria.medidoEn)) return mapsEnMemoria.chequeo;
  if (!forzar && sb && baseViva) {
    try {
      const { data } = await sb.from("salud_sistema_estado").select("nivel, mensaje, que_hacer, medido_en").eq("id", "maps")
        .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
      if (data?.medido_en) {
        const c: Chequeo = { id: "maps", nivel: data.nivel as Nivel, mensaje: data.mensaje ?? "", queHacer: data.que_hacer ?? "" };
        const t = Date.parse(data.medido_en);
        if (vigente(c, t)) { mapsEnMemoria = { chequeo: c, medidoEn: t }; return c; }
      }
    } catch { /* sin caché de la base: se mide */ }
  }
  let c: Chequeo;
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(LUGAR_DE_PRUEBA)}&key=${key}`;
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(ESPERA_MS) });
    const j = (await r.json().catch(() => ({}))) as { status?: string; error_message?: string };
    c = evaluaMaps({ configurado: true, status: j.status ?? `HTTP ${r.status}`, error: j.error_message ?? null });
  } catch (e) {
    c = evaluaMaps({ configurado: true, motivoRed: motivoDe(e) });
  }
  mapsEnMemoria = { chequeo: c, medidoEn: Date.now() };
  if (sb && baseViva) {
    try {
      await sb.from("salud_sistema_estado").upsert({ id: "maps", nivel: c.nivel, mensaje: c.mensaje, que_hacer: c.queHacer, medido_en: new Date().toISOString() }, { onConflict: "id" })
        .abortSignal(AbortSignal.timeout(3000));
    } catch { /* la caché en memoria basta */ }
  }
  return c;
}

/** Corre los ocho chequeos. Nunca lanza. `forzarMaps` vuelve a preguntar a Google aunque haya caché. */
export async function correChequeos(opts: { forzarMaps?: boolean } = {}): Promise<LecturaDeSalud> {
  const sb = clienteDeServicio();
  const [base, auth, resumen] = await Promise.all([mideBase(sb), mideAuth(), leeResumen(sb)]);
  const maps = await mideMaps(sb, base.ok, !!opts.forzarMaps);
  const chequeos: Chequeo[] = [
    evaluaBase(base), evaluaAuth(auth), maps, evaluaCorreo(emailConfigured()),
    evaluaCron(resumen.datos, resumen.motivo), evaluaTamano(resumen.datos, resumen.motivo),
    evaluaConexiones(resumen.datos, resumen.motivo), evaluaErrores(resumen.datos, resumen.motivo),
  ];
  return { leidoEn: new Date().toISOString(), nivel: peorNivel(chequeos), chequeos };
}

// ---- Estado guardado (para avisar solo en cambios) y últimas lecturas ----------------------------------------------
/** El último nivel AVISADO de cada chequeo (columna `avisado`). Null si la base no contesta o falta la 397. */
export async function leeAvisados(sb: SupabaseClient): Promise<Partial<Record<IdDeChequeo, Nivel>> | null> {
  try {
    const { data, error } = await sb.from("salud_sistema_estado").select("id, avisado").abortSignal(AbortSignal.timeout(4000));
    if (error) return null;
    const out: Partial<Record<IdDeChequeo, Nivel>> = {};
    for (const f of data ?? []) if (esChequeo(f.id) && f.avisado) out[f.id] = f.avisado as Nivel;
    return out;
  } catch { return null; }
}

/** Guarda el nivel avisado de los chequeos dados (y su texto actual). No toca la caché de Maps. */
export async function guardaAvisados(sb: SupabaseClient, cs: readonly Chequeo[]): Promise<boolean> {
  if (!cs.length) return true;
  const ahora = new Date().toISOString();
  try {
    const filas = cs.map((c) => ({ id: c.id, avisado: c.nivel, cambiado_en: ahora, ...(c.id === "maps" ? {} : { nivel: c.nivel, mensaje: c.mensaje, que_hacer: c.queHacer, medido_en: ahora }) }));
    const { error } = await sb.from("salud_sistema_estado").upsert(filas, { onConflict: "id" }).abortSignal(AbortSignal.timeout(4000));
    return !error;
  } catch { return false; }
}

export async function guardaHistorial(sb: SupabaseClient, origen: "cron" | "bot" | "manual", l: LecturaDeSalud): Promise<void> {
  try {
    await sb.from("salud_sistema_historial").insert({ origen, nivel: l.nivel, chequeos: l.chequeos }).abortSignal(AbortSignal.timeout(4000));
  } catch { /* el historial es secundario */ }
}

export interface FilaDeHistorial { id: number; creado_en: string; origen: string; nivel: Nivel; chequeos: Chequeo[] }

export async function leeHistorial(sb: SupabaseClient, n = 48): Promise<{ filas: FilaDeHistorial[]; motivo: string | null }> {
  try {
    const { data, error } = await sb.from("salud_sistema_historial").select("id, creado_en, origen, nivel, chequeos")
      .order("creado_en", { ascending: false }).limit(n).abortSignal(AbortSignal.timeout(5000));
    if (error) return { filas: [], motivo: /does not exist|PGRST205|schema cache/i.test(error.message ?? "") ? "falta aplicar la migración 397" : "no se pudo leer" };
    return { filas: (data ?? []) as FilaDeHistorial[], motivo: null };
  } catch { return { filas: [], motivo: "la base no contesta" }; }
}

export { CHEQUEOS };
