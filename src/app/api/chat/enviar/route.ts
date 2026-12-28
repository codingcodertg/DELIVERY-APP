import { NextResponse } from "next/server";
import type { Enviado } from "@/lib/chat/contrato";
import { metaDelEnvio } from "@/lib/chat/meta";
import { leeEnvio } from "@/lib/chat/reglas";
import { programaAviso } from "@/lib/chat/servidor/avisos";
import { puertaDelChat, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { emiteSenal } from "@/lib/chat/servidor/senal";

// ============================================================
// POST /api/chat/enviar · Envio → Enviado. Guarda el mensaje (chat_enviar), señala a los miembros y programa el aviso.
// Reintentar con el mismo id no duplica: la base devuelve el mismo mensaje y a nadie a quien señalar.
// Con la sesión de la persona: la base decide. La llave de servicio solo sirve para la señal (ids) y el aviso.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** El aviso espera unos segundos después de responder: la función tiene que seguir viva. */
export const maxDuration = 60;

interface Fila { mensaje_id: string; mensaje_seq: number | string; enviado_en: string; senal: string[] | null }

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-enviar", max: 60, lee: leeEnvio });
  if (!p.ok) return p.response;
  const { conversacion_id, cuerpo, id, menciones = [], hilo_de, tambien_al_canal, adjuntos, registros, formato, reenviado_de } = p.datos;
  const yo = p.auth.user.id;

  const { data, error } = await p.auth.supabase.rpc("chat_enviar", {
    p_conv: conversacion_id, p_cuerpo: cuerpo, p_id: id, p_menciones: menciones,
    // Parte 2: solo si vienen. Sin ellos la llamada es la misma de siempre, esté o no aplicada la 443.
    ...(hilo_de ? { p_hilo_de: hilo_de } : {}), ...(tambien_al_canal ? { p_tambien_al_canal: true } : {}), ...(adjuntos ? { p_adjuntos: adjuntos } : {}),
    // Órdenes y rutas compartidas (solo tipo e ids), y las marcas de formato y de reenviado: meta.ts. Sin nada de eso, la llamada de siempre.
    ...(registros || formato || reenviado_de ? { p_meta: metaDelEnvio({ registros, formato, reenviado_de }) } : {}),
  });
  const fila = (Array.isArray(data) ? data[0] : data) as Fila | null | undefined;
  if (error || !fila) return respuestaDeError("chat/enviar", error);

  const seq = Number(fila.mensaje_seq);
  const senal = fila.senal ?? [];
  // Vacía: es un reintento del mismo envío, que ya se señaló y se avisó.
  if (senal.length) programaAviso({ conversacion_id, mensaje_id: fila.mensaje_id, seq, ...(hilo_de ? { hilo_de, tambien_al_canal } : {}) });
  await emiteSenal(senal, (uid) => ({
    t: "mensaje", c: conversacion_id, m: fila.mensaje_id, s: seq, a: yo, ...(uid !== yo && menciones.includes(uid) ? { x: 1 as const } : {}),
    ...(hilo_de ? { h: hilo_de } : {}), ...(tambien_al_canal ? { k: 1 as const } : {}),
  }));
  return NextResponse.json({ id: fila.mensaje_id, seq, creado_en: fila.enviado_en } satisfies Enviado);
}
