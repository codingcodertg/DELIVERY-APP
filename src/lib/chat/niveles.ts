import type { AvisosDeConversacion, FilaDeResumen, MisAvisos, NivelDeAvisos } from "./contrato";
import type { Traduce } from "./vista";

/**
 * iFloor Chat · qué avisa cada conversación, puro. Lo mismo que decide chat_a_quien_avisar (450), dicho a la persona: manda lo
 * que eligió en ESA conversación y, si no eligió, su valor general. niveles.test.ts lo compara con la base.
 */

/** Sin haber elegido nada (y con una base sin la 450): en los canales, menciones; y los hilos que sigo. */
export const AVISOS_DE_FABRICA: MisAvisos = { canales: "menciones", hilos: true, hilos_en: {} };
export const NIVELES: readonly NivelDeAvisos[] = ["todo", "menciones", "nada"];

type Fila = Pick<FilaDeResumen, "conversacion_id" | "tipo" | "avisos" | "silenciado">;
export type ComoAvisa = NivelDeAvisos | "silenciada";

/** El valor general que le toca: en un canal, el que elegí para todos; en un directo o grupo, todos los mensajes. */
export const generalDe = (f: Pick<Fila, "tipo">, mios: MisAvisos): NivelDeAvisos => (f.tipo === "canal" ? mios.canales : "todo");
export const nivelDe = (f: Fila, mios: MisAvisos): NivelDeAvisos => (f.avisos === "predeterminado" ? generalDe(f, mios) : f.avisos);
export const hilosDe = (f: Fila, mios: MisAvisos): boolean => mios.hilos_en[f.conversacion_id] ?? mios.hilos;
export const comoAvisa = (f: Fila, mios: MisAvisos): ComoAvisa => (f.silenciado ? "silenciada" : nivelDe(f, mios));

/** Elegir lo mismo que el valor general es no tener uno propio: si el general cambia después, esta lo sigue. */
export const nivelParaGuardar = (f: Fila, n: NivelDeAvisos, mios: MisAvisos): AvisosDeConversacion => (n === generalDe(f, mios) ? "predeterminado" : n);
/** ¿Se sabe cómo avisa? No, si depende de un valor general que no ha llegado: entonces ni se dice uno ni se guarda «predeterminado». */
export const seSabe = (f: Fila, mios: MisAvisos | null | undefined): boolean => mios !== undefined || f.silenciado || f.tipo !== "canal" || f.avisos !== "predeterminado";
export const hilosParaGuardar = (si: boolean, mios: MisAvisos): boolean | null => (si === mios.hilos ? null : si);

/** ¿Avisa distinto del valor general? Son las que salen en «Mis notificaciones». */
export const esDistinta = (f: Fila, mios: MisAvisos): boolean => f.silenciado || nivelDe(f, mios) !== generalDe(f, mios) || hilosDe(f, mios) !== mios.hilos;
export const distintas = (filas: readonly FilaDeResumen[], mios: MisAvisos): FilaDeResumen[] => filas.filter((f) => !f.archivado && esDistinta(f, mios));

/** Un directo de dos personas solo se calla entero; los niveles son de los canales y los grupos. */
export const nivelesPara = (f: Fila, mios: MisAvisos): readonly NivelDeAvisos[] => (f.tipo === "directo" && nivelDe(f, mios) === "todo" ? [] : NIVELES);

export function nombreDelNivel(n: ComoAvisa, t: Traduce): string {
  switch (n) {
    case "todo": return t("Every message", "Todos los mensajes");
    case "menciones": return t("Only mentions", "Solo menciones");
    case "nada": return t("Nothing", "Nada");
    case "silenciada": return t("Muted", "Silenciada");
  }
}
/** Una palabra, para el botón de la campana. */
export function nombreCorto(n: ComoAvisa, t: Traduce): string {
  switch (n) {
    case "todo": return t("All", "Todos");
    case "menciones": return t("Mentions", "Menciones");
    default: return nombreDelNivel(n, t);
  }
}
export function explicaElNivel(n: NivelDeAvisos, t: Traduce): string {
  switch (n) {
    case "todo": return t("You get a notification for each message.", "Te avisa con cada mensaje.");
    case "menciones": return t("You get a notification only when someone mentions you.", "Te avisa solo cuando te mencionan.");
    case "nada": return t("No notifications, not even when someone mentions you. New messages still show in your list.", "No te avisa nunca, tampoco si te mencionan. Los mensajes nuevos se siguen viendo en tu lista.");
  }
}
