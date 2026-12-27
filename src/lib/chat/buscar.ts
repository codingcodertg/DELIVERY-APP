/**
 * Buscar en los mensajes: lo puro. Lo que aquí se normaliza es LO MISMO que hacen chat_para_buscar y chat_consulta en la base
 * (migración 443), para que la pantalla resalte lo que la base encontró y no pregunte lo que la base no va a contestar.
 */

export const LETRAS_PARA_BUSCAR = 2;
export const LARGO_MAXIMO_DE_CONSULTA = 200;
export const PALABRAS_POR_CONSULTA = 10;
export const LARGO_DEL_RECORTE = 160;

const TILDES = /[\u{300}-\u{36f}]/gu;
const sinTildes = (s: string): string => s.normalize("NFD").replace(TILDES, "").toLowerCase();

/** chat_para_buscar: sin acentos (la ñ es n), en minúsculas y con los signos cambiados por espacios. */
export const paraBuscar = (texto: string): string => sinTildes(texto).replace(/[\x01-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+/g, " ");

/**
 * chat_consulta: las palabras que se buscan, unidas por un espacio. "" si no hay ninguna de 2 letras o más: no se pregunta.
 * Dos textos con la misma clave son la misma búsqueda («Año » y «ano»), y mandar la clave da lo mismo que mandar el texto.
 */
export function claveDeBusqueda(texto: string): string {
  const palabras = paraBuscar([...texto].slice(0, LARGO_MAXIMO_DE_CONSULTA).join("")).split(" ").filter((p) => p.trim()).slice(0, PALABRAS_POR_CONSULTA);
  return palabras.some((p) => [...p].length >= LETRAS_PARA_BUSCAR) ? palabras.join(" ") : "";
}

export interface TrozoDeRecorte { texto: string; marca: boolean }

/** El texto normalizado y, por cada letra suya, en qué lugar del original empieza (al normalizar cambia el largo). */
function conMapa(texto: string): { norma: string; mapa: number[] } {
  let norma = "", i = 0;
  const mapa: number[] = [];
  for (const letra of texto) {
    const n = sinTildes(letra);
    for (let k = 0; k < n.length; k++) mapa.push(i);
    norma += n;
    i += letra.length;
  }
  mapa.push(texto.length);
  return { norma, mapa };
}

const BORDE = 20;
const partida = (s: string, i: number): boolean => { const c = s.charCodeAt(i); return c >= 0xdc00 && c <= 0xdfff; };

/**
 * Un trozo del mensaje alrededor de la primera palabra encontrada, partido en lo que se resalta y lo que no. Las palabras se
 * encuentran por su principio, como en la base. Siempre es texto: la pantalla pinta cada trozo como nodo, nunca como HTML.
 */
export function recorteConMarcas(cuerpo: string, consulta: string, largo = LARGO_DEL_RECORTE): TrozoDeRecorte[] {
  const texto = cuerpo.replace(/\s+/g, " ").trim();
  if (!texto) return [];
  const buscadas = claveDeBusqueda(consulta).match(/[\p{L}\p{N}]+/gu) ?? [];
  const { norma, mapa } = conMapa(texto);
  const halladas: [number, number][] = [];
  if (buscadas.length) for (const m of norma.matchAll(/[\p{L}\p{N}]+/gu)) {
    if (buscadas.some((q) => m[0].startsWith(q))) halladas.push([mapa[m.index], mapa[m.index + m[0].length]]);
  }

  let desde = 0, hasta = texto.length;
  if (texto.length > largo) {
    const primera = halladas[0]?.[0] ?? 0;
    desde = Math.max(0, Math.min(primera - Math.floor(largo / 4), texto.length - largo));
    // Los bordes, en un espacio si hay uno cerca.
    if (desde > 0) { const e = texto.indexOf(" ", desde); if (e >= 0 && e - desde < BORDE && e < primera) desde = e + 1; }
    hasta = Math.min(texto.length, desde + largo);
    if (hasta < texto.length) { const e = texto.lastIndexOf(" ", hasta); if (e > desde && hasta - e < BORDE) hasta = e; }
    if (partida(texto, desde)) desde--;
    if (partida(texto, hasta)) hasta--;
  }

  const trozos: TrozoDeRecorte[] = [];
  const pon = (a: number, b: number, marca: boolean) => { if (b > a) trozos.push({ texto: texto.slice(a, b), marca }); };
  if (desde > 0) trozos.push({ texto: "…", marca: false });
  let aqui = desde;
  for (const [a, b] of halladas) {
    if (b <= desde || a >= hasta) continue;
    const ini = Math.max(a, desde), fin = Math.min(b, hasta);
    pon(aqui, ini, false); pon(ini, fin, true);
    aqui = fin;
  }
  pon(aqui, hasta, false);
  if (hasta < texto.length) trozos.push({ texto: "…", marca: false });
  return trozos;
}
