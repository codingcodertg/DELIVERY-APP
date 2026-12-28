import { textoSeguro } from "@/lib/busqueda-global-de-ordenes";
import { shiftDateISO } from "@/lib/utils";
import { claveDeRuta, TOPE_DE_REGISTROS, type Registro } from "./registros";
import type { ChoferBreve, FuenteDeRegistros, OrdenBreve } from "./registros-fuente";
import type { MiDia } from "./registros-reglas";

/**
 * iFloor Chat · preguntarle a iFloor desde el cuadro de escribir: /orden, /ruta, /hoy y @iFloor. Sin React.
 *
 * La pregunta NO se envía y la respuesta NO se guarda: se lee la fuente de registros con la sesión de quien pregunta y se pinta
 * en su pantalla. Son órdenes fijas, no una inteligencia artificial: lo que no se entiende contesta la ayuda y no se pierde.
 */
/** «hoy», «manana», «ayer» o AAAA-MM-DD. */
export type Dia = string;
export type Pregunta =
  | { es: "orden"; busca: string }
  | { es: "ruta"; /** null: la mía. */ chofer: string | null; dia: Dia }
  | { es: "hoy" }
  | { es: "ayuda" };

const COMANDOS: Readonly<Record<string, Pregunta["es"]>> = { orden: "orden", order: "orden", ruta: "ruta", route: "ruta", hoy: "hoy", today: "hoy", ayuda: "ayuda", help: "ayuda" };
const DIAS: Readonly<Record<string, Dia>> = { hoy: "hoy", today: "hoy", manana: "manana", tomorrow: "manana", ayer: "ayer", yesterday: "ayer" };
const MINIMO = 3;

const sinTildes = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
const comando = (s: string): Pregunta["es"] | undefined => { const k = sinTildes(s); return Object.hasOwn(COMANDOS, k) ? COMANDOS[k] : undefined; };

function leeRuta(resto: string): Pregunta {
  const palabras = resto.split(" ").filter(Boolean), ultima = sinTildes(palabras.at(-1) ?? "");
  const dia = Object.hasOwn(DIAS, ultima) ? DIAS[ultima] : /^\d{4}-\d{2}-\d{2}$/.test(ultima) ? ultima : null;
  if (dia) { palabras.pop(); if (/^(de|for)$/i.test(palabras.at(-1) ?? "")) palabras.pop(); }
  return { es: "ruta", chofer: palabras.join(" ") || null, dia: dia ?? "hoy" };
}
function conResto(es: Pregunta["es"], resto: string): Pregunta {
  if (es === "orden") return textoSeguro(resto.replace(/#/g, " ")).length >= MINIMO ? { es, busca: resto } : { es: "ayuda" };
  if (es === "ruta") return leeRuta(resto);
  return es === "hoy" && !resto ? { es } : { es: "ayuda" };
}

/** Qué se le pregunta a iFloor, o null si es un mensaje como cualquier otro. */
export function leePregunta(texto: string): Pregunta | null {
  const limpio = texto.trim();
  const barra = /^\/(\p{L}+)(?=\s|$)/u.exec(limpio), nombrado = /^@ifloor(?![\p{L}\d_])[:,]?/iu.exec(limpio);
  const deBarra = barra ? comando(barra[1]) : undefined;
  if (!deBarra && !nombrado) return null;
  // Con más de un renglón es un mensaje que alguien escribió: no se borra ni se manda sin preguntar.
  if (/[\r\n]/.test(limpio)) return { es: "ayuda" };
  const resto = limpio.slice((deBarra ? barra! : nombrado!)[0].length).replace(/\s+/g, " ").trim();
  if (deBarra) return conResto(deBarra, resto);
  const pedido = resto.replace(/[?!.]+$/, "").trim(), [primera, ...mas] = pedido.split(" "), que = comando(primera);
  if (que) return conResto(que, mas.join(" "));
  return !mas.length && /\d/.test(primera) ? conResto("orden", primera) : { es: "ayuda" };
}

const A_LA_VISTA = [{ en: "/order", es: "/orden" }, { en: "/route", es: "/ruta" }, { en: "/today", es: "/hoy" }] as const;
/** Lo que se ofrece mientras se escribe la primera palabra. */
export function sugerencias(texto: string, lang: "en" | "es"): string[] {
  const k = texto.toLowerCase();
  if (k.length > 1 && "@ifloor".startsWith(k)) return ["@iFloor"];
  if (!/^\/\p{L}*$/u.test(texto)) return [];
  return A_LA_VISTA.filter((c) => c.es.startsWith(k) || c.en.startsWith(k)).map((c) => c[lang]);
}

export const diaDe = (dia: Dia, hoy: string): string => (dia === "hoy" ? hoy : dia === "manana" ? shiftDateISO(hoy, 1) : dia === "ayer" ? shiftDateISO(hoy, -1) : dia);

/** Los choferes que se llaman así: el del nombre entero, o todos los que tienen cada palabra al principio de alguna de las suyas. */
export function choferesQue(texto: string, lista: readonly ChoferBreve[]): ChoferBreve[] {
  const partes = (s: string) => sinTildes(s).split(/\s+/).filter(Boolean), pedido = partes(texto);
  if (!pedido.length) return [];
  const exactos = lista.filter((c) => partes(c.nombre).join(" ") === pedido.join(" "));
  return exactos.length ? exactos : lista.filter((c) => { const suyas = partes(c.nombre); return pedido.every((p) => suyas.some((s) => s.startsWith(p))); });
}
/** La que se llama exactamente así, delante; lo demás, como vino (la más nueva primero). */
export function exactasPrimero(ordenes: readonly OrdenBreve[], busca: string): OrdenBreve[] {
  const pela = (s: string | null) => (s ?? "").toLowerCase().replace(/^po\s+/, "").replace(/[#\s]/g, "");
  const q = pela(busca), es = (o: OrdenBreve) => pela(o.numero) === q || pela(o.codigo) === q;
  return [...ordenes.filter(es), ...ordenes.filter((o) => !es(o))];
}

export type Respuesta =
  | { es: "registros"; registros: Registro[]; /** Hay más de las que se enseñan. */ mas: boolean }
  /** No existe o no se puede ver: la misma respuesta, a propósito. */
  | { es: "nada"; de: "orden" | "ruta" | "hoy" }
  | { es: "hoy"; dia: string; cuenta: MiDia }
  | { es: "ayuda" };

/** Contesta. Solo lee; sin red lanza ErrorDeChat("sin-conexion"). */
export async function responde(p: Pregunta, fuente: FuenteDeRegistros, hoy: string): Promise<Respuesta> {
  if (p.es === "ayuda") return p;
  if (p.es === "hoy") { const cuenta = await fuente.miDia(hoy); return cuenta ? { es: "hoy", dia: hoy, cuenta } : { es: "nada", de: "hoy" }; }
  if (p.es === "orden") {
    const todas = exactasPrimero(await fuente.buscaOrdenes(p.busca), p.busca);
    return todas.length ? { es: "registros", registros: todas.slice(0, TOPE_DE_REGISTROS).map((o) => ({ t: "orden", id: o.id })), mas: todas.length > TOPE_DE_REGISTROS } : { es: "nada", de: "orden" };
  }
  const lista = await fuente.choferes(), dia = diaDe(p.dia, hoy);
  // Sin nombre es la mía, y solo la tiene quien no ve a nadie más.
  if (!p.chofer && lista.length !== 1) return { es: "ayuda" };
  const quienes = p.chofer ? choferesQue(p.chofer, lista) : lista;
  const refs = quienes.slice(0, TOPE_DE_REGISTROS).map((c) => ({ chofer: c.id, dia })), vistas = await fuente.rutas(refs);
  const registros = refs.filter((r) => vistas.get(claveDeRuta(r.chofer, r.dia))?.ve).map((r): Registro => ({ t: "ruta", ...r }));
  return registros.length ? { es: "registros", registros, mas: quienes.length > TOPE_DE_REGISTROS } : { es: "nada", de: "ruta" };
}
