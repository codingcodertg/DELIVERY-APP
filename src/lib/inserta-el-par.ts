import { violacionesNuevas } from "./auto-optimiza-la-ruta";
import type { ParadaDeLaLista } from "./lista-unica";
import { medidorDeOrdenes, mideLaLista, SALIDA_POR_DEFECTO_MIN, type EntradaDeOptimizar, type MedidaDeLaLista } from "./optimiza-la-ruta";
import { entradaEnOrden, picoDeCarga, reglasDeLaEntrada } from "./optimiza-sin-empeorar";
import { TOLERANCIA_DE_PASO } from "./route-engine/de-paso";
import { PESOS_POR_DEFECTO } from "./route-engine/evalua";
import type { Violacion } from "./route-engine/validador";

/**
 * Meter una orden en una ruta contando TAMBIÉN el viaje a recogerla (motor-12).
 *
 * Hasta aquí «Mejor lugar» y la colocación al asignar medían solo las entregas y pegaban la recogida justo delante de su
 * entrega: una orden que se recoge en otra tienda decía «+0.0 mi» y alargaba la ruta 40, y dos órdenes de la misma tienda
 * eran dos viajes. Aquí se prueba la PAREJA de puestos —dónde recoger y dónde entregar— y se mide la ruta entera con la misma
 * cuenta que «Optimizar» (`mide`): tiempos por calles si están cargados, visitas a la tienda, ventanas, esperas y capacidad.
 *
 *   · **Lo que ya estaba no se mueve** (D-1201): ni una parada cambia de orden.
 *   · **Las reglas mandan**: descargar primero, no recoger llevando algo para esa tienda, una visita por tienda si cabe, y la
 *     capacidad en cada tramo. Un puesto que añade una violación solo se devuelve si no hay otro, y entonces `cabe: false`.
 *   · **La ventana no compra un rodeo** (D-1029): de los puestos que añaden casi las mismas millas que el más corto (3), el que
 *     menos retraso suma; después, el que menos cuesta en minutos y millas. El retraso se dice, no se esconde.
 *   · Puro y determinista: sin red, sin reloj, sin azar. No escribe nada.
 */

/** Los minutos y las millas en una sola cifra para comparar, con los pesos de siempre del motor: 1 por minuto, 0.5 por milla. */
const costeDe = (minutos: number, centiMillas: number): number => PESOS_POR_DEFECTO.manejo * minutos + PESOS_POR_DEFECTO.millas * (centiMillas / 100);

export interface RetrasoDeUnaOrden { orden: string; antesMin: number; despuesMin: number }

export interface ParColocado {
  ok: true;
  /** La lista entera con la orden dentro, lista para `escrituraDeLaLista` / `guardaLaLista`. Lo demás, en su mismo orden. */
  paradas: ParadaDeLaLista[];
  /** La misma ruta ya con la orden, para seguir metiendo otra sin rearmar nada. */
  entrada: EntradaDeOptimizar;
  /** Fila de la recogida en `paradas` (null: ya está recogida) y fila de la entrega. */
  filaRecogida: number | null;
  filaEntrega: number;
  /** El puesto de la entrega contando solo entregas (0 = la primera): el `hueco.puesto` de siempre. */
  puestoEntrega: number;
  /** Se recoge en una visita a la tienda que la ruta ya hacía. */
  enVisitaExistente: boolean;
  /** Lo que la ruta crece. `minutosExtra` es jornada: manejo, cargas, descargas y esperas. */
  millasExtra: number;
  minutosExtra: number;
  /** Minutos de retraso que se suman a la ruta entera, y a quién (la nueva incluida). */
  tardeExtraMin: number;
  retrasos: RetrasoDeUnaOrden[];
  /** Lo más que lleva a bordo la ruta, en pallets. */
  cargaMax: number;
  /** La hora a la que termina la ruta, en minutos desde la medianoche. */
  terminaMin: number;
  /** `false`: ningún puesto evita romper algo; esto es lo menos malo y `reglasNuevas` / `excesoExtra` dicen qué. */
  cabe: boolean;
  reglasNuevas: Violacion[];
  excesoExtra: number;
  /** La tienda de recogida no tiene punto en el mapa: su viaje NO está en las millas. */
  recogidaSinPunto: boolean;
  antes: MedidaDeLaLista;
  despues: MedidaDeLaLista;
}
export type ResultadoDelPar = ParColocado | { ok: false; motivo: "sin_punto" | "ya_esta" };

const LISTAS = ["puntos", "cambios", "ventanas", "recogidaDesde", "servicios", "cargasFijas", "regresos"] as const;

/** Las dos entradas en una: las filas de `a` y detrás las de `b`, con todas sus listas paralelas. Manda lo demás de `a`. */
function junta(a: EntradaDeOptimizar, b: EntradaDeOptimizar): EntradaDeOptimizar {
  const out: Record<string, unknown> = { ...a, paradas: [...a.paradas, ...b.paradas] };
  for (const k of LISTAS) {
    if (!a[k] && !b[k]) continue;
    out[k] = [...a.paradas.map((_, i) => a[k]?.[i] ?? null), ...b.paradas.map((_, i) => b[k]?.[i] ?? null)];
  }
  if (b.tiempos && b.tiempos !== a.tiempos) {
    const t: Record<string, Record<string, unknown>> = {};
    for (const x of [b.tiempos, a.tiempos]) for (const [o, fila] of Object.entries(x ?? {})) t[o] = { ...t[o], ...fila };
    out.tiempos = t;
  }
  return out as unknown as EntradaDeOptimizar;
}

/** La ruta sin una orden (su recogida y su entrega). La misma entrada si no la llevaba. */
export function sinLaOrden(e: EntradaDeOptimizar, id: string): EntradaDeOptimizar {
  const quedan = e.paradas.map((p, i) => ({ p, i })).filter(({ p }) => (p.tipo === "D" ? p.orden !== id : !(p.ordenes.length === 1 && p.ordenes[0] === id)));
  if (quedan.length === e.paradas.length) return e;
  const out: Record<string, unknown> = { ...e, paradas: quedan.map(({ p }) => p) };
  for (const k of LISTAS) if (e[k]) out[k] = quedan.map(({ i }) => e[k]![i]);
  return out as unknown as EntradaDeOptimizar;
}

/**
 * (a) El mejor par de puestos para UNA orden en UNA ruta.
 *
 * `ruta`: la de ahora (`entradaDeOptimizar` / `entradaDeLaRuta`), con `tiempos` si están cargados. Vacía vale.
 * `nueva`: lo mismo, pero con las filas de esa orden y nada más: `[P, D]`, o `[D]` si ya está recogida.
 * `filasFijas`: cuántas filas del principio no admiten nada delante (lo ya hecho hoy). Por defecto, 0.
 */
export function insertaElPar({ ruta, nueva, filasFijas = 0 }: { ruta: EntradaDeOptimizar; nueva: EntradaDeOptimizar; filasFijas?: number }): ResultadoDelPar {
  const m = ruta.paradas.length;
  const kP = nueva.paradas.findIndex((p) => p.tipo === "P"), kD = nueva.paradas.findIndex((p) => p.tipo === "D");
  const entrega = nueva.paradas[kD];
  if (!entrega || entrega.tipo !== "D" || !nueva.puntos[kD]) return { ok: false, motivo: "sin_punto" };
  if (ruta.paradas.some((p) => (p.tipo === "D" ? p.orden === entrega.orden : p.ordenes.includes(entrega.orden)))) return { ok: false, motivo: "ya_esta" };
  const e = junta(ruta, nueva);
  const P = kP < 0 ? -1 : m + kP, D = m + kD;
  const recogidaSinPunto = P >= 0 && !e.puntos[P];
  const mide = medidorDeOrdenes(e);
  const excesoDeAhora = mide(Array.from({ length: m }, (_, i) => i)).exceso;

  type Puesto = { i: number; j: number; exceso: number; tE: number; tarde: number; coste: number; cmi: number; carga: number };
  const puestos: Puesto[] = [];
  const orden = new Int32Array(m + (P >= 0 ? 2 : 1));
  const arma = (i: number, j: number) => {
    let w = 0;
    for (let x = 0; x <= m; x++) {
      if (P >= 0 && x === i) orden[w++] = P;
      if (x === j) orden[w++] = D;
      if (x < m) orden[w++] = x;
    }
    return orden;
  };
  const desde = Math.max(0, Math.min(filasFijas, m));
  for (let j = desde; j <= m; j++) {
    // Sin punto de recogida no hay camino que medir: va pegada delante de su entrega, como siempre.
    for (let i = P < 0 || recogidaSinPunto ? j : desde; i <= j; i++) {
      const x = mide(arma(i, j));
      puestos.push({ i, j, exceso: Math.max(0, x.exceso - excesoDeAhora), tE: x.tardeEstrecha, tarde: x.tardeEstrecha + x.tardeAncha, coste: costeDe(x.minutos, x.centiMillas), cmi: x.centiMillas, carga: x.carga });
    }
  }

  const bandaDe = (xs: readonly Puesto[]) => Math.min(...xs.map((x) => x.cmi)) + TOLERANCIA_DE_PASO.millas * 100;
  // A igual coste: lo que menos carga pasea, y luego lo más tarde posible (la nueva no adelanta a las que ya estaban).
  const porCriterio = (x: Puesto, y: Puesto) => x.tE - y.tE || x.tarde - y.tarde || x.coste - y.coste || x.carga - y.carga || y.j - x.j || y.i - x.i;
  const deAntes = reglasDeLaEntrada(ruta);
  const enLista = (x: Puesto) => Array.from(arma(x.i, x.j), (k) => e.paradas[k]);
  const rompe = (x: Puesto) => violacionesNuevas(deAntes, reglasDeLaEntrada(entradaEnOrden(e, enLista(x))));
  /** El mejor de los que cumplen todo. Por tandas de millas: los de la banda corta, y solo si ninguno cumple, los siguientes. */
  const elPrimeroLimpio = (): Puesto | null => {
    let quedan = puestos.filter((x) => x.exceso === 0);
    while (quedan.length) {
      const tope = bandaDe(quedan);
      const limpio = quedan.filter((x) => x.cmi <= tope).sort(porCriterio).find((x) => rompe(x).length === 0);
      if (limpio) return limpio;
      quedan = quedan.filter((x) => x.cmi > tope);
    }
    return null;
  };
  const limpio = elPrimeroLimpio();
  let elegido = limpio;
  if (!elegido) {
    // Ninguno cumple todo: el que menos se pasa de carga y, de esos, el del criterio. Se devuelve con lo que rompe.
    const menos = Math.min(...puestos.map((x) => x.exceso));
    const iguales = puestos.filter((x) => x.exceso === menos), tope = bandaDe(iguales);
    elegido = iguales.filter((x) => x.cmi <= tope).sort(porCriterio)[0];
  }

  const paradas = enLista(elegido);
  const entrada = entradaEnOrden(e, paradas);
  const antes = mideLaLista(ruta), despues = mideLaLista(entrada);
  const tardeAntes = new Map(antes.tarde.map((t) => [t.orden, t.minutos]));
  const retrasos = despues.tarde.map((t) => ({ orden: t.orden, antesMin: tardeAntes.get(t.orden) ?? 0, despuesMin: t.minutos })).filter((r) => r.despuesMin > r.antesMin);
  const filaEntrega = paradas.indexOf(entrega);
  const filaRecogida = P >= 0 ? paradas.indexOf(e.paradas[P]) : null;
  const tienda = (f: number) => { const p = paradas[f]; return p?.tipo === "P" ? (p.tienda ?? "").trim().toLowerCase() : ""; };
  return {
    ok: true, paradas, entrada, filaRecogida, filaEntrega,
    puestoEntrega: paradas.slice(0, filaEntrega).filter((p) => p.tipo === "D").length,
    enVisitaExistente: filaRecogida != null && !!tienda(filaRecogida) && (tienda(filaRecogida - 1) === tienda(filaRecogida) || tienda(filaRecogida + 1) === tienda(filaRecogida)),
    millasExtra: Math.round(despues.centiMillas - antes.centiMillas) / 100,
    minutosExtra: despues.minutos - antes.minutos,
    tardeExtraMin: Math.max(0, minutosTarde(despues) - minutosTarde(antes)), retrasos,
    cargaMax: picoDeCarga(entrada), terminaMin: Math.round(entrada.salidaMin ?? SALIDA_POR_DEFECTO_MIN) + despues.minutos,
    cabe: limpio !== null, reglasNuevas: limpio ? [] : rompe(elegido), excesoExtra: Math.max(0, Math.round((despues.exceso - antes.exceso) * 100) / 100), recogidaSinPunto, antes, despues,
  };
}
const minutosTarde = (m: MedidaDeLaLista) => m.tarde.reduce((s, t) => s + t.minutos, 0);

/** Una orden por colocar: su id y sus filas (lo que `insertaElPar` llama `nueva`). */
export interface OrdenPorColocar { id: string; filas: EntradaDeOptimizar }

/**
 * Varias órdenes nuevas en la misma ruta: UNA detrás de otra, cada una viendo a las anteriores ya dentro. El orden no depende
 * de cómo se marcaron: en cada paso entra la que MENOS cuesta en ese momento (minutos y millas; a igualdad, por id), así las
 * que comparten tienda acaban en la misma visita. Las que no se pueden medir (sin punto, o ya en la ruta) salen en `sinColocar`.
 */
export function insertaVarias({ ruta, nuevas, filasFijas }: { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; filasFijas?: number }): { entrada: EntradaDeOptimizar; colocadas: { id: string; r: ParColocado }[]; sinColocar: { id: string; motivo: "sin_punto" | "ya_esta" }[] } {
  let entrada = ruta;
  let quedan = [...nuevas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const colocadas: { id: string; r: ParColocado }[] = [], sinColocar: { id: string; motivo: "sin_punto" | "ya_esta" }[] = [];
  while (quedan.length) {
    const pruebas: { o: OrdenPorColocar; r: ParColocado; coste: number }[] = [];
    for (const o of quedan) {
      const r = insertaElPar({ ruta: entrada, nueva: o.filas, filasFijas });
      if (r.ok) pruebas.push({ o, r, coste: costeDe(r.minutosExtra, r.millasExtra * 100) });
      else sinColocar.push({ id: o.id, motivo: r.motivo });
    }
    if (!pruebas.length) break;
    const gana = pruebas.reduce((a, b) => (Number(b.r.cabe) - Number(a.r.cabe) || a.coste - b.coste) > 0 ? b : a);
    colocadas.push({ id: gana.o.id, r: gana.r });
    entrada = gana.r.entrada;
    quedan = pruebas.map((x) => x.o).filter((o) => o !== gana.o);
  }
  return { entrada, colocadas, sinColocar };
}

// ---------------------------------------------------------------------------------------------------------------------
// (b) Lo que costaría con cada chofer.

export interface ChoferCandidato {
  clave: string;
  /** Su ruta de ahora. Si ya lleva alguna de las órdenes, se mide sin ella y vuelta a meter (`yaLaLleva`). */
  ruta: EntradaDeOptimizar;
  /** La ruta está bloqueada: no se toca. */
  bloqueada?: boolean;
  /** Lo que pide alguna de las órdenes y su camión no tiene (`faltanAlChofer`). */
  leFalta?: readonly string[];
  /** Hasta qué minuto dura su turno, para avisar si se pasa. */
  turnoHastaMin?: number | null;
  filasFijas?: number;
}

export type CodigoDeChofer = "bloqueada" | "falta_requisito" | "sin_punto" | "sin_capacidad" | "rompe_regla" | "tarde" | "pasa_del_turno" | "recogida_sin_punto";
export interface MotivoDeChofer { codigo: CodigoDeChofer; en: string; es: string }

export interface CosteConChofer {
  clave: string;
  /** `false`: no puede llevarlas, y `motivo` dice por qué. Llegar tarde o pasarse del turno NO lo impide: va en `avisos`. */
  puede: boolean;
  motivo: MotivoDeChofer | null;
  avisos: MotivoDeChofer[];
  /** Ya lleva alguna de estas órdenes. */
  yaLaLleva: boolean;
  /** Lo añadido es poco para esa ruta: hasta 3 millas o el 5 % de lo que ya hace (solo si ya hace algo). */
  dePaso: boolean;
  /** `null` si no se pudo medir (bloqueada, sin requisito o sin punto). */
  millasExtra: number | null;
  minutosExtra: number | null;
  tardeExtraMin: number | null;
  cargaMax: number | null;
  capacidad: number | null;
  terminaMin: number | null;
  /** La lista que quedaría si se le asignan: la misma que da `insertaVarias`. */
  paradas: ParadaDeLaLista[] | null;
}

const n1 = (n: number) => String(Math.round(n * 10) / 10);

/**
 * (b) Lo que costaría una orden —o las marcadas, juntas— con CADA chofer. Sale EN EL ORDEN en que entran los choferes: el del
 * recuadro lo fijan D-395 y D-421, y aquí no se recomienda a nadie (D-346), solo se enseña el coste.
 */
export function costeConCadaChofer({ nuevas, choferes }: { nuevas: readonly OrdenPorColocar[]; choferes: readonly ChoferCandidato[] }): CosteConChofer[] {
  const ids = new Set(nuevas.map((o) => o.id));
  return choferes.map((c): CosteConChofer => {
    const yaLaLleva = c.ruta.paradas.some((p) => p.tipo === "D" && ids.has(p.orden));
    const nada: CosteConChofer = {
      clave: c.clave, puede: false, motivo: null, avisos: [], yaLaLleva, dePaso: false, millasExtra: null, minutosExtra: null,
      tardeExtraMin: null, cargaMax: null, capacidad: c.ruta.capacidad, terminaMin: null, paradas: null,
    };
    if (c.bloqueada) return { ...nada, motivo: { codigo: "bloqueada", en: "Route is locked", es: "Ruta bloqueada" } };
    if (c.leFalta?.length) return { ...nada, motivo: { codigo: "falta_requisito", en: `Truck lacks: ${c.leFalta.join(", ")}`, es: `A su camión le falta: ${c.leFalta.join(", ")}` } };
    const ruta = [...ids].reduce(sinLaOrden, c.ruta);
    const { entrada, colocadas, sinColocar } = insertaVarias({ ruta, nuevas, filasFijas: c.filasFijas });
    if (sinColocar.length || !colocadas.length) return { ...nada, motivo: { codigo: "sin_punto", en: "Delivery has no map pin", es: "La entrega no tiene punto en el mapa" } };
    const antes = colocadas[0].r.antes, ultima = colocadas[colocadas.length - 1].r, despues = ultima.despues;
    const millasExtra = Math.round(despues.centiMillas - antes.centiMillas) / 100;
    const tardeExtraMin = Math.max(0, minutosTarde(despues) - minutosTarde(antes));
    const motivo: MotivoDeChofer | null = colocadas.some((x) => x.r.excesoExtra > 0)
      ? { codigo: "sin_capacidad", en: `Over capacity: ${n1(ultima.cargaMax)} of ${n1(c.ruta.capacidad ?? 0)} pallets`, es: `No cabe: ${n1(ultima.cargaMax)} de ${n1(c.ruta.capacidad ?? 0)} pallets` }
      : colocadas.some((x) => !x.r.cabe) ? { codigo: "rompe_regla", en: "Would break a store rule (unload first, one visit)", es: "Rompería una regla de tienda (descargar primero, una visita)" }
      : null;
    const avisos: MotivoDeChofer[] = [];
    if (tardeExtraMin > 0) avisos.push({ codigo: "tarde", en: `${tardeExtraMin} min late`, es: `${tardeExtraMin} min tarde` });
    if (c.turnoHastaMin != null && ultima.terminaMin > c.turnoHastaMin) {
      const mas = Math.round(ultima.terminaMin - c.turnoHastaMin);
      avisos.push({ codigo: "pasa_del_turno", en: `Ends ${mas} min after the shift`, es: `Termina ${mas} min después de su turno` });
    }
    if (colocadas.some((x) => x.r.recogidaSinPunto)) avisos.push({ codigo: "recogida_sin_punto", en: "Pickup has no map pin: its drive isn't counted", es: "La recogida no tiene punto: su viaje no se cuenta" });
    return {
      ...nada, puede: motivo === null, motivo, avisos, millasExtra, minutosExtra: despues.minutos - antes.minutos, tardeExtraMin, cargaMax: ultima.cargaMax, terminaMin: ultima.terminaMin,
      dePaso: ruta.paradas.length > 0 && millasExtra <= Math.max(TOLERANCIA_DE_PASO.millas, (antes.centiMillas / 100) * 0.05), paradas: [...entrada.paradas],
    };
  });
}

/** Una copia ordenada: los que pueden, del más barato al más caro (minutos, media milla y el retraso, con los pesos del motor); luego los que no.
 *  Para medir; el recuadro de la pantalla guarda su orden de siempre. */
export function ordenaPorCoste(costes: readonly CosteConChofer[]): CosteConChofer[] {
  const coste = (x: CosteConChofer) => (x.minutosExtra == null ? Number.MAX_SAFE_INTEGER : costeDe(x.minutosExtra, (x.millasExtra ?? 0) * 100) + PESOS_POR_DEFECTO.tarde * (x.tardeExtraMin ?? 0));
  return [...costes].sort((a, b) => Number(b.puede) - Number(a.puede) || coste(a) - coste(b) || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
}
