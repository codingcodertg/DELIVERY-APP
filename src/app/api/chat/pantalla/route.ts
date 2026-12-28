import { NextResponse } from "next/server";
import { EVENTO_DE_PANTALLA, leePedido, type RespuestaDePantalla, type SenalDePantalla } from "@/lib/chat/pantalla";
import { pasesDe, quienComparte, sesionPropia, turnoDe } from "@/lib/chat/servidor/pase-de-pantalla";
import { pideRelevo } from "@/lib/chat/servidor/pantalla";
import { puertaDelChat, responde, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { emiteATemas, miembrosQueLoUsan } from "@/lib/chat/servidor/senal";

// ============================================================
// POST /api/chat/pantalla · Compartir pantalla: los avisos para que dos aparatos se encuentren. El vídeo no pasa por aquí.
// En CADA petición: sesión propia (nunca «Cambiar usuario»), miembro de esa conversación y con el chat encendido. Lo que va para
// una persona, solo si ella también lo es. Quién lo manda, qué sesión es y desde cuándo lo pone el servidor, y va firmado. No se guarda nada.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-pantalla", max: 120, lee: leePedido });
  if (!p.ok) return p.response;
  const x = p.datos, yo = p.auth.user.id, sb = p.auth.supabase;

  // La base contesta con la sesión de la persona; la lista (ensayo, bajas) la da el servidor.
  const [soy, conv, miembros] = await Promise.all([
    sb.rpc("chat_es_miembro", { p_conv: x.c }),
    sb.from("chat_conversaciones").select("archivado_en, solo_admin_publica").eq("id", x.c).maybeSingle(),
    miembrosQueLoUsan(x.c),
  ]);
  if (soy.error || conv.error) return respuestaDeError("chat/pantalla", soy.error ?? conv.error);
  if (!miembros) return responde("sin-conexion", 503);
  if (soy.data !== true || !conv.data || !miembros.includes(yo)) return responde("sin-permiso", 403);
  const { archivado_en, solo_admin_publica } = conv.data as { archivado_en: string | null; solo_admin_publica: boolean };
  if (archivado_en && x.accion !== "cierra") return responde("sin-permiso", 403);

  const emite = (para: readonly string[], s: SenalDePantalla) => emiteATemas(para, EVENTO_DE_PANTALLA, () => s);
  const bien = (r: RespuestaDePantalla = {}) => NextResponse.json({ ok: true, ...r });

  if (x.accion === "relevo") {
    // Solo con alguien compartiendo ahora aquí, y que siga siendo miembro.
    const q = quienComparte(x.pase, x.c);
    return q && miembros.includes(q) ? bien({ iceServers: await pideRelevo(yo) }) : responde("sin-permiso", 403);
  }
  if (x.accion === "cierra") {
    const s = sesionPropia(x.pase, yo, x.c);
    if (!s) return responde("sin-permiso", 403);
    await emite(miembros, { t: "cerrada", c: x.c, s, q: yo });
    return bien();
  }
  if (x.accion === "latido") {
    const turno = turnoDe(x.pase, yo, x.c, x.p);
    if (!turno) return responde("sin-permiso", 403);
    // En un canal de anuncios solo publica un admin: compartir la pantalla es publicar.
    if (solo_admin_publica) {
      const a = await sb.rpc("chat_admin_real");
      if (a.error) return respuestaDeError("chat/pantalla", a.error);
      if (a.data !== true) return responde("sin-permiso", 403);
    }
    const pases = pasesDe(turno);
    if (!pases || !(await emite(miembros, { t: "abierta", ...turno, r: pases.relevo }))) return responde("sin-conexion", 503);
    return bien({ miembros, s: turno.s, d: turno.d, ...pases });
  }
  if (!miembros.includes(x.para)) return responde("sin-permiso", 403);
  if (!(await emite([x.para], { t: "para-ti", c: x.c, s: x.s, q: yo, de: x.de, a: x.a, dato: x.dato }))) return responde("sin-conexion", 503);
  return bien();
}
