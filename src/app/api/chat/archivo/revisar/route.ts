import { NextResponse } from "next/server";
import type { MotivoDeRevision } from "@/lib/chat/archivos";
import { ALMACEN_DEL_CHAT, TAMANO_MAXIMO_DE_ARCHIVO } from "@/lib/chat/contrato";
import { leeRuta, porQueNoPasa } from "@/lib/chat/servidor/archivo";
import { codigoDelAlmacen, noEstaEnElAlmacen } from "@/lib/chat/servidor/errores";
import { puertaDelChat, responde, respuestaDeError } from "@/lib/chat/servidor/puerta";
import { createAdminClient } from "@/lib/supabase/admin";

// ============================================================
// POST /api/chat/archivo/revisar { ruta } → { ruta, tipo, tamano }, o 422 { error, codigo, motivo }.
// Baja lo que se subió y mira los BYTES: que sean del tipo que se dijo y que una foto no lleve metadatos (el lugar donde se
// tomó). No arregla nada: rechaza. Hasta que esto dice que sí, la base no deja poner el archivo en un mensaje.
// La huella del objeto se toma ANTES de bajarlo y se entrega con el sí: si cambió mientras tanto, la base lo rechaza.
// Al log van solo códigos: ni nombres ni rutas.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface Fila { subido_por: string | null; tipo: string; estado: string }

export async function POST(req: Request) {
  const p = await puertaDelChat(req, {
    clave: "chat-archivo-revisar", max: 60, lee: (x) => leeRuta((x as { ruta?: unknown } | null)?.ruta),
  });
  if (!p.ok) return p.response;
  const ruta = p.datos;
  try {
    const admin = createAdminClient(), almacen = admin.storage.from(ALMACEN_DEL_CHAT);
    const { data, error } = await admin.from("chat_archivos_subidos").select("subido_por, tipo, estado").eq("ruta", ruta).maybeSingle();
    if (error) return respuestaDeError("chat/revisar", error);
    const fila = data as Fila | null;
    if (!fila || fila.subido_por !== p.auth.user.id) return responde("sin-permiso", 403);
    if (fila.estado !== "pendiente") return responde("no-valido", 409);

    const h = await admin.rpc("chat_huella_de_objeto", { p_ruta: ruta });
    if (h.error) return respuestaDeError("chat/revisar", h.error);
    const huella = typeof h.data === "string" && h.data ? h.data : null;

    let motivo: MotivoDeRevision | null = "no-esta", tamano = 0;
    if (huella) {
      const bajada = await almacen.download(ruta, {}, { cache: "no-store" });
      if (bajada.data) {
        tamano = bajada.data.size;
        // El tamaño, antes de copiar los bytes.
        motivo = tamano < 1 || tamano > TAMANO_MAXIMO_DE_ARCHIVO ? "tamano" : porQueNoPasa(new Uint8Array(await bajada.data.arrayBuffer()), fila.tipo);
      } else if (!noEstaEnElAlmacen(bajada.error)) {
        // No se pudo mirar: ni sí ni no. Sigue pendiente y se puede volver a pedir.
        console.error("[chat/revisar] sin bajar:", codigoDelAlmacen(bajada.error));
        return responde("sin-conexion", 500);
      }
    }

    const apunte = await admin.rpc("chat_archivo_revisado", {
      p_ruta: ruta, p_bien: motivo === null, p_tipo: fila.tipo, p_tamano: tamano, p_motivo: motivo, p_huella: huella,
    });
    // Otra revisión del mismo archivo llegó antes (ya no está pendiente): manda la suya, y aquí no se toca nada.
    if (apunte.error?.code === "55000") return responde("no-valido", 409);
    if (apunte.error) return respuestaDeError("chat/revisar", apunte.error);
    // Manda cómo QUEDÓ (true: revisado; false: rechazado), no lo que se pidió: la base rechaza lo que cambió mientras se miraba.
    if (apunte.data === true) return NextResponse.json({ ruta, tipo: fila.tipo, tamano });
    if (apunte.data !== false) return respuestaDeError("chat/revisar", null);

    // Se borra solo cuando la base ya lo dio por rechazado: así nunca desaparece uno que otra revisión aprobó.
    const quita = await almacen.remove([ruta]);
    if (quita.error) console.error("[chat/revisar] sin borrar:", codigoDelAlmacen(quita.error));
    return NextResponse.json({ error: "archivo-no-valido", codigo: "no-valido", motivo: motivo ?? "cambio" }, { status: 422 });
  } catch (e) {
    console.error("[chat/revisar]", (e as Error).name);
    return responde("sin-conexion", 500);
  }
}
