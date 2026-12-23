import { violacionesNuevas } from "./auto-optimiza-la-ruta";
import type { ParadaDeLaLista } from "./lista-unica";
import { medidorDeOrdenes, mideLaLista, SALIDA_POR_DEFECTO_MIN, type EntradaDeOptimizar, type MedidaDeLaLista, type MedidaRapida } from "./optimiza-la-ruta";
import { entradaEnOrden, picoDeCarga, reglasDeLaEntrada } from "./optimiza-sin-empeorar";
import { TOLERANCIA_DE_PASO } from "./route-engine/de-paso";
import { PESOS_POR_DEFECTO } from "./route-engine/evalua";
import { MARGEN_DEL_RELEVO_MIN } from "./relevo-a-tiempo";
import { vigilaLasReglas } from "./reglas-rapidas";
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
 *   · **Relevos (D-994)**: con los dos pasos en la MISMA ruta, el paso b no se recoge antes de entregar el paso a. No es una
 *     espera: esos puestos no existen (`antesDe`). Con el paso a en otra ruta manda `recogidaDesde`, como siempre. Los puestos se
 *     comparan ya con la espera que tendrá cada b en la lista que quedaría, que es la que se guarda.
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
/** `relevo`: ningún puesto deja el paso b detrás de su paso a. */
export type MotivoDeNoColocar = "sin_punto" | "ya_esta" | "relevo";
export type ResultadoDelPar = ParColocado | { ok: false; motivo: MotivoDeNoColocar };

/** Cada paso b de un relevo → su paso a, por id de orden: los pares de `pasoAnteriorPorId` (relevo-a-tiempo). */
export type AntesDe = ReadonlyMap<string, string>;
const SIN_RELEVOS: AntesDe = new Map();
const filaDeLaEntrega = (l: readonly ParadaDeLaLista[], id: string | undefined) => (id == null ? -1 : l.findIndex((p) => p.tipo === "D" && p.orden === id));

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

/** A qué hora llega el camión con la entrega de la fila `k` (sin su ventana ni su descarga). */
function llegaALaFila(e: EntradaDeOptimizar, k: number): number {
  const out: Record<string, unknown> = { ...e, paradas: e.paradas.slice(0, k + 1), fin: null };
  for (const l of LISTAS) if (e[l]) out[l] = e[l]!.slice(0, k + 1).map((x, i) => (i === k && (l === "ventanas" || l === "servicios" || l === "regresos") ? null : x));
  return Math.round(e.salidaMin ?? SALIDA_POR_DEFECTO_MIN) + mideLaLista(out as unknown as EntradaDeOptimizar).minutos;
}

/** La misma lista, con la espera de cada paso b cuyo paso a va delante en ESTA ruta: cuando llega a, más el margen de siempre
 *  (D-994). La misma entrada si no lleva ningún relevo. */
export function conLasEsperas(e: EntradaDeOptimizar, antesDe: AntesDe): EntradaDeOptimizar {
  let r = e;
  if (antesDe.size) e.paradas.forEach((p, i) => {
    if (p.tipo !== "P") return;
    for (const b of p.ordenes) {
      const k = filaDeLaEntrega(e.paradas, antesDe.get(b));
      if (k < 0 || k > i) continue;
      const desde = Math.max(r.recogidaDesde?.[i] ?? 0, llegaALaFila(r, k) + MARGEN_DEL_RELEVO_MIN);
      r = { ...r, recogidaDesde: e.paradas.map((_, x) => (x === i ? desde : r.recogidaDesde?.[x] ?? null)) };
    }
  });
  return r;
}

/** La ruta sin una orden (su recogida y su entrega). La misma entrada si no la llevaba. */
export function sinLaOrden(e: EntradaDeOptimizar, id: string): EntradaDeOptimizar {
  const quedan = e.paradas.map((p, i) => ({ p, i })).filter(({ p }) => (p.tipo === "D" ? p.orden !== id : !(p.ordenes.length === 1 && p.ordenes[0] === id)));
  if (quedan.length === e.paradas.length) return e;
  const out: Record<string, unknown> = { ...e, paradas: quedan.map(({ p }) => p) };
  for (const k of LISTAS) if (e[k]) out[k] = quedan.map(({ i }) => e[k]![i]);
  return out as unknown as EntradaDeOptimizar;
}

/** Lo de la ruta que no depende de la orden que entra: al probar muchas en la misma, se cuenta una vez. */
interface RutaPreparada { ruta: EntradaDeOptimizar; antes: MedidaDeLaLista; reglas: ReturnType<typeof reglasDeLaEntrada> }
function preparaLaRuta(dada: EntradaDeOptimizar, antesDe: AntesDe): RutaPreparada {
  const ruta = conLasEsperas(dada, antesDe);
  return { ruta, antes: mideLaLista(ruta), reglas: reglasDeLaEntrada(ruta) };
}

/**
 * (a) El mejor par de puestos para UNA orden en UNA ruta.
 *
 * `ruta`: la de ahora (`entradaDeOptimizar` / `entradaDeLaRuta`), con `tiempos` si están cargados. Vacía vale.
 * `nueva`: lo mismo, pero con las filas de esa orden y nada más: `[P, D]`, o `[D]` si ya está recogida.
 * `filasFijas`: cuántas filas del principio no admiten nada delante (lo ya hecho hoy). Por defecto, 0.
 * `antesDe`: los relevos del día. Con el otro paso en esta ruta, ningún puesto pone la recogida de b delante de la entrega de a.
 */
export function insertaElPar({ ruta: rutaDada, nueva, filasFijas = 0, antesDe = SIN_RELEVOS, yaPreparada }: { ruta: EntradaDeOptimizar; nueva: EntradaDeOptimizar; filasFijas?: number; antesDe?: AntesDe; yaPreparada?: RutaPreparada }): ResultadoDelPar {
  const { ruta, antes, reglas: deAntes } = yaPreparada ?? preparaLaRuta(rutaDada, antesDe);
  const m = ruta.paradas.length;
  const kP = nueva.paradas.findIndex((p) => p.tipo === "P"), kD = nueva.paradas.findIndex((p) => p.tipo === "D");
  const entrega = nueva.paradas[kD];
  if (!entrega || entrega.tipo !== "D" || !nueva.puntos[kD]) return { ok: false, motivo: "sin_punto" };
  if (ruta.paradas.some((p) => (p.tipo === "D" ? p.orden === entrega.orden : p.ordenes.includes(entrega.orden)))) return { ok: false, motivo: "ya_esta" };
  const P = kP < 0 ? -1 : m + kP, D = m + kD;
  // Los relevos: la recogida de b, detrás de la entrega de a (`trasA`); la entrega de a, delante de la recogida de b (`hasta`).
  const filaDeA = P < 0 ? -1 : filaDeLaEntrega(ruta.paradas, antesDe.get(entrega.orden)), trasA = filaDeA + 1;
  const filaDeB = ruta.paradas.findIndex((p) => p.tipo === "P" && p.ordenes.some((b) => antesDe.get(b) === entrega.orden));
  const hasta = filaDeB < 0 ? m : filaDeB;
  const desde = Math.max(0, Math.min(filasFijas, m), trasA);
  if (desde > hasta) return { ok: false, motivo: "relevo" };
  // La nueva es un paso b: mientras se prueban puestos ya espera a su a.
  const espera = filaDeA < 0 ? null : llegaALaFila(ruta, filaDeA) + MARGEN_DEL_RELEVO_MIN;
  const e = junta(ruta, espera == null ? nueva : { ...nueva, recogidaDesde: nueva.paradas.map((_, i) => (i === kP ? Math.max(espera, nueva.recogidaDesde?.[i] ?? 0) : nueva.recogidaDesde?.[i] ?? null)) });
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
  const apunta = (i: number, j: number, x: MedidaRapida) => {
    puestos.push({ i, j, exceso: Math.max(0, x.exceso - excesoDeAhora), tE: x.tardeEstrecha, tarde: x.tardeEstrecha + x.tardeAncha, coste: costeDe(x.minutos, x.centiMillas), cmi: x.centiMillas, carga: x.carga });
  };
  // Sin punto de recogida no hay camino que medir: va pegada delante de su entrega, como siempre.
  if (P < 0 || recogidaSinPunto) for (let j = desde; j <= hasta; j++) apunta(j, j, mide(arma(j, j)));
  else {
    // Con la recogida en su puesto, probar la entrega más abajo no cambia lo de delante: se mide una vez y se sigue desde ahí.
    const sinEntrega = new Int32Array(m + 1);
    for (let i = desde; i <= hasta; i++) {
      for (let x = 0; x <= m; x++) sinEntrega[x] = x < i ? x : x === i ? P : x - 1;
      mide.anota(sinEntrega);
      for (let j = i; j <= hasta; j++) apunta(i, j, mide.sigue(arma(i, j), j + 1));
    }
  }

  const bandaDe = (xs: readonly Puesto[]) => Math.min(...xs.map((x) => x.cmi)) + TOLERANCIA_DE_PASO.millas * 100;
  // A igual coste: lo que menos carga pasea, y luego lo más tarde posible (la nueva no adelanta a las que ya estaban).
  const porCriterio = (x: Puesto, y: Puesto) => x.tE - y.tE || x.tarde - y.tarde || x.coste - y.coste || x.carga - y.carga || y.j - x.j || y.i - x.i;
  const enLista = (x: Puesto) => Array.from(arma(x.i, x.j), (k) => e.paradas[k]);
  const queda = (x: Puesto) => conLasEsperas(entradaEnOrden(e, enLista(x)), antesDe);
  const rompe = (x: Puesto) => violacionesNuevas(deAntes, reglasDeLaEntrada(queda(x)));
  // El mismo sí o no que `rompe(x).length === 0`, sin armar la lista de violaciones: se pregunta por cada puesto.
  let vigila: ((orden: ArrayLike<number>) => boolean) | null = null;
  const cumple = (x: Puesto): boolean => {
    vigila ??= vigilaLasReglas(queda(x), e.paradas, deAntes);
    return !vigila(arma(x.i, x.j));
  };
  // Con un relevo entero en la lista, la espera de b depende del puesto: se vuelve a medir con ella. Millas, carga y exceso no cambian.
  const hayRelevo = [...antesDe].some(([b, a]) => filaDeLaEntrega(e.paradas, a) >= 0 && e.paradas.some((p) => p.tipo === "P" && p.ordenes.includes(b)));
  const todas = Array.from(orden, (_, k) => k);
  const deVerdad = (x: Puesto): Puesto => {
    if (!hayRelevo) return x;
    const y = medidorDeOrdenes(queda(x))(todas);
    return { ...x, tE: y.tardeEstrecha, tarde: y.tardeEstrecha + y.tardeAncha, coste: costeDe(y.minutos, y.centiMillas) };
  };
  /** El mejor por el criterio, medido de verdad. Esperar más nunca quita retraso ni minutos: lo medido sin esa espera es un mínimo, y
   *  en cuanto el siguiente ya no puede ganar se para, sin medir el resto. */
  const elMejor = (xs: readonly Puesto[], vale: (x: Puesto) => boolean): Puesto | null => {
    let mejor: Puesto | null = null;
    for (const x of [...xs].sort(porCriterio)) {
      if (mejor && porCriterio(x, mejor) > 0) break;
      if (!vale(x)) continue;
      const y = deVerdad(x);
      if (!mejor || porCriterio(y, mejor) < 0) mejor = y;
    }
    return mejor;
  };
  /** El mejor de los que cumplen todo. Por tandas de millas: los de la banda corta, y solo si ninguno cumple, los siguientes. */
  const elPrimeroLimpio = (): Puesto | null => {
    let quedan = puestos.filter((x) => x.exceso === 0);
    while (quedan.length) {
      const tope = bandaDe(quedan);
      const limpio = elMejor(quedan.filter((x) => x.cmi <= tope), cumple);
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
    elegido = elMejor(iguales.filter((x) => x.cmi <= tope), () => true)!;
  }

  const paradas = enLista(elegido);
  const entrada = queda(elegido);
  const despues = (hayRelevo ? null : mide.completa(Array.from(arma(elegido.i, elegido.j)))) ?? mideLaLista(entrada);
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

/** Lo ya medido al colocar en UNA ruta: la orden y las que entraron antes que ella, en orden → su resultado. Quien repite la
 *  colocación quitando una orden (`colocaEnLaRuta`) la pasa de vez en vez; solo vale con la misma ruta, las mismas filas y los mismos relevos. */
export type YaMedido = Map<string, ResultadoDelPar>;

/**
 * Varias órdenes nuevas en la misma ruta: UNA detrás de otra, cada una viendo a las anteriores ya dentro. El orden no depende
 * de cómo se marcaron: en cada paso entra la que MENOS cuesta en ese momento (minutos y millas; a igualdad, por id), así las
 * que comparten tienda acaban en la misma visita. Las que no se pueden medir (sin punto, o ya en la ruta) salen en `sinColocar`.
 * Un paso b espera a que entre su paso a, vengan como vengan; si el a no se puede colocar, el b tampoco (`relevo`).
 */
export function insertaVarias(p: PorInsertar): Insertadas {
  return deUnaVez(insertaPasoAPaso(p));
}
export interface PorInsertar { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; filasFijas?: number; antesDe?: AntesDe; yaMedido?: YaMedido }
export interface Insertadas { entrada: EntradaDeOptimizar; colocadas: { id: string; r: ParColocado }[]; sinColocar: { id: string; motivo: MotivoDeNoColocar }[] }
/** El trabajo sin parar hasta el final. */
export function deUnaVez<T>(pasos: Generator<void, T>): T {
  for (;;) { const p = pasos.next(); if (p.done) return p.value; }
}
/** `insertaVarias`, con una pausa posible (`yield`) antes de medir cada orden: quien la lleva decide cuándo dejar respirar a la pantalla. */
export function* insertaPasoAPaso({ ruta, nuevas, filasFijas, antesDe = SIN_RELEVOS, yaMedido = new Map() }: PorInsertar): Generator<void, Insertadas> {
  let entrada = conLasEsperas(ruta, antesDe);
  let quedan = [...nuevas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const colocadas: { id: string; r: ParColocado }[] = [], sinColocar: { id: string; motivo: MotivoDeNoColocar }[] = [];
  while (quedan.length) {
    const sinA = quedan.find((o) => { const a = antesDe.get(o.id); return a != null && sinColocar.some((x) => x.id === a); });
    if (sinA) { sinColocar.push({ id: sinA.id, motivo: "relevo" }); quedan = quedan.filter((o) => o !== sinA); continue; }
    const faltaSuA = (o: OrdenPorColocar) => quedan.some((x) => x.id === antesDe.get(o.id));
    const esperan = quedan.filter(faltaSuA);
    const pruebas: { o: OrdenPorColocar; r: ParColocado; coste: number }[] = [];
    let yaPreparada: RutaPreparada | undefined;
    for (const o of quedan.filter((x) => !faltaSuA(x))) {
      const k = JSON.stringify([o.id, ...colocadas.map((x) => x.id)]);
      let r = yaMedido.get(k);
      if (!r) { yield; yaPreparada ??= preparaLaRuta(entrada, antesDe); r = insertaElPar({ ruta: entrada, nueva: o.filas, filasFijas, antesDe, yaPreparada }); yaMedido.set(k, r); }
      if (r.ok) pruebas.push({ o, r, coste: costeDe(r.minutosExtra, r.millasExtra * 100) });
      else sinColocar.push({ id: o.id, motivo: r.motivo });
    }
    if (!pruebas.length) {
      if (esperan.length === quedan.length) { for (const o of esperan) sinColocar.push({ id: o.id, motivo: "relevo" }); break; }
      quedan = esperan;
      continue;
    }
    const gana = pruebas.reduce((a, b) => (Number(b.r.cabe) - Number(a.r.cabe) || a.coste - b.coste) > 0 ? b : a);
    colocadas.push({ id: gana.o.id, r: gana.r });
    entrada = gana.r.entrada;
    quedan = [...pruebas.map((x) => x.o).filter((o) => o !== gana.o), ...esperan];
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

export type CodigoDeChofer = "bloqueada" | "falta_requisito" | "sin_punto" | "sin_capacidad" | "rompe_regla" | "tarde" | "pasa_del_turno" | "recogida_sin_punto" | "relevo";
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
export function costeConCadaChofer({ nuevas, choferes, antesDe, yaMedido }: { nuevas: readonly OrdenPorColocar[]; choferes: readonly ChoferCandidato[]; antesDe?: AntesDe; yaMedido?: YaMedido }): CosteConChofer[] {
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
    const { entrada, colocadas, sinColocar } = insertaVarias({ ruta, nuevas, filasFijas: c.filasFijas, antesDe, yaMedido: ruta === c.ruta && !c.filasFijas ? yaMedido : undefined });
    if (sinColocar.length && sinColocar.every((x) => x.motivo === "relevo")) return { ...nada, motivo: { codigo: "relevo", en: "Relay: step B can't go after its step A here", es: "Relevo: el paso B no puede ir detrás de su paso A aquí" } };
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
