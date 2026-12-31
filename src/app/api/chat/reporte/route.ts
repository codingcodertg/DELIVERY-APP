import { NextResponse } from "next/server";
import { leeAccionDeReporte } from "@/lib/chat/reportes";
import { puertaDelChat, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { emiteSenal } from "@/lib/chat/servidor/senal";

// ============================================================
// POST /api/chat/reporte · AccionDeReporte → { ok }. Los reportes de órdenes del canal privado (476): la tarjeta para confirmar, y
// editarla, guardarla en los expedientes, cancelarla, ligarle su orden o anular lo de una persona.
// Con la sesión de la persona: la base decide si es miembro, a quién puede reportar y qué orden es. La llave de servicio solo sirve
// para la señal (ids), y solo a los miembros. NADIE recibe aviso de esto: ni la persona reportada, ni el teléfono de los miembros.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Tarjeta = { tarjeta: string; tarjeta_seq?: number | string; conversacion: string; senal: string[] | null };

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-reporte", max: 30, lee: leeAccionDeReporte });
  if (!p.ok) return p.response;
  const d = p.datos, sb = p.auth.supabase;

  if (d.accion === "proponer" || d.accion === "anular") {
    const { data, error } = d.accion === "proponer"
      ? await sb.rpc("chat_reporte_proponer", { p_mensaje: d.mensaje, p_datos: d.datos })
      : await sb.rpc("chat_reporte_anular", { p_historial: d.historial, p_motivo: d.motivo });
    if (error) return respuestaDeError("chat/reporte", error);
    const f = (Array.isArray(data) ? data[0] : data) as Tarjeta | null;
    if (f) await emiteSenal(f.senal ?? [], d.accion === "proponer"
      ? { t: "mensaje", c: f.conversacion, m: f.tarjeta, s: Number(f.tarjeta_seq), a: null } : { t: "cambio", c: f.conversacion, m: f.tarjeta });
    return NextResponse.json({ ok: true });
  }

  const { data, error } = d.accion === "editar" ? await sb.rpc("chat_reporte_editar", { p_id: d.id, p_datos: d.datos, p_version: d.version })
    : d.accion === "guardar" ? await sb.rpc("chat_reporte_guardar", { p_id: d.id, p_version: d.version })
      : d.accion === "ligar" ? await sb.rpc("chat_reporte_ligar", { p_id: d.id, p_orden: d.orden })
        : await sb.rpc("chat_reporte_cancelar", { p_id: d.id });
  if (error) return respuestaDeError("chat/reporte", error);
  const senal = (data as string[] | null) ?? [];
  if (senal.length) {
    // De qué tarjeta es. Lo hecho ya está hecho: si esto falla, los demás la verán al volver a entrar.
    const { data: vista } = await sb.rpc("chat_reportes_ver", { p_ids: [d.id] });
    const r = (vista as { tarjeta_id: string; conversacion_id: string }[] | null)?.[0];
    if (r) await emiteSenal(senal, { t: "cambio", c: r.conversacion_id, m: r.tarjeta_id });
  }
  return NextResponse.json({ ok: true });
}
