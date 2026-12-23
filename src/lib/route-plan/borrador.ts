import { VERSION_DEL_MOTOR, type Plan, type PrioridadDeOrden, type Violacion } from "@/lib/route-engine";
import { matrizBase, planificaConTrafico, type Dependencias, type InformeDeTiempos } from "@/lib/route-times/tiempos";
import { entradaConEsperas } from "@/lib/planifica-con-relevos";
import type { RelevoAntesDeTiempo } from "@/lib/relevo-a-tiempo";
import type { NamedLocation } from "@/lib/types";
import { entradaDelDia, filasDeParadas, type DatosDelDia, type EntradaDelDia, type FilaDeParada } from "./entrada";
import { escriturasAlPublicar, type EscrituraDeOrden } from "./publicar";
import { fueraConPorque } from "./porque";
import type { CopiaDelPublicado } from "./copia";

/**
 * Planificar el día y dejarlo en BORRADOR (D-320): de las filas de la base a lo que se guarda en
 * `route_plans` y `route_plan_stops`. No toca ninguna orden ni avisa a nadie.
 *
 * Aquí no hay base ni red: los datos del día llegan leídos, y la caché y los proveedores de tiempos llegan
 * inyectados. La ruta de servidor solo lee, llama a esto, y guarda lo que devuelve.
 */

export interface FilaDePlan {
  plan_date: string;
  /** `manual_edit`: alguien ajustó a mano el plan `parent_plan_id` (ver `./ajuste`). */
  /** `manual_import`: la hoja del despachador puntuada con el mismo modelo (ver `./importa`). Nunca se publica. */
  source: "engine" | "manual_edit" | "manual_import";
  parent_plan_id?: string;
  algorithm_version: string;
  params: Record<string, unknown>;
  /** La foto: con esto y las paradas guardadas, EVALUAR el plan da otra vez las mismas horas. `ordenes` es
   *  contra lo que se compara al publicar. */
  input: { ordenes: EntradaDelDia["fotos"]; entrada: EntradaDelDia["entrada"]; puntos: EntradaDelDia["puntos"] };
  result: { coste: Plan["coste"]; sinAsignar: Plan["sinAsignar"]; explicaciones: Plan["explicaciones"]; partes: Plan["partes"]; fuera: EntradaDelDia["fuera"]; choferesFuera: EntradaDelDia["choferesFuera"]; tiempos: InformeDeTiempos; vueltas: number; traficoSinResolver: boolean; uniones?: Plan["uniones"];
    /** Lo que incumple el plan (ventanas, capacidad…). Se guarda también al planificar: una entrega tarde de ventana estrecha
     *  tiene que verse nombrada en el plan, no solo en los minutos. Cuántos tramos van sin tráfico guardado, y qué órdenes
     *  quedaron fijadas: solo tras un ajuste a mano. */
    violaciones?: Violacion[]; tramosSinTrafico?: number; fijadas?: string[];
    /** Los pasos b de un relevo que salen antes que su paso a, o cuyo paso a no tiene hora en el plan (D-NEXT; la frase,
     *  `fraseDelRelevo`). Ausente si no hay ninguno. */
    relevos?: RelevoAntesDeTiempo[];
    /** Solo en la copia de un plan PUBLICADO que se está cambiando (D-429, `./copia`): de qué versión salió, qué no se
     *  reescribe y qué cambió desde entonces. Viaja con cada ajuste siguiente, porque el `result` se copia entero. */
    copiaDelPublicado?: CopiaDelPublicado;
    /** Solo en un plan `manual_import`: cómo casó la hoja y la comparación con el plan del motor. Sin el contenido de la hoja. */
    hoja?: Record<string, unknown> };
  writes: EscrituraDeOrden[];
  provider: string;
  traffic: boolean;
  converged: boolean;
  total_minutes: number;
  total_miles: number;
  late_minutes: number;
  unassigned_count: number;
}

export interface Borrador { plan: FilaDePlan; paradas: FilaDeParada[] }

const PEOR: Record<InformeDeTiempos["proveedor"], number> = { cache: 0, google: 1, osrm: 2, estimado: 3 };

export async function planificaElDia(datos: DatosDelDia, fechaISO: string, zona: string, deps: Dependencias): Promise<Borrador> {
  const dia = entradaDelDia(datos);
  // Solo aquí se busca a fondo (motor-12): son segundos, en el servidor. «Repartir entre varios» corre en la pantalla y no lo lleva.
  dia.parametros = { ...dia.parametros, aFondo: true };
  const base = await matrizBase(dia.puntos, deps);
  const entrada = { ...dia.entrada, matriz: base.matriz };
  const r = await planificaConTrafico(entrada, dia.parametros, fechaISO, dia.puntos, zona, deps);

  // De los dos informes, el PEOR proveedor: si hubo que estimar la matriz, el plan es estimado aunque el
  // tráfico saliera de Google.
  const proveedor = PEOR[r.informe.proveedor] > PEOR[base.informe.proveedor] ? r.informe.proveedor : base.informe.proveedor;
  const tiempos: InformeDeTiempos = {
    deCache: base.informe.deCache + r.informe.deCache, pedidos: base.informe.pedidos + r.informe.pedidos, proveedor,
    presupuestoAgotado: base.informe.presupuestoAgotado || r.informe.presupuestoAgotado,
  };
  const tiendas: readonly NamedLocation[] = datos.settings.stores ?? [];
  const secuencias = Object.fromEntries(r.plan.rutas.map((x) => [x.chofer, x.paradas.map((p) => ({ orden: p.orden, tipo: p.tipo }))]));
  const guardada = entradaConEsperas({ ...entrada, porHora: r.porHora }, secuencias, dia.parametros);
  return {
    plan: {
      plan_date: fechaISO, source: "engine", algorithm_version: VERSION_DEL_MOTOR,
      params: { ...dia.parametros, ventanasDuras: datos.settings.route_hard_windows ?? null },
      input: { ordenes: dia.fotos, entrada: guardada, puntos: dia.puntos },
      result: { coste: r.plan.coste, sinAsignar: r.plan.sinAsignar, explicaciones: r.plan.explicaciones, partes: r.plan.partes, fuera: dia.fuera, choferesFuera: dia.choferesFuera, tiempos, vueltas: r.vueltas, traficoSinResolver: r.sinResolver, violaciones: r.plan.violaciones, uniones: r.plan.uniones, ...(r.plan.relevos ? { relevos: r.plan.relevos } : {}) },
      writes: escriturasAlPublicar(r.plan, entrada.choferes),
      provider: proveedor, traffic: Object.keys(r.porHora).length > 0, converged: r.plan.convergio,
      total_minutes: r.plan.rutas.reduce((s, x) => s + x.duracionMin, 0),
      total_miles: Math.round(r.plan.coste.millas * 100) / 100,
      late_minutes: r.plan.coste.tardeMin, unassigned_count: r.plan.sinAsignar.length + dia.fuera.length,
    },
    paradas: filasDeParadas(r.plan, entrada, dia.puntos, tiendas),
  };
}

/** A quién se le puede pasar una orden al ajustar: los choferes que entraron al plan, tengan paradas o no. */
export const choferesDelPlan = (choferes: readonly { id: string; nombre: string }[] | null | undefined): { id: string; nombre: string }[] =>
  (choferes ?? []).map((c) => ({ id: c.id, nombre: c.nombre })).sort((a, b) => (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));

/** Lo que la pantalla necesita saber de un plan, recién hecho o leído de la base: es la MISMA forma. */
export function resumenDelPlan(plan: Pick<FilaDePlan, "writes" | "result" | "total_minutes" | "total_miles" | "late_minutes" | "provider" | "traffic" | "converged">, paradas: number,
  /** Las órdenes como entraron al motor (`input.entrada.ordenes`): para decir la prioridad de lo que quedó fuera. */
  ordenes: readonly { id: string; prioridad?: PrioridadDeOrden | null }[] | null = null) {
  return {
    paradas, ordenes: plan.writes.length, sinAsignar: plan.result.sinAsignar, fuera: plan.result.fuera,
    fueraConPorque: fueraConPorque(plan.result.sinAsignar, plan.result.fuera, ordenes), choferesFuera: plan.result.choferesFuera,
    partes: plan.result.partes, minutos: plan.total_minutes, millas: Number(plan.total_miles), tarde: plan.late_minutes,
    proveedor: plan.provider, trafico: plan.traffic, convergio: plan.converged, tiempos: plan.result.tiempos,
    traficoSinResolver: !!plan.result.traficoSinResolver,
    violaciones: plan.result.violaciones ?? [], tramosSinTrafico: plan.result.tramosSinTrafico ?? 0,
    ...(plan.result.relevos?.length ? { relevos: plan.result.relevos } : {}),
  };
}

/** Las paradas guardadas de un plan, como las rutas que entiende `avisosAlPublicar`. */
export function rutasDeParadas(paradas: readonly Pick<FilaDeParada, "driver_id" | "seq" | "kind" | "order_ref" | "eta">[]): { rutas: { chofer: string; paradas: { tipo: "P" | "D"; orden: string; llegada: number }[] }[] } {
  const porChofer = new Map<string, typeof paradas[number][]>();
  for (const p of paradas) porChofer.set(p.driver_id, [...(porChofer.get(p.driver_id) ?? []), p]);
  return {
    rutas: [...porChofer].sort(([a], [b]) => (a < b ? -1 : 1)).map(([chofer, ps]) => ({
      chofer, paradas: [...ps].sort((a, b) => a.seq - b.seq).map((p) => ({ tipo: p.kind, orden: p.order_ref, llegada: p.eta })),
    })),
  };
}

/** Los errores de `publish_route_plan`, por su prefijo: qué le pasó, y con qué código HTTP se cuenta. */
export function errorDePublicar(mensaje: string): { codigo: string; status: number; detalle: unknown } {
  const m = /ROUTE_PLAN_([A-Z_]+)(?::\s*(.*))?/.exec(mensaje);
  if (!m) return { codigo: "ERROR", status: 500, detalle: mensaje };
  let detalle: unknown = m[2] ?? null;
  if (m[1] === "STALE" && typeof detalle === "string") { try { detalle = JSON.parse(detalle); } catch { /* se deja como texto */ } }
  const status = ({ FORBIDDEN: 403, NOT_FOUND: 404, NOT_DRAFT: 409, STALE: 409, UNSEEN: 409, BAD_NOTICE: 400, IMPORTED: 409 } as Record<string, number>)[m[1]] ?? 500;
  return { codigo: m[1], status, detalle };
}
