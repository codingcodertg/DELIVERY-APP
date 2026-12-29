import { ErrorDeChat, FIJADOS_POR_CONVERSACION, GUARDADOS_POR_PERSONA, type Conversacion, type Fijado, type FilaDeResumen, type FuenteDelChat, type Guardado, type Mensaje } from "./contrato";
import type { Traduce } from "./vista";

/**
 * iFloor Chat · fijar y guardar para después, PURO (sin React): cuándo se puede, los textos de cuenta y las dos libretas. Sin
 * temporizadores: se lee al abrir, al llegar la señal y después de un cambio mío. Lo prueba encontrar.test.ts.
 */

// ---- Cuándo se puede ------------------------------------------------------------------------------------------------
type ParaMarcar = Pick<Mensaje, "tipo" | "borrado_en">;
export interface PuedoAqui { soyMiembro: boolean; archivada: boolean; puedoPublicar: boolean }

export const puedeGuardar = (m: ParaMarcar): boolean => m.tipo !== "sistema" && m.borrado_en === null;
/** Las mismas puertas que escribir en la línea principal (chat_fijar). La base decide de verdad. */
export const puedoFijarAqui = (p: PuedoAqui): boolean => p.soyMiembro && !p.archivada && p.puedoPublicar;
export const puedeFijar = (m: ParaMarcar, p: PuedoAqui): boolean => puedeGuardar(m) && puedoFijarAqui(p);
/** Lo mismo que calcula la conversación, para la ventana, que solo sabe cuál es. */
export const permisosEn = (fila: Pick<FilaDeResumen, "archivado"> | null | undefined, ficha: Pick<Conversacion, "archivado_en" | "solo_admin_publica"> | null | undefined, soyAdmin: boolean): PuedoAqui =>
  ({ soyMiembro: !!fila, archivada: !!fila?.archivado || !!ficha?.archivado_en, puedoPublicar: soyAdmin || !ficha?.solo_admin_publica });

// ---- Los textos -----------------------------------------------------------------------------------------------------
export const cuantosFijados = (n: number, t: Traduce): string => (n === 1 ? t("1 pinned message", "1 mensaje fijado") : t(`${n} pinned messages`, `${n} mensajes fijados`));
/** Un «no-valido» al PONER es el tope; al quitar no hay tope. Lo demás se dice como siempre. */
export function textoDelFallo(e: unknown, que: "fijar" | "guardar", si: boolean, t: Traduce, deSiempre: (e: unknown) => string): string {
  if (!si || !(e instanceof ErrorDeChat) || e.codigo !== "no-valido") return deSiempre(e);
  return que === "fijar"
    ? t(`There are already ${FIJADOS_POR_CONVERSACION} pinned messages in this conversation`, `Ya hay ${FIJADOS_POR_CONVERSACION} mensajes fijados en esta conversación`)
    : t(`You already have ${GUARDADOS_POR_PERSONA} saved messages. Remove one to save another.`, `Ya tienes ${GUARDADOS_POR_PERSONA} mensajes guardados. Quita alguno para guardar otro.`);
}

type ConMensaje = { mensaje_id: string; mensaje: Mensaje | null };
/** Las filas que se pueden enseñar: con mensaje, sin borrar, y no uno que ya vi desaparecer. */
export const conMensaje = <F extends ConMensaje>(filas: readonly F[], quitados?: ReadonlySet<string>): (F & { mensaje: Mensaje })[] =>
  filas.filter((f): f is F & { mensaje: Mensaje } => !!f.mensaje && !f.mensaje.borrado_en && !quitados?.has(f.mensaje_id));

function oyentes() {
  const todos = new Set<() => void>();
  return { avisa: () => todos.forEach((f) => f()), oye: (f: () => void) => { todos.add(f); return () => { todos.delete(f); }; } };
}

// ---- La libreta de los fijados --------------------------------------------------------------------------------------
export interface FijadosDe { /** Se ha leído alguna vez. */ leida: boolean; /** La última lectura falló. */ fallo: boolean; fijados: readonly Fijado[]; ids: ReadonlySet<string> }
const NADA: FijadosDe = { leida: false, fallo: false, fijados: [], ids: new Set() };
/** Un cambio mío: lo que se ve en vez de lo leído (null: quitado) hasta una lectura que empezara después de que la base lo aceptara. */
interface Mio { fijado: Fijado | null; hecho: boolean }

/** Una por persona. Cada conversación se lee al abrirla; mientras se lee, lo que pase pide UNA lectura más y no una por señal. */
export function creaFijados(fuente: Pick<FuenteDelChat, "fijados" | "fijar">, yo: string, ahora: () => string = () => new Date().toISOString()) {
  interface Entrada { leidos: readonly Fijado[] | null; fallo: boolean; mios: Map<string, Mio>; abiertas: number; leyendo: boolean; otraVez: boolean; vista: FijadosDe }
  const todas = new Map<string, Entrada>(), { oye, avisa } = oyentes();
  const de = (c: string): Entrada => {
    let e = todas.get(c);
    if (!e) todas.set(c, e = { leidos: null, fallo: false, mios: new Map(), abiertas: 0, leyendo: false, otraVez: false, vista: NADA });
    return e;
  };
  const publica = (e: Entrada) => {
    const fijados = [...[...e.mios.values()].flatMap((x) => x.fijado ?? []).reverse(), ...(e.leidos ?? []).filter((x) => !e.mios.has(x.mensaje_id))];
    e.vista = { leida: e.leidos !== null, fallo: e.fallo, fijados, ids: new Set(fijados.map((x) => x.mensaje_id)) };
    avisa();
  };
  const lee = async (c: string, e: Entrada): Promise<void> => {
    if (e.leyendo) { e.otraVez = true; return; }
    e.leyendo = true; e.otraVez = false;
    const aceptados = [...e.mios].filter(([, x]) => x.hecho);
    try {
      e.leidos = await fuente.fijados(c);
      e.fallo = false;
      for (const [id, x] of aceptados) if (e.mios.get(id) === x) e.mios.delete(id);
    } catch { e.fallo = true; /* lo que había se queda */ }
    e.leyendo = false;
    publica(e);
    if (e.otraVez && e.abiertas > 0) await lee(c, e);
  };
  return {
    oye,
    mira: (c: string): FijadosDe => todas.get(c)?.vista ?? NADA,
    abre(c: string) { const e = de(c); e.abiertas++; if (!e.leyendo) void lee(c, e); },
    cierra(c: string) { const e = de(c); e.abiertas = Math.max(0, e.abiertas - 1); },
    /** Llegó la señal: solo se lee si se está enseñando (al abrirla se lee siempre). Con «m» (ese mensaje se editó o se borró): solo si está fijado. */
    senal(c: string, m?: string) { const e = todas.get(c); if (e && e.abiertas > 0 && (m === undefined || e.vista.ids.has(m))) void lee(c, e); },
    reintenta(c: string) {
      const e = de(c);
      if (!e.fallo || e.leyendo) return;
      e.fallo = false; publica(e); void lee(c, e);
    },
    /** Se ve al instante y se deshace si la base dice que no (y lanza). false: ese mensaje ya tiene un cambio de camino. */
    async cambia(m: Mensaje, si: boolean): Promise<boolean> {
      const c = m.conversacion_id, e = de(c), antes = e.mios.get(m.id);
      if (antes && !antes.hecho) return false;
      const mio: Mio = { fijado: si ? { mensaje_id: m.id, conversacion_id: c, fijado_por: yo, fijado_en: ahora(), mensaje: m } : null, hecho: false };
      e.mios.delete(m.id); e.mios.set(m.id, mio); publica(e);
      try { await fuente.fijar(m.id, si); } catch (x) {
        if (antes) e.mios.set(m.id, antes); else e.mios.delete(m.id);
        publica(e);
        throw x;
      }
      mio.hecho = true;
      if (e.abiertas > 0) void lee(c, e);
      return true;
    },
  };
}
export type LibretaDeFijados = ReturnType<typeof creaFijados>;

// ---- La libreta de los guardados ------------------------------------------------------------------------------------
/** Cuántos «por hacer» se leen para poner la marca «Guardado» en los mensajes. */
export const GUARDADOS_PARA_MARCAR = 100;
export const GUARDADOS_POR_PAGINA = 30;
export interface ListaDeGuardados {
  hecho: boolean; carga: "cargando" | "lista" | "error"; mas: "quieto" | "cargando" | "error"; hayMas: boolean;
  /** Tal cual llegaron, también lo que ya no se enseña: la página siguiente sale del último. */
  filas: readonly Guardado[];
  /** Lo que quité o cambié de pestaña desde que se leyó. */
  fuera: ReadonlySet<string>;
}
export interface Guardados { /** Lo que tengo por hacer: los mensajes con marca. */ ids: ReadonlySet<string>; /** null: la vista está cerrada. */ lista: ListaDeGuardados | null }

/** Una por persona. Las marcas se leen una vez por sesión y después solo cambian por lo mío; la vista lee su página al abrirse. */
export function creaGuardados(fuente: Pick<FuenteDelChat, "guardados" | "guardar" | "guardadoHecho">) {
  let estado: Guardados = { ids: new Set(), lista: null };
  let marcas: "sin-leer" | "leyendo" | "leidas" = "sin-leer", leidas: readonly string[] = [], vez = 0;
  /** Lo que cambié yo manda sobre lo leído, llegue la lectura antes o después. */
  const mias = new Map<string, boolean>(), hechos = new Set<string>(), deCamino = new Map<string, Promise<unknown>>();
  const { oye, avisa } = oyentes();
  const pon = (x: Partial<Guardados>) => { estado = { ...estado, ...x }; avisa(); };
  const ponLista = (x: Partial<ListaDeGuardados>) => { if (estado.lista) pon({ lista: { ...estado.lista, ...x } }); };
  const conLasMias = () => new Set([...leidas.filter((id) => mias.get(id) !== false), ...[...mias].filter(([, si]) => si).map(([id]) => id)]);

  /** Pone la marca, quita el renglón de la lista si toca, y lo deshace todo si la base dice que no. */
  const cambia = async (id: string, marca: boolean, deLaLista: boolean, llama: () => Promise<void>): Promise<boolean> => {
    if (deCamino.has(id)) return false;
    const antes = mias.get(id), suya = vez;
    const enLaLista = (fuera: boolean) => {
      if (!deLaLista || !estado.lista || suya !== vez) return {};
      const x = new Set(estado.lista.fuera);
      if (fuera) x.add(id); else x.delete(id);
      return { lista: { ...estado.lista, fuera: x } };
    };
    mias.set(id, marca);
    pon({ ids: conLasMias(), ...enLaLista(true) });
    const va = llama();
    deCamino.set(id, va);
    try { await va; return true; } catch (e) {
      if (antes === undefined) mias.delete(id); else mias.set(id, antes);
      pon({ ids: conLasMias(), ...enLaLista(false) });
      throw e;
    } finally { deCamino.delete(id); }
  };
  const abreLista = async (hecho: boolean): Promise<void> => {
    const mia = ++vez;
    pon({ lista: { hecho, carga: "cargando", mas: "quieto", hayMas: false, filas: [], fuera: new Set() } });
    // Lo que acabo de cambiar, primero: si no, «Hecho» y pasar enseguida a «Hechos» no lo enseñaría.
    await Promise.allSettled([...deCamino.values()]);
    if (mia !== vez) return;
    try {
      const filas = await fuente.guardados({ hecho, limite: GUARDADOS_POR_PAGINA });
      if (mia !== vez) return;
      if (hecho) filas.forEach((f) => hechos.add(f.mensaje_id));
      ponLista({ carga: "lista", filas, hayMas: filas.length >= GUARDADOS_POR_PAGINA });
    } catch { if (mia === vez) ponLista({ carga: "error" }); }
  };
  return {
    oye,
    mira: (): Guardados => estado,
    /** Al abrir una conversación o la vista. Si falló, lo intenta la siguiente que se abra. */
    async abre(): Promise<void> {
      if (marcas !== "sin-leer") return;
      marcas = "leyendo";
      try {
        leidas = (await fuente.guardados({ hecho: false, limite: GUARDADOS_PARA_MARCAR })).map((f) => f.mensaje_id);
        marcas = "leidas";
        pon({ ids: conLasMias() });
      } catch { marcas = "sin-leer"; }
    },
    abreLista,
    cierraLista() { vez++; pon({ lista: null }); },
    async masLista(): Promise<void> {
      const l = estado.lista, ultimo = l?.filas.at(-1), mia = vez;
      if (!l || !ultimo || !l.hayMas || l.mas === "cargando") return;
      ponLista({ mas: "cargando" });
      try {
        const pagina = await fuente.guardados({ hecho: l.hecho, antes: ultimo.guardado_en, limite: GUARDADOS_POR_PAGINA });
        if (mia !== vez) return;
        if (l.hecho) pagina.forEach((f) => hechos.add(f.mensaje_id));
        ponLista({ mas: "quieto", hayMas: pagina.length >= GUARDADOS_POR_PAGINA, filas: [...l.filas, ...pagina] });
      } catch { if (mia === vez) ponLista({ mas: "error" }); }
    },
    /** false: ese mensaje ya tiene un cambio de camino. Si la base dice que no, se deshace y lanza. */
    guardar: (id: string, si: boolean): Promise<boolean> => cambia(id, si, !si, async () => {
      await fuente.guardar(id, si);   // guardar otra vez algo que estaba en «Hechos» lo devuelve a «Por hacer»: lo hace la base
      hechos.delete(id);
    }),
    hecho: (id: string, hecho: boolean): Promise<boolean> => cambia(id, !hecho, true, async () => {
      await fuente.guardadoHecho(id, hecho);
      if (hecho) hechos.add(id); else hechos.delete(id);
    }),
  };
}
export type LibretaDeGuardados = ReturnType<typeof creaGuardados>;
/** Los renglones que se ven de una lista. */
export const renglonesDeGuardados = (l: ListaDeGuardados, quitados?: ReadonlySet<string>) => conMensaje(l.filas, quitados).filter((f) => !l.fuera.has(f.mensaje_id));
