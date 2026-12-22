import { violacionesNuevas } from "@/lib/auto-optimiza-la-ruta";
import { insertaElPar, insertaVarias, type OrdenPorColocar, type ParColocado, type ResultadoDelPar } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { medidorDeOrdenes, mideLaLista, SALIDA_POR_DEFECTO_MIN, type EntradaDeOptimizar, type MedidaDeLaLista } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, picoDeCarga, reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";
import { MARGEN_DEL_RELEVO_MIN } from "@/lib/relevo-a-tiempo";
import { PESOS_POR_DEFECTO } from "@/lib/route-engine";
import { TOLERANCIA_DE_PASO } from "@/lib/route-engine/de-paso";

/**
 * Los dos pasos de un relevo en la MISMA ruta: el paso b no se recoge antes de que el paso a llegue a la tienda de relevo
 * (D-994), tenga horas la ruta o no. La espera por hora (`recogidaDesde`) solo existía con la ruta ya medida: con los dos pasos
 * nuevos, uno de cada cuatro quedaba al revés. Aquí es un ORDEN: la entrega de a va delante de la recogida de b. Todo puro.
 */

/** Cada paso b → su paso a (`pasoAnteriorPorId`). */
export type AntesDe = ReadonlyMap<string, string>;
export const SIN_RELEVOS: AntesDe = new Map();

type Lista = readonly ParadaDeLaLista[];
const filaDe = (l: Lista, tipo: "P" | "D", id: string): number => l.findIndex((p) => (p.tipo === "P" ? tipo === "P" && p.ordenes.includes(id) : tipo === "D" && p.orden === id));

/** Los pasos b que en esta lista se recogen antes de que llegue su paso a. */
export const relevosAlReves = (lista: Lista, antesDe: AntesDe): string[] => [...antesDe]
  .filter(([b, a]) => { const p = filaDe(lista, "P", b); return p >= 0 && p < filaDe(lista, "D", a); }).map(([b]) => b);

const saca = (lista: Lista, id: string): { resto: ParadaDeLaLista[]; suyas: ParadaDeLaLista[] } => {
  const resto: ParadaDeLaLista[] = [], suyas: ParadaDeLaLista[] = [];
  for (const p of lista) {
    if (p.tipo === "D") { (p.orden === id ? suyas : resto).push(p); continue; }
    if (!p.ordenes.includes(id)) { resto.push(p); continue; }
    suyas.push({ ...p, ordenes: [id] });
    if (p.ordenes.length > 1) resto.push({ ...p, ordenes: p.ordenes.filter((x) => x !== id) });
  }
  return { resto, suyas };
};

/** Una lista ya armada, con los relevos en orden moviendo SOLO lo que llega: el paso b detrás de su a, o el a delante de su b.
 *  Lo que ya estaba en la ruta no se mueve (D-1201). La misma lista si no había nada al revés. */
export function conLosRelevosEnOrden(lista: Lista, llegan: ReadonlySet<string>, antesDe: AntesDe): Lista {
  let l = lista;
  for (const b of relevosAlReves(lista, antesDe)) {
    const a = antesDe.get(b)!;
    if (!relevosAlReves(l, new Map([[b, a]])).length) continue;
    const mueve = llegan.has(b) ? b : llegan.has(a) ? a : null;
    if (!mueve) continue;
    const { resto, suyas } = saca(l, mueve);
    const en = mueve === b ? filaDe(resto, "D", a) + 1 : filaDe(resto, "P", b);
    l = [...resto.slice(0, en), ...suyas, ...resto.slice(en)];
  }
  return l;
}

/** A qué hora está libre la carga de b: cuando el camión LLEGA con a, más el margen de siempre (`recogidaDesdeDelRelevo`). */
export function desdeCuando(e: EntradaDeOptimizar, a: string): number {
  const n = filaDe(e.paradas, "D", a) + 1;
  const corta = <X,>(l: readonly X[] | undefined): X[] | undefined => l?.slice(0, n);
  // Se mide hasta a y sin vuelta a la base. La ventana, la descarga y la devolución de a van después de llegar: fuera.
  const sinLaUltima = <X,>(l: readonly (X | null)[] | undefined): (X | null)[] | undefined => corta(l)?.map((x, k) => (k === n - 1 ? null : x));
  const hasta = mideLaLista({
    ...e, paradas: e.paradas.slice(0, n), puntos: e.puntos.slice(0, n), cambios: e.cambios.slice(0, n), fin: null,
    ventanas: sinLaUltima(e.ventanas), servicios: sinLaUltima(e.servicios), regresos: sinLaUltima(e.regresos), recogidaDesde: corta(e.recogidaDesde), cargasFijas: corta(e.cargasFijas),
  });
  return Math.round(e.salidaMin ?? SALIDA_POR_DEFECTO_MIN) + hasta.minutos + MARGEN_DEL_RELEVO_MIN;
}
const conEspera = (e: EntradaDeOptimizar, b: string, desde: number): EntradaDeOptimizar => ({
  ...e, recogidaDesde: e.paradas.map((p, i) => (p.tipo === "P" && p.ordenes.includes(b) ? Math.max(desde, e.recogidaDesde?.[i] ?? 0) : e.recogidaDesde?.[i] ?? null)),
});

/**
 * `insertaElPar` con un tope por DETRÁS: la entrega de la nueva va, como tarde, delante de la fila `hasta` de la ruta. Hace
 * falta para el paso a que llega cuando su b ya está. El mismo criterio, puesto por puesto (la prueba lo compara con él sin
 * tope): si `insertaElPar` aprende a poner tope, esto sobra. `espera`: el paso b que tiene que esperar a esta orden.
 */
export function insertaElParAntesDe({ ruta, nueva, desde = 0, hasta, espera }: { ruta: EntradaDeOptimizar; nueva: EntradaDeOptimizar; desde?: number; hasta: number; espera?: string }): ResultadoDelPar {
  const libre = insertaElPar({ ruta, nueva });
  if (!libre.ok) return libre;
  const e = libre.entrada, m = ruta.paradas.length;
  const puesto = new Map(e.paradas.map((p, i) => [p, i]));
  const viejas = ruta.paradas.map((p) => {
    const k = puesto.get(p);
    if (k == null) throw new Error("insertaElParAntesDe: la ruta cambió al insertar");
    return k;
  });
  const D = libre.filaEntrega, P = libre.filaRecogida;
  const laEntrega = e.paradas[D], id = laEntrega.tipo === "D" ? laEntrega.orden : "";
  const mide = medidorDeOrdenes(e), excesoDeAhora = mide(viejas).exceso;
  const arma = (i: number, j: number) => [...viejas.slice(0, i), ...(P == null ? [] : [P]), ...viejas.slice(i, j), D, ...viejas.slice(j, m)];
  type Puesto = { i: number; j: number; exceso: number; tE: number; tarde: number; coste: number; cmi: number; carga: number };
  const puestos: Puesto[] = [];
  const primera = Math.min(desde, hasta);
  for (let j = primera; j <= hasta; j++) for (let i = P == null || libre.recogidaSinPunto ? j : primera; i <= j; i++) {
    const x = mide(arma(i, j));
    puestos.push({ i, j, exceso: Math.max(0, x.exceso - excesoDeAhora), tE: x.tardeEstrecha, tarde: x.tardeEstrecha + x.tardeAncha, coste: PESOS_POR_DEFECTO.manejo * x.minutos + PESOS_POR_DEFECTO.millas * (x.centiMillas / 100), cmi: x.centiMillas, carga: x.carga });
  }
  const bandaDe = (xs: readonly Puesto[]) => Math.min(...xs.map((x) => x.cmi)) + TOLERANCIA_DE_PASO.millas * 100;
  const porCriterio = (x: Puesto, y: Puesto) => x.tE - y.tE || x.tarde - y.tarde || x.coste - y.coste || x.carga - y.carga || y.j - x.j || y.i - x.i;
  const deAntes = reglasDeLaEntrada(ruta);
  const queda = (x: Puesto) => {
    const l = entradaEnOrden(e, arma(x.i, x.j).map((k) => e.paradas[k]));
    return espera ? conEspera(l, espera, desdeCuando(l, id)) : l;
  };
  const rompe = (x: Puesto) => violacionesNuevas(deAntes, reglasDeLaEntrada(queda(x)));
  let limpio: Puesto | null = null;
  for (let quedan = puestos.filter((x) => x.exceso === 0); quedan.length && !limpio; ) {
    const tope = bandaDe(quedan);
    limpio = quedan.filter((x) => x.cmi <= tope).sort(porCriterio).find((x) => rompe(x).length === 0) ?? null;
    quedan = quedan.filter((x) => x.cmi > tope);
  }
  let elegido = limpio;
  if (!elegido) {
    const menos = Math.min(...puestos.map((x) => x.exceso)), iguales = puestos.filter((x) => x.exceso === menos), tope = bandaDe(iguales);
    elegido = iguales.filter((x) => x.cmi <= tope).sort(porCriterio)[0];
  }
  const entrada = queda(elegido), paradas = entrada.paradas;
  const antes = libre.antes, despues = mideLaLista(entrada), eran = new Map(antes.tarde.map((x) => [x.orden, x.minutos]));
  const suma = (x: MedidaDeLaLista) => x.tarde.reduce((s, y) => s + y.minutos, 0);
  const filaEntrega = filaDe(paradas, "D", id), filaRecogida = P == null ? null : filaDe(paradas, "P", id);
  const tienda = (f: number) => { const p = paradas[f]; return p?.tipo === "P" ? (p.tienda ?? "").trim().toLowerCase() : ""; };
  return {
    ok: true, paradas: [...paradas], entrada, filaRecogida, filaEntrega, puestoEntrega: paradas.slice(0, filaEntrega).filter((p) => p.tipo === "D").length,
    enVisitaExistente: filaRecogida != null && !!tienda(filaRecogida) && (tienda(filaRecogida - 1) === tienda(filaRecogida) || tienda(filaRecogida + 1) === tienda(filaRecogida)),
    millasExtra: Math.round(despues.centiMillas - antes.centiMillas) / 100, minutosExtra: despues.minutos - antes.minutos, tardeExtraMin: Math.max(0, suma(despues) - suma(antes)),
    retrasos: despues.tarde.map((x) => ({ orden: x.orden, antesMin: eran.get(x.orden) ?? 0, despuesMin: x.minutos })).filter((x) => x.despuesMin > x.antesMin),
    cargaMax: picoDeCarga(entrada), terminaMin: Math.round(entrada.salidaMin ?? SALIDA_POR_DEFECTO_MIN) + despues.minutos,
    cabe: limpio !== null, reglasNuevas: limpio ? [] : rompe(elegido), excesoExtra: Math.max(0, Math.round((despues.exceso - antes.exceso) * 100) / 100), recogidaSinPunto: libre.recogidaSinPunto, antes, despues,
  };
}

export interface Insertadas {
  entrada: EntradaDeOptimizar;
  colocadas: { id: string; r: ParColocado }[];
  sinColocar: { id: string; motivo: "sin_punto" | "ya_esta" | "paso_a" }[];
}

/** `insertaVarias` con los relevos en orden. Sin ninguno que toque a esta ruta, es exactamente `insertaVarias`. */
export function insertaConRelevos({ ruta, nuevas, antesDe }: { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; antesDe: AntesDe }): Insertadas {
  const son = new Set(nuevas.map((o) => o.id));
  const bDe = new Map([...antesDe].map(([b, a]) => [a, b]));
  const traeA = (id: string) => { const a = antesDe.get(id); return a != null && (son.has(a) || filaDe(ruta.paradas, "D", a) >= 0) ? a : null; };
  const vaDelante = (id: string) => { const b = bDe.get(id); return b != null && !son.has(b) && filaDe(ruta.paradas, "P", b) >= 0 ? b : null; };
  const atadas = nuevas.filter((o) => traeA(o.id) || vaDelante(o.id));
  if (!atadas.length) return insertaVarias({ ruta, nuevas });
  const out: Insertadas = insertaVarias({ ruta, nuevas: nuevas.filter((o) => !atadas.includes(o)) });
  // El paso a siempre entra antes que su b.
  const quedan = [...atadas].sort((x, y) => (x.id < y.id ? -1 : 1));
  while (quedan.length) {
    const k = Math.max(0, quedan.findIndex((o) => !quedan.some((q) => q.id === antesDe.get(o.id))));
    const [o] = quedan.splice(k, 1);
    const a = traeA(o.id), b = vaDelante(o.id);
    const fila = a ? filaDe(out.entrada.paradas, "D", a) : -1;
    if (a && fila < 0) { out.sinColocar.push({ id: o.id, motivo: "paso_a" }); continue; }
    const filas = a ? conEspera(o.filas, o.id, desdeCuando(out.entrada, a)) : o.filas;
    const r = b ? insertaElParAntesDe({ ruta: out.entrada, nueva: filas, desde: fila + 1, hasta: filaDe(out.entrada.paradas, "P", b), espera: b })
      : insertaElPar({ ruta: out.entrada, nueva: filas, filasFijas: fila + 1 });
    if (!r.ok) { out.sinColocar.push({ id: o.id, motivo: r.motivo }); continue; }
    out.colocadas.push({ id: o.id, r });
    out.entrada = r.entrada;
  }
  return out;
}
