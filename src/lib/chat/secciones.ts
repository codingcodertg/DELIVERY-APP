import type { FilaDeResumen, MisPreferencias } from "./contrato";
import { ordenaBarra, tieneNuevo, type BarraLateral } from "./vista";

/**
 * Favoritos y secciones propias de la barra lateral, puro. Una sección es SOLO un nombre apuntado en cada conversación mía: no hay
 * secciones vacías, y cambiarle el nombre es cambiarlo en cada una. Lo que no va en la cuenta (el orden de las secciones y cuáles
 * están plegadas) se guarda en el aparato: el almacén se pasa, y nada de aquí lanza aunque esté roto o prohibido.
 */
export const LARGO_DE_SECCION = 60;

/** El nombre tal como lo guardará la base (chat_mis_preferencias: sin blancos en los bordes, 60 letras); null si queda vacío. */
export const nombreDeSeccion = (s: string | null | undefined): string | null => [...(s ?? "").trim()].slice(0, LARGO_DE_SECCION).join("").trim() || null;
/** Dos nombres que solo cambian en mayúsculas o espacios son la misma sección. "" si no hay sección. */
export const claveDeSeccion = (s: string | null | undefined): string => (s ?? "").normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();

// ---- Lo que recuerda el aparato -------------------------------------------------------------------------------------

export type Almacen = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;
/**
 * Lo que se guarda de una sección en vez de su nombre: FNV-1a de 32 bits de su clave, en base 36. Así en el aparato no queda escrito
 * cómo llama cada quien a sus secciones. No es un secreto; si dos coincidieran, solo compartirían el sitio y el plegado.
 */
export function huella(clave: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < clave.length; i++) for (const b of [clave.charCodeAt(i) & 255, clave.charCodeAt(i) >>> 8]) h = Math.imul(h ^ b, 0x01000193);
  return (h >>> 0).toString(36);
}
/** Las HUELLAS de mis secciones: en qué orden van y cuáles están plegadas. */
export interface LoDelAparato { orden: readonly string[]; plegadas: readonly string[] }
export const SIN_NADA: LoDelAparato = { orden: [], plegadas: [] };

/** Sin la versión: al borrar se va también lo que dejara una anterior (la v1 llevaba los nombres en claro). */
export const PREFIJO = "ifloor-chat:secciones:";
export const claveDe = (yo: string): string => PREFIJO + "v2:" + yo;
export const TOPE_DE_SECCIONES = 200;
const HUELLA = /^[0-9a-z]{1,7}$/, TAMANO_MAXIMO = 20_000;

const huellas = (x: unknown): string[] => (Array.isArray(x)
  ? [...new Set(x.filter((k): k is string => typeof k === "string" && HUELLA.test(k)))].slice(0, TOPE_DE_SECCIONES) : []);

/** Lo de esa persona. Lo que no cuadre se tira. */
export function lee(almacen: Almacen | null, yo: string): LoDelAparato {
  try {
    const crudo = almacen?.getItem(claveDe(yo));
    if (!crudo || crudo.length > TAMANO_MAXIMO) return SIN_NADA;
    const x = JSON.parse(crudo) as { v?: unknown; orden?: unknown; plegadas?: unknown } | null;
    return x?.v === 2 ? { orden: huellas(x.orden), plegadas: huellas(x.plegadas) } : SIN_NADA;
  } catch { return SIN_NADA; }
}
/** false si no se pudo: la barra sigue igual, sin recordar. */
export function escribe(almacen: Almacen | null, yo: string, g: LoDelAparato): boolean {
  try {
    if (!almacen) return false;
    const orden = huellas(g.orden), plegadas = huellas(g.plegadas);
    if (orden.length || plegadas.length) almacen.setItem(claveDe(yo), JSON.stringify({ v: 2, orden, plegadas })); else almacen.removeItem(claveDe(yo));
    return true;
  } catch { return false; }
}
/** Entró esta persona: lo que otra dejara en este aparato se va, y lo suyo de una versión anterior también. */
export function borraLasDeOtros(almacen: Almacen | null, yo: string): void {
  try {
    if (!almacen) return;
    const sobran = Array.from({ length: almacen.length }, (_, i) => almacen.key(i)).filter((k): k is string => !!k && k.startsWith(PREFIJO) && k !== claveDe(yo));
    for (const k of sobran) almacen.removeItem(k);
  } catch { /* sin almacén */ }
}

// Reciben claves y apuntan huellas.
const sinEsta = (lista: readonly string[], clave: string): string[] => { const h = huella(clave); return lista.filter((k) => k !== h); };
export const estaPlegada = (g: LoDelAparato, clave: string): boolean => g.plegadas.includes(huella(clave));
export const pliega = (g: LoDelAparato, clave: string, si: boolean): LoDelAparato =>
  ({ ...g, plegadas: [...sinEsta(g.plegadas, clave), ...(si ? [huella(clave)] : [])] });
/** Una sección nueva va al final y abierta. «actuales»: las que hay, en su orden; lo apuntado de las que ya no están se va. */
export function estrena(g: LoDelAparato, actuales: readonly string[], clave: string): LoDelAparato {
  const otras = sinEsta(actuales.map(huella), clave);
  return { orden: [...otras, huella(clave)], plegadas: g.plegadas.filter((k) => otras.includes(k)) };
}
/** Antes de cambiar el nombre: la nueva ocupa el sitio de la que se va (y su estado). Si ya existía, se queda donde está. */
export function preparaElCambio(g: LoDelAparato, actuales: readonly string[], de: string, a: string): LoDelAparato {
  if (de === a || actuales.includes(a)) return g;
  return { ...pliega(g, a, estaPlegada(g, de)), orden: actuales.flatMap((k) => (k === de ? [a, de] : [k])).map(huella) };
}
export const olvida = (g: LoDelAparato, clave: string): LoDelAparato => ({ orden: sinEsta(g.orden, clave), plegadas: sinEsta(g.plegadas, clave) });

// ---- La barra -------------------------------------------------------------------------------------------------------

export interface Seccion { clave: string; nombre: string }
export interface SeccionDeLaBarra extends Seccion { plegada: boolean; /** Las que se pintan: plegada, solo la abierta y las que tienen algo nuevo. */ filas: FilaDeResumen[] }
export interface Barra extends BarraLateral { favoritos: FilaDeResumen[]; secciones: SeccionDeLaBarra[]; /** Sale algún directo, esté donde esté. */ hayDirectos: boolean }

const compara = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);   // restar dos infinitos da NaN
/** Mis secciones: primero en el orden del aparato, y las que no conoce, por nombre. Con el nombre escrito de varias formas, la más usada. */
export function seccionesDe(filas: readonly FilaDeResumen[], g: LoDelAparato = SIN_NADA): Seccion[] {
  const formas = new Map<string, Map<string, number>>();
  for (const f of filas) {
    const clave = claveDeSeccion(f.seccion), nombre = nombreDeSeccion(f.seccion);
    if (!clave || !nombre) continue;
    const suyas = formas.get(clave) ?? new Map<string, number>();
    formas.set(clave, suyas.set(nombre, (suyas.get(nombre) ?? 0) + 1));
  }
  const sitios = new Map(g.orden.map((k, i) => [k, i]));
  const sitio = new Map([...formas.keys()].map((k) => [k, sitios.get(huella(k)) ?? Infinity]));
  return [...formas].map(([clave, x]) => ({ clave, nombre: [...x].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0] }))
    .sort((a, b) => compara(sitio.get(a.clave)!, sitio.get(b.clave)!) || a.nombre.localeCompare(b.nombre) || (a.clave < b.clave ? -1 : 1));
}
/** A las que se puede mover algo: las que se ven. Las que solo tienen conversaciones archivadas u ocultas ya no están para nadie. */
export const seccionesParaElegir = (filas: readonly FilaDeResumen[], g: LoDelAparato): Seccion[] => seccionesDe(filas.filter((f) => !f.archivado && !f.oculto), g);

/** Cada conversación sale UNA vez: sin leer (teléfono), favoritos, su sección, y si no, donde siempre. */
export function armaBarra(
  filas: readonly FilaDeResumen[],
  a: { nombre: (f: FilaDeResumen) => string; abierta?: string | null; noLeidosArriba?: boolean; aparato?: LoDelAparato },
): Barra {
  const g = a.aparato ?? SIN_NADA;
  const { sinLeer, canales, directos } = ordenaBarra(filas, a);
  const todas = [...canales, ...directos];
  const suelta = (f: FilaDeResumen) => !f.destacado && !claveDeSeccion(f.seccion);
  const secciones = seccionesDe(filas, g).flatMap((s): SeccionDeLaBarra[] => {
    const suyas = todas.filter((f) => !f.destacado && claveDeSeccion(f.seccion) === s.clave);
    const plegada = estaPlegada(g, s.clave);
    return suyas.length ? [{ ...s, plegada, filas: plegada ? suyas.filter((f) => f.conversacion_id === a.abierta || tieneNuevo(f)) : suyas }] : [];
  });
  return {
    sinLeer, favoritos: todas.filter((f) => f.destacado), secciones, canales: canales.filter(suelta), directos: directos.filter(suelta),
    hayDirectos: directos.length > 0 || sinLeer.some((f) => f.tipo !== "canal"),
  };
}

// ---- Los cambios ----------------------------------------------------------------------------------------------------

export interface Llamada { c: string; cambios: MisPreferencias }
/** Lo que se guarda al escribir un nombre: si ya hay una sección que se llama igual, el suyo («de»: la que se está renombrando no cuenta). */
export function nombreParaGuardar(escrito: string, secciones: readonly Seccion[], de?: string): string | null {
  const nombre = nombreDeSeccion(escrito), clave = claveDeSeccion(nombre);
  return clave === de ? nombre : secciones.find((s) => s.clave === clave)?.nombre ?? nombre;
}
/** Una por conversación de la sección, también las favoritas, archivadas y ocultas: si no, la sección quedaría partida. null: quitarla. */
export const llamadasDeLaSeccion = (filas: readonly FilaDeResumen[], clave: string, nombre: string | null): Llamada[] =>
  filas.filter((f) => !!clave && claveDeSeccion(f.seccion) === clave && f.seccion !== nombre).map((f) => ({ c: f.conversacion_id, cambios: { seccion: nombre } }));

export type Resultado = { bien: true; hechas: number } | { bien: false; hechas: number; error: unknown };
/** Una DESPUÉS de otra. En cuanto una falla se para: las demás no salen. */
export async function haceEnOrden(llamadas: readonly Llamada[], guarda: (c: string, cambios: MisPreferencias) => Promise<void>): Promise<Resultado> {
  let hechas = 0;
  for (const { c, cambios } of llamadas) {
    try { await guarda(c, cambios); } catch (error) { return { bien: false, hechas, error }; }
    hechas++;
  }
  return { bien: true, hechas };
}
