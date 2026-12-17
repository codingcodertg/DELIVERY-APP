import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { ipDe, limita } from "@/lib/rate-limit";
import { validaRsvp } from "@/lib/posada/rsvp";

// ============================================================
// POST /api/posada/rsvp: confirmación de asistencia a la Posada 2026, desde la invitación pública. Sin sesión.
// Orden: límite por IP (holgado: los empleados de una tienda comparten IP) → tamaño → JSON → validación (honeypot:
// 200 sin guardar) → insert con la llave de servicio en public.posada_rsvp (migración 426; RLS sin políticas para anon).
// Si la tabla no existe todavía o la base falla: 503 y el formulario dice «intenta de nuevo». Nunca un falso «¡Confirmado!».
// Sin el wrapper de modo enseñanza a propósito: la invitación es pública y no tiene cookie de demo que respetar.
// ============================================================

const CUERPO_MAX = 2048;

function clienteDeServicio() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) return null;
  return createClient(url, llave, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function POST(req: Request) {
  const limite = await limita(req, { clave: "posada-rsvp", max: 60, ventanaSeg: 600 });
  if (!limite.ok) return NextResponse.json({ ok: false, error: "muchos" }, { status: 429 });

  const texto = await req.text().catch(() => "");
  if (!texto || texto.length > CUERPO_MAX) return NextResponse.json({ ok: false, error: "formato" }, { status: 400 });
  let cuerpo: unknown;
  try { cuerpo = JSON.parse(texto); } catch { return NextResponse.json({ ok: false, error: "formato" }, { status: 400 }); }

  const v = validaRsvp(cuerpo);
  if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
  if ("bot" in v) return NextResponse.json({ ok: true });

  const admin = clienteDeServicio();
  if (!admin) {
    console.error("[posada-rsvp] falta SUPABASE_SERVICE_ROLE_KEY");
    return NextResponse.json({ ok: false, error: "no-disponible" }, { status: 503 });
  }
  const ipHash = createHash("sha256").update(`posada-2026:${ipDe(req)}`).digest("hex").slice(0, 32);
  const { error } = await admin.from("posada_rsvp").insert({ nombre: v.nombre, asistencia: v.asistencia, ip_hash: ipHash });
  if (error) {
    console.error("[posada-rsvp] no se pudo guardar:", error.code ?? "", error.message);
    return NextResponse.json({ ok: false, error: "no-disponible" }, { status: 503 });
  }
  return NextResponse.json({ ok: true });
}
