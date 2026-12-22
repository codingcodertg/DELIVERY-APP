import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { errorAlCliente } from "@/lib/api-error";
import { filasDeIngesta, verificaLlaveDeGps } from "@/lib/gps-token";
import { corteDelChofer } from "@/lib/corte-del-gps-servidor";
import { despuesDelCorte, diaDelPunto, esLaHoraDeLaTienda, pasoLasSiete } from "@/lib/corte-del-gps";
import { guardaAcotado } from "@/lib/mapa-acotado";
import { turnoAutomaticoVencido, turnoEnciendeElGps } from "@/lib/turno-automatico";
import { instanteDePared } from "@/lib/recruiting/hora-de-brownsville";
import { isoInTZ } from "@/lib/utils";

// D-838: donde la app Android sube las posiciones SOLA, sin la página (que Android congela con el teléfono bloqueado).
// Sin sesión: se autentica con la llave del turno (`/api/gps/token`), que solo deja escribir posiciones de su chofer.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// D-990: cliente de servicio CRUDO, no el cliente admin envuelto. Este punto se autentica con la llave del turno del chofer
// (no con la sesión del navegador), así que la cookie del modo enseñanza no tiene nada que decir aquí. Con el cliente
// envuelto, un teléfono que se quedó en práctica perdía TODAS sus posiciones (403 «ENSENANZA» que la app reintentaba sin
// fin: 486 rechazos en 3 h el 11 nov, Ernesto).
function servicio() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const llave = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !llave) throw new Error("Missing Supabase service configuration.");
  return createClient(url, llave, { auth: { autoRefreshToken: false, persistSession: false } });
}

interface Turno { started_at: string; ended_at: string | null; note: string | null }
/** Lo que se sabe de sus turnos. `vencido`: el abierto es de OTRO día y hoy no ha vuelto a empezar. */
interface EstadoDelTurno { turnos: Turno[]; vencido: boolean }

/** Los segundos que un punto puede ir por delante de la entrada: el mismo margen que la página (`useLiveLocation`). */
const MARGEN_DE_ENTRADA_MS = 60_000;
/** ¿Se capturó DENTRO de un turno: el abierto, o uno que se cerró después de ese instante? */
const enUnTurno = (t: number, turnos: readonly Turno[]) =>
  turnos.some((s) => t >= Date.parse(s.started_at) - MARGEN_DE_ENTRADA_MS && (!s.ended_at || t <= Date.parse(s.ended_at)));

/**
 * Los turnos de este chofer que pueden cubrir lo que se acepta (3 días, `filasDeIngesta`). La llave vale 18 h, más que el turno:
 * si se cierra desde otro aparato, el teléfono bloqueado sigue mandando toda la noche. Y si el abierto es de otro día, lo cierra
 * la página, que con el teléfono bloqueado está congelada: es la misma regla que en el teléfono (`turnoEnciendeElGps`).
 *
 * `null` = no se pudo leer: el punto se guarda (un fallo nuestro no borra el recorrido de un día). Una entrada marcada sin señal
 * no llega por aquí: esos puntos los sube la página, con su cola (`useLiveLocation`, `sinRed`).
 *
 * Se recuerda un rato por chofer (la APK 14 manda cada punto por separado): con un turno que vale, 60 s; si no, 15 s, para no
 * perder el arranque de la mañana.
 */
const TURNOS = new Map<string, EstadoDelTurno & { hasta: number }>();
async function estadoDelTurno(driverId: string, nombre: string | null, hoy: string, ahora: number): Promise<EstadoDelTurno | null> {
  const visto = TURNOS.get(driverId);
  if (visto && visto.hasta > ahora) return visto;
  let turnos: Turno[], vencido = false;
  try {
    const db = servicio();
    const { data, error } = await db.from("driver_shifts").select("started_at, ended_at, note").eq("driver_id", driverId)
      .or(`ended_at.is.null,ended_at.gte.${new Date(ahora - 3 * 86_400_000).toISOString()}`).order("started_at", { ascending: false }).limit(100);
    if (error || !data) return null;
    turnos = data as Turno[];
    const turno = turnos.find((s) => !s.ended_at);
    if (turno) {
      const x = { note: turno.note, diaDeInicio: isoInTZ(new Date(turno.started_at)), hoy };
      let trabajo = false;
      if (x.diaDeInicio < hoy && !turnoAutomaticoVencido(x)) {
        // Un turno a mano de otro día: ¿ya recogió o entregó algo hoy?
        if (!nombre) return { turnos, vencido };
        const desde = instanteDePared(`${hoy}T00:00`)!.toISOString();
        const { data: hechas, error: errorOrdenes } = await db.from("deliveries").select("id").eq("assigned_driver", nombre.trim())
          .or(`pickup_gps_at.gte.${desde},pod_delivered_at.gte.${desde}`).limit(1);
        if (errorOrdenes || !hechas) return { turnos, vencido };
        trabajo = hechas.length > 0;
      }
      vencido = !turnoEnciendeElGps({ ...x, trabajoHoy: trabajo });
    }
  } catch { return null; }
  const vale = !vencido && turnos.some((s) => !s.ended_at);
  guardaAcotado(TURNOS, driverId, { hasta: ahora + (vale ? 60_000 : 15_000), turnos, vencido }, 200);
  return { turnos, vencido };
}

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const driverId = verificaLlaveDeGps(auth.startsWith("Bearer ") ? auth.slice(7).trim() : null);
  // 401 = la app guarda la cola y espera una llave nueva (la pide al volver al frente).
  if (!driverId) return NextResponse.json({ error: "Invalid or expired GPS key." }, { status: 401 });
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad JSON." }, { status: 400 }); }
  let filas = filasDeIngesta(driverId, body);
  // Corte 1 (`corte-del-gps.ts`): de las 7 PM a medianoche no se guarda nada, por la hora en que se CAPTURÓ. Va antes de leer
  // la base. Siempre 200 y nunca un error: así toda APK vacía su cola en vez de reintentar toda la noche. `corte` es el día que
  // quedó apagado; las APK de hoy no lo miran.
  const ahora = Date.now();
  let corte: string | null = null;
  const masNuevo = filas.reduce((m, f) => Math.max(m, Date.parse(f.recorded_at)), 0);
  if (masNuevo && pasoLasSiete(masNuevo)) corte = diaDelPunto(masNuevo);
  const habia = filas.length > 0;
  const nada = () => NextResponse.json({ ok: true, n: 0, fuera_de_turno: true, ...(corte ? { corte } : {}) });
  filas = filas.filter((f) => !pasoLasSiete(Date.parse(f.recorded_at)));
  if (habia && !filas.length) return nada();
  // Una llave válida de un chofer que ya no está (baja, `left_at`, o perfil borrado) no escribe posiciones: la llave
  // dura 18 h y sin esto un chofer dado de baja seguiría apareciendo en el mapa todo el turno.
  let nombre: string | null = null;
  try {
    const { data: chofer, error: errorChofer } = await servicio().from("profiles").select("left_at, full_name").eq("id", driverId).maybeSingle();
    if (errorChofer) return errorAlCliente("gps/ingest", errorChofer, 503, "Could not save locations.");
    if (!chofer || chofer.left_at) return NextResponse.json({ error: "Driver is no longer active." }, { status: 401 });
    nombre = (chofer.full_name as string | null | undefined) ?? null;
  } catch (e) {
    return errorAlCliente("gps/ingest", e, 503, "Could not save locations.");
  }
  if (!filas.length) return NextResponse.json({ ok: true, n: 0 });
  // Nunca fuera del turno: solo lo capturado dentro de uno, aunque suba tarde. Y de uno abierto de otro día, lo de HOY tampoco.
  const hoy = isoInTZ(new Date(ahora));
  const estado = await estadoDelTurno(driverId, nombre, hoy, ahora);
  if (estado) {
    filas = filas.filter((f) => enUnTurno(Date.parse(f.recorded_at), estado.turnos) && !(estado.vencido && isoInTZ(new Date(f.recorded_at)) >= hoy));
    if (!filas.length) return nada();
  }
  // Corte 2: de 6 a 7 PM, lo capturado después de llegar a su tienda. Lo de antes que venga en el mismo lote se queda.
  const deTienda = filas.filter((f) => esLaHoraDeLaTienda(Date.parse(f.recorded_at)));
  for (const dia of new Set(deTienda.map((f) => diaDelPunto(Date.parse(f.recorded_at))))) {
    const c = await corteDelChofer(servicio(), driverId, dia, ahora, filas.filter((f) => diaDelPunto(Date.parse(f.recorded_at)) === dia));
    const fuera = (f: { recorded_at: string }) => { const t = Date.parse(f.recorded_at); return diaDelPunto(t) === dia && despuesDelCorte(t, c); };
    if (c.motivo === "tienda" && filas.some(fuera)) { corte = corte && corte > dia ? corte : dia; filas = filas.filter((f) => !fuera(f)); }
  }
  if (!filas.length) return nada();
  try {
    const { error } = await servicio().from("driver_locations").insert(filas);
    // 5xx = la app lo reintenta; nunca 400 por un fallo nuestro, que la app tiraría el lote.
    if (error) return errorAlCliente("gps/ingest", error, 503, "Could not save locations.");
  } catch (e) {
    return errorAlCliente("gps/ingest", e, 503, "Could not save locations.");
  }
  return NextResponse.json({ ok: true, n: filas.length, ...(corte ? { corte } : {}) });
}
