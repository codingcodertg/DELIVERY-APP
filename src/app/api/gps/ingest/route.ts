import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { errorAlCliente } from "@/lib/api-error";
import { filasDeIngesta, verificaLlaveDeGps } from "@/lib/gps-token";
import { NOTA_TURNO_AUTOMATICO, ordenesCargadasDe, turnoAutomaticoVencido, type OrdenParaTurno } from "@/lib/turno-automatico";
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
 * ¿Este chofer manda posiciones de un turno que YA terminó? El turno automático (D-831) acaba con la última entrega, pero
 * lo cierra la página, y con el teléfono bloqueado la página está congelada: la parte nativa seguía mandando su posición
 * toda la noche. Aquí se aplica la misma regla (`turnoAutomaticoVencido`) en el servidor, para toda APK que suba por aquí
 * (la 7 en adelante; las anteriores suben desde la página). Actúa desde la medianoche: la carga de HOY sin cerrar cuenta.
 *
 * Solo dice que sí con prueba: turno abierto, automático, empezado otro día, y ninguna carga vigente. Ante cualquier duda
 * o fallo dice que no y el punto se guarda, como siempre. Se recuerda un rato por chofer (la APK 14 manda cada punto por
 * separado): un «no», 60 s; un «sí», 15 s, para no perder el arranque de la primera carga de la mañana.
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
    const diaDeInicio = turno ? isoInTZ(new Date(turno.started_at as string)) : hoy;
    if (turno && nombre && turno.note === NOTA_TURNO_AUTOMATICO && diaDeInicio < hoy) {
      const { data: cargas, error: errorCargas } = await db.from("deliveries").select("assigned_driver, stage, delivery_date")
        .eq("stage", "picked_up").or(`delivery_date.gte.${hoy},delivery_date.is.null`).limit(1000);
      if (errorCargas || !cargas) return false;
      vencido = turnoAutomaticoVencido({ note: turno.note, diaDeInicio, hoy, cargasVigentes: ordenesCargadasDe(cargas as OrdenParaTurno[], nombre, hoy) });
    }
  } catch { return false; }
  VENCIDO.set(driverId, { hasta: ahora + (vencido ? 15_000 : 60_000), vencido });
  return vencido;
}

export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const driverId = verificaLlaveDeGps(auth.startsWith("Bearer ") ? auth.slice(7).trim() : null);
  // 401 = la app guarda la cola y espera una llave nueva (la pide al volver al frente).
  if (!driverId) return NextResponse.json({ error: "Invalid or expired GPS key." }, { status: 401 });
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
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Bad JSON." }, { status: 400 }); }
  let filas = filasDeIngesta(driverId, body);
  if (!filas.length) return NextResponse.json({ ok: true, n: 0 });
  // Turno que ya terminó: lo de HOY no se guarda; lo de días anteriores (una cola que esperaba señal) sí. Se contesta 200
  // para que la app vacíe su cola en vez de reintentar toda la noche.
  const ahora = Date.now();
  const hoy = isoInTZ(new Date(ahora));
  if (await turnoVencido(driverId, nombre, hoy, ahora)) {
    filas = filas.filter((f) => isoInTZ(new Date(f.recorded_at)) < hoy);
    if (!filas.length) return NextResponse.json({ ok: true, n: 0, fuera_de_turno: true });
  }
  try {
    const { error } = await servicio().from("driver_locations").insert(filas);
    // 5xx = la app lo reintenta; nunca 400 por un fallo nuestro, que la app tiraría el lote.
    if (error) return errorAlCliente("gps/ingest", error, 503, "Could not save locations.");
  } catch (e) {
    return errorAlCliente("gps/ingest", e, 503, "Could not save locations.");
  }
  return NextResponse.json({ ok: true, n: filas.length });
}
