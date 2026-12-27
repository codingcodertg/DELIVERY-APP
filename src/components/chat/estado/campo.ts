import type { Persona } from "@/lib/chat/contrato";
import { filtraPersonas, mencionEnCurso, nombreEscritoAMano, ponMencion } from "@/lib/chat/vista";

/**
 * El campo de escribir con @, sin React ni DOM: qué queda escrito, dónde va el cursor, a quién se mencionó y cuándo sale la
 * lista. CampoConMenciones le pasa CADA evento y pinta lo que devuelve; campo.test.ts lo prueba por secuencias enteras.
 */
export type Elegida = { id: string; nombre: string };
export interface EstadoDeCampo {
  texto: string; cursor: number; elegidas: Elegida[];
  /** La opción resaltada de la lista. */
  i: number;
  /** El «@» de la mención cuya lista se cerró con Esc. */
  cerrada: number | null;
}
export interface Contexto {
  candidatos: readonly Persona[]; yo: string; telefono: boolean;
  /** Hay a dónde salir con Esc (al editar un mensaje). Si no, el segundo Esc es de quien esté por encima: cierra el hilo. */
  sale?: boolean;
  /** Hay quien edite mi último mensaje (el cuadro de escribir; al editar uno, no). */
  editaUltimo?: boolean;
  /** Hay archivos por enviar: el cuadro no está vacío aunque no haya texto. */
  conArchivos?: boolean;
  /** Hay órdenes o rutas por enviar: igual. */
  conRegistros?: boolean;
  /** Un teclado que compone está a medias: no se le cambia el texto debajo. */
  componiendo?: boolean;
}
export interface Tecla { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; componiendo?: boolean }
export interface TrasTecla {
  estado: EstadoDeCampo; hace: "nada" | "enviar" | "salir" | "editar-ultimo";
  /** El navegador no hace lo suyo con la tecla. */
  previene: boolean;
  /** La tecla no sigue hacia arriba. */
  frena: boolean;
}

export function listaDe(e: EstadoDeCampo, ctx: Contexto): { abierta: boolean; gente: Persona[]; cual: number; desde: number | null } {
  const curso = mencionEnCurso(e.texto, e.cursor, e.elegidas);
  const gente = curso && curso.desde !== e.cerrada ? filtraPersonas(curso.consulta, ctx.candidatos, { yo: ctx.yo, tope: 6 }) : [];
  return { abierta: gente.length > 0, gente, cual: Math.min(e.i, gente.length - 1), desde: curso?.desde ?? null };
}

/** La elegida va al final aunque ya estuviera: con dos del mismo nombre, manda la última que se eligió. */
const conElegida = (elegidas: readonly Elegida[], p: Persona): Elegida[] => [...elegidas.filter((x) => x.id !== p.id), { id: p.id, nombre: p.full_name.trim() }];

/** Dónde queda, tras escribir, la mención cerrada con Esc. null: se tocó, y su lista puede volver a salir. */
function sigueCerrada(e: EstadoDeCampo, texto: string, cursor: number): number | null {
  const c = e.cerrada;
  if (c === null || e.texto[c] !== "@") return null;
  let igual = 0;
  while (igual < texto.length && texto[igual] === e.texto[igual]) igual++;
  if (igual <= c) {   // se escribió antes de ella: se corre con el texto
    const movida = c + texto.length - e.texto.length;
    return movida >= 0 && texto.endsWith(e.texto.slice(c)) ? movida : null;
  }
  // Un blanco detrás no la cambia: si la reabriera, el Enter siguiente elegiría en vez de enviar.
  if (texto.slice(c, cursor).trim() === e.texto.slice(c, e.cursor).trim()) return c;
  return mencionEnCurso(texto, cursor, e.elegidas)?.desde === c ? null : c;
}

type AMano = NonNullable<ReturnType<typeof nombreEscritoAMano>>;
/** Da por elegida a la persona cuyo nombre completo se acaba de escribir a mano, y lo deja escrito como es. */
function conLaEscrita(e: EstadoDeCampo, { desde, hasta, persona }: AMano): EstadoDeCampo {
  const nombre = persona.full_name.trim();
  return {
    ...e, texto: e.texto.slice(0, desde + 1) + nombre + e.texto.slice(hasta),
    cursor: e.cursor < hasta ? e.cursor : e.cursor + desde + 1 + nombre.length - hasta,
    elegidas: conElegida(e.elegidas, persona), cerrada: e.cerrada === desde ? null : e.cerrada,
  };
}

/** Cambió el texto: una tecla, un pegado, el corrector del teléfono. */
export function alEscribir(e: EstadoDeCampo, texto: string, cursor: number, ctx: Contexto): EstadoDeCampo {
  const nuevo = { ...e, texto, cursor, i: 0, cerrada: sigueCerrada(e, texto, cursor) };
  const escrita = ctx.componiendo ? null : nombreEscritoAMano(texto, cursor, e.elegidas, ctx.candidatos, ctx.yo);
  // Solo lo que se acaba de completar: un nombre que ya estaba suelto en el mensaje no se vuelve mención por escribir detrás.
  return escrita && !e.texto.startsWith(texto.slice(0, escrita.hasta + 1)) ? conLaEscrita(nuevo, escrita) : nuevo;
}

/** El teclado terminó de componer: lo que alEscribir dejó sin mirar, si el nombre acaba justo ahí. */
export function alTerminarDeComponer(e: EstadoDeCampo, texto: string, cursor: number, ctx: Contexto): EstadoDeCampo {
  const nuevo = texto === e.texto ? { ...e, cursor } : alEscribir(e, texto, cursor, ctx);
  const escrita = nombreEscritoAMano(nuevo.texto, nuevo.cursor, nuevo.elegidas, ctx.candidatos, ctx.yo);
  return escrita && escrita.hasta === nuevo.cursor - 1 ? conLaEscrita(nuevo, escrita) : nuevo;
}

export const alMoverCursor = (e: EstadoDeCampo, cursor: number): EstadoDeCampo => (cursor === e.cursor ? e : { ...e, cursor, i: 0 });

/** Se eligió a alguien de la lista (Enter, Tab, clic o toque). */
export function alElegir(e: EstadoDeCampo, persona: Persona): EstadoDeCampo {
  const curso = mencionEnCurso(e.texto, e.cursor, e.elegidas);
  if (!curso) return e;
  return { ...ponMencion(e.texto, curso.desde, e.cursor, persona.full_name.trim()), elegidas: conElegida(e.elegidas, persona), i: 0, cerrada: null };
}

export function alTeclear(e: EstadoDeCampo, k: Tecla, ctx: Contexto): TrasTecla {
  const suya: TrasTecla = { estado: e, hace: "nada", previene: false, frena: false };   // la tecla hace lo del navegador
  if (k.componiendo) return suya;   // escribiendo un acento o con teclado de otro alfabeto
  const nuestra: TrasTecla = { ...suya, previene: true };
  const { abierta, gente, cual, desde } = listaDe(e, ctx);
  if (k.key === "Enter" && k.shiftKey) return suya;   // siempre un renglón nuevo
  if (abierta) {
    if (k.key === "ArrowDown") return { ...nuestra, estado: { ...e, i: (cual + 1) % gente.length } };
    if (k.key === "ArrowUp") return { ...nuestra, estado: { ...e, i: (cual - 1 + gente.length) % gente.length } };
    if (k.key === "Enter" || k.key === "Tab") return { ...nuestra, estado: alElegir(e, gente[cual]) };
    if (k.key === "Escape") return { ...nuestra, frena: true, estado: { ...e, cerrada: desde } };
  }
  if (k.key === "Escape" && ctx.sale) return { ...nuestra, frena: true, hace: "salir" };
  // Con cualquier cosa escrita, aunque sea un blanco, la flecha mueve el cursor.
  const sola = !k.shiftKey && !k.ctrlKey && !k.altKey && !k.metaKey;
  if (k.key === "ArrowUp" && sola && ctx.editaUltimo && !ctx.telefono && e.texto === "" && !ctx.conArchivos && !ctx.conRegistros) return { ...nuestra, hace: "editar-ultimo" };
  if (k.key === "Enter" && !ctx.telefono) return { ...nuestra, hace: "enviar" };   // en el teléfono es un renglón nuevo y se envía con el botón
  return suya;
}
