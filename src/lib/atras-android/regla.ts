// ============================================================
// El botón «Atrás» de Android dentro de la app (APK 20): las reglas, sin DOM.
//
// La cáscara (BotonAtras.java) pregunta a la página en cada pulsación. La página cierra lo de arriba, o contesta que está
// libre y entonces la cáscara retrocede en el historial. Aquí se decide qué está arriba y qué botón lo cierra; lo que
// toca la pantalla vive en `pagina.ts`.
// ============================================================

/** Primera APK que pregunta. Con una anterior, o en un navegador, no se instala nada. */
export const PRIMERA_CON_ATRAS = 20;

/**
 * Lo que contesta la página. BotonAtras.java compara estos textos, así que no se cambian solos.
 * - `hecho`: se cerró algo, o se preguntó. La cáscara no hace nada más.
 * - `bloqueado`: hay una pantalla que tampoco se cierra a mano (actualización obligatoria). Tampoco hace nada.
 * - `libre:en` / `libre:es`: no hay nada abierto; la cáscara retrocede. El idioma es para su aviso de salida.
 * - `tarde`: la pregunta llegó cuando la cáscara ya no esperaba; no se toca nada.
 */
export type Respuesta = "hecho" | "bloqueado" | "libre:en" | "libre:es" | "tarde";

/** La cáscara espera 1500 ms (ESPERA_MS); pasado esto la página ya no actúa, para no hacerlo dos veces. */
export const PLAZO_MS = 1_400;
export const llegaTarde = (enviado: number, ahora: number): boolean => ahora - enviado > PLAZO_MS;

/** Un paso de la pila de capas de un elemento, de fuera hacia dentro: su z-index y su orden en el documento. */
export interface Nivel { z: number; orden: number }

/** ¿`a` se pinta encima de `b`? Se comparan los contextos de apilado; el que está dentro del otro gana. */
export function seVeEncima(a: readonly Nivel[], b: readonly Nivel[]): boolean {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i].orden === b[i].orden) continue;   // el mismo contexto
    return a[i].z !== b[i].z ? a[i].z > b[i].z : a[i].orden > b[i].orden;
  }
  return a.length > b.length;
}

export interface BotonVisto { texto: string; rotulo: string | null; peligro: boolean; tieneCampoAntes: boolean }
export type ClaseDeBoton = "aspa" | "cerrar" | "cancelar" | null;

const CERRAR = new Set(["close", "cerrar", "close · cerrar", "cerrar · close"]);
/** Textos EXACTOS: «Close day» o «Cancel order» hacen otra cosa y no pueden entrar. */
const CANCELAR = new Set([
  "cancel", "cancelar", "back", "atrás", "volver", "not now", "ahora no", "no",
  "keep it", "dejarla", "keep editing", "seguir editando", "seguir llenando",
  "keep order", "dejar la orden", "keep it canceled", "dejarla anulada",
  "back to edit", "volver a editar",
]);
/** Sin el símbolo de delante o de detrás: «✕ Close» es «close». */
const limpio = (s: string) => s.toLowerCase().replace(/\s+/g, " ").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Qué es este botón para quien quiere salir. Un botón de peligro nunca vale. */
export function claseDeBoton(b: BotonVisto): ClaseDeBoton {
  if (b.peligro) return null;
  const rotulo = b.rotulo ? limpio(b.rotulo) : "";
  const texto = limpio(b.texto);
  if (CERRAR.has(rotulo)) return "aspa";
  if (/^\s*[✕✖×]\s*$/.test(b.texto)) return rotulo || b.tieneCampoAntes ? null : "aspa";   // «✕ Quitar» no cierra la ventana
  if (CERRAR.has(texto)) return "cerrar";
  return CANCELAR.has(texto) ? "cancelar" : null;
}

/** El botón que cierra: la ✕ de la cabecera; si no hay, el último «Cerrar» o «Cancelar» (el del pie, no el de un apartado). */
export function cualCierra(botones: readonly BotonVisto[]): number {
  const clases = botones.map(claseDeBoton);
  const aspa = clases.indexOf("aspa");
  if (aspa >= 0) return aspa;
  const cerrar = clases.lastIndexOf("cerrar");
  return cerrar >= 0 ? cerrar : clases.lastIndexOf("cancelar");
}

/** Lo escrito en un buscador o en un filtro no es trabajo que se pueda perder. */
export function esBuscador(c: { tipo: string; pista: string }): boolean {
  return c.tipo === "search" || /search|buscar|busca |filter|filtr/i.test(c.pista);
}

/** ¿Es el mismo sitio con otra dirección (`?c=`, `?h=`)? Entonces la pantalla sigue montada y guarda sus borradores. */
export function mismaPantalla(aqui: string, destino: string | null): boolean {
  if (!destino) return false;
  try { const a = new URL(aqui), b = new URL(destino, aqui); return a.origin === b.origin && a.pathname === b.pathname; } catch { return false; }
}
