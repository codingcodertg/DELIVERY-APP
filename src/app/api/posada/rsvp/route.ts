import { createHmac } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { ipDe, limita } from "@/lib/rate-limit";
import { esRepetida, patronDeNombre, rsvpCerrado, topeAlcanzado, TOPES_DEL_RSVP, validaRsvp } from "@/lib/posada/rsvp";

// ============================================================
// POST /api/posada/rsvp: confirmación de asistencia a la Posada 2026, desde la invitación pública. Sin sesión.
// Orden: ¿ya cerró? → límite por IP (holgado: los empleados de una tienda comparten IP) → tamaño → JSON → validación
// (honeypot: 200 sin guardar) → tope por conexión contado en la tabla → ¿repetida? → insert con la llave de servicio en public.posada_rsvp
// (migración 426; RLS sin políticas para anon).
// El limitador deja pasar si falla; el de la tabla no: si no se puede contar, 503 y no se guarda.
// Si la tabla no existe todavía o la base falla: 503 y el formulario dice «intenta de nuevo». Nunca un falso «¡Confirmado!».
// Sin el wrapper de modo enseñanza a propósito: la invitación es pública y no tiene cookie de demo que respetar.
// ============================================================

const CUERPO_MAX = 2048;

const no = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status });

/** La IP nunca se guarda: solo un HMAC con una llave que solo tiene el servidor (sin ella no se puede deshacer). */
const huellaDeIp = (ip: string, llave: string) =>
  createHmac("sha256", `posada-rsvp:${llave}`).update(ip).digest("hex").slice(0, 32);

export async function POST(req: Request) {
  if (rsvpCerrado(new Date())) return no("cerrado", 410);
  const limite = await limita(req, { clave: "posada-rsvp", max: 60, ventanaSeg: 600 });
  if (!limite.ok) return no("muchos", 429);

  const texto = await req.text().catch(() => "");
  if (!texto || texto.length > CUERPO_MAX) return no("formato", 400);
  let cuerpo: unknown;
  try { cuerpo = JSON.parse(texto); } catch { return no("formato", 400); }

  const v = validaRsvp(cuerpo);
  if (!v.ok) return no(v.error, 400);
  if ("bot" in v) return NextResponse.json({ ok: true });

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) {
    console.error("[posada-rsvp] falta SUPABASE_SERVICE_ROLE_KEY");
    return no("no-disponible", 503);
  }
  const admin = createClient(url, llave, { auth: { autoRefreshToken: false, persistSession: false } });
  const ipHash = huellaDeIp(ipDe(req), llave);

  const filas = () => admin.from("posada_rsvp").select("id", { count: "exact", head: true });
  const desde = new Date(Date.now() - TOPES_DEL_RSVP.ventanaMs).toISOString();
  const [total, recientes, deEstaIp, mismoNombre] = await Promise.all([
    filas(), filas().gte("created_at", desde), filas().eq("ip_hash", ipHash),
    admin.from("posada_rsvp").select("nombre, asistencia").ilike("nombre", patronDeNombre(v.nombre)).order("created_at", { ascending: false }).limit(50),
  ]);
  if (total.count == null || deEstaIp.count == null || !mismoNombre.data) {
    const e = total.error ?? deEstaIp.error ?? mismoNombre.error;
    console.error("[posada-rsvp] no se pudo comprobar:", e?.code ?? "", e?.message ?? "");
    return no("no-disponible", 503);
  }
  // Señal, no puerta: el volumen de todos juntos nunca rechaza a un invitado.
  if ((recientes.count ?? 0) >= TOPES_DEL_RSVP.avisoRecientes) console.warn(`[posada-rsvp] muchas seguidas: ${recientes.count} en 10 minutos`);
  const tope = topeAlcanzado({ total: total.count, deEstaIp: deEstaIp.count });
  if (tope) {
    console.warn(`[posada-rsvp] tope alcanzado: ${tope}`);
    return no(tope, tope === "lleno" ? 409 : 429);
  }
  // La misma respuesta otra vez: se contesta igual que a una nueva (sin decir que ese nombre ya estaba) y no se repite.
  if (esRepetida(mismoNombre.data as { nombre: string; asistencia: string }[], v.nombre, v.asistencia)) return NextResponse.json({ ok: true });

  const { error } = await admin.from("posada_rsvp").insert({ nombre: v.nombre, asistencia: v.asistencia, ip_hash: ipHash });
  if (error) {
    console.error("[posada-rsvp] no se pudo guardar:", error.code ?? "", error.message);
    return no("no-disponible", 503);
  }
  return NextResponse.json({ ok: true });
}
