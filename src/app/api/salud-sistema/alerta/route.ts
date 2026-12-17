import { NextResponse } from "next/server";
import { correChequeos, clienteDeServicio, guardaAvisados, leeAvisados } from "@/lib/salud-sistema-servidor";
import { avisaEnCampana, botAutorizado } from "@/lib/salud-sistema-puerta";
import { cambiosDeEstado, correoDeAlerta, esChequeo, type IdDeChequeo } from "@/lib/salud-sistema";
import { duenoDeLosAvisos } from "@/lib/avisos-diarios";
import { proveedorDelEntorno } from "@/lib/mensajeria";
import { sitioPublico } from "@/lib/sitio";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;


/**
 * El bot de la laptop avisa aquí cuando un chequeo PASA a falla o se RECUPERA (D-NEXT). Solo manda ids: el texto del
 * correo lo arma el servidor con sus propias lecturas, y el destinatario es fijo (no es un relevo de correo).
 *
 * Pensado para Supabase colgado: el correo sale aunque la base no conteste si está `SALUD_ALERTA_CORREO`; sin esa
 * variable se busca el correo del dueño en Auth, que con la base caída puede fallar. La campana se intenta si la base
 * contesta, y solo para lo que no se había avisado ya (el cron de cada hora pudo haberlo puesto antes).
 */
export async function POST(req: Request) {
  if (!botAutorizado(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const cuerpo = (await req.json().catch(() => null)) as { fallan?: unknown; recuperados?: unknown } | null;
  const lista = (x: unknown): IdDeChequeo[] => Array.isArray(x) ? [...new Set(x.filter(esChequeo))].slice(0, 8) : [];
  const fallan = lista(cuerpo?.fallan);
  const recuperados = lista(cuerpo?.recuperados).filter((id) => !fallan.includes(id));
  if (!fallan.length && !recuperados.length) return NextResponse.json({ error: "nada que avisar" }, { status: 400 });

  const l = await correChequeos();
  const { asunto, texto } = correoDeAlerta({ fallan, recuperados, chequeos: l.chequeos, hubUrl: sitioPublico(req.url) });
  const sb = clienteDeServicio();

  let correo = "sin-destinatario";
  let to = process.env.SALUD_ALERTA_CORREO?.trim() || null;
  if (!to && sb) {
    try {
      const { data } = await sb.auth.admin.getUserById(duenoDeLosAvisos());
      to = data?.user?.email ?? null;
    } catch { /* base caída: sin correo del dueño */ }
  }
  if (to) {
    const r = await proveedorDelEntorno().correo(to, asunto, texto);
    correo = r.ok ? "enviado" : "dryRun" in r && r.dryRun ? "sin-proveedor" : "fallo";
  }

  let campana = 0;
  const base = l.chequeos.find((c) => c.id === "base");
  if (sb && base?.nivel !== "fail") {
    const antes = await leeAvisados(sb);
    if (antes) {
      const ids = new Set<IdDeChequeo>([...fallan, ...recuperados]);
      const ahora = l.chequeos.filter((c) => ids.has(c.id));
      const cambios = cambiosDeEstado(antes, ahora);
      campana = await avisaEnCampana(sb, cambios, l.chequeos);
      await guardaAvisados(sb, ahora.filter((c) => c.nivel !== "gris" && antes[c.id] !== c.nivel));
    }
  }
  return NextResponse.json({ ok: correo === "enviado", correo, campana }, { headers: { "Cache-Control": "no-store" } });
}
