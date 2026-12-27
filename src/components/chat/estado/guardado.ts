import { LARGO_MAXIMO_DE_MENSAJE, type CodigoDeError } from "@/lib/chat/contrato";
import { validaRegistros, type Registro } from "@/lib/chat/registros";
import { leeEnvio, MAXIMO_EN_UNA_LISTA } from "@/lib/chat/reglas";
import { mencionesDelTexto } from "@/lib/chat/vista";
import type { Elegida } from "./campo";
import type { Pendiente } from "./reductor";

/**
 * Lo escrito y sin enviar (los borradores y los mensajes que no salieron), para que no se pierda al salir del chat ni al recargarse
 * la página. Sin React ni DOM: el almacén se le pasa. Quien lo llama le da el de la PESTAÑA (sessionStorage): sobrevive a salir del
 * chat y a la recarga, y se va al cerrar la pestaña o la app. Nunca localStorage: hay aparatos por los que pasa media plantilla.
 *
 * Una clave por persona, y solo se lee la propia. Al entrar otra persona al chat se borra lo de las demás, y la pantalla de entrada
 * lo borra todo. Nada de aquí lanza: con el almacén roto, lleno o prohibido, el chat sigue como si no lo hubiera.
 *
 * NO se guardan los archivos del cuadro ni el nombre con el que se eligió una orden o una ruta (lleva factura y cliente): solo sus ids.
 */
export interface Almacen {
  readonly length: number;
  key(i: number): string | null;
  getItem(clave: string): string | null;
  setItem(clave: string, valor: string): void;
  removeItem(clave: string): void;
}
export interface BorradorGuardado { texto: string; elegidas: Elegida[]; registros?: Registro[] }
export type PendienteGuardado = Omit<Pendiente, "estado">;
export interface LoGuardado {
  /** Por la clave del cuadro («<conversación>» o «h:<raíz>»), del que se tocó hace más al último. */
  borradores: Map<string, BorradorGuardado>;
  fallidos: PendienteGuardado[];
}

/** Sin la versión: al borrar se va también lo que dejara una versión anterior. */
export const PREFIJO = "ifloor-chat:escrito:";
export const claveDe = (yo: string): string => PREFIJO + "v1:" + yo;

export const TOPE_DE_BORRADORES = 50;
export const TOPE_DE_FALLIDOS = 50;
/** En caracteres, todo junto. El almacén de la pestaña admite unos cinco millones y lo comparte la app entera. */
export const TAMANO_MAXIMO = 1_000_000;
/** Un borrador puede pasarse del largo de un mensaje (el cuadro dice cuánto quitar): no se pierde por eso. */
const LARGO_DE_UN_BORRADOR = LARGO_MAXIMO_DE_MENSAJE * 4;
const LARGO_DE_UN_NOMBRE = 200;
const ESPERA_MS = 400;

const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const ID = new RegExp(`^${UUID}$`, "i"), CLAVE_DE_BORRADOR = new RegExp(`^(?:h:)?${UUID}$`, "i");
const CODIGOS: Record<CodigoDeError, true> = {
  "sin-permiso": true, "falta-aviso": true, "no-disponible": true, "no-valido": true, "ya-existe": true, "muy-seguido": true, "sin-conexion": true,
};

type Objeto = Record<string, unknown>;
const esObjeto = (x: unknown): x is Objeto => typeof x === "object" && x !== null && !Array.isArray(x);
const esElegida = (x: unknown): x is Elegida =>
  esObjeto(x) && typeof x.id === "string" && ID.test(x.id) && typeof x.nombre === "string" && !!x.nombre.trim() && x.nombre.length <= LARGO_DE_UN_NOMBRE;

// Lo mismo al leer y al escribir: lo que sale de aquí está armado solo con las claves que se conocen.

/** null: no vale, o no hay nada que guardar. Las menciones que ya no estén escritas en el texto se van; el texto se queda. */
export function leeBorrador(x: unknown): BorradorGuardado | null {
  if (!esObjeto(x) || typeof x.texto !== "string" || x.texto.length > LARGO_DE_UN_BORRADOR) return null;
  const { texto } = x, registros = validaRegistros(x.registros) ?? [];
  if (!texto.trim() && !registros.length) return null;
  const elegidas = Array.isArray(x.elegidas) && x.elegidas.length <= MAXIMO_EN_UNA_LISTA ? x.elegidas.filter(esElegida).map(({ id, nombre }) => ({ id, nombre })) : [];
  const escritas = new Set(mencionesDelTexto(texto, elegidas));
  return { texto, elegidas: elegidas.filter((e) => escritas.has(e.id)), ...(registros.length ? { registros } : {}) };
}

/** Un mensaje que no salió vale si la ruta de enviar lo aceptaría: con otra forma, reintentarlo no serviría de nada. */
export function leeFallido(x: unknown): PendienteGuardado | null {
  const envio = leeEnvio(x);
  if (!envio || !esObjeto(x) || typeof x.creado_en !== "string" || x.creado_en.length > 40 || Number.isNaN(Date.parse(x.creado_en))) return null;
  const codigo = typeof x.codigo === "string" && Object.hasOwn(CODIGOS, x.codigo) ? (x.codigo as CodigoDeError) : null;
  return { ...envio, menciones: envio.menciones ?? [], creado_en: x.creado_en, codigo };
}

const NADA = (): LoGuardado => ({ borradores: new Map(), fallidos: [] });

/** Lo de esa persona. Lo que no cuadre se tira. */
export function lee(almacen: Almacen | null, yo: string): LoGuardado {
  try {
    const crudo = almacen?.getItem(claveDe(yo));
    if (!crudo || crudo.length > TAMANO_MAXIMO) return NADA();
    const x: unknown = JSON.parse(crudo);
    if (!esObjeto(x) || x.v !== 1) return NADA();
    const borradores = new Map<string, BorradorGuardado>(), fallidos = new Map<string, PendienteGuardado>();
    for (const [k, y] of esObjeto(x.borradores) ? Object.entries(x.borradores).slice(-TOPE_DE_BORRADORES) : []) {
      const b = CLAVE_DE_BORRADOR.test(k) ? leeBorrador(y) : null;
      if (b) borradores.set(k, b);
    }
    for (const y of Array.isArray(x.fallidos) ? x.fallidos.slice(-TOPE_DE_FALLIDOS) : []) {
      const p = leeFallido(y);
      if (p) fallidos.set(p.id, p);
    }
    return { borradores, fallidos: [...fallidos.values()] };
  } catch { return NADA(); }
}

/** Con más de lo que cabe se queda lo último, y antes un mensaje que no salió que un borrador. */
function arma(g: LoGuardado): string | null {
  let queda = TAMANO_MAXIMO - 100;   // lo que ocupa la envoltura
  const caben = <T>(lista: readonly T[], tope: number): T[] => lista.slice(-tope).reverse().filter((x) => {
    const mide = JSON.stringify(x).length + 2;
    if (mide > queda) return false;
    queda -= mide;
    return true;
  }).reverse();
  const fallidos = caben(g.fallidos.flatMap((p) => leeFallido(p) ?? []).sort((a, b) => Date.parse(a.creado_en) - Date.parse(b.creado_en)), TOPE_DE_FALLIDOS);
  const borradores = caben([...g.borradores].flatMap(([k, b]) => { const y = CLAVE_DE_BORRADOR.test(k) ? leeBorrador(b) : null; return y ? [[k, y] as const] : []; }), TOPE_DE_BORRADORES);
  return fallidos.length || borradores.length ? JSON.stringify({ v: 1, borradores: Object.fromEntries(borradores), fallidos }) : null;
}

/** false si no se pudo: se queda lo que hubiera. */
export function escribe(almacen: Almacen | null, yo: string, g: LoGuardado): boolean {
  try {
    if (!almacen) return false;
    const texto = arma(g);
    if (texto === null) almacen.removeItem(claveDe(yo)); else almacen.setItem(claveDe(yo), texto);
    return true;
  } catch { return false; }
}

function borra(almacen: Almacen | null, sobra: (clave: string) => boolean) {
  try {
    if (!almacen) return;
    const claves = Array.from({ length: almacen.length }, (_, i) => almacen.key(i)).filter((k) => k !== null && k.startsWith(PREFIJO) && sobra(k)) as string[];
    for (const k of claves) almacen.removeItem(k);
  } catch { /* sin almacén */ }
}
/** Entró esta persona al chat: lo que otra dejara en esta pestaña se va. */
export const borraLoDeOtros = (almacen: Almacen | null, yo: string): void => borra(almacen, (k) => k !== claveDe(yo));
/** Lo llama la pantalla de entrada: por ahí pasa toda salida. */
export const olvidaTodo = (almacen: Almacen | null): void => borra(almacen, () => true);

/**
 * Quien escribe mientras el chat está abierto. Cada vez parte de lo que hay en el almacén: un envío que se quedó de camino al salir
 * del chat puede terminar (`quita`) cuando ya hay otro chat montado.
 */
export function creaGuardado(almacen: Almacen | null, yo: string, espera = ESPERA_MS) {
  const cambiados = new Map<string, BorradorGuardado | null>();
  let fallidos: readonly Pendiente[] = [], sucio = false, vivo = true;
  let reloj: ReturnType<typeof setTimeout> | null = null;
  let hayFallidos = false;

  const vacia = () => {
    if (reloj !== null) { clearTimeout(reloj); reloj = null; }
    if (!sucio) return;
    const g = lee(almacen, yo);
    for (const [k, b] of cambiados) { g.borradores.delete(k); if (b) g.borradores.set(k, b); }   // el último que se tocó, al final
    if (hayFallidos) g.fallidos = [...fallidos];
    if (escribe(almacen, yo, g)) { cambiados.clear(); sucio = hayFallidos = false; }   // si no cupo, se intenta con el siguiente cambio
  };
  return {
    lee: () => lee(almacen, yo),
    /** Cambió un cuadro. Con algo escrito espera un poco (y no más, aunque se siga tecleando); vacío, porque se envió o se borró, se quita ya. */
    borrador(clave: string, b: BorradorGuardado) {
      if (!vivo) return;
      const suyo = b.texto.trim() || b.registros?.length ? b : null;
      cambiados.delete(clave); cambiados.set(clave, suyo);
      sucio = true;
      if (!suyo) vacia(); else reloj ??= setTimeout(vacia, espera);
    },
    /** Todos los mensajes que ahora mismo van saliendo o no salieron. Se guardan ya: tras darle a enviar no hay otra copia. */
    fallidos(ps: readonly Pendiente[]) {
      if (!vivo || (ps.length === fallidos.length && ps.every((p, i) => p === fallidos[i]))) return;
      fallidos = ps; hayFallidos = true; sucio = true;
      vacia();
    },
    /** Salió uno que se había quedado de camino. Solo quita: nunca vuelve a crear lo que ya se borró al salir la persona. */
    quita(id: string) {
      const g = lee(almacen, yo);
      if (g.fallidos.some((p) => p.id === id)) escribe(almacen, yo, { ...g, fallidos: g.fallidos.filter((p) => p.id !== id) });
    },
    vacia,
    sigue() { vivo = true; },
    /** El chat se fue: sale lo pendiente y ya no se escribe más (la persona puede estar cerrando su sesión). */
    para() { vacia(); if (reloj !== null) { clearTimeout(reloj); reloj = null; } vivo = false; },
  };
}
export type Guardado = ReturnType<typeof creaGuardado>;
