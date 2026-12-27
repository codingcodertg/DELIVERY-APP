import { LARGO_MAXIMO_DE_REACCION, REACCIONES_DISTINTAS_POR_MENSAJE, type Reaccion } from "./contrato";
import type { Traduce } from "./vista";

/** iFloor Chat · las reacciones, puras: cómo se agrupan, quién reaccionó, qué pasa al tocar una, y la lista propia de emoji. */

export interface GrupoDeReaccion { emoji: string; personas: string[]; mia: boolean }

/** Una pastilla por emoji, en el orden en que se puso cada uno por primera vez (así no saltan de sitio). */
export function agrupaReacciones(rs: readonly Reaccion[], yo: string): GrupoDeReaccion[] {
  const grupos = new Map<string, GrupoDeReaccion>();
  for (const r of [...rs].sort((a, b) => Date.parse(a.creado_en) - Date.parse(b.creado_en))) {
    const g = grupos.get(r.emoji) ?? { emoji: r.emoji, personas: [], mia: false };
    if (!g.personas.includes(r.user_id)) g.personas.push(r.user_id);
    if (r.user_id === yo) g.mia = true;
    grupos.set(r.emoji, g);
  }
  return [...grupos.values()];
}

const esMia = (r: Reaccion, x: Pick<Reaccion, "mensaje_id" | "user_id" | "emoji">) => r.mensaje_id === x.mensaje_id && r.user_id === x.user_id && r.emoji === x.emoji;
/** Un toque pone, otro quita. */
export const alternaReaccion = (rs: readonly Reaccion[], x: Reaccion): Reaccion[] =>
  (rs.some((r) => esMia(r, x)) ? rs.filter((r) => !esMia(r, x)) : [...rs, x]);

/** Quitar la mía o sumarse a una que ya está siempre se puede; una distinta más, hasta el tope por mensaje. */
export function cabeLaReaccion(rs: readonly Reaccion[], emoji: string): boolean {
  const distintos = new Set(rs.map((r) => r.emoji));
  return distintos.has(emoji) || distintos.size < REACCIONES_DISTINTAS_POR_MENSAJE;
}

const PERSONAS_EN_EL_TITULO = 12;
/** «Tú, Ana Prueba y 3 más». Yo voy primero. */
export function quienReacciono(g: GrupoDeReaccion, yo: string, nombreDe: (id: string) => string, t: Traduce): string {
  const nombres = [...(g.personas.includes(yo) ? [t("You", "Tú")] : []), ...g.personas.filter((x) => x !== yo).map(nombreDe)];
  const y = t(" and ", " y ");
  if (nombres.length > PERSONAS_EN_EL_TITULO) {
    const sobran = nombres.length - PERSONAS_EN_EL_TITULO;
    return nombres.slice(0, PERSONAS_EN_EL_TITULO).join(", ") + y + t(`${sobran} more`, `${sobran} más`);
  }
  return nombres.length < 2 ? nombres.join("") : nombres.slice(0, -1).join(", ") + y + nombres[nombres.length - 1];
}

const DIBUJO = "\\p{Extended_Pictographic}\\u{FE0F}?\\p{Emoji_Modifier}?[\\u{E0020}-\\u{E007F}]*";
const EMOJI = new RegExp(`^(?:${DIBUJO}(?:\\u{200D}${DIBUJO})*|\\p{Regional_Indicator}{2}|[0-9#*]\\u{FE0F}?\\u{20E3})$`, "u");
/** UN emoji y nada más: la misma regla que el servidor (reglas.ts); reacciones.test.ts comprueba que dicen lo mismo. */
export const esEmoji = (s: string): boolean => [...s].length <= LARGO_MAXIMO_DE_REACCION && EMOJI.test(s);

// ---- La lista del selector: pocos y comunes, cada uno con su nombre para quien no lo ve ------------------------------
type Emoji = readonly [emoji: string, en: string, es: string];
export interface GrupoDeEmoji { clave: string; en: string; es: string; emoji: readonly Emoji[] }
export const GRUPOS_DE_EMOJI: readonly GrupoDeEmoji[] = [
  { clave: "gestos", en: "Gestures", es: "Gestos", emoji: [
    ["👍", "thumbs up", "pulgar arriba"], ["👎", "thumbs down", "pulgar abajo"], ["👏", "clapping", "aplauso"], ["🙌", "raised hands", "manos arriba"], ["🙏", "thank you", "gracias"], ["🤝", "handshake", "trato hecho"],
    ["💪", "strong", "fuerza"], ["👌", "OK", "de acuerdo"], ["✌️", "peace", "victoria"], ["🤞", "fingers crossed", "dedos cruzados"], ["👋", "waving", "saludo"], ["🫡", "salute", "a la orden"]] },
  { clave: "caras", en: "Faces", es: "Caras", emoji: [
    ["😀", "smile", "sonrisa"], ["😂", "laughing", "risa"], ["😊", "happy", "contento"], ["😍", "love it", "me encanta"], ["😎", "cool", "genial"], ["😉", "wink", "guiño"],
    ["🤔", "thinking", "pensando"], ["😮", "surprised", "sorpresa"], ["😅", "phew", "uf"], ["😢", "sad", "triste"], ["😡", "angry", "enojo"], ["😴", "sleepy", "sueño"]] },
  { clave: "trabajo", en: "Work", es: "Trabajo", emoji: [
    ["✅", "done", "hecho"], ["👀", "looking at it", "lo estoy viendo"], ["❌", "no", "no"], ["⚠️", "careful", "cuidado"], ["❓", "question", "pregunta"], ["❗", "important", "importante"],
    ["⏳", "in progress", "en proceso"], ["⏰", "on the clock", "a tiempo"], ["📌", "keep in mind", "a tener en cuenta"], ["📞", "call", "llamada"], ["📷", "photo", "foto"], ["📄", "document", "documento"],
    ["📦", "box", "caja"], ["🚚", "truck", "camión"], ["🔧", "tool", "herramienta"], ["💵", "money", "dinero"], ["💡", "idea", "idea"], ["📍", "place", "lugar"]] },
  { clave: "celebrar", en: "Celebrate", es: "Celebrar", emoji: [
    ["❤️", "heart", "corazón"], ["💯", "one hundred", "cien"], ["🎉", "party", "fiesta"], ["🔥", "fire", "fuego"], ["⭐", "star", "estrella"], ["🏆", "trophy", "trofeo"],
    ["🚀", "rocket", "cohete"], ["🎂", "cake", "pastel"], ["☕", "coffee", "café"], ["🌮", "taco", "taco"], ["☀️", "sun", "sol"], ["🌧️", "rain", "lluvia"]] },
];
const NOMBRES = new Map(GRUPOS_DE_EMOJI.flatMap((g) => g.emoji).map(([e, en, es]) => [e, { en, es }]));
/** Cómo se dice en voz alta; de uno que no está en la lista, el propio emoji. */
export const nombreDeEmoji = (emoji: string, t: Traduce): string => { const n = NOMBRES.get(emoji); return n ? t(n.en, n.es) : emoji; };
