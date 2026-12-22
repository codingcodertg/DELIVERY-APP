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
  /** Las que no recuperan su puesto porque otra lo tiene: van al libre más cercano (lo que se escribe, no lo que era). */
  reubicadas: Record<string, { route_seq: number; pickup_seq?: number | null }>;
}
/** Quién ocupa cada puesto de una ruta AHORA, lo ya hecho incluido. */
export interface Ocupante { id: string; route_seq: number | null; pickup_seq?: number | null; tienda?: string | null }

const mismoEstado = (a: EstadoDeParada | undefined, b: EstadoDeParada | undefined): boolean =>
  !!a && !!b && escriturasHacia({ x: a }, { x: b }).length === 0;

/** Un guardado que se cortó: de lo que se quiso dejar, lo que de verdad quedó escrito. Lo demás sigue como estaba. */
export function loQueSeEscribio(antes: Foto, despues: Foto, frescas: readonly FilaFresca[]): { foto: Foto; cuantas: number } {
  const ahora = fotoDeFilas(frescas), foto: Foto = { ...antes };
  let cuantas = 0;
  for (const id of Object.keys(ahora)) if (despues[id] && !mismoEstado(antes[id], despues[id]) && mismoEstado(ahora[id], despues[id])) { foto[id] = despues[id]; cuantas++; }
  return { foto, cuantas };
}

/** Qué se escribe para volver y qué se salta, con lo que hay en la base AHORA. */
export function planDeVuelta(e: {
  m: Movimiento & { asignacion: DatosDeAsignacion };
  dir: Direccion;
  filas: readonly FilaDeAsignacion[];
  bloqueada: (ruta: string) => boolean;
  /** Las paradas que hay hoy en cada ruta del movimiento. */
  miembros: Readonly<Record<string, readonly string[]>>;
  /** Los puestos ocupados de esas rutas, leídos ahora: volver no deja dos paradas con el mismo número. */
  ocupantes: Readonly<Record<string, readonly Ocupante[]>>;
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
  const reubicadas = alPuestoLibre(ids, objetivo, ahora, e.ocupantes);
  const meta = (id: string): EstadoDeParada => ({ ...objetivo[id], ...reubicadas[id] });
  const parches = new Map(escriturasHacia(Object.fromEntries(ids.map((id) => [id, meta(id)])), ahora).map((x) => [x.id, x.parche]));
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
  return { escrituras, saltos, vuelven, conVecinas, reubicadas };
}

/** El número libre más cercano a `era` para una recogida, siempre delante de su entrega (`seq`). */
function recogidaLibre(era: number, seq: number, ocupados: ReadonlySet<number>): number {
  for (let k = 0; ; k++) for (const v of [era + k * 0.001, era - k * 0.001].map((x) => Math.round(x * 10000) / 10000)) if (v < seq && !ocupados.has(v)) return v;
}

/**
 * Otra persona pudo meter una orden en el puesto que dejó la que vuelve. Las que están no se mueven (D-1201) ni se pisan: la
 * que vuelve toma el puesto libre más cercano (a igual distancia, el de después) y se recoge justo antes de su entrega.
 */
function alPuestoLibre(ids: readonly string[], objetivo: Foto, ahora: Foto, ocupantes: Readonly<Record<string, readonly Ocupante[]>>): PlanDeVuelta["reubicadas"] {
  const out: PlanDeVuelta["reubicadas"] = {};
  const vuelve = new Set(ids);
  for (const ruta of new Set(ids.map((id) => objetivo[id].assigned_driver))) {
    if (!ruta) continue;
    const fijos = (ocupantes[ruta] ?? []).filter((x) => !vuelve.has(x.id));
    const seqs = new Set(fijos.flatMap((x) => (x.route_seq == null ? [] : [x.route_seq])));
    const picks = new Set(fijos.flatMap((x) => (x.pickup_seq == null ? [] : [Number(x.pickup_seq)])));
    const suyas = ids.filter((id) => objetivo[id].assigned_driver === ruta && objetivo[id].route_seq != null);
    const seMueve = (id: string) => !mismoEstado(ahora[id], objetivo[id]);
    const chocan = suyas.filter((id) => seqs.has(objetivo[id].route_seq!) && seMueve(id));
    for (const id of suyas) if (!chocan.includes(id)) seqs.add(objetivo[id].route_seq!);
    // La entrega vuelve a su puesto, pero otra tiene ya el número de su recogida: el libre más cercano, delante de su entrega.
    for (const id of suyas) if (!chocan.includes(id) && objetivo[id].pickup_seq != null) {
      const pick = picks.has(objetivo[id].pickup_seq!) && seMueve(id) ? recogidaLibre(objetivo[id].pickup_seq!, objetivo[id].route_seq!, picks) : objetivo[id].pickup_seq!;
      picks.add(pick);
      if (pick !== objetivo[id].pickup_seq) out[id] = { route_seq: objetivo[id].route_seq!, pickup_seq: pick };
    }
    for (const id of chocan) {
      const era = objetivo[id].route_seq!;
      let seq = era;
      for (let d = 1; seqs.has(seq); d++) seq = !seqs.has(era + d) ? era + d : era - d >= 0 && !seqs.has(era - d) ? era - d : era;
      seqs.add(seq);
      if (objetivo[id].pickup_seq == null) { out[id] = { route_seq: seq }; continue; }
      const pick = recogidaLibre(seq - 0.5, seq, picks);
      picks.add(pick);
      out[id] = { route_seq: seq, pickup_seq: pick };
    }
  }
  return out;
}

/** De las reubicadas, las que quedan en OTRO puesto. Las demás solo cambiaron el número de su recogida: no hay nada que avisar. */
export const cambianDePuesto = (reubicadas: PlanDeVuelta["reubicadas"], objetivo: Foto): string[] =>
  Object.keys(reubicadas).filter((id) => reubicadas[id].route_seq !== objetivo[id]?.route_seq);

/** Tras volver: el movimiento pasa a la otra pila SOLO con lo que volvió; si no volvió nada, sale. */
export function trasVolverAsignacion(h: Historial, dir: Direccion, volvieron: readonly string[], conVecinas: boolean, reubicadas: PlanDeVuelta["reubicadas"] = {}): Historial {
  const de = dir === "deshacer" ? h.deshacer : h.rehacer;
  const m = de[de.length - 1];
  if (!m?.asignacion) return h;
  const quedan = de.slice(0, -1);
  const datos = m.asignacion;
  const siguen = (id: string) => (id in datos.ordenes ? volvieron.includes(id) : conVecinas);
  const solo = (f: Foto): Foto => Object.fromEntries(Object.entries(f).filter(([id]) => siguen(id)));
  // Lo que se reubicó quedó en OTRO puesto: el movimiento contrario tiene que partir de ese.
  const real = (f: Foto): Foto => Object.fromEntries(Object.entries(f).map(([id, x]) => [id, { ...x, ...reubicadas[id] }]));
  const movido: Movimiento[] = volvieron.length ? [{
    ...m, antes: dir === "deshacer" ? real(solo(m.antes)) : solo(m.antes), despues: dir === "deshacer" ? solo(m.despues) : real(solo(m.despues)),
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
export function textoDeVuelta(dir: Direccion, etiqueta: { en: string; es: string }, volvieron: number, saltos: readonly Salto[], nombre: (id: string) => string, reubicadas: readonly string[] = []): { en: string; es: string } {
  const lista = (l: "en" | "es") => saltos.map((s) => `${nombre(s.id)} (${MOTIVOS[s.motivo][l]})`).join(", ");
  const [hechoEn, hechoEs, noEn, noEs] = dir === "deshacer" ? ["Undone", "Deshecho", "Not undone", "No se deshizo"] : ["Redone", "Rehecho", "Not redone", "No se rehízo"];
  if (!volvieron) return { en: `${noEn}: ${lista("en")}. Nothing was changed.`, es: `${noEs}: ${lista("es")}. No se cambió nada.` };
  const otras = reubicadas.map(nombre).join(", ");
  const en = `${hechoEn}: ${etiqueta.en}${otras ? `. Another order now has the old position, so it went to the nearest free one: ${otras}` : ""}`;
  const es = `${hechoEs}: ${etiqueta.es}${otras ? `. Otra orden tiene ahora el puesto de antes, así que fue al libre más cercano: ${otras}` : ""}`;
  return saltos.length ? { en: `${en}. Left as is: ${lista("en")}`, es: `${es}. Se quedan como están: ${lista("es")}` } : { en, es };
}
