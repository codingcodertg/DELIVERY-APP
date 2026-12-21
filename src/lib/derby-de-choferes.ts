/**
 * «Driver Derby» (2026-12-21, pedido de la gerencia: «I want the drivers to see their KPIs similar to this»): el puntaje de
 * los choferes activos como una carrera. Aquí, puro (sin base, sin React), lo que decide la pantalla y la ruta.
 *
 * NO hay fórmula nueva: el número es el `puntaje` de `desgloseDelChofer` y el nivel el de `NIVELES_DE_SCORING`, los mismos
 * de /driver-kpis con el mismo rango. El puntaje es del PERIODO (órdenes y minutos de todo el rango), no el promedio de
 * puntajes diarios que decía la maqueta.
 *
 * Los carriles salen de los perfiles activos de chofer, no de las filas de KPI: quien aún no tiene datos sale igual, sin
 * puntaje («No score yet»), nunca como suspendido.
 */
import type { Delivery, DriverShift } from "./types";
import type { OrderTypeRules } from "./required";
import type { InformeDelDia } from "./reportes-choferes/dia";
import { kpisDeChoferes } from "./kpi-de-choferes";
import { gpsDeLosInformes, usoDeLaApp } from "./uso-de-la-app";
import { marcasPorOrden } from "./marca-contra-gps";
import { tiemposGpsPorDia } from "./eficiencia-gps";
import { idDelChofer, normNombre, type EventoDeMarca, type PersonaDeMarca } from "./marcado-por";
import { desgloseDelChofer, type DesgloseDelChofer } from "./puntaje-de-choferes";
import { diasLibresPorChofer } from "./dias-libres-de-choferes";
import type { AusenciaDeChofer } from "./cupo-del-dia";
import { diaEnTexas } from "./almacen-ops/fecha-del-dano";
import { NIVELES_DE_SCORING, puntajeDeScoring, PUNTAJE_MAXIMO } from "./metas-de-choferes";
import { shiftDateISO } from "./utils";

// ---- El rango
export const RANGOS_DEL_DERBY = ["mes", "semana", "mesPasado"] as const;
export type RangoDelDerby = (typeof RANGOS_DEL_DERBY)[number];
export const esRangoDelDerby = (v: unknown): v is RangoDelDerby => (RANGOS_DEL_DERBY as readonly unknown[]).includes(v);

/** Las fechas de un rango, con `hoy` = el día en Texas. Los mismos atajos de /driver-kpis (la semana empieza en domingo). */
export function fechasDelRango(r: RangoDelDerby, hoy: string): { desde: string; hasta: string } {
  if (r === "semana") return { desde: shiftDateISO(hoy, -new Date(hoy + "T12:00:00").getDay()), hasta: hoy };
  const primero = hoy.slice(0, 8) + "01";
  if (r === "mes") return { desde: primero, hasta: hoy };
  const ultimo = shiftDateISO(primero, -1);
  return { desde: ultimo.slice(0, 8) + "01", hasta: ultimo };
}

// ---- El cálculo (solo servidor en la práctica)
export interface EntradaDelDerby {
  /** Los choferes activos: un carril por cada uno. */
  choferes: readonly { id: string; full_name: string }[];
  /** TODOS los perfiles (también de baja y de otros roles): un nombre solo es de alguien si es de un solo perfil. */
  personas: readonly PersonaDeMarca[];
  ordenes: readonly Delivery[];
  turnos: readonly DriverShift[];
  eventos: readonly EventoDeMarca[];
  informes: readonly InformeDelDia[];
  ausencias: readonly AusenciaDeChofer[];
  reglas?: OrderTypeRules;
  tiendas?: readonly { name: string; lat?: number | null; lng?: number | null }[];
  desde: string;
  hasta: string;
}

/** Lo que se guarda en la caché del servidor: con `id`, que NUNCA sale por la ruta. */
export interface CifraDelDerby { id: string; nombre: string; puntaje: number | null; usoPct: number | null; precisionPct: number | null; eficienciaPct: number | null }

/** Las cifras de cada chofer activo, compuestas igual que en /driver-kpis. */
export function cifrasDelDerby(e: EntradaDelDerby): CifraDelDerby[] {
  const nombres = new Map(e.personas.map((p) => [p.id, p.full_name]));
  const diasLibres = diasLibresPorChofer(e.choferes.map((c) => ({ id: c.id, role: "driver" })), e.ausencias, e.desde, e.hasta);
  const kpis = kpisDeChoferes({
    ordenes: e.ordenes, turnos: e.turnos, incidentes: [], nombrePorId: (id) => nombres.get(id) ?? undefined, desde: e.desde, hasta: e.hasta, reglas: e.reglas,
    tiendas: e.tiendas, idDe: (n) => idDelChofer(n, e.personas), diaLocal: (ms) => diaEnTexas(new Date(ms)), gps: tiemposGpsPorDia(e.informes), diasLibres,
  });
  const uso = usoDeLaApp({
    ordenes: e.ordenes, eventos: e.eventos, personas: e.personas, desde: e.desde, hasta: e.hasta, gps: gpsDeLosInformes(e.informes, marcasPorOrden(e.informes)),
    diaLibre: (id, fecha) => (id ? !!diasLibres.get(id)?.has(fecha) : false),
  });
  const desgloses = new Map<string, DesgloseDelChofer>(kpis.map((k) => [k.chofer, desgloseDelChofer(k, uso.get(k.chofer))]));
  return e.choferes.map((c) => {
    const d = desgloses.get(c.full_name) ?? [...desgloses].find(([n]) => normNombre(n) === normNombre(c.full_name))?.[1];
    return { id: c.id, nombre: c.full_name.trim(), puntaje: d?.puntaje ?? null, usoPct: d?.usoPct ?? null, precisionPct: d?.precisionPct ?? null, eficienciaPct: d?.eficienciaPct ?? null };
  });
}

// ---- Lo que sale por la ruta
export interface CarrilDelDerby {
  nombre: string;
  puntaje: number | null;
  /** El `desde` de su nivel en `NIVELES_DE_SCORING`; `null` sin puntaje. */
  nivel: number | null;
  /** 1, 1, 3… (los empatados comparten puesto); `null` sin puntaje. */
  puesto: number | null;
  /** ¿Es quien mira? */
  propio: boolean;
  /** Sus tres cifras; `null` en los carriles que quien mira no puede abrir. */
  detalle: { usoPct: number | null; precisionPct: number | null; eficienciaPct: number | null } | null;
}

/** Ordena, pone el puesto y deja solo lo que ESA persona puede ver: el chofer, el detalle del suyo; admin y logística, todos. */
export function carrilesPara(cifras: readonly CifraDelDerby[], quien: { id: string; veTodos: boolean }): CarrilDelDerby[] {
  const orden = [...cifras].sort((a, b) => (b.puntaje ?? -1) - (a.puntaje ?? -1) || a.nombre.localeCompare(b.nombre));
  return orden.map((c) => {
    const propio = c.id === quien.id;
    return {
      nombre: c.nombre,
      puntaje: c.puntaje,
      nivel: c.puntaje == null ? null : nivelDe(c.puntaje),
      puesto: c.puntaje == null ? null : 1 + orden.filter((o) => o.puntaje != null && o.puntaje > c.puntaje!).length,
      propio,
      detalle: propio || quien.veTodos ? { usoPct: c.usoPct, precisionPct: c.precisionPct, eficienciaPct: c.eficienciaPct } : null,
    };
  });
}
const nivelDe = (p: number) => [...NIVELES_DE_SCORING].reverse().find((n) => p >= n.desde)?.desde ?? 0;

export interface RespuestaDelDerby {
  ok: true;
  rango: RangoDelDerby;
  desde: string;
  hasta: string;
  /** Cuándo se calculó (ISO): la caché dura unos minutos. */
  calculado: string;
  /** Lo que se enseña ya caducó y se está calculando de nuevo: volver a pedir en un momento. */
  actualizando: boolean;
  /** Faltaba por leer el GPS de algún camión: las cifras pueden moverse. */
  parcial: boolean;
  carriles: CarrilDelDerby[];
}

// ---- La pista
/** Las cinco zonas, a escala real sobre 0–200: el corte de un nivel es la línea de la pista. */
export const ZONAS_DEL_DERBY = NIVELES_DE_SCORING.map((n, i) => {
  const hasta = NIVELES_DE_SCORING[i + 1]?.desde ?? PUNTAJE_MAXIMO;
  return { nivel: n, indice: i, desde: n.desde, hasta, izquierda: (n.desde / PUNTAJE_MAXIMO) * 100, ancho: ((hasta - n.desde) / PUNTAJE_MAXIMO) * 100 };
});
export const posicionEnLaPista = (puntaje: number | null): number => (puntaje == null ? 0 : (Math.max(0, Math.min(PUNTAJE_MAXIMO, puntaje)) / PUNTAJE_MAXIMO) * 100);

// ---- Qué subiría el puntaje
export type Palanca = "uso" | "precision" | "eficiencia";
export type Consejo = { tipo: "sin_datos" } | { tipo: "maximo" } | { tipo: "palanca"; palanca: Palanca; puntaje: number };

/** La cifra que más subiría el puntaje si llegara a 100 % y las otras dos siguieran igual, con el puntaje que daría. */
export function consejoDelDerby(d: { usoPct: number | null; precisionPct: number | null; eficienciaPct: number | null }): Consejo {
  const ef = d.eficienciaPct == null ? null : d.eficienciaPct / 100;
  const ahora = puntajeDeScoring(d.usoPct, d.precisionPct, ef);
  if (ahora == null) return { tipo: "sin_datos" };
  const opciones: { palanca: Palanca; puntaje: number }[] = [
    { palanca: "uso", puntaje: puntajeDeScoring(100, d.precisionPct, ef)! },
    { palanca: "precision", puntaje: puntajeDeScoring(d.usoPct, 100, ef)! },
    { palanca: "eficiencia", puntaje: puntajeDeScoring(d.usoPct, d.precisionPct, 1)! },
  ];
  const mejor = opciones.reduce((a, b) => (b.puntaje > a.puntaje ? b : a));
  return mejor.puntaje > ahora ? { tipo: "palanca", ...mejor } : { tipo: "maximo" };
}
