import {
  evaluaPlan, faltanEnElCamion, parteOrdenesGrandes, planifica, type ChoferEntrada, type Entrada, type ParadaRef, type Parametros, type Plan, type PlanEvaluado, type RutaEvaluada, type SinAsignar,
} from "@/lib/route-engine";
import {
  conRecogidaDesde, paresAntesDeTiempo, recogidaDesdeDeLosPares, type ParDeRelevo, type RelevoAntesDeTiempo,
} from "./relevo-a-tiempo";
import { validaLaRuta } from "./route-engine/validador";

/**
 * Planificar un día CON relevos (D-NEXT, extiende D-994): el paso b no se recoge en la tienda de relevo antes de que llegue su
 * paso a (+1 h), vayan con el mismo chofer o con dos.
 *
 * El motor sabe esperar hasta una hora (`recogidaDesde`) y llegar antes de otra (la ventana), pero no que una depende de la otra.
 * Así que se planifica como siempre y, si algún b sale antes de tiempo, se elige una hora de CITA para cada relevo: el a llega
 * antes de ella y el b carga desde ella + 1 h. Con cita, los dos lados son independientes y el motor los resuelve como cualquier
 * día. Se prueban unas pocas citas (`CITAS`) y se queda el mejor plan. Lo que se devuelve se mide SIEMPRE con las llegadas de su propio plan (`evaluaConRelevos`): ninguna
 * hora viene de la vuelta anterior.
 *
 * Quien cede es SIEMPRE un paso b que nadie fijó ni numeró: si no cabe después de su a, o su a (o una carga suya) es de este día y
 * no va entero en el plan, se queda fuera y lo dice (`espera_al_relevo`), y con él el paso c que lo esperaba. Un plan que quite el
 * sitio a cualquier otra orden que el motor sí colocaba no se elige nunca. Si el a no es de los que se planifican (va en camino o
 * en una ruta bloqueada), no se le inventa hora: el b se planifica y se avisa (`relevos`), como en Repartir.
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

/** Cuándo llega ENTERA cada entrega (en cargas `id#a`, `id#b`, la última; si falta alguna, no ha llegado) y cuándo se empieza a cargar
 *  cada orden (la primera). `trozos`: las órdenes del día ya partidas en cargas. */
function horas(rutas: readonly RutaEvaluada[], trozos: readonly { id: string }[]) {
  const entrega = new Map<string, number>(), carga = new Map<string, number>(), faltan = new Map<string, number>();
  for (const o of trozos) faltan.set(base(o.id), (faltan.get(base(o.id)) ?? 0) + 1);
  for (const r of rutas) for (const p of r.paradas) {
    const id = base(p.orden);
    if (p.tipo === "D") { entrega.set(id, Math.max(entrega.get(id) ?? -Infinity, p.llegada)); faltan.set(id, (faltan.get(id) ?? 1) - 1); }
    else carga.set(id, Math.min(carga.get(id) ?? Infinity, p.inicioServicio));
  }
  return { entrega: (id: string) => ((faltan.get(id) ?? 0) > 0 ? null : entrega.get(id) ?? null), carga: (id: string) => carga.get(id) ?? null };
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
  const pares = paresQueSePueden(entrada.relevos ?? [], secuencias), ordenes = sinEspera(entrada), trozos = parteOrdenesGrandes(entrada.ordenes, entrada.choferes).ordenes;
  const evalua = (desde: ReadonlyMap<string, number>) => evaluaPlan({
    secuencias, ordenes: parteOrdenesGrandes(conRecogidaDesde(ordenes, desde), entrada.choferes).ordenes, choferes: entrada.choferes, matriz: entrada.matriz, porHora: entrada.porHora, parametros, fijadas,
  });
  let desde: ReadonlyMap<string, number> = new Map(), r = evalua(desde);
  // Sin círculos, cada vuelta deja quieto al menos un par más: con tantas como pares (y una) basta.
  for (let k = 0; k <= pares.length; k++) {
    const nuevo = recogidaDesdeDeLosPares(pares, horas(r.rutas, trozos).entrega);
    if (mismas(nuevo, desde)) break;
    desde = nuevo; r = evalua(desde);
  }
  const h = horas(r.rutas, trozos);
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

/** `nota`, de lo que más importa a lo que menos: relevos rotos, violaciones que el plan del motor no traía, pasos b que pierden su sitio
 *  (críticos, altos, normales, bajos), cuántas quedan fuera, avisos, coste y jornada. */
interface Candidato { plan: Plan; evaluado: PlanEvaluado; desde: ReadonlyMap<string, number>; avisos: RelevoAntesDeTiempo[]; nota: number[] }
const PRIORIDADES = ["critical", "high", "normal", "low"];

/** `planifica`, cumpliendo los relevos del día. */
export function planificaConRelevos(entrada: Entrada, parametros: Parametros): PlanConRelevos {
  const primero = planifica(entrada.relevos?.length ? { ...entrada, ordenes: sinEspera(entrada) } : entrada, parametros);
  if (!entrada.relevos?.length) return primero;

  const relevos = entrada.relevos, delDia = new Map(entrada.ordenes.map((o) => [o.id, o]));
  const fijas = new Set([...Object.values(entrada.secuenciaFijada ?? {}).flat().map((p) => base(p.orden)), ...entrada.ordenes.filter((o) => Number(o.puesto) > 0).map((o) => o.id)]);
  const pasos = new Set(relevos.map((r) => r.paso)), anteriores = new Set(relevos.map((r) => r.anterior));
  /** Los que se incumplen y el motor puede evitar: nadie fijó el b a mano, y el a llega tarde o es de este día y no va entero. */
  const evitables = (avisos: readonly RelevoAntesDeTiempo[]) => avisos.filter((a) => (a.llegadaDelAnterior != null || delDia.has(a.anterior)) && !fijas.has(a.paso));

  const trozos = parteOrdenesGrandes(entrada.ordenes, entrada.choferes).ordenes;
  const losDeFuera = (plan: Pick<Plan, "sinAsignar">) => { const f = new Set(plan.sinAsignar.map((x) => x.orden)); return new Set(trozos.map((o) => o.id).filter((id) => f.has(id) || f.has(base(id)))); };
  const fuera0 = losDeFuera(primero);
  const clases = (vs: readonly { tipo: string }[]) => { const m = new Map<string, number>(); for (const v of vs) m.set(v.tipo, (m.get(v.tipo) ?? 0) + 1); return m; };
  const viola0 = clases(primero.violaciones);
  const pierden = (fuera: ReadonlySet<string>) => [...fuera].filter((id) => !fuera0.has(id)).map(base);
  /** `null`: le quita el sitio a quien no puede cederlo (una orden ajena, un paso a, o lo que fijó o numeró una persona). */
  const candidato = (plan: Plan): Candidato | null => {
    const fuera = losDeFuera(plan), ceden = pierden(fuera);
    if (ceden.some((id) => !pasos.has(id) || fijas.has(id))) return null;
    const { evaluado, desde, avisos } = mide(entrada, secuenciasDe(plan), parametros, new Set(plan.rutas.flatMap((r) => r.paradas.filter((p) => p.fijada).map((p) => `${p.tipo}:${p.orden}`))));
    const roto = [...clases(evaluado.violaciones)].reduce((n, [tipo, k]) => n + Math.max(0, k - (viola0.get(tipo) ?? 0)), 0);
    const deCada = PRIORIDADES.map((p) => ceden.filter((id) => (delDia.get(id)?.prioridad ?? "normal") === p).length);
    return { plan, evaluado, desde, avisos, nota: [evitables(avisos).length, roto, ...deCada, fuera.size, avisos.length, evaluado.coste.total, evaluado.rutas.reduce((s, r) => s + r.duracionMin, 0)] };
  };
  const gana = (a: Candidato, b: Candidato) => { for (let k = 0; k < a.nota.length; k++) if (a.nota[k] !== b.nota[k]) return a.nota[k] < b.nota[k]; return false; };
  const cumple = (c: Candidato) => !c.nota[0] && !c.nota[1], cedeAlguno = (c: Candidato) => c.nota.slice(2, 2 + PRIORIDADES.length).some((n) => n > 0);
  /** Suelta pasos b, de uno en uno, hasta que lo que queda cumple: las rutas no se rehacen, así que nadie más pierde su sitio. Al soltar
   *  un b, el c que lo esperaba queda roto y sale en la vuelta siguiente. */
  const suelta = (c: Candidato): Candidato => {
    for (let r = c; ;) {
      const rotos = evitables(r.avisos).map((a) => a.paso);
      const salen = rotos.length ? rotos : r.nota[1] ? [...r.desde.keys()].filter((id) => !fijas.has(id) && r.plan.rutas.some((x) => x.paradas.some((p) => base(p.orden) === id))) : [];
      let mejorSin: Candidato | null = null;
      for (const id of [...new Set(salen)].sort()) {
        const sin = candidato({
          ...r.plan, rutas: r.plan.rutas.map((x) => ({ ...x, paradas: x.paradas.filter((p) => base(p.orden) !== id) })), explicaciones: r.plan.explicaciones.filter((x) => base(x.orden) !== id),
          sinAsignar: [...r.plan.sinAsignar.filter((x) => base(x.orden) !== id), { orden: id, motivo: "espera_al_relevo" }],
        });
        if (sin && (!mejorSin || gana(sin, mejorSin))) mejorSin = sin;
      }
      if (!mejorSin) return r;
      r = mejorSin;
    }
  };

  const reglas = (chofer: ChoferEntrada, secuencia: readonly ParadaRef[]) => { const van = new Set(secuencia.map((p) => p.orden)); return validaLaRuta({ chofer, ordenes: trozos.filter((o) => van.has(o.id)), secuencia }).violaciones.length; };
  /** Vuelve a meter los pasos b que se quedaron fuera donde quepan, sin mover a nadie: solo si el plan sigue cumpliendo todo. */
  const reinserta = (c: Candidato): Candidato => {
    let r = c;
    for (let cambia = true; cambia;) {
      cambia = false;
      for (const id of [...new Set(pierden(losDeFuera(r.plan)))].sort()) {
        const o = trozos.find((x) => x.id === id);
        if (!o) continue; // en cargas: no se prueba
        const antes = r;
        for (const ch of entrada.choferes) {
          if ((o.choferFijado && o.choferFijado !== ch.id) || faltanEnElCamion(ch, o).length) continue;
          const sec = secuenciasDe(antes.plan)[ch.id] ?? [], rotas = reglas(ch, sec);
          // Detrás de lo que una persona fijó o numeró en esa ruta, nunca delante.
          const desde = sec.reduce((n, p, i) => (fijas.has(base(p.orden)) ? i + 1 : n), 0);
          for (let i = desde; i <= sec.length; i++) for (let j = i; j <= sec.length; j++) {
            const nueva: ParadaRef[] = [...sec.slice(0, i), { orden: id, tipo: "P" }, ...sec.slice(i, j), { orden: id, tipo: "D" }, ...sec.slice(j)];
            if (reglas(ch, nueva) > rotas) continue;
            const con = candidato({ ...antes.plan, sinAsignar: antes.plan.sinAsignar.filter((x) => x.orden !== id), rutas: antes.plan.rutas.map((x) => (x.chofer === ch.id ? { ...x, paradas: nueva.map((p) => ({ ...p, fijada: x.paradas.some((y) => y.orden === p.orden && y.tipo === p.tipo && y.fijada) })) as typeof x.paradas } : x)) });
            if (con && cumple(con) && gana(con, r)) r = con;
          }
        }
        if (r !== antes) { cambia = true; break; }
      }
    }
    return r;
  };

  const deSiempre = candidato(primero)!;
  let mejor = deSiempre;
  const prueba = (c: Candidato | null) => { if (c && gana(c, mejor)) mejor = c; };
  const h = horas(primero.rutas, trozos);
  // Si nadie sale antes de tiempo (o el a no es de los que se planifican: no hay a qué esperar), es el plan de siempre.
  if (!paresAntesDeTiempo(relevos, h.carga, h.entrega).some((a) => a.llegadaDelAnterior != null || delDia.has(a.anterior))) return conAvisos(primero, mejor);

  // Cuándo llega cada a en ese plan sin los b en medio, y lo antes que podría llegar llevándolo solo.
  const sinLosB = Object.fromEntries(Object.entries(secuenciasDe(primero)).map(([c, sec]) => [c, sec.filter((p) => !pasos.has(base(p.orden)) || anteriores.has(base(p.orden)))]));
  const tarde = horas(mide(entrada, sinLosB, parametros).evaluado.rutas, trozos).entrega;
  const pronto = (id: string) => {
    const o = entrada.ordenes.find((x) => x.id === id);
    if (!o) return null;
    const sola: ParadaRef[] = o.recogidaHecha ? [{ orden: id, tipo: "D" }] : [{ orden: id, tipo: "P" }, { orden: id, tipo: "D" }];
    return Math.min(...entrada.choferes.filter((c) => !o.choferFijado || c.id === o.choferFijado).map((c) =>
      evaluaPlan({ secuencias: { [c.id]: sola }, ordenes: [o], choferes: [c], matriz: entrada.matriz, porHora: entrada.porHora, parametros }).rutas[0].paradas.at(-1)!.llegada));
  };
  const extremos = new Map([...anteriores].flatMap((id) => { const p = pronto(id); return p == null || !Number.isFinite(p) ? [] : [[id, [p, Math.max(p, tarde(id) ?? p)]] as const]; }));
  const soloEspera = (cita: ReadonlyMap<string, number>) => conRecogidaDesde(sinEspera(entrada), recogidaDesdeDeLosPares(relevos, (id) => cita.get(id) ?? null));
  const conCita = (cita: ReadonlyMap<string, number>) => soloEspera(cita)
    .map((o) => { const t = cita.get(o.id); return t == null ? o : { ...o, estrecha: true, ventana: [o.ventana?.[0] ?? 0, Math.max(o.ventana?.[0] ?? 0, Math.min(t, o.estrecha && o.ventana ? o.ventana[1] : t))] as [number, number] }; });
  const probadas: ReadonlyMap<string, number>[] = [], grande = entrada.ordenes.length > ORDENES_PARA_PROBAR_TODAS;
  for (const donde of CITAS) {
    const cita = new Map([...extremos].map(([id, [p, t]]) => [id, Math.round(p + (t - p) * donde)]));
    if (probadas.some((x) => mismas(x, cita))) continue;
    probadas.push(cita);
    prueba(candidato(planifica({ ...entrada, ordenes: conCita(cita) }, parametros)));
    // En un día grande, o con algo que no cabe (el motor insiste), cada planificación son muchos segundos: basta la primera cita
    // que cumple sin quitarle el sitio a nadie.
    if ((grande || primero.sinAsignar.length) && cumple(mejor) && !cedeAlguno(mejor)) break;
  }
  // Ninguna los cumple todos: salen los pasos b que hagan falta, de las rutas de siempre o de las mejores, y se busca dónde caben.
  const apana = (c: Candidato | null) => c && reinserta(suelta(c));
  if (!cumple(mejor) || cedeAlguno(mejor)) {
    const otra = apana(mejor);
    mejor = apana(deSiempre)!; prueba(otra);
  }
  // Exigirle al a que llegue antes de la cita puede ser lo que no cabe: se prueba otra vez con la espera del b y nada más.
  if (cedeAlguno(mejor)) for (const cita of grande ? probadas.slice(0, 1) : probadas) {
    prueba(apana(candidato(planifica({ ...entrada, ordenes: soloEspera(cita) }, parametros))));
    if (!cedeAlguno(mejor)) break;
  }
  // Y se planifica sin los que salen, por si en su hueco cabe algo más.
  const salen = new Set(pierden(losDeFuera(mejor.plan)));
  if (salen.size) {
    const plan = planifica({ ...entrada, ordenes: conRecogidaDesde(sinEspera(entrada), mejor.desde).filter((o) => !salen.has(o.id)) }, parametros);
    prueba(apana(candidato({ ...plan, sinAsignar: [...plan.sinAsignar, ...[...salen].sort().map((orden) => ({ orden, motivo: "espera_al_relevo" as const }))] })));
  }
  // El motivo de verdad: quien ya no cabía, el que dio el motor sin citas de por medio; quien tenía sitio, solo pudo perderlo por el relevo.
  const porQue = new Map(primero.sinAsignar.map((x) => [x.orden, x]));
  const sinAsignar = mejor.plan.sinAsignar.map((x): SinAsignar => {
    const suyo = porQue.get(x.orden);
    return suyo ?? (pasos.has(base(x.orden)) ? { orden: x.orden, motivo: "espera_al_relevo" } : x);
  });
  return conAvisos({ ...mejor.plan, sinAsignar }, mejor);
}

const conAvisos = (plan: Plan, c: Candidato): PlanConRelevos =>
  ({ ...plan, rutas: c.evaluado.rutas, coste: c.evaluado.coste, violaciones: c.evaluado.violaciones, ...(c.avisos.length ? { relevos: c.avisos } : {}) });
