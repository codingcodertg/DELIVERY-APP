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

/**
 * ¿Este chofer manda posiciones de un turno de OTRO día que hoy no ha vuelto a empezar? Lo cierra la página, y con el teléfono
 * bloqueado la página está congelada: la parte nativa seguía mandando su posición toda la noche. Es la misma regla que en el
 * teléfono (`turnoEnciendeElGps`), para toda APK que suba por aquí (la 7 en adelante; las anteriores suben desde la página).
 *
 * Solo dice que sí con prueba. Ante cualquier duda o fallo (o sin turno abierto: una entrada marcada sin red aún no llega) dice
 * que no y el punto se guarda. Se recuerda un rato por chofer (la APK 14 manda cada punto por separado): un «no», 60 s; un
 * «sí», 15 s, para no perder el arranque de la mañana.
 */
const VENCIDO = new Map<string, { hasta: number; vencido: boolean }>();
async function turnoVencido(driverId: string, nombre: string | null, hoy: string, ahora: number): Promise<boolean> {
  const visto = VENCIDO.get(driverId);
  if (visto && visto.hasta > ahora) return visto.vencido;
  let vencido = false;
  try {
    const db = servicio();
    const { data: turno, error } = await db.from("driver_shifts").select("started_at, note").eq("driver_id", driverId).is("ended_at", null).limit(1).maybeSingle();
    if (error) return false;
    if (turno) {
      const x = { note: turno.note as string | null, diaDeInicio: isoInTZ(new Date(turno.started_at as string)), hoy };
      let trabajo = false;
      if (x.diaDeInicio < hoy && !turnoAutomaticoVencido(x)) {
        // Un turno a mano de otro día: ¿ya recogió o entregó algo hoy?
        if (!nombre) return false;
        const desde = instanteDePared(`${hoy}T00:00`)!.toISOString();
        const { data, error: errorOrdenes } = await db.from("deliveries").select("id").eq("assigned_driver", nombre.trim())
          .or(`pickup_gps_at.gte.${desde},pod_delivered_at.gte.${desde}`).limit(1);
        if (errorOrdenes || !data) return false;
        trabajo = data.length > 0;
      }
      vencido = !turnoEnciendeElGps({ ...x, trabajoHoy: trabajo });
    }
  } catch { return false; }
  guardaAcotado(VENCIDO, driverId, { hasta: ahora + (vencido ? 15_000 : 60_000), vencido }, 200);
  return vencido;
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
  // Un turno de otro día: lo de HOY no se guarda; lo de días anteriores (una cola que esperaba señal) sí.
  const hoy = isoInTZ(new Date(ahora));
  if (await turnoVencido(driverId, nombre, hoy, ahora)) {
    filas = filas.filter((f) => isoInTZ(new Date(f.recorded_at)) < hoy);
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
