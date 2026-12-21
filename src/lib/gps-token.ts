import { createHmac, timingSafeEqual } from "node:crypto";

// ============================================================
// D-838: la subida DIRECTA de posiciones desde la app Android (APK 7).
//
// Con el teléfono bloqueado Android congela la página de la app y las posiciones llegaban al servidor con 20+ minutos de
// retraso (medido el 2026-11-04: mediana 23 min). Ahora la parte nativa las sube sola a /api/gps/ingest. La página no
// está viva para renovar la sesión de Supabase, así que la subida va con una LLAVE DEL TURNO: firmada con un secreto del
// servidor, dice qué chofer es y hasta cuándo vale. Solo sirve para escribir posiciones de ese chofer.
// ============================================================

// Secreto propio: GPS_TOKEN_SECRET. Mientras no esté puesto en Vercel se usa, como antes, la llave de servicio de
// Supabase, pero eso no debe ser permanente (esa llave da acceso total a la base): se avisa UNA vez por proceso.
let avisadoSinSecretoGps = false;
const secreto = (): string => {
  if (process.env.GPS_TOKEN_SECRET) return process.env.GPS_TOKEN_SECRET;
  if (!avisadoSinSecretoGps) {
    avisadoSinSecretoGps = true;
    console.warn("[gps-token] Falta GPS_TOKEN_SECRET: se firman las llaves con la llave de servicio de Supabase (respaldo). Ponla en Vercel.");
  }
  return process.env.SUPABASE_SERVICE_ROLE_KEY || "";
};
const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64url");
const firma = (payload: string, clave: string) => createHmac("sha256", clave).update(payload).digest("base64url");

/** Horas que vale una llave: un turno largo y algo más. La app pide otra cada vez que vuelve al frente. */
export const HORAS_DE_LA_LLAVE = 18;

export function firmaLlaveDeGps(driverId: string, ahoraMs = Date.now(), clave = secreto()): { token: string; expira: number } {
  if (!clave) throw new Error("Sin secreto para firmar la llave de GPS.");
  const expira = ahoraMs + HORAS_DE_LA_LLAVE * 3_600_000;
  const payload = b64(JSON.stringify({ d: driverId, e: expira }));
  return { token: `${payload}.${firma(payload, clave)}`, expira };
}

/**
 * Claves con las que se aceptan llaves. TRANSICIÓN, quitar después del 2026-12-02: las llaves firmadas con la llave de
 * servicio (antes de poner GPS_TOKEN_SECRET) siguen en los teléfonos hasta 18 h. Así que, con GPS_TOKEN_SECRET puesto,
 * también se aceptan las firmadas con SUPABASE_SERVICE_ROLE_KEY. Después del 2026-12-02 se borra ese respaldo y solo
 * vale GPS_TOKEN_SECRET.
 */
const clavesQueSeAceptan = (): string[] => {
  const nueva = process.env.GPS_TOKEN_SECRET;
  if (!nueva) return [secreto()];
  const vieja = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return vieja && vieja !== nueva ? [nueva, vieja] : [nueva];
};

/**
 * El chofer de una llave válida y vigente; null si está mal firmada, caducada o rota.
 * Si se pasa `clave`, solo se verifica contra esa clave (para pruebas).
 */
export function verificaLlaveDeGps(token: string | null | undefined, ahoraMs = Date.now(), clave?: string): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const dada = Buffer.from(sig);
  const claves = clave !== undefined ? [clave] : clavesQueSeAceptan();
  const firmaValida = claves.some((c) => {
    if (!c) return false;
    const esperada = Buffer.from(firma(payload, c));
    return esperada.length === dada.length && timingSafeEqual(esperada, dada);
  });
  if (!firmaValida) return null;
  try {
    const { d, e } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { d?: unknown; e?: unknown };
    if (typeof d !== "string" || !d || typeof e !== "number" || e < ahoraMs) return null;
    return d;
  } catch { return null; }
}

export interface FilaDePosicion {
  driver_id: string; lat: number; lng: number; accuracy_m: number | null; speed_mps: number | null;
  heading: number | null; battery_pct: number | null; recorded_at: string;
}

/**
 * Las formas de cuerpo que se aceptan (APK 15, GPS en lotes):
 *  - `{ fixes: [...] }` — la de siempre: la APK 7-14 (un punto o una cola) y la APK 15 (un lote cada ~45 s);
 *  - `[...]` — un arreglo pelado;
 *  - `{ lat, lng, ... }` — un punto suelto.
 * Todas terminan en UNA sola inserción.
 */
export function puntosDelCuerpo(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== "object") return [];
  const fixes = (body as { fixes?: unknown }).fixes;
  if (Array.isArray(fixes)) return fixes;
  if (fixes === undefined && "lat" in body && "lng" in body) return [body];
  return [];
}

/** Como mucho, posiciones por envío; la app manda lotes de 200. */
export const MAX_POR_ENVIO = 500;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/**
 * Lo que la app manda → filas para `driver_locations`. Se queda solo con lo que tiene sentido: coordenadas válidas, una
 * precisión de GPS (≤ 65 m, como el filtro de la web, D-835), y una hora de captura ni del futuro ni de hace más de 3
 * días (una cola vieja que alguien encontró en un cajón no pinta un recorrido de la semana pasada).
 */
export function filasDeIngesta(driverId: string, body: unknown, ahoraMs = Date.now()): FilaDePosicion[] {
  const fixes = puntosDelCuerpo(body);
  const out: FilaDePosicion[] = [];
  for (const f of fixes.slice(0, MAX_POR_ENVIO)) {
    // Un elemento que no es objeto (null, número…) se salta: antes reventaba fuera del try → 500 y la app reintentaba sin fin.
    if (!f || typeof f !== "object" || Array.isArray(f)) continue;
    const o = f as Record<string, unknown>;
    const lat = num(o.lat), lng = num(o.lng);
    if (lat == null || lng == null || Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) continue;
    const acc = num(o.accuracy_m);
    if (acc != null && acc > 65) continue;
    const t = Date.parse(String(o.recorded_at ?? ""));
    if (!Number.isFinite(t) || t > ahoraMs + 5 * 60_000 || t < ahoraMs - 3 * 86_400_000) continue;
    const bat = num(o.battery_pct);
    out.push({
      driver_id: driverId, lat, lng, accuracy_m: acc, speed_mps: num(o.speed_mps), heading: num(o.heading),
      battery_pct: bat == null ? null : Math.max(0, Math.min(100, Math.round(bat))), recorded_at: new Date(t).toISOString(),
    });
  }
  return out;
}
