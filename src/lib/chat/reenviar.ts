import { ErrorDeChat, type CodigoDeError, type Envio, type FilaDeResumen, type Mensaje } from "./contrato";
import { extrasDe, reenviadoDe } from "./meta";
import { claveDeRegistro, leeRegistros } from "./registros";
import { saltos } from "./vista";

/**
 * iFloor Chat · reenviar un mensaje, PURO (sin React y sin red): qué se puede reenviar, a dónde, qué envíos salen, y cuándo se
 * puede decir de quién era. Lo prueba reenviar.test.ts.
 */

/**
 * Los archivos no viajan (habría que copiarlos en el servidor): sin texto no queda nada que mandar. Los de un bot sí. Los míos que
 * aún van saliendo no pasan por aquí: no son un Mensaje.
 */
/** Un resumen de iFloor son números que viven en su `meta`: la copia llevaría solo el saludo. La tarjeta de un reporte (476) no sale de su canal. Sus avisos de órdenes sí se reenvían: frase y fichas. */
const esResumenDeIFloor = (m: { tipo: Mensaje["tipo"]; meta?: unknown }): boolean => {
  const aviso = m.tipo === "bot" ? (m.meta as { bot?: { aviso?: unknown } } | null | undefined)?.bot?.aviso : null;
  return aviso === "manana" || aviso === "cierre" || aviso === "reporte";
};
export const sePuedeReenviar = (m: Pick<Mensaje, "tipo" | "borrado_en" | "cuerpo"> & { meta?: unknown }): boolean =>
  m.tipo !== "sistema" && m.borrado_en === null && m.cuerpo.trim() !== "" && !esResumenDeIFloor(m);

// ---- A dónde --------------------------------------------------------------------------------------------------------
export const DESTINOS_A_LA_VISTA = 30;
/** Mis conversaciones sin archivar en las que puedo escribir. Sin buscar, lo más reciente arriba; buscando, por parecido (como «Ir a…»). */
export function destinos(consulta: string, a: { filas: readonly FilaDeResumen[]; yo: string; nombre: (f: FilaDeResumen) => string; puedo?: (f: FilaDeResumen) => boolean }): FilaDeResumen[] {
  const sirven = a.filas.filter((f) => !f.archivado && (a.puedo?.(f) ?? true));
  if (consulta.trim()) {
    return saltos(consulta, { filas: sirven, publicos: [], personas: [], yo: a.yo, nombre: a.nombre, tope: DESTINOS_A_LA_VISTA }).flatMap((s) => (s.clase === "conversacion" ? [s.fila] : []));
  }
  return sirven.sort((x, y) => (y.ultimo_seq ?? 0) - (x.ultimo_seq ?? 0) || a.nombre(x).localeCompare(a.nombre(y))).slice(0, DESTINOS_A_LA_VISTA);
}

// ---- Los envíos -----------------------------------------------------------------------------------------------------
export interface IdsDelReenvio { nota: string; copia: string }
/**
 * Lo que sale, en orden: la copia y, si hay, la nota, como cualquier mensaje escrito en el chat. La copia va primero: si se deja a medias,
 * nunca queda una nota suelta sin su mensaje. Reenviar no vuelve a avisar a los mencionados.
 */
export function enviosDe(m: Mensaje, a: { destino: string; nota: string; ids: IdsDelReenvio }): Envio[] {
  const nota = a.nota.trim(), { registros, formato } = extrasDe(m.meta);
  return [
    {
      conversacion_id: a.destino, id: a.ids.copia, cuerpo: m.cuerpo, menciones: [], reenviado_de: reenviadoDe(m.meta) ?? m.id,
      ...(registros?.length ? { registros: [...registros] } : {}), ...(formato ? { formato: true } : {}),
    },
    ...(nota ? [{ conversacion_id: a.destino, id: a.ids.nota, cuerpo: nota, menciones: [], formato: true }] : []),
  ];
}

/** Con estos, la base (o la ruta, antes de llegar a ella) dijo que no: seguro que no se guardó nada. Con cualquier otro, no se sabe. */
const SEGURO_QUE_NO: ReadonlySet<CodigoDeError> = new Set<CodigoDeError>(["sin-permiso", "no-valido", "no-disponible", "muy-seguido"]);
/**
 * Manda esos envíos uno detrás de otro. Si uno falla, lanza su error; «manda» otra vez sigue por el que falló, con su MISMO id.
 * La base contesta a un id repetido con lo que ya guardó, sin mirar destino ni texto: por eso, en cuanto algo salió o pudo salir,
 * ya no se puede cambiar ni el destino ni la nota («sePuedeCambiar»).
 */
export function creaReenvio(envios: readonly Envio[], enviar: (e: Envio) => Promise<unknown>) {
  const hechos = new Set<string>();
  let enDuda = false;
  return {
    async manda(): Promise<void> {
      for (const e of envios) {
        if (hechos.has(e.id)) continue;
        try { await enviar(e); } catch (x) { if (!(x instanceof ErrorDeChat) || !SEGURO_QUE_NO.has(x.codigo)) enDuda = true; throw x; }
        hechos.add(e.id);
      }
    },
    /** ¿Ese ya está en la base? Para no decir que no se reenvió cuando lo que falta es solo la nota. */
    salio: (id: string): boolean => hechos.has(id),
    sePuedeCambiar: (): boolean => hechos.size === 0 && !enDuda,
  };
}
export type Reenvio = ReturnType<typeof creaReenvio>;

// ---- De dónde viene -------------------------------------------------------------------------------------------------
export type Origen = { es: "leyendo" } | { es: "no" } | { es: "original"; m: Mensaje };
const LEYENDO: Origen = { es: "leyendo" }, NO: Origen = { es: "no" };

const fichasDe = (m: Pick<Mensaje, "meta">): string => leeRegistros(m.meta).map(claveDeRegistro).join();
/**
 * De quién era, SOLO si quien mira pudo leer el original y la copia dice lo mismo. `meta` lo escribe el navegador: cualquiera puede
 * apuntar a un mensaje ajeno y poner otra cosa. «Lo mismo» son el texto y las fichas: un mensaje que solo comparte una orden lleva
 * una frase fija, y sin mirar las fichas se podría firmar con otro nombre una orden distinta. Un original sin texto (solo archivos)
 * no se puede reenviar, así que tampoco vale como origen; un mensaje no es copia de sí mismo; y una copia de verdad nunca lleva
 * archivos: si los trae («conArchivos»), los puso otro y no van con ese nombre.
 */
export function vieneDe(copia: Mensaje, origen: Origen, conArchivos = false): { id: string; conversacion_id: string; autor_nombre: string } | null {
  const de = reenviadoDe(copia.meta);
  if (conArchivos || origen.es !== "original" || origen.m.id !== de || de === copia.id || !sePuedeReenviar(origen.m)) return null;
  if (origen.m.cuerpo.trim() !== copia.cuerpo.trim() || fichasDe(origen.m) !== fichasDe(copia)) return null;
  return { id: origen.m.id, conversacion_id: origen.m.conversacion_id, autor_nombre: origen.m.autor_nombre };
}

/**
 * La memoria de los originales mientras dure la sesión: cada id se lee UNA vez, también si la respuesta es «no» o si falló la red
 * (entonces se queda en «Reenviado» a secas, que nunca es mentira). Pocas lecturas a la vez y sin temporizadores.
 */
export function creaOrigenes(lee: (id: string) => Promise<Mensaje | null>, aLaVez = 4) {
  const leido = new Map<string, Origen>(), oyentes = new Set<() => void>(), cola: string[] = [];
  let volando = 0;
  const trae = async (id: string) => {
    volando++;
    let x: Origen = NO;
    try { const m = await lee(id); if (m) x = { es: "original", m }; } catch { /* se queda en «no» */ }
    volando--;
    leido.set(id, x);
    oyentes.forEach((f) => f());
    sigue();
  };
  const sigue = () => { while (volando < aLaVez && cola.length) void trae(cola.shift()!); };
  return {
    mira: (id: string): Origen => leido.get(id) ?? LEYENDO,
    oye(f: () => void) { oyentes.add(f); return () => { oyentes.delete(f); }; },
    apunta(id: string) { if (leido.has(id)) return; leido.set(id, LEYENDO); cola.push(id); sigue(); },
  };
}
export type Origenes = ReturnType<typeof creaOrigenes>;
