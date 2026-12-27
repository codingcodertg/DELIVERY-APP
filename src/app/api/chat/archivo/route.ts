import { NextResponse } from "next/server";
import { porQueNoSeSube } from "@/lib/chat/archivos";
import { ALMACEN_DEL_CHAT } from "@/lib/chat/contrato";
import { VIDA_DEL_PASE_SEG, leeRuta } from "@/lib/chat/servidor/archivo";
import { codigoDelAlmacen, noEstaEnElAlmacen } from "@/lib/chat/servidor/errores";
import { puertaDelChat, responde, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { createAdminClient } from "@/lib/supabase/admin";

// ============================================================
// POST /api/chat/archivo { conversacion_id, tipo, tamano } → { ruta, token }: un pase para subir UN objeto, sin sobrescribir.
// GET  /api/chat/archivo?ruta=… → { url }: un pase de lectura de segundos.
// En las dos decide la base, con la sesión de la persona; la llave de servicio solo firma lo que la base ya dijo que sí.
// Lo subido no vale para nada hasta pasar por /api/chat/archivo/revisar.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIN_COPIA = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function leePedido(x: unknown): { conversacion_id: string; tipo: string; tamano: number } | null {
  if (!x || typeof x !== "object") return null;
  const { conversacion_id, tipo, tamano } = x as Record<string, unknown>;
  if (typeof conversacion_id !== "string" || !UUID.test(conversacion_id) || typeof tipo !== "string") return null;
  if (typeof tamano !== "number" || !Number.isSafeInteger(tamano) || porQueNoSeSube({ tipo, tamano })) return null;
  return { conversacion_id, tipo, tamano };
}

export async function POST(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-archivo", max: 60, lee: leePedido });
  if (!p.ok) return p.response;
  const { conversacion_id, tipo, tamano } = p.datos;
  const { data, error } = await p.auth.supabase.rpc("chat_archivo_nuevo", { p_conv: conversacion_id, p_tipo: tipo, p_tamano: tamano });
  const ruta = leeRuta(data);
  if (error || !ruta) return respuestaDeError("chat/archivo", error);
  try {
    // Sin opciones, a propósito: un pase que sobrescribe dejaría cambiar un archivo ya revisado.
    const pase = await createAdminClient().storage.from(ALMACEN_DEL_CHAT).createSignedUploadUrl(ruta);
    if (pase.data?.token) return NextResponse.json({ ruta, token: pase.data.token }, { headers: SIN_COPIA });
    console.error("[chat/archivo] sin pase de subida:", codigoDelAlmacen(pase.error));
  } catch (e) { console.error("[chat/archivo]", (e as Error).name); }
  return responde("sin-conexion", 500);
}

export async function GET(req: Request) {
  const p = await puertaDelChat(req, { clave: "chat-archivo-leer", lee: leeRuta, entrada: (r) => new URL(r.url).searchParams.get("ruta") });
  if (!p.ok) return p.response;
  const { data, error } = await p.auth.supabase.rpc("chat_puede_leer_archivo", { p_ruta: p.datos });
  if (error) return respuestaDeError("chat/archivo", error);
  // Ajeno, borrado o inexistente: la misma respuesta.
  const no = () => responde("sin-permiso", 404, SIN_COPIA);
  if (data !== true) return no();
  try {
    const pase = await createAdminClient().storage.from(ALMACEN_DEL_CHAT).createSignedUrl(p.datos, VIDA_DEL_PASE_SEG);
    if (pase.data?.signedUrl) return NextResponse.json({ url: pase.data.signedUrl }, { headers: SIN_COPIA });
    if (noEstaEnElAlmacen(pase.error)) return no();
    console.error("[chat/archivo] sin pase de lectura:", codigoDelAlmacen(pase.error));
  } catch (e) { console.error("[chat/archivo]", (e as Error).name); }
  return responde("sin-conexion", 500, SIN_COPIA);
}
