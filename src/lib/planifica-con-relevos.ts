import {
  evaluaPlan, parteOrdenesGrandes, planifica, type Entrada, type MotivoSinAsignar, type ParadaRef, type Parametros, type Plan, type PlanEvaluado, type RutaEvaluada,
} from "@/lib/route-engine";
import {
  conRecogidaDesde, paresAntesDeTiempo, recogidaDesdeDeLosPares, type ParDeRelevo, type RelevoAntesDeTiempo,
} from "./relevo-a-tiempo";

/**
 * Planificar un día CON relevos (D-NEXT, extiende D-994): el paso b no se recoge en la tienda de relevo antes de que llegue su
 * paso a (+1 h), vayan con el mismo chofer o con dos.
 *
 * El motor sabe esperar hasta una hora (`recogidaDesde`) y llegar antes de otra (la ventana), pero no que una depende de la otra.
 * Así que se planifica como siempre y, si algún b sale antes de tiempo, se elige una hora de CITA para cada relevo: el a llega
 * antes de ella y el b carga desde ella + 1 h. Con cita, los dos lados son independientes y el motor los resuelve como cualquier
 * día. Se prueban unas pocas citas (`CITAS`) y se queda el mejor plan. Lo que se devuelve se mide SIEMPRE con las llegadas de su propio plan (`evaluaConRelevos`): ninguna
 * hora viene de la vuelta anterior. Si un b no cabe después de su a, se queda fuera y lo dice (`espera_al_relevo`). Si el a no
 * tiene hora en el plan, no se inventa: el b se planifica y se avisa (`relevos`), como en Repartir.
 *
 * Sin relevos no hace nada: es `planifica` y `evaluaPlan`, byte a byte. Determinista: se corta por cuenta, nunca por reloj.
 */

/** Dónde se pone la cita, entre lo antes que el paso a podría llegar (0) y cuando llega sin el b estorbando (1). Se planifica una vez con cada una. */
export const CITAS = [1, 0.5, 0.15] as const;
/** Hasta cuántas órdenes se prueban todas las citas. Por cuenta y no por reloj: el plan no depende de lo rápida que sea la máquina. */
export const ORDENES_PARA_PROBAR_TODAS = 30;

export type EvaluadoConRelevos = PlanEvaluado & { relevos?: RelevoAntesDeTiempo[] };
export type PlanConRelevos = Plan & { relevos?: RelevoAntesDeTiempo[] };
type Secuencias = Readonly<Record<string, readonly ParadaRef[]>>;

const base = (id: string) => id.split("#")[0];
const secuenciasDe = (plan: Pick<Plan, "rutas">): Record<string, ParadaRef[]> =>
  Object.fromEntries(plan.rutas.map((r) => [r.chofer, r.paradas.map((p) => ({ orden: p.orden, tipo: p.tipo }))]));

/** Cuándo llega ENTERA cada entrega (en cargas `id#a`, `id#b`, la última) y cuándo se empieza a cargar cada orden (la primera). */
function horas(rutas: readonly RutaEvaluada[]) {
  const entrega = new Map<string, number>(), carga = new Map<string, number>();
  for (const r of rutas) for (const p of r.paradas) {
    const id = base(p.orden);
    if (p.tipo === "D") entrega.set(id, Math.max(entrega.get(id) ?? -Infinity, p.llegada));
    else carga.set(id, Math.min(carga.get(id) ?? Infinity, p.inicioServicio));
  }
  return { entrega: (id: string) => entrega.get(id) ?? null, carga: (id: string) => carga.get(id) ?? null };
}

/** Los pares que, con estas rutas, se esperan a sí mismos: el b se carga antes que su propio a en la misma ruta, o dos rutas se
 *  esperan la una a la otra. Ninguna espera los arregla: se sueltan (de uno en uno, por orden) y se avisan. */
function paresQueSePueden(pares: readonly ParDeRelevo[], secuencias: Secuencias): ParDeRelevo[] {
  const sitio = new Map<string, { ruta: string; i: number }>();
  for (const [ruta, sec] of Object.entries(secuencias)) sec.forEach((p, i) => {
    const k = `${p.tipo}:${base(p.orden)}`;
    if (p.tipo === "D" || !sitio.has(k)) sitio.set(k, { ruta, i });
  });
  let quedan = [...pares];
  for (;;) {
    // q → p: la carga del b de `q` va antes, en su ruta, que la entrega del a de `p`: retrasar q retrasa p.
    const siguientes = (q: ParDeRelevo) => { const b = sitio.get(`P:${q.paso}`); return !b ? [] : quedan.filter((p) => { const a = sitio.get(`D:${p.anterior}`); return !!a && a.ruta === b.ruta && b.i < a.i; }); };
    const enCirculo = quedan.find((inicio) => {
      const vistos = new Set<ParDeRelevo>(), cola = siguientes(inicio);
      while (cola.length) { const p = cola.pop()!; if (p === inicio) return true; if (!vistos.has(p)) { vistos.add(p); cola.push(...siguientes(p)); } }
      return false;
    });
    if (!enCirculo) return quedan;
    quedan = quedan.filter((p) => p !== enCirculo);
  }
}

const mismas = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>) => a.size === b.size && [...a].every(([k, v]) => b.get(k) === v);
const sinEspera = (e: Entrada): Entrada["ordenes"] => { const pasos = new Set(e.relevos?.map((r) => r.paso)); return e.ordenes.map((o) => { if (!pasos.has(o.id)) return o; const { recogidaDesde: _d, ...resto } = o; return resto; }); };

/** Lo que entra a medir: las secuencias y el día. `fijadas`, como en `evaluaPlan`. */
function mide(entrada: Entrada, secuencias: Secuencias, parametros: Parametros, fijadas?: ReadonlySet<string>) {
  const pares = paresQueSePueden(entrada.relevos ?? [], secuencias), ordenes = sinEspera(entrada);
  const evalua = (desde: ReadonlyMap<string, number>) => evaluaPlan({
    secuencias, ordenes: parteOrdenesGrandes(conRecogidaDesde(ordenes, desde), entrada.choferes).ordenes, choferes: entrada.choferes, matriz: entrada.matriz, porHora: entrada.porHora, parametros, fijadas,
  });
  let desde: ReadonlyMap<string, number> = new Map(), r = evalua(desde);
  // Sin círculos, cada vuelta deja quieto al menos un par más: con tantas como pares (y una) basta.
  for (let k = 0; k <= pares.length; k++) {
    const nuevo = recogidaDesdeDeLosPares(pares, horas(r.rutas).entrega);
    if (mismas(nuevo, desde)) break;
    desde = nuevo; r = evalua(desde);
  }
  const h = horas(r.rutas);
  return { evaluado: r, desde, avisos: paresAntesDeTiempo(entrada.relevos ?? [], h.carga, h.entrega) };
}

/** `evaluaPlan`, con cada paso b esperando a la llegada de su paso a EN ESTAS rutas. `relevos`: los que ni así se cumplen. */
export function evaluaConRelevos(entrada: Entrada, secuencias: Secuencias, parametros: Parametros, fijadas?: ReadonlySet<string>): EvaluadoConRelevos {
  if (!entrada.relevos?.length) return evaluaPlan({ secuencias, ordenes: parteOrdenesGrandes(entrada.ordenes, entrada.choferes).ordenes, choferes: entrada.choferes, matriz: entrada.matriz, porHora: entrada.porHora, parametros, fijadas });
  const { evaluado, avisos } = mide(entrada, secuencias, parametros, fijadas);
  return { ...evaluado, ...(avisos.length ? { relevos: avisos } : {}) };
}

/** La entrada con las esperas de ESTAS rutas escritas en sus órdenes, para guardarla: `evaluaPlan` a secas da las mismas horas. */
export function entradaConEsperas<E extends Entrada>(entrada: E, secuencias: Secuencias, parametros: Parametros): E {
  if (!entrada.relevos?.length) return entrada;
  return { ...entrada, ordenes: conRecogidaDesde(sinEspera(entrada), mide(entrada, secuencias, parametros).desde) };
}

interface Candidato { plan: Plan; evaluado: PlanEvaluado; desde: ReadonlyMap<string, number>; avisos: RelevoAntesDeTiempo[]; nota: number[] }

/** `planifica`, cumpliendo los relevos del día. */
export function planificaConRelevos(entrada: Entrada, parametros: Parametros): PlanConRelevos {
  const primero = planifica(entrada.relevos?.length ? { ...entrada, ordenes: sinEspera(entrada) } : entrada, parametros);
  if (!entrada.relevos?.length) return primero;

  const fijas = new Set([...Object.values(entrada.secuenciaFijada ?? {}).flat().map((p) => base(p.orden)), ...entrada.ordenes.filter((o) => Number(o.puesto) > 0).map((o) => o.id)]);
  /** Los que se incumplen y el motor podía evitar: tienen hora del a, y nadie fijó el b a mano. */
  const evitables = (avisos: readonly RelevoAntesDeTiempo[]) => avisos.filter((a) => a.llegadaDelAnterior != null && !fijas.has(a.paso));
  const candidato = (plan: Plan): Candidato => {
    const { evaluado, desde, avisos } = mide(entrada, secuenciasDe(plan), parametros, new Set(plan.rutas.flatMap((r) => r.paradas.filter((p) => p.fijada).map((p) => `${p.tipo}:${p.orden}`))));
    // Lo que la espera rompe y el motor no había aceptado (el turno, una ventana estrecha).
    const roto = Math.max(0, evaluado.violaciones.length - plan.violaciones.length);
    return { plan, evaluado, desde, avisos, nota: [evitables(avisos).length, roto, plan.sinAsignar.length, avisos.length, evaluado.coste.total, evaluado.rutas.reduce((s, r) => s + r.duracionMin, 0)] };
  };
  const gana = (a: Candidato, b: Candidato) => { for (let k = 0; k < a.nota.length; k++) if (a.nota[k] !== b.nota[k]) return a.nota[k] < b.nota[k]; return false; };

  let mejor = candidato(primero);
  const h = horas(primero.rutas);
  // Si nadie sale antes de tiempo (o el a no tiene hora: no hay a qué esperar), es el plan de siempre.
  if (!paresAntesDeTiempo(entrada.relevos, h.carga, h.entrega).some((a) => a.llegadaDelAnterior != null)) return conAvisos(primero, mejor);

  // Cuándo llega cada a en ese plan sin los b en medio, y lo antes que podría llegar llevándolo solo.
  const pasos = new Set(entrada.relevos.map((r) => r.paso)), anteriores = new Set(entrada.relevos.map((r) => r.anterior));
  const sinLosB = Object.fromEntries(Object.entries(secuenciasDe(primero)).map(([c, sec]) => [c, sec.filter((p) => !pasos.has(base(p.orden)) || anteriores.has(base(p.orden)))]));
  const tarde = horas(mide(entrada, sinLosB, parametros).evaluado.rutas).entrega;
  const pronto = (id: string) => {
    const o = entrada.ordenes.find((x) => x.id === id);
    if (!o) return null;
    const sola: ParadaRef[] = o.recogidaHecha ? [{ orden: id, tipo: "D" }] : [{ orden: id, tipo: "P" }, { orden: id, tipo: "D" }];
    return Math.min(...entrada.choferes.filter((c) => !o.choferFijado || c.id === o.choferFijado).map((c) =>
      evaluaPlan({ secuencias: { [c.id]: sola }, ordenes: [o], choferes: [c], matriz: entrada.matriz, porHora: entrada.porHora, parametros }).rutas[0].paradas.at(-1)!.llegada));
  };
  const extremos = new Map([...anteriores].flatMap((id) => { const p = pronto(id); return p == null || !Number.isFinite(p) ? [] : [[id, [p, Math.max(p, tarde(id) ?? p)]] as const]; }));
  const conCita = (cita: ReadonlyMap<string, number>) => conRecogidaDesde(sinEspera(entrada), recogidaDesdeDeLosPares(entrada.relevos!, (id) => cita.get(id) ?? null))
    .map((o) => { const t = cita.get(o.id); return t == null ? o : { ...o, estrecha: true, ventana: [o.ventana?.[0] ?? 0, Math.max(o.ventana?.[0] ?? 0, Math.min(t, o.estrecha && o.ventana ? o.ventana[1] : t))] as [number, number] }; });
  const probadas: ReadonlyMap<string, number>[] = [];
  for (const donde of CITAS) {
    const cita = new Map([...extremos].map(([id, [p, t]]) => [id, Math.round(p + (t - p) * donde)]));
    if (probadas.some((x) => mismas(x, cita))) continue;
    probadas.push(cita);
    const c = candidato(planifica({ ...entrada, ordenes: conCita(cita) }, parametros));
    if (gana(c, mejor)) mejor = c;
    // En un día grande, o con algo que no cabe (el motor insiste), cada planificación son muchos segundos: basta la primera cita
    // que cumple sin dejar a nadie más fuera.
    if ((entrada.ordenes.length > ORDENES_PARA_PROBAR_TODAS || primero.sinAsignar.length) && !mejor.nota[0] && !mejor.nota[1] && mejor.nota[2] <= primero.sinAsignar.length) break;
  }
  // Ninguna cita los cumple todos: los que no se pueden se quedan fuera, y el resto se planifica sin ellos.
  if (mejor.nota[0] || mejor.nota[1]) {
    const rotos = evitables(mejor.avisos).map((a) => a.paso);
    const salen = new Set(rotos.length ? rotos : [...mejor.desde.keys()].filter((id) => !fijas.has(id)));
    const sin = salen.size ? candidato(planifica({ ...entrada, ordenes: conRecogidaDesde(sinEspera(entrada), mejor.desde).filter((o) => !salen.has(o.id)) }, parametros)) : null;
    if (sin) {
      const fuera = [...salen].sort().map((orden) => ({ orden, motivo: "espera_al_relevo" as const }));
      sin.plan = { ...sin.plan, sinAsignar: [...sin.plan.sinAsignar, ...fuera] };
      sin.nota[2] += fuera.length;
      if (gana(sin, mejor)) mejor = sin;
    }
  }
  // Un b que sin la espera sí tenía sitio, se quedó fuera por el relevo: eso es lo que hay que decir.
  const yaFuera = new Set(primero.sinAsignar.map((s) => base(s.orden)));
  const motivo = (s: { orden: string; motivo: MotivoSinAsignar }) => (pasos.has(base(s.orden)) && !yaFuera.has(base(s.orden)) ? "espera_al_relevo" as const : s.motivo);
  return conAvisos({ ...mejor.plan, sinAsignar: mejor.plan.sinAsignar.map((s) => ({ ...s, motivo: motivo(s) })) }, mejor);
}

const conAvisos = (plan: Plan, c: Candidato): PlanConRelevos =>
  ({ ...plan, rutas: c.evaluado.rutas, coste: c.evaluado.coste, violaciones: c.evaluado.violaciones, ...(c.avisos.length ? { relevos: c.avisos } : {}) });
