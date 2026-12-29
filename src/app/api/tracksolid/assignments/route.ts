import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { tieneAccesoAEntregas } from "@/lib/constants";
import { createAdminClient } from "@/lib/supabase/admin";
import { configDeTracksolid } from "@/lib/tracksolid/api";
import { almacenEnSupabase, AlmacenNoDisponible, clienteDeServicioDeTracksolid } from "@/lib/tracksolid/almacen";
import { puedeVerCamiones } from "@/lib/tracksolid/camiones";
import { accionDeRutaValida, camionesDelDia, camionHabitualDe, fechaValida, peticionValida, planDeCamion, puedeVerPosicionDeChoferes, rutaDeDueno, type PasoDeCamion } from "@/lib/tracksolid/camion-del-dia";
import { faltaLaTabla, leeCamionesDelDia, leeChoferes, leeChoferesEnTurno, leeRutasTemporales, renombraCamionesDeRuta, sueltaCamionesDeRuta, TABLA_DE_RUTAS } from "@/lib/tracksolid/camion-del-dia-servicio";
import { posicionesDeCamiones, type PosicionDeCamion } from "@/lib/tracksolid/posiciones";
import { todayISO } from "@/lib/utils";
import type { UserRole } from "@/lib/types";

// ============================================================
// /api/tracksolid/assignments — qué camión lleva cada chofer un día, y dónde está ese camión (D-903).
//
// GET ?date=YYYY-MM-DD[&live=1]
//   Quién: cualquiera con el módulo de Entregas. Qué ve cada uno:
//     · el camión de cada chofer ese día (el NOMBRE del camión): todos; un chofer, solo el suyo;
//     · la lista de camiones para elegir (`trucks`) y `canAssign`: solo quien planifica rutas;
//     · con `live=1` y SOLO para hoy, la posición del camión de cada chofer (`positions`): los mismos que ya
//       pueden leer la posición del teléfono del chofer (`driver_locations`: admin, logística, gerencia,
//       almacén; el chofer, la suya) — y solo de choferes CON EL TURNO ABIERTO. El rastreo de una persona
//       es de su turno (043): fuera de turno, su camión no la sitúa. (Quien planifica sigue viendo todos
//       los camiones, como camiones, en /api/tracksolid/trucks — D-900.)
//   Nunca salen de aquí las llaves de TrackSolid ni el token.
//
// PUT { date, driver_id, imei | null | "usual", swap? }
//   Quién: quien planifica rutas (Entregas + `route_plan`), comprobado aquí y no en el navegador.
//   Un camión no va con dos choferes el mismo día: si lo lleva otro, 409 con quién — y con `swap: true`
//   se intercambian. Escribe con `createAdminClient`, que en modo enseñanza no toca la base (D-626).
//   Con `route` en vez de `driver_id`, para una ruta temporal (472): misma regla, mismo conflicto. En las respuestas
//   sale con `driverId: "route:<nombre>"`. Una ruta no es una persona: nunca lleva posición.
//
// POST { action: "rename_route", from, to } | { action: "release_route", route, date }
//   El camión sigue a la ruta temporal que cambia de nombre, y se suelta cuando la ruta se vacía o se quita.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SIN_CACHE = { "Cache-Control": "no-store" };

type Perfil = { role: UserRole; permissions: string[] | null; module_access: string[] | null };

async function quienLlama(): Promise<{ ok: true; id: string; perfil: Perfil } | { ok: false; response: NextResponse }> {
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const { data: yo, error } = await auth.supabase.from("profiles").select("role, permissions, module_access").eq("id", auth.user.id).maybeSingle();
  if (error) return { ok: false, response: NextResponse.json({ error: "Could not check your access." }, { status: 503 }) };
  const perfil = yo ? { role: yo.role as UserRole, permissions: yo.permissions as string[] | null, module_access: yo.module_access as string[] | null } : null;
  if (!perfil || !tieneAccesoAEntregas(perfil)) return { ok: false, response: NextResponse.json({ error: "Deliveries access is required." }, { status: 403 }) };
  return { ok: true, id: auth.user.id, perfil };
}

/** El nombre de cada camión: el de TrackSolid si se leyó; si no, el que se guardó al enlazarlo; si no, su IMEI. */
function nombresDeCamiones(posiciones: PosicionDeCamion[], enlaces: { imei: string; device_name: string | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const e of enlaces) out.set(e.imei, e.device_name || e.imei);
  for (const p of posiciones) out.set(p.imei, p.nombre || out.get(p.imei) || p.imei);
  return out;
}

export async function GET(request: Request) {
  const quien = await quienLlama();
  if (!quien.ok) return quien.response;
  const url = new URL(request.url);
  const fecha = url.searchParams.get("date");
  if (!fechaValida(fecha)) return NextResponse.json({ error: "Invalid date." }, { status: 400 });

  const config = configDeTracksolid();
  if (!config) return NextResponse.json({ enabled: false }, { headers: SIN_CACHE });

  try {
    const db = clienteDeServicioDeTracksolid();
    const [lectura, delDia, choferes] = await Promise.all([
      posicionesDeCamiones({ config, almacen: almacenEnSupabase(db), fetch: (u, init) => fetch(u, { ...init, cache: "no-store" }) }),
      leeCamionesDelDia(db, fecha),
      leeChoferes(db),
    ]);
    const posiciones = lectura?.camiones ?? [];
    const nombres = nombresDeCamiones(posiciones, delDia.habituales);
    const resueltos = camionesDelDia(delDia.habituales, delDia.delDia);
    const esChofer = quien.perfil.role === "driver";
    const planifica = puedeVerCamiones(quien.perfil);

    const assignments = [...resueltos].flatMap(([driverId, c]) => {
      const driver = rutaDeDueno(driverId) ?? choferes.get(driverId);
      if (!driver || (esChofer && driverId !== quien.id)) return [];
      const usual = camionHabitualDe(delDia.habituales, driverId);
      return [{ driverId, driver, imei: c.imei, truck: c.imei ? nombres.get(c.imei) ?? c.imei : null, origin: c.origen, usualImei: usual, usualTruck: usual ? nombres.get(usual) ?? usual : null }];
    });

    const cuerpo: Record<string, unknown> = { enabled: true, date: fecha, canAssign: planifica && delDia.hayTablaDelDia, canAssignRoutes: planifica && delDia.hayTablaDeRutas, assignments };
    if (planifica) {
      cuerpo.trucks = [...nombres].map(([imei, name]) => ({ imei, name, usualDriverId: delDia.habituales.find((h) => h.imei === imei)?.driver_id ?? null })).sort((a, b) => a.name.localeCompare(b.name));
    }
    // La posición: solo hoy, solo a quien ya lee la del teléfono, y solo de choferes en turno.
    if (url.searchParams.get("live") === "1" && fecha === todayISO()) {
      const veATodos = puedeVerPosicionDeChoferes(quien.perfil.role);
      const enTurno = veATodos || esChofer ? await leeChoferesEnTurno(db) : new Set<string>();
      const porImei = new Map(posiciones.map((p) => [p.imei, p]));
      cuerpo.positions = assignments.flatMap((a) => {
        if (!a.imei || rutaDeDueno(a.driverId) != null || !enTurno.has(a.driverId) || !(veATodos || (esChofer && a.driverId === quien.id))) return [];
        const p = porImei.get(a.imei);
        return p ? [{ driverId: a.driverId, ...p }] : [];
      });
      cuerpo.fetchedAt = lectura ? new Date(lectura.leidoEn).toISOString() : null;
      cuerpo.delayed = !lectura || lectura.atrasado;
    }
    return NextResponse.json(cuerpo, { headers: SIN_CACHE });
  } catch (e) {
    if (e instanceof AlmacenNoDisponible) return NextResponse.json({ enabled: false }, { headers: SIN_CACHE });
    console.warn("[tracksolid] /assignments falló:", e instanceof Error ? e.message : "error");
    return NextResponse.json({ error: "Could not read the truck assignments." }, { status: 503, headers: SIN_CACHE });
  }
}

/** Un paso del plan, en la tabla que toca: la 261 para un chofer, la 472 para una ruta temporal. */
function daElPaso(db: ReturnType<typeof createAdminClient>, day: string, paso: PasoDeCamion, quien: string) {
  const ruta = rutaDeDueno(paso.driver_id);
  const sello = { updated_at: new Date().toISOString(), updated_by: quien };
  if (ruta != null) {
    // Sin habitual, «sin camión» no necesita decirse con una fila: se quita.
    return paso.op === "quita" || paso.imei == null
      ? db.from(TABLA_DE_RUTAS).delete().eq("day", day).eq("route", ruta)
      : db.from(TABLA_DE_RUTAS).upsert({ day, route: ruta, imei: paso.imei, ...sello }, { onConflict: "day,route" });
  }
  return paso.op === "quita"
    ? db.from("truck_day_assignments").delete().eq("day", day).eq("driver_id", paso.driver_id)
    : db.from("truck_day_assignments").upsert({ day, driver_id: paso.driver_id, imei: paso.imei, ...sello }, { onConflict: "day,driver_id" });
}

export async function POST(request: Request) {
  const quien = await quienLlama();
  if (!quien.ok) return quien.response;
  if (!puedeVerCamiones(quien.perfil)) return NextResponse.json({ error: "Route planning access is required." }, { status: 403 });
  const v = accionDeRutaValida(await request.json().catch(() => null));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
  try {
    const db = createAdminClient();
    const rutas = await leeRutasTemporales(db);
    const a = v.accion;
    let error: { code?: string } | null;
    if (a.accion === "renombra") {
      // La lista de rutas ya tiene que decir el nombre nuevo y no el viejo: si no se guardó, el camión no se mueve.
      if (!rutas.includes(a.a) || rutas.includes(a.de)) return NextResponse.json({ error: "That route was not renamed." }, { status: 409 });
      ({ error } = await renombraCamionesDeRuta(db, a.de, a.a));
    } else ({ error } = await sueltaCamionesDeRuta(db, a.ruta, a.fecha, todayISO(), rutas.includes(a.ruta)));
    // Sin la 472 no hay camión que mover: no es un error.
    if (error && !faltaLaTabla(error)) return NextResponse.json({ error: "Could not update the route's truck." }, { status: 500 });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not update the route's truck." }, { status: 503 });
  }
}

export async function PUT(request: Request) {
  const quien = await quienLlama();
  if (!quien.ok) return quien.response;
  if (!puedeVerCamiones(quien.perfil)) return NextResponse.json({ error: "Route planning access is required." }, { status: 403 });

  const v = peticionValida(await request.json().catch(() => null));
  if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });

  let db;
  try { db = createAdminClient(); } catch { return NextResponse.json({ error: "Not available on this installation." }, { status: 503 }); }

  try {
    const [delDia, choferes, guardadas] = await Promise.all([
      leeCamionesDelDia(db, v.fecha),
      leeChoferes(db),
      // Lo último que se leyó de TrackSolid, de la base: para los nombres y para saber qué camiones existen. No llama fuera.
      almacenEnSupabase(db).leePosiciones().catch(() => null),
    ]);
    if (!delDia.hayTablaDelDia) return NextResponse.json({ error: "Per-day truck assignment is not available yet." }, { status: 503 });
    const ruta = rutaDeDueno(v.peticion.driverId);
    if (ruta != null) {
      if (!delDia.hayTablaDeRutas) return NextResponse.json({ error: "Trucks for temporary routes are not available yet." }, { status: 503 });
      // Un nombre que es de un chofer no es una ruta temporal: su camión va por su id.
      if (!(await leeRutasTemporales(db)).includes(ruta) || [...choferes.values()].includes(ruta)) return NextResponse.json({ error: "That route does not exist." }, { status: 400 });
    } else if (!choferes.has(v.peticion.driverId)) return NextResponse.json({ error: "That driver does not exist." }, { status: 400 });
    const nombres = nombresDeCamiones(guardadas?.camiones ?? [], delDia.habituales);
    const imei = v.peticion.imei;
    if (typeof imei === "string" && imei !== "usual" && !nombres.has(imei)) return NextResponse.json({ error: "That truck does not exist." }, { status: 400 });

    const plan = planDeCamion(delDia.habituales, delDia.delDia, v.peticion);
    if (!plan.ok) {
      const c = plan.conflicto;
      return NextResponse.json({
        error: "That truck is already taken that day.",
        conflict: { driverId: c.driverId, driver: rutaDeDueno(c.driverId) ?? choferes.get(c.driverId) ?? "another driver", imei: c.imei, truck: nombres.get(c.imei) ?? c.imei, inReturn: c.aCambio ? nombres.get(c.aCambio) ?? c.aCambio : null },
      }, { status: 409 });
    }
    for (const paso of plan.pasos) {
      const res = await daElPaso(db, v.fecha, paso, quien.id);
      if (res.error) {
        // 23505: el índice único, o la red entre las dos tablas (472) — otra persona dio ese camión hace un instante.
        if (String(res.error.code) === "23505") return NextResponse.json({ error: "That truck was just given to someone else. Reload and try again." }, { status: 409 });
        return NextResponse.json({ error: "Could not save the truck." }, { status: 500 });
      }
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Could not save the truck." }, { status: 503 });
  }
}
