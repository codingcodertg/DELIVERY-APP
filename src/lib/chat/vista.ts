import { BUSINESS_TZ, isoInTZ } from "@/lib/utils";
import { formateadorDeFecha } from "@/lib/formateador";
import type { Idioma } from "@/lib/idioma";
import {
  MAXIMO_EN_UN_GRUPO, NOMBRE_DE_CANAL, NOMBRE_DEL_CHAT,
  type AvisosDeConversacion, type CodigoDeError, type Conversacion, type FilaDeResumen, type Mensaje, type Persona, type ResumenDeHilo, type Senal,
} from "./contrato";
import { esRespuestaSoloDeHilo } from "./hilos";

/**
 * iFloor Chat · las reglas de la pantalla, puras (sin React, sin red): qué nombre se pinta, en qué orden, cómo se
 * agrupan los mensajes, dónde va la raya «Nuevos», cómo se trocea un texto y qué hace cada señal con los contadores.
 * Los componentes solo pintan lo que sale de aquí; vista.test.ts lo prueba importándolo.
 */

export type Traduce = (en: string, es: string) => string;
export type Personas = ReadonlyMap<string, Persona>;
/** El nombre con el que alguien firmó un mensaje: sirve para nombrar a quien ya no está en la lista de personas. */
export type NombresGuardados = ReadonlyMap<string, string>;

const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const porNombre = (a: string, b: string) => norm(a).localeCompare(norm(b));

// ---- Nombres --------------------------------------------------------------------------------------------------------

export function nombreDePersona(id: string | null, personas: Personas, guardados: NombresGuardados, t: Traduce): string {
  if (!id) return t("Former teammate", "Persona que ya no está");
  return personas.get(id)?.full_name.trim() || guardados.get(id)?.trim() || t("Former teammate", "Persona que ya no está");
}

type ParaNombrar = Pick<FilaDeResumen, "tipo" | "nombre" | "miembros">;

/** Canal: su nombre. Directo y grupo: los demás, sin mí, por orden alfabético. */
export function nombreDeConversacion(c: ParaNombrar, yo: string, personas: Personas, guardados: NombresGuardados, t: Traduce): string {
  if (c.tipo === "canal") return c.nombre ?? "";
  const otros = (c.miembros ?? []).filter((x) => x !== yo).map((x) => nombreDePersona(x, personas, guardados, t)).sort(porNombre);
  return otros.join(", ") || nombreDePersona(yo, personas, guardados, t);
}

// ---- La barra lateral -----------------------------------------------------------------------------------------------

/** El número: en un directo, los mensajes sin leer; en un canal, y en cualquiera silenciada, las veces que me mencionan. */
export const numeroDe = (f: FilaDeResumen): number => (f.tipo === "canal" || f.silenciado ? f.menciones : f.sin_leer);
/** ¿Hay algo nuevo (negrita)? Silenciada, solo si me toca a mí (lleva número). */
export const tieneNuevo = (f: FilaDeResumen): boolean => (f.sin_leer > 0 && !f.silenciado) || numeroDe(f) > 0;
export const conAlgoNuevo = (filas: readonly FilaDeResumen[]): number => filas.filter((f) => !f.archivado && tieneNuevo(f)).length;
export const textoDelNumero = (n: number): string => (n > 99 ? "99+" : String(n));
export const tituloDeLaPestana = (filas: readonly FilaDeResumen[]): string => {
  const n = conAlgoNuevo(filas);
  return n ? `(${textoDelNumero(n)}) ${NOMBRE_DEL_CHAT}` : NOMBRE_DEL_CHAT;
};

export interface BarraLateral { sinLeer: FilaDeResumen[]; canales: FilaDeResumen[]; directos: FilaDeResumen[] }

/**
 * Canales: el general primero y el resto por nombre. Directos: lo más reciente arriba. Fuera lo archivado y lo que la
 * persona ocultó (salvo la que está abierta). «noLeidosArriba» (teléfono): lo nuevo sale en su propia sección, sin repetirse.
 */
export function ordenaBarra(
  filas: readonly FilaDeResumen[],
  a: { nombre: (f: FilaDeResumen) => string; abierta?: string | null; noLeidosArriba?: boolean },
): BarraLateral {
  const reciente = (x: FilaDeResumen, y: FilaDeResumen) => (y.ultimo_seq ?? 0) - (x.ultimo_seq ?? 0) || porNombre(a.nombre(x), a.nombre(y));
  const visibles = filas.filter((f) => f.conversacion_id === a.abierta || (!f.archivado && !f.oculto));
  const arriba = (f: FilaDeResumen) => !!a.noLeidosArriba && tieneNuevo(f);
  return {
    sinLeer: visibles.filter(arriba).sort((x, y) => Number(numeroDe(y) > 0) - Number(numeroDe(x) > 0) || reciente(x, y)),
    canales: visibles.filter((f) => f.tipo === "canal" && !arriba(f))
      .sort((x, y) => Number(y.es_general) - Number(x.es_general) || porNombre(a.nombre(x), a.nombre(y))),
    directos: visibles.filter((f) => f.tipo !== "canal" && !arriba(f)).sort(reciente),
  };
}

// ---- Contadores -----------------------------------------------------------------------------------------------------

/**
 * Una señal «mensaje» sobre su fila. Lo mío no cuenta, lo repetido tampoco, y lo que estoy mirando nace leído. Una respuesta
 * que se queda en su hilo no es un mensaje sin leer del canal; si me menciona, eso sí cuenta (chat_resumen hace lo mismo).
 */
export function contadoresTrasSenal(f: FilaDeResumen, s: Extract<Senal, { t: "mensaje" }>, a: { yo: string; mirando: boolean; ahora: string }): FilaDeResumen {
  if (esRespuestaSoloDeHilo(s)) return s.x && s.a !== a.yo && s.s > f.leido_hasta ? { ...f, menciones: f.menciones + 1 } : f;
  if (s.s <= (f.ultimo_seq ?? 0)) return f;
  const base = { ...f, ultimo_seq: s.s, ultimo_en: a.ahora, oculto: false };
  if (s.a === a.yo || s.s <= f.leido_hasta || a.mirando) return base;
  return { ...base, sin_leer: f.sin_leer + 1, menciones: f.menciones + (s.x ? 1 : 0) };
}

const meMenciona = (m: Pick<Mensaje, "menciones" | "mencion_masiva">, yo: string) => m.menciones.includes(yo) || !!m.mencion_masiva;

/** Los contadores que quedan con el puntero en «leidoHasta», contando sobre los mensajes que tengo cargados. */
export function contadoresConPuntero(f: FilaDeResumen, leidoHasta: number, mensajes: readonly Mensaje[], yo: string): FilaDeResumen {
  const nuevos = mensajes.filter((m) => m.seq > leidoHasta && m.autor_id !== yo && !m.borrado_en);
  return { ...f, leido_hasta: leidoHasta, sin_leer: nuevos.length, menciones: nuevos.filter((m) => meMenciona(m, yo)).length };
}

// ---- La lista de mensajes -------------------------------------------------------------------------------------------

export type Renglon =
  | { clase: "dia"; clave: string; dia: string }
  | { clase: "nuevos"; clave: string }
  | { clase: "mensaje"; clave: string; mensaje: Mensaje; cabeza: boolean }
  /** El sitio de un mensaje borrado que abrió un hilo: sus respuestas siguen. */
  | { clase: "borrado"; clave: string; hilo: ResumenDeHilo };

/** Dónde va la raya «Nuevos»: antes del primer mensaje de otra persona después de «raya» (null = sin raya). */
export function primeroNuevo(mensajes: readonly Mensaje[], raya: number | null, yo: string): string | null {
  if (raya === null) return null;
  return mensajes.find((m) => m.seq > raya && m.autor_id !== yo && !m.borrado_en)?.id ?? null;
}

const minuto = (iso: string) => Math.floor(Date.parse(iso) / 60000);
export const diaDe = (iso: string): string => isoInTZ(new Date(iso));

/**
 * Separador al cambiar de día, raya «Nuevos» en su sitio, y foto y nombre solo al cambiar de autor o de minuto. «borrados»:
 * los hilos cuyo primer mensaje se borró; cada uno sale donde estaba ese mensaje.
 */
export function renglones(mensajes: readonly Mensaje[], a: { raya: number | null; yo: string; borrados?: readonly ResumenDeHilo[] }): Renglon[] {
  const nuevo = primeroNuevo(mensajes, a.raya, a.yo);
  const out: Renglon[] = [];
  let previo: Mensaje | null = null;
  let dia = "";
  const ponDia = (iso: string, id: string): boolean => {
    const d = diaDe(iso);
    if (d === dia) return false;
    out.push({ clase: "dia", clave: "dia-" + d + "-" + id, dia: d });
    dia = d;
    return true;
  };
  const estan = new Set(mensajes.map((m) => m.id));
  const huecos = (a.borrados ?? []).filter((h) => h.raiz_borrada && h.respuestas > 0 && !estan.has(h.raiz_id)).sort((x, y) => x.raiz_seq - y.raiz_seq);
  let i = 0;
  const ponHuecos = (hasta: number): boolean => {
    const desde = i;
    for (; i < huecos.length && huecos[i].raiz_seq < hasta; i++) {
      ponDia(huecos[i].raiz_creado_en, huecos[i].raiz_id);
      out.push({ clase: "borrado", clave: huecos[i].raiz_id, hilo: huecos[i] });
    }
    return i > desde;
  };
  for (const m of mensajes) {
    let corta = ponHuecos(m.seq);
    if (ponDia(m.creado_en, m.id)) corta = true;
    if (m.id === nuevo) { out.push({ clase: "nuevos", clave: "nuevos" }); corta = true; }
    const cabeza = corta || !previo || previo.autor_id !== m.autor_id || previo.autor_nombre !== m.autor_nombre
      || previo.tipo !== m.tipo || minuto(previo.creado_en) !== minuto(m.creado_en);
    out.push({ clase: "mensaje", clave: m.id, mensaje: m, cabeza });
    previo = m;
  }
  ponHuecos(Infinity);
  return out;
}

const local = (l: Idioma) => (l === "es" ? "es-MX" : "en-US");
export const horaDe = (iso: string, lang: Idioma): string =>
  formateadorDeFecha(local(lang), { hour: "numeric", minute: "2-digit", timeZone: BUSINESS_TZ }).format(new Date(iso));

/** «Hoy», «Ayer», o el día con su nombre (y el año si es otro). «dia» y «hoy» son AAAA-MM-DD. */
export function etiquetaDeDia(dia: string, hoy: string, lang: Idioma): string {
  const mediodia = (d: string) => new Date(d + "T12:00:00Z");
  const hace = Math.round((mediodia(hoy).getTime() - mediodia(dia).getTime()) / 86400000);
  if (hace === 0) return lang === "es" ? "Hoy" : "Today";
  if (hace === 1) return lang === "es" ? "Ayer" : "Yesterday";
  const otroAnio = dia.slice(0, 4) !== hoy.slice(0, 4);
  return formateadorDeFecha(local(lang), { weekday: "long", day: "numeric", month: "long", ...(otroAnio ? { year: "numeric" } : {}), timeZone: "UTC" }).format(mediodia(dia));
}

/** La hora corta de la lista del teléfono: hoy, la hora; antes, el día. */
export function cuandoCorto(iso: string | null, hoy: string, lang: Idioma): string {
  if (!iso) return "";
  if (diaDe(iso) === hoy) return horaDe(iso, lang);
  return formateadorDeFecha(local(lang), { day: "numeric", month: "short", timeZone: BUSINESS_TZ }).format(new Date(iso));
}

/** «última a las 3:45 p. m.», o el día si no fue hoy. */
export function ultimaRespuesta(iso: string, hoy: string, lang: Idioma): string {
  const cuando = cuandoCorto(iso, hoy, lang);
  if (diaDe(iso) !== hoy) return lang === "es" ? `última el ${cuando}` : `last on ${cuando}`;
  return lang === "es" ? `última a ${/^1:/.test(cuando) ? "la" : "las"} ${cuando}` : `last at ${cuando}`;
}

// ---- El texto de un mensaje -----------------------------------------------------------------------------------------

export type Trozo =
  | { clase: "texto"; texto: string }
  | { clase: "enlace"; texto: string; href: string }
  | { clase: "mencion"; texto: string; id: string; yo: boolean };

const LETRA = /[\p{L}\p{N}_]/u;

/** Quita del final de una dirección la puntuación de la frase; un «)» se queda si dentro hay su «(». */
function sinPuntuacionFinal(u: string): string {
  const conParentesis = u.includes("(");
  const conCorchete = u.includes("[");
  let fin = u.length;
  while (fin > 0) {
    const c = u[fin - 1];
    if (".,;:!?»”’*'".includes(c) || (c === ")" && !conParentesis) || (c === "]" && !conCorchete)) fin--;
    else break;
  }
  return u.slice(0, fin);
}

function direccionSegura(texto: string): string | null {
  try {
    const u = new URL(texto);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u.href : null;
  } catch { return null; }
}

type Mencionada = { id: string; nombre: string };
/** Los nombres más largos primero («Ana Prueba Dos» antes que «Ana Prueba»); con el mismo nombre, yo primero. */
const ordenDeMenciones = (gente: readonly Mencionada[], yo: string): Mencionada[] =>
  gente.filter((g) => g.nombre.trim()).sort((a, b) => b.nombre.length - a.nombre.length || Number(b.id === yo) - Number(a.id === yo));

/** Quién está nombrado entero en el «@» de `i`: detrás del nombre va el final, un blanco o un signo. `gente` ya viene en su orden. */
const nombradoEn = (s: string, i: number, gente: readonly Mencionada[]): Mencionada | undefined =>
  gente.find((g) => s.startsWith(g.nombre, i + 1) && !LETRA.test(s.charAt(i + 1 + g.nombre.length)));

/** Trocea un tramo sin direcciones en texto y menciones («@Nombre Apellido» de cada id mencionado). */
function conMenciones(s: string, gente: readonly Mencionada[], yo: string): Trozo[] {
  const out: Trozo[] = [];
  let desde = 0;
  let i = s.indexOf("@");
  while (i !== -1) {
    const suelta = i === 0 || !LETRA.test(s[i - 1]);
    const quien = suelta ? nombradoEn(s, i, gente) : undefined;
    if (quien) {
      if (i > desde) out.push({ clase: "texto", texto: s.slice(desde, i) });
      desde = i + 1 + quien.nombre.length;
      out.push({ clase: "mencion", texto: s.slice(i, desde), id: quien.id, yo: quien.id === yo });
    }
    i = s.indexOf("@", Math.max(desde, i + 1));
  }
  if (desde < s.length) out.push({ clase: "texto", texto: s.slice(desde) });
  return out;
}

/**
 * El cuerpo de un mensaje en trozos: texto, direcciones http(s) y menciones. NUNCA HTML: cada trozo se pinta como nodo
 * de texto de React, y lo único que se vuelve enlace es una dirección que `URL` entiende como http o https.
 */
export function troceaCuerpo(cuerpo: string, menciones: readonly Mencionada[], yo: string): Trozo[] {
  const gente = ordenDeMenciones(menciones, yo);
  const out: Trozo[] = [];
  let desde = 0;
  for (const m of cuerpo.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const texto = sinPuntuacionFinal(m[0]);
    const href = direccionSegura(texto);
    if (!href) continue;
    out.push(...conMenciones(cuerpo.slice(desde, m.index), gente, yo), { clase: "enlace", texto, href });
    desde = m.index + texto.length;
  }
  out.push(...conMenciones(cuerpo.slice(desde), gente, yo));
  return out;
}

// ---- @ en el cuadro de escribir -------------------------------------------------------------------------------------

/** El «@» que hay antes del cursor, a 60 caracteres como mucho. null: no hay, o va pegado a una letra (un correo). */
function arrobaAntes(texto: string, cursor: number): number | null {
  const antes = texto.slice(Math.max(0, cursor - 60), cursor);
  const i = antes.lastIndexOf("@");
  if (i === -1) return null;
  const desde = Math.min(cursor, texto.length) - antes.length + i;
  return desde > 0 && LETRA.test(texto[desde - 1]) ? null : desde;
}

/**
 * La mención que se está escribiendo justo antes del cursor: dónde empieza el «@» y qué lleva escrito. Si ahí ya está entero el
 * nombre de una persona elegida, está terminada: se mira el texto y no solo hasta el cursor, que puede estar en medio del nombre.
 */
export function mencionEnCurso(texto: string, cursor: number, elegidas: readonly Mencionada[] = []): { desde: number; consulta: string } | null {
  const desde = arrobaAntes(texto, cursor);
  if (desde === null || nombradoEn(texto, desde, ordenDeMenciones(elegidas, ""))) return null;
  const consulta = texto.slice(desde + 1, cursor);
  return /\n|^\s|\s\s/.test(consulta) ? null : { desde, consulta };
}

/**
 * Un nombre completo escrito a mano antes del cursor (o hasta él) y ya cerrado con un blanco o un signo: de quién es y dónde
 * acaba. null si no es de una sola persona, o si puede ser el principio de otro nombre: ahí elige quien escribe.
 */
export function nombreEscritoAMano(texto: string, cursor: number, elegidas: readonly Mencionada[], personas: readonly Persona[], yo: string):
  { desde: number; hasta: number; persona: Persona } | null {
  const desde = arrobaAntes(texto, cursor);
  if (desde === null) return null;
  const gente = filtraPersonas("", personas, { yo, tope: Infinity }).map((p) => ({ p, n: norm(p.full_name) })).filter((x) => x.n);
  const yaElegida = nombradoEn(texto, desde, ordenDeMenciones(elegidas, ""))?.nombre.length ?? 0;
  // Del más largo al más corto, y nunca más corto que la elegida que ya está ahí («Ana López» gana a «Ana»).
  for (let hasta = Math.min(texto.length - 1, desde + 80); hasta > desde + 1 + yaElegida; hasta--) {
    const tras = texto[hasta];
    if (/[\p{L}\p{N}\p{M}_]/u.test(tras) || /\s/.test(texto[hasta - 1])) continue;
    const n = norm(texto.slice(desde + 1, hasta));
    const suyas = gente.filter((x) => x.n === n);
    if (suyas.length !== 1) continue;
    // Tras un signo solo estorba el nombre que siga con ese mismo signo («Ana» y «Ana-Luz»).
    const sigue = n + norm(tras);
    return gente.some((x) => x.n !== n && x.n.startsWith(sigue)) ? null : { desde, hasta, persona: suyas[0].p };
  }
  return null;
}

/** Qué tan bien casa un nombre con lo escrito: 0 empieza así, 1 una palabra empieza así, 2 lo contiene, null no casa. */
function parecido(nombre: string, consulta: string): number | null {
  const n = norm(nombre);
  const q = norm(consulta).replace(/^[#@]/, "");
  if (n.startsWith(q)) return 0;
  const palabras = n.split(/[\s_-]+/);
  if (q.split(/\s+/).every((x) => palabras.some((p) => p.startsWith(x)))) return 1;
  return n.includes(q) ? 2 : null;
}

/** La lista de personas que casan con lo escrito: sin mí, sin quien ya no está, por parecido y nombre. */
export function filtraPersonas(consulta: string, personas: readonly Persona[], a: { yo: string; tope?: number; sin?: readonly string[] }): Persona[] {
  return personas
    .filter((p) => p.id !== a.yo && !p.left_at && !a.sin?.includes(p.id))
    .map((p) => ({ p, n: parecido(p.full_name, consulta) }))
    .filter((x): x is { p: Persona; n: number } => x.n !== null)
    .sort((x, y) => x.n - y.n || porNombre(x.p.full_name, y.p.full_name) || porNombre(x.p.store ?? "", y.p.store ?? ""))
    .slice(0, a.tope ?? 8).map((x) => x.p);
}

const PALABRA_QUE_SIGUE = /^[^\s@]*[\p{L}\p{N}\p{M}_]/u;
/**
 * Dónde acaba lo que sustituye una mención elegida con el cursor en medio. Lo que sigue al cursor solo se sustituye si es del
 * nombre: lo completa («@car|la»), o es lo que quedó de él al borrar por el medio («@Ca|la Muestra» no deja «la Muestra»).
 * Cualquier otra cosa la escribió la persona y se queda: «@car|revisa esto» no pierde «revisa».
 */
function finDeLoEscrito(texto: string, desde: number, cursor: number, nombre: string): number {
  const escrito = texto.slice(desde + 1, cursor), n = norm(nombre);
  const palabras = (s: string) => s.split(/\s+/).filter(Boolean);
  const cola = /\s$/.test(escrito) ? "" : PALABRA_QUE_SIGUE.exec(texto.slice(cursor))?.[0] ?? "";
  const completa = !!cola && (" " + n).includes(" " + norm(escrito + cola));
  const rota = !!cola && !completa && palabras(n).some((p) => p.startsWith(norm(palabras(escrito).at(-1))) && p.endsWith(norm(cola)));
  // El resto del nombre, si ya está escrito detrás, también se sustituye: no queda un apellido repetido.
  const fin = cursor + (completa || rota ? cola.length : 0);
  let hasta = fin;
  for (const x of palabras(nombre).slice(palabras(texto.slice(desde + 1, fin)).length)) {
    const blancos = /^ */.exec(texto.slice(hasta))![0].length;
    const sigue = PALABRA_QUE_SIGUE.exec(texto.slice(hasta + blancos))?.[0];
    // Un nombre roto solo se reconoce entero: si no sigue su resto, lo de detrás del cursor es texto y no se toca.
    if (!sigue || norm(sigue) !== norm(x)) return rota ? cursor : fin;
    hasta += blancos + sigue.length;
  }
  return hasta;
}

/** Cambia lo escrito desde el «@» por el nombre entero y un blanco, con el cursor detrás. */
export function ponMencion(texto: string, desde: number, cursor: number, nombre: string): { texto: string; cursor: number } {
  const antes = texto.slice(0, desde) + "@" + nombre + " ";
  return { texto: antes + texto.slice(finDeLoEscrito(texto, desde, cursor, nombre)).replace(/^ /, ""), cursor: antes.length };
}

/** De las personas elegidas con @, las que siguen escritas en el texto. Dos con el mismo nombre: tantas como veces salga. */
export function mencionesDelTexto(texto: string, elegidas: readonly Mencionada[]): string[] {
  const unicas = [...new Map(elegidas.map((e) => [e.id, e])).values()];
  const escritas = conMenciones(texto, ordenDeMenciones(unicas, ""), "");
  const out: string[] = [];
  for (const nombre of new Set(unicas.map((e) => e.nombre))) {
    const veces = escritas.filter((x) => x.clase === "mencion" && x.texto === "@" + nombre).length;
    if (veces) out.push(...unicas.filter((e) => e.nombre === nombre).map((e) => e.id).slice(-veces));
  }
  return out;
}

// ---- Ctrl+K ---------------------------------------------------------------------------------------------------------

export type Salto =
  | { clase: "conversacion"; clave: string; id: string; nombre: string; fila: FilaDeResumen }
  | { clase: "canal"; clave: string; id: string; nombre: string }
  | { clase: "persona"; clave: string; id: string; nombre: string; persona: Persona };

/**
 * A dónde se puede saltar. Sin escribir: lo nuevo primero y luego lo reciente. Escribiendo: por parecido; a igual
 * parecido, conversaciones mías, canales públicos en los que no estoy, y personas con las que aún no tengo directo.
 */
export function saltos(consulta: string, a: {
  filas: readonly FilaDeResumen[]; publicos: readonly Conversacion[]; personas: readonly Persona[]; yo: string;
  nombre: (f: FilaDeResumen) => string; tope?: number;
}): Salto[] {
  const tope = a.tope ?? 12;
  const mias = a.filas.filter((f) => !f.archivado)
    .map((f) => ({ clase: "conversacion" as const, clave: "c" + f.conversacion_id, id: f.conversacion_id, nombre: a.nombre(f), fila: f }));
  if (!consulta.trim()) {
    return mias.sort((x, y) => Number(tieneNuevo(y.fila)) - Number(tieneNuevo(x.fila)) || (y.fila.ultimo_seq ?? 0) - (x.fila.ultimo_seq ?? 0)).slice(0, tope);
  }
  const estoy = new Set(a.filas.map((f) => f.conversacion_id));
  const conDirecto = new Set(a.filas.filter((f) => f.tipo === "directo").flatMap((f) => f.miembros ?? []));
  const todos: Salto[] = [
    ...mias,
    ...a.publicos.filter((c) => !estoy.has(c.id) && !c.archivado_en).map((c): Salto => ({ clase: "canal", clave: "p" + c.id, id: c.id, nombre: c.nombre ?? "" })),
    ...a.personas.filter((p) => p.id !== a.yo && !p.left_at && !conDirecto.has(p.id)).map((p): Salto => ({ clase: "persona", clave: "u" + p.id, id: p.id, nombre: p.full_name, persona: p })),
  ];
  const peso = (s: Salto) => (s.clase === "conversacion" ? (s.fila.tipo === "grupo" ? 1 : 0) : s.clase === "canal" ? 2 : 3);
  return todos.map((s) => ({ s, n: parecido(s.nombre, consulta) }))
    .filter((x): x is { s: Salto; n: number } => x.n !== null)
    .sort((x, y) => x.n - y.n || peso(x.s) - peso(y.s) || porNombre(x.s.nombre, y.s.nombre))
    .slice(0, tope).map((x) => x.s);
}

// ---- Canales y personas ---------------------------------------------------------------------------------------------

/** Lo que se teclea en el nombre de un canal, ya en su forma: minúsculas y guiones en vez de espacios. */
export const formaDeCanal = (s: string): string => s.toLowerCase().replace(/^\s+/, "").replace(/\s+/g, "-");

export type FalloDeNombre = "vacio" | "largo" | "letras" | "repetido";
export function fallaElNombreDeCanal(nombre: string, existentes: readonly string[] = []): FalloDeNombre | null {
  if (!nombre) return "vacio";
  if (nombre.length > 80) return "largo";
  if (!NOMBRE_DE_CANAL.test(nombre)) return "letras";
  return existentes.includes(nombre) ? "repetido" : null;
}

/** Cuántas personas más caben en un directo de grupo (contándome a mí). */
export const cabenMas = (elegidas: number): number => Math.max(0, MAXIMO_EN_UN_GRUPO - 1 - elegidas);

/** «Tienda · puesto», para distinguir a dos personas con el mismo nombre. */
export const detalleDePersona = (p: Pick<Persona, "store" | "title">): string => [p.store, p.title].filter((x) => x?.trim()).join(" · ");

/** ¿Puedo escribir aquí? La base decide de verdad; esto solo explica por qué no sale el cuadro. */
export type MotivoSinEscribir = "archivado" | "anuncios" | "no-miembro" | "sin-personas";
export function motivoSinEscribir(a: {
  ficha: Pick<Conversacion, "archivado_en" | "solo_admin_publica"> | null; fila: FilaDeResumen | null;
  soyAdmin: boolean; yo: string; personas: Personas;
}): MotivoSinEscribir | null {
  if (a.fila?.archivado || a.ficha?.archivado_en) return "archivado";
  if (!a.fila) return "no-miembro";
  if (a.ficha?.solo_admin_publica && !a.soyAdmin) return "anuncios";
  if (a.fila.tipo !== "canal" && a.personas.size > 0) {
    const otros = (a.fila.miembros ?? []).filter((x) => x !== a.yo);
    if (otros.length && !otros.some((x) => { const p = a.personas.get(x); return p && !p.left_at; })) return "sin-personas";
  }
  return null;
}

// ---- Silenciar y avisos ---------------------------------------------------------------------------------------------

export const NIVELES_DE_AVISOS: readonly AvisosDeConversacion[] = ["predeterminado", "todo", "menciones", "nada"];
export function nombreDelNivel(n: AvisosDeConversacion, t: Traduce): string {
  switch (n) {
    case "predeterminado": return t("Default", "Predeterminado");
    case "todo": return t("Every message", "Todos los mensajes");
    case "menciones": return t("Only mentions", "Solo menciones");
    case "nada": return t("Nothing", "Nada");
  }
}
/** Qué avisa al teléfono cada nivel en ESTA conversación: lo que hace chat_a_quien_avisar, dicho en palabras. */
export function explicaElNivel(n: AvisosDeConversacion, tipo: FilaDeResumen["tipo"], t: Traduce): string {
  switch (n) {
    case "predeterminado": return tipo === "canal"
      ? t("In channels, the default only alerts you when someone mentions you. In direct and group messages, it alerts you to every message.", "En los canales, lo predeterminado avisa solo cuando te mencionan. En los mensajes directos y de grupo, avisa de todos los mensajes.")
      : t("In direct and group messages, the default alerts you to every message. In channels, only when someone mentions you.", "En los mensajes directos y de grupo, lo predeterminado avisa de todos los mensajes. En los canales, solo cuando te mencionan.");
    case "todo": return t("Your phone alerts you to every message in this conversation.", "El teléfono te avisa de todos los mensajes de esta conversación.");
    case "menciones": return t("Your phone alerts you only when someone mentions you.", "El teléfono te avisa solo cuando te mencionan.");
    case "nada": return t("Your phone never alerts you about this conversation, not even when someone mentions you.", "El teléfono no te avisa nunca de esta conversación, tampoco cuando te mencionan.");
  }
}

export function textoDeError(codigo: CodigoDeError, t: Traduce): string {
  switch (codigo) {
    case "sin-permiso": return t("You don't have permission to do that.", "No tienes permiso para hacer eso.");
    case "falta-aviso": return t("The chat is being updated. Try again in a few minutes.", "El chat se está actualizando. Inténtalo otra vez en unos minutos.");
    case "no-disponible": return t(`${NOMBRE_DEL_CHAT} is not available right now.`, `${NOMBRE_DEL_CHAT} no está disponible ahora.`);
    case "no-valido": return t("That can't be saved as it is. Check it and try again.", "Así no se puede guardar. Revísalo e inténtalo otra vez.");
    case "ya-existe": return t("There is already a channel with that name.", "Ya hay un canal con ese nombre.");
    case "muy-seguido": return t("Too many messages in a row. Wait a minute.", "Demasiados mensajes seguidos. Espera un minuto.");
    case "sin-conexion": return t("No connection. Try again.", "Sin conexión. Inténtalo otra vez.");
  }
}
