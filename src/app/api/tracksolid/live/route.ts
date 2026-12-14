import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { configDeTracksolid } from "@/lib/tracksolid/api";
import { almacenEnSupabase, AlmacenNoDisponible, clienteDeServicioDeTracksolid } from "@/lib/tracksolid/almacen";
import { camionesDelDia } from "@/lib/tracksolid/camion-del-dia";
import { leeCamionesDelDia, leeChoferes } from "@/lib/tracksolid/camion-del-dia-servicio";
import { MINUTOS_SIN_SENAL, minutosDesde } from "@/lib/tracksolid/camiones";
import { posicionesDeCamiones } from "@/lib/tracksolid/posiciones";
import { puedePedirCamaras, urlDeVideoEnVivo } from "@/lib/tracksolid/video";
import { todayISO } from "@/lib/utils";

// ============================================================
// GET /api/tracksolid/live?driver=<id> — la URL del video en vivo de la troca que lleva hoy ese chofer.
//
// Solo admin y manager: la cámara de cabina graba al chofer. Nunca salen llaves ni token: solo la URL de la
// página de TrackSolid. Estados (`state`): live · no_truck · offline · wait · error · disabled.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIN_CACHE = { "Cache-Control": "no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const responde = (cuerpo: Record<string, unknown>, status = 200) => NextResponse.json(cuerpo, { status, headers: SIN_CACHE });

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const { data: yo, error } = await auth.supabase.from("profiles").select("role, permissions, module_access").eq("id", auth.user.id).maybeSingle();
  if (error) return responde({ error: "Could not check your access." }, 503);
  if (!puedePedirCamaras(yo as { role: string | null; permissions: string[] | null; module_access: string[] | null } | null)) return responde({ error: "Only admins and managers can see the truck cameras." }, 403);

  const driver = new URL(req.url).searchParams.get("driver") ?? "";
  if (!UUID.test(driver)) return responde({ error: "Invalid driver." }, 400);

  const config = configDeTracksolid();
  if (!config) return responde({ state: "disabled" });

  try {
    const db = clienteDeServicioDeTracksolid();
    const almacen = almacenEnSupabase(db);
    // Solo perfiles de chofer reales: el id pedido no puede ser cualquier persona.
    if (!(await leeChoferes(db)).has(driver)) return responde({ error: "Unknown driver." }, 404);
    const lectura = await leeCamionesDelDia(db, todayISO());
    const imei = camionesDelDia(lectura.habituales, lectura.delDia).get(driver)?.imei ?? null;
    if (!imei) return responde({ state: "no_truck" });
    const nombreEnAjustes = lectura.habituales.find((h) => h.imei === imei)?.device_name ?? null;

    const posiciones = await posicionesDeCamiones({ config, almacen, fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) });
    const camion = posiciones?.camiones.find((c) => c.imei === imei) ?? null;
    const truck = camion?.nombre ?? nombreEnAjustes ?? imei;
    const lastSeen = camion?.contactoEn ?? null;
    if (!camion || minutosDesde(lastSeen, Date.now()) > MINUTOS_SIN_SENAL) return responde({ state: "offline", truck, lastSeen });

    const r = await urlDeVideoEnVivo({ config, almacen, fetch: (url, init) => fetch(url, { ...init, cache: "no-store" }) }, imei, auth.user.id);
    if (r.estado === "ok") return responde({ state: "live", truck, lastSeen, url: r.url });
    if (r.estado === "espera") return responde({ state: "wait", truck, lastSeen, seconds: r.segundos });
    console.warn("[tracksolid] /live falló:", r.codigo);
    return responde({ state: "error", truck, lastSeen, code: r.codigo, message: r.mensaje });
  } catch (e) {
    if (e instanceof AlmacenNoDisponible) return responde({ state: "disabled" });
    console.warn("[tracksolid] /live falló:", e instanceof Error ? e.name : "error");
    return responde({ state: "error", code: -1, message: "unexpected error" });
  }
}
