import { violacionesNuevas } from "@/lib/auto-optimiza-la-ruta";
import type { Colocacion, OrdenAlFinal } from "@/lib/gestor/coloca-en-la-ruta";
import type { AntesDe, MotivoDeNoColocar, OrdenPorColocar, ParColocado, ResultadoDelPar } from "@/lib/inserta-el-par";
import type { ParadaDeLaLista } from "@/lib/lista-unica";
import { medidorDeOrdenes, mideLaLista, SALIDA_POR_DEFECTO_MIN, type EntradaDeOptimizar, type MedidaDeLaLista } from "@/lib/optimiza-la-ruta";
import { entradaEnOrden, picoDeCarga, reglasDeLaEntrada } from "@/lib/optimiza-sin-empeorar";
import { MARGEN_DEL_RELEVO_MIN } from "@/lib/relevo-a-tiempo";
import { TOLERANCIA_DE_PASO } from "@/lib/route-engine/de-paso";
import { PESOS_POR_DEFECTO } from "@/lib/route-engine/evalua";

/**
 * SOLO PARA PRUEBAS. La colocación tal como estaba en Entregas 1.691.0, antes de acelerarla: la vara de
 * `coloca-rapido.test.ts`, que exige el mismo resultado en rutas al azar. Si un día se cambia A PROPÓSITO dónde entra una
 * orden, aquí se cambia lo mismo o se borra esta copia con su prueba.
 */
const SIN_RELEVOS: AntesDe = new Map();
const costeDe = (minutos: number, centiMillas: number): number => PESOS_POR_DEFECTO.manejo * minutos + PESOS_POR_DEFECTO.millas * (centiMillas / 100);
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
function conLasEsperas(e: EntradaDeOptimizar, antesDe: AntesDe): EntradaDeOptimizar {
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
function sinLaOrden(e: EntradaDeOptimizar, id: string): EntradaDeOptimizar {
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
 * `antesDe`: los relevos del día. Con el otro paso en esta ruta, ningún puesto pone la recogida de b delante de la entrega de a.
 */
function insertaElPar({ ruta: rutaDada, nueva, filasFijas = 0, antesDe = SIN_RELEVOS }: { ruta: EntradaDeOptimizar; nueva: EntradaDeOptimizar; filasFijas?: number; antesDe?: AntesDe }): ResultadoDelPar {
  const ruta = conLasEsperas(rutaDada, antesDe);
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
  for (let j = desde; j <= hasta; j++) {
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
  const queda = (x: Puesto) => conLasEsperas(entradaEnOrden(e, enLista(x)), antesDe);
  const rompe = (x: Puesto) => violacionesNuevas(deAntes, reglasDeLaEntrada(queda(x)));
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
      const y = deVerdad(x);
      if ((!mejor || porCriterio(y, mejor) < 0) && vale(x)) mejor = y;
    }
    return mejor;
  };
  /** El mejor de los que cumplen todo. Por tandas de millas: los de la banda corta, y solo si ninguno cumple, los siguientes. */
  const elPrimeroLimpio = (): Puesto | null => {
    let quedan = puestos.filter((x) => x.exceso === 0);
    while (quedan.length) {
      const tope = bandaDe(quedan);
      const limpio = elMejor(quedan.filter((x) => x.cmi <= tope), (x) => rompe(x).length === 0);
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


/**
 * Varias órdenes nuevas en la misma ruta: UNA detrás de otra, cada una viendo a las anteriores ya dentro. El orden no depende
 * de cómo se marcaron: en cada paso entra la que MENOS cuesta en ese momento (minutos y millas; a igualdad, por id), así las
 * que comparten tienda acaban en la misma visita. Las que no se pueden medir (sin punto, o ya en la ruta) salen en `sinColocar`.
 * Un paso b espera a que entre su paso a, vengan como vengan; si el a no se puede colocar, el b tampoco (`relevo`).
 */
function insertaVarias({ ruta, nuevas, filasFijas, antesDe = SIN_RELEVOS }: { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; filasFijas?: number; antesDe?: AntesDe }): { entrada: EntradaDeOptimizar; colocadas: { id: string; r: ParColocado }[]; sinColocar: { id: string; motivo: MotivoDeNoColocar }[] } {
  let entrada = conLasEsperas(ruta, antesDe);
  let quedan = [...nuevas].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const colocadas: { id: string; r: ParColocado }[] = [], sinColocar: { id: string; motivo: MotivoDeNoColocar }[] = [];
  while (quedan.length) {
    const sinA = quedan.find((o) => { const a = antesDe.get(o.id); return a != null && sinColocar.some((x) => x.id === a); });
    if (sinA) { sinColocar.push({ id: sinA.id, motivo: "relevo" }); quedan = quedan.filter((o) => o !== sinA); continue; }
    const faltaSuA = (o: OrdenPorColocar) => quedan.some((x) => x.id === antesDe.get(o.id));
    const esperan = quedan.filter(faltaSuA);
    const pruebas: { o: OrdenPorColocar; r: ParColocado; coste: number }[] = [];
    for (const o of quedan.filter((x) => !faltaSuA(x))) {
      const r = insertaElPar({ ruta: entrada, nueva: o.filas, filasFijas, antesDe });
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

export function colocaLento({ ruta, nuevas, antesDe }: { ruta: EntradaDeOptimizar; nuevas: readonly OrdenPorColocar[]; antesDe: AntesDe }): Colocacion {
  const alFinal: OrdenAlFinal[] = [];
  let quedan = [...nuevas];
  for (;;) {
    const v = insertaVarias({ ruta, nuevas: quedan, antesDe });
    const noCabe = v.colocadas.find((c) => !c.r.cabe);
    if (noCabe) {
      const claves = [...new Set(noCabe.r.reglasNuevas.map((x) => x.clave))];
      alFinal.push({ id: noCabe.id, claves: claves.length ? claves : ["sobre_capacidad"] });
      // Si el paso a va al final, lo que le sigue en el relevo también, detrás de él.
      for (let k = alFinal.length - 1; k < alFinal.length; k++) {
        for (const o of quedan) if (antesDe.get(o.id) === alFinal[k].id && !alFinal.some((x) => x.id === o.id)) alFinal.push({ id: o.id, claves: ["tras_su_paso_a"] });
      }
      quedan = quedan.filter((o) => !alFinal.some((x) => x.id === o.id));
      continue;
    }
    for (const s of v.sinColocar) alFinal.push({ id: s.id, claves: [s.motivo === "sin_punto" ? "sin_punto" : s.motivo === "relevo" ? "tras_su_paso_a" : "parada_repetida"] });
    let paradas: ParadaDeLaLista[] = [...v.entrada.paradas];
    for (const x of alFinal) {
      if (v.sinColocar.some((s) => s.id === x.id && s.motivo === "ya_esta")) continue;
      const filas = nuevas.find((o) => o.id === x.id)?.filas.paradas ?? [];
      // Un paso a que no cabe, con su b ya en la ruta: justo delante de b, no al final.
      const b = paradas.findIndex((p) => p.tipo === "P" && p.ordenes.some((id) => antesDe.get(id) === x.id));
      if (b >= 0) x.claves = [...x.claves, "delante_de_su_paso_b"];
      paradas = b < 0 ? [...paradas, ...filas] : [...paradas.slice(0, b), ...filas, ...paradas.slice(b)];
    }
    return { paradas, colocadas: v.colocadas, alFinal };
  }
}

