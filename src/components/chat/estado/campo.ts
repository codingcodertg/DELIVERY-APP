import type { Persona } from "@/lib/chat/contrato";
import { aplicaMarca, saltoEnLista, type Marca } from "@/lib/chat/formato";
import { filtraPersonas, mencionEnCurso, mencionesDelTexto, nombreEscritoAMano, ponMencion } from "@/lib/chat/vista";

/**
 * El campo de escribir con @, sin React ni DOM: qué queda escrito, dónde va el cursor, a quién se mencionó y cuándo sale la
 * lista. CampoConMenciones le pasa CADA evento y pinta lo que devuelve; campo.test.ts lo prueba por secuencias enteras.
 */
export type Elegida = { id: string; nombre: string };
export interface EstadoDeCampo {
  texto: string; cursor: number; elegidas: Elegida[];
  /** Dónde acaba lo seleccionado, que empieza en el cursor. Sin él, no hay nada seleccionado. */
  hasta?: number;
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
  /** El mensaje lleva formato: valen los atajos y un renglón nuevo sigue la lista. Si no, lo escrito es literal. */
  formato?: boolean;
  /** Un teclado que compone está a medias: no se le cambia el texto debajo. */
  componiendo?: boolean;
}
export interface Tecla { key: string; /** La tecla en sí: con Mayús, la del 7 dice «/» o «&» según el teclado. */ code?: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; componiendo?: boolean }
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

const conTexto = (e: EstadoDeCampo, texto: string, cursor: number): EstadoDeCampo => ({ ...e, texto, cursor, hasta: undefined, i: 0, cerrada: sigueCerrada(e, texto, cursor) });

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
  const nuevo = conTexto(e, texto, cursor);
  const escrita = ctx.componiendo ? null : nombreEscritoAMano(texto, cursor, e.elegidas, ctx.candidatos, ctx.yo);
  // Solo lo que se acaba de completar: un nombre que ya estaba suelto en el mensaje no se vuelve mención por escribir detrás.
  const queda = escrita && !e.texto.startsWith(texto.slice(0, escrita.hasta + 1)) ? conLaEscrita(nuevo, escrita) : nuevo;
  return ctx.formato && !ctx.componiendo && esUnSalto(e.texto, texto, cursor) ? enSuLista(queda) : queda;
}

/** Lo único que cambió es un renglón nuevo en el cursor. Se mira el texto y no la tecla: hay teclados de teléfono que no la dicen. */
const esUnSalto = (antes: string, texto: string, cursor: number): boolean =>
  texto.length === antes.length + 1 && texto[cursor - 1] === "\n" && antes === texto.slice(0, cursor - 1) + texto.slice(cursor);
/** El renglón recién abierto sigue la lista en la que estaba o, si su punto estaba vacío, la termina. */
function enSuLista(e: EstadoDeCampo): EstadoDeCampo {
  const r = saltoEnLista(e.texto.slice(0, e.cursor - 1) + e.texto.slice(e.cursor), e.cursor - 1);
  return r ? conTexto(e, r.texto, r.cursor) : e;
}

// ---- El formato: los botones de la barra y sus atajos ---------------------------------------------------------------
/** Con Ctrl (o Cmd). Ctrl+K no está: es «saltar a» en todo el chat. Los números, por su tecla y no por lo que escriben con Mayús. */
export const ATAJOS: Record<Marca, { mayus: boolean; tecla: string }> = {
  negrita: { mayus: false, tecla: "B" }, cursiva: { mayus: false, tecla: "I" }, tachado: { mayus: true, tecla: "X" }, codigo: { mayus: false, tecla: "E" }, enlace: { mayus: true, tecla: "U" },
  numerada: { mayus: true, tecla: "7" }, lista: { mayus: true, tecla: "8" }, cita: { mayus: true, tecla: "9" },
};
/** AltGr llega como Ctrl+Alt y escribe signos: con Alt no es un atajo. */
function marcaDeTecla(k: Tecla): Marca | undefined {
  if (!(k.ctrlKey || k.metaKey) || k.altKey) return undefined;
  return (Object.keys(ATAJOS) as Marca[]).find((m) => {
    const { mayus, tecla } = ATAJOS[m];
    return mayus === !!k.shiftKey && (k.key.toUpperCase() === tecla || k.code === "Digit" + tecla);
  });
}
export function alFormatear(e: EstadoDeCampo, marca: Marca): EstadoDeCampo {
  const r = aplicaMarca(e.texto, { desde: e.cursor, hasta: e.hasta ?? e.cursor }, marca, e.elegidas);
  // Al enviar, «_@Nombre_» no cuenta como mención («_» es una letra para vista.ts) y a esa persona no le llegaría: no se pone.
  if (mencionesDelTexto(r.texto, e.elegidas).length < mencionesDelTexto(e.texto, e.elegidas).length) return e;
  return { ...conTexto(e, r.texto, r.desde), hasta: r.hasta };
}

/** El teclado terminó de componer: lo que alEscribir dejó sin mirar, si el nombre acaba justo ahí. */
export function alTerminarDeComponer(e: EstadoDeCampo, texto: string, cursor: number, ctx: Contexto): EstadoDeCampo {
  const nuevo = texto === e.texto ? { ...e, cursor, hasta: undefined } : alEscribir(e, texto, cursor, ctx);
  const escrita = nombreEscritoAMano(nuevo.texto, nuevo.cursor, nuevo.elegidas, ctx.candidatos, ctx.yo);
  return escrita && escrita.hasta === nuevo.cursor - 1 ? conLaEscrita(nuevo, escrita) : nuevo;
}

export const alMoverCursor = (e: EstadoDeCampo, cursor: number, hasta = cursor): EstadoDeCampo =>
  (cursor === e.cursor ? (hasta === (e.hasta ?? e.cursor) ? e : { ...e, hasta }) : { ...e, cursor, hasta, i: 0 });

/** Se eligió a alguien de la lista (Enter, Tab, clic o toque). */
export function alElegir(e: EstadoDeCampo, persona: Persona): EstadoDeCampo {
  const curso = mencionEnCurso(e.texto, e.cursor, e.elegidas);
  if (!curso) return e;
  return { ...ponMencion(e.texto, curso.desde, e.cursor, persona.full_name.trim()), hasta: undefined, elegidas: conElegida(e.elegidas, persona), i: 0, cerrada: null };
}

export function alTeclear(e: EstadoDeCampo, k: Tecla, ctx: Contexto): TrasTecla {
  const suya: TrasTecla = { estado: e, hace: "nada", previene: false, frena: false };   // la tecla hace lo del navegador
  if (k.componiendo) return suya;   // escribiendo un acento o con teclado de otro alfabeto
  const nuestra: TrasTecla = { ...suya, previene: true };
  const marca = ctx.formato ? marcaDeTecla(k) : undefined;
  if (marca) return { ...nuestra, estado: alFormatear(e, marca) };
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
