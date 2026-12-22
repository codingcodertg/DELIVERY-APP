import {
  escriturasHacia, esperadoPara, fotoDeFilas, objetivoDe,
  type DatosDeAsignacion, type Direccion, type EstadoDeParada, type FilaFresca, type Foto, type Historial, type Movimiento,
} from "@/lib/arrastre-de-paradas";

/**
 * Deshacer una ASIGNACIÓN en un solo paso (Asignar, Mejor lugar, el tablero y ✕ Quitar). Todo puro.
 *
 * Asignar son dos escrituras: la del gesto y, 700 ms después, la colocación automática. Con dos anotaciones, Ctrl+Z quitaba
 * solo la segunda: la orden seguía con el chofer y sin puesto. Aquí la colocación se pliega dentro del gesto que la causó.
 *
 * Y se vuelve ORDEN POR ORDEN: la que ya no está como se dejó (otra persona la cambió, avanzó de etapa, se bloqueó la ruta)
 * se salta y se dice; las demás vuelven. Las vecinas solo recuperan su número si todo sigue igual.
 */

export interface FilaDeAsignacion extends FilaFresca { stage: string; delivery_date: string | null; pallets: number; route_fixed?: boolean | null }
export type MotivoDeSalto = "ya_no_esta" | "etapa" | "pallets" | "cambio" | "bloqueada";
export interface Salto { id: string; motivo: MotivoDeSalto }
export type ParcheDeVuelta = Partial<EstadoDeParada> & { route_fixed?: boolean };
export interface PlanDeVuelta {
  escrituras: { id: string; parche: ParcheDeVuelta; version: string | null }[];
  saltos: Salto[];
  /** Las órdenes del gesto que vuelven (aunque no haya nada que escribir en ellas). */
  vuelven: string[];
  conVecinas: boolean;
}

const mismoEstado = (a: EstadoDeParada | undefined, b: EstadoDeParada | undefined): boolean =>
  !!a && !!b && escriturasHacia({ x: a }, { x: b }).length === 0;

/** Qué se escribe para volver y qué se salta, con lo que hay en la base AHORA. */
export function planDeVuelta(e: {
  m: Movimiento & { asignacion: DatosDeAsignacion };
  dir: Direccion;
  filas: readonly FilaDeAsignacion[];
  bloqueada: (ruta: string) => boolean;
  /** Las paradas que hay hoy en cada ruta del movimiento. */
  miembros: Readonly<Record<string, readonly string[]>>;
}): PlanDeVuelta {
  const { m, dir } = e;
  const esperado = esperadoPara(m, dir), objetivo = objetivoDe(m, dir);
  const porId = new Map(e.filas.map((f) => [f.id, f]));
  const ahora = fotoDeFilas(e.filas);
  const seBloqueo = (ruta: string | null | undefined) => !!ruta && e.bloqueada(ruta) && !m.asignacion.yaBloqueadas.includes(ruta);
  const saltos: Salto[] = [], vuelven: string[] = [];
  for (const [id, marca] of Object.entries(m.asignacion.ordenes)) {
    const f = porId.get(id);
    const motivo: MotivoDeSalto | null = !f ? "ya_no_esta"
      : f.stage !== marca.etapa ? "etapa"
      : f.pallets !== marca.pallets ? "pallets"
      : !mismoEstado(ahora[id], esperado[id]) || (f.delivery_date ?? null) !== marca.dia ? "cambio"
      : f.route_fixed != null && f.route_fixed !== (dir === "deshacer" ? marca.fijadaDespues : marca.fijadaAntes) ? "cambio"
      : seBloqueo(esperado[id]?.assigned_driver) || seBloqueo(objetivo[id]?.assigned_driver) ? "bloqueada" : null;
    if (motivo) saltos.push({ id, motivo }); else vuelven.push(id);
  }
  const vecinas = Object.keys(objetivo).filter((id) => !(id in m.asignacion.ordenes));
  const entroOtra = m.rutas.some((r) => (e.miembros[r] ?? []).some((id) => !(id in esperado)));
  const conVecinas = vecinas.length > 0 && saltos.length === 0 && !entroOtra && vecinas.every((id) => mismoEstado(ahora[id], esperado[id]));
  const ids = [...vuelven, ...(conVecinas ? vecinas : [])];
  const parches = new Map(escriturasHacia(Object.fromEntries(ids.map((id) => [id, objetivo[id]])), ahora).map((x) => [x.id, x.parche]));
  const escrituras: PlanDeVuelta["escrituras"] = [];
  for (const id of ids) {
    const parche: ParcheDeVuelta = { ...parches.get(id) };
    const f = porId.get(id), marca = m.asignacion.ordenes[id];
    if (marca && f?.route_fixed != null) {
      const quiere = dir === "deshacer" ? marca.fijadaAntes : marca.fijadaDespues;
      if (f.route_fixed !== quiere) parche.route_fixed = quiere;
    }
    if (Object.keys(parche).length) escrituras.push({ id, parche, version: f?.updated_at ?? null });
  }
  return { escrituras, saltos, vuelven, conVecinas };
}

/** Tras volver: el movimiento pasa a la otra pila SOLO con lo que volvió; si no volvió nada, sale. */
export function trasVolverAsignacion(h: Historial, dir: Direccion, volvieron: readonly string[], conVecinas: boolean): Historial {
  const de = dir === "deshacer" ? h.deshacer : h.rehacer;
  const m = de[de.length - 1];
  if (!m?.asignacion) return h;
  const quedan = de.slice(0, -1);
  const datos = m.asignacion;
  const siguen = (id: string) => (id in datos.ordenes ? volvieron.includes(id) : conVecinas);
  const solo = (f: Foto): Foto => Object.fromEntries(Object.entries(f).filter(([id]) => siguen(id)));
  const movido: Movimiento[] = volvieron.length ? [{
    ...m, antes: solo(m.antes), despues: solo(m.despues),
    asignacion: { ...datos, ordenes: Object.fromEntries(Object.entries(datos.ordenes).filter(([id]) => volvieron.includes(id))) },
  }] : [];
  return dir === "deshacer" ? { deshacer: quedan, rehacer: [...h.rehacer, ...movido] } : { deshacer: [...h.deshacer, ...movido], rehacer: quedan };
}

/**
 * La colocación automática, que acaba de quedar arriba del historial, entra en los gestos que la causaron. Si alguna orden
 * ya no estaba como la dejó su gesto, no se pliega nada: quedan dos pasos.
 */
export function pliegaColocacion(h: Historial, colocadas: readonly string[]): Historial {
  const ap = h.deshacer[h.deshacer.length - 1];
  if (!ap || ap.asignacion || !colocadas.length) return h;
  const pila = h.deshacer.slice(0, -1);
  const gestoDe = new Map<string, number>();
  for (const id of colocadas) {
    let i = pila.length - 1;
    while (i >= 0 && !(id in (pila[i].asignacion?.ordenes ?? {}))) i--;
    if (i < 0 || !mismoEstado(pila[i].despues[id], ap.antes[id])) return h;
    gestoDe.set(id, i);
  }
  const primero = Math.min(...gestoDe.values());
  const vecinas = Object.keys(ap.despues).filter((id) => !gestoDe.has(id));
  const base = pila[primero];
  const encadenan = vecinas.every((id) => !(id in base.despues) || mismoEstado(base.despues[id], ap.antes[id]));
  return {
    ...h,
    deshacer: pila.map((m, i) => {
      const suyas = [...gestoDe].filter(([, g]) => g === i).map(([id]) => id);
      if (!suyas.length) return m;
      const antes = { ...m.antes }, despues = { ...m.despues };
      for (const id of suyas) despues[id] = ap.despues[id];
      if (i === primero && encadenan) for (const id of vecinas) { antes[id] = m.antes[id] ?? ap.antes[id]; despues[id] = ap.despues[id]; }
      return { ...m, antes, despues };
    }),
  };
}

const MOTIVOS: Record<MotivoDeSalto, { en: string; es: string }> = {
  ya_no_esta: { en: "no longer there", es: "ya no está" },
  etapa: { en: "its stage changed", es: "cambió de etapa" },
  pallets: { en: "its pallets changed or it was split", es: "cambiaron sus pallets o se partió" },
  cambio: { en: "changed after you", es: "la cambiaron después" },
  bloqueada: { en: "route locked 🔒", es: "ruta bloqueada 🔒" },
};

/** Lo que se dice al volver: todo, una parte (con lo que se dejó y por qué) o nada. */
export function textoDeVuelta(dir: Direccion, etiqueta: { en: string; es: string }, volvieron: number, saltos: readonly Salto[], nombre: (id: string) => string): { en: string; es: string } {
  const lista = (l: "en" | "es") => saltos.map((s) => `${nombre(s.id)} (${MOTIVOS[s.motivo][l]})`).join(", ");
  const [hechoEn, hechoEs, noEn, noEs] = dir === "deshacer" ? ["Undone", "Deshecho", "Not undone", "No se deshizo"] : ["Redone", "Rehecho", "Not redone", "No se rehízo"];
  if (!volvieron) return { en: `${noEn}: ${lista("en")}. Nothing was changed.`, es: `${noEs}: ${lista("es")}. No se cambió nada.` };
  const en = `${hechoEn}: ${etiqueta.en}`, es = `${hechoEs}: ${etiqueta.es}`;
  return saltos.length ? { en: `${en}. Left as is: ${lista("en")}`, es: `${es}. Se quedan como están: ${lista("es")}` } : { en, es };
}
