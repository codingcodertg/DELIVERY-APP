/**
 * iFloor Chat · órdenes y rutas compartidas en un mensaje: la parte PURA. Sin red, sin React y sin importar nada: la usan el
 * navegador, la ruta del servidor (por reglas.ts) y el demo.
 *
 * En `chat_mensajes.meta` se guarda SOLO qué es y su id (en la ruta, el chofer y el día). Ni factura, ni cliente, ni dirección:
 * eso lo lee después quien mira, con su propia sesión (registros-fuente.ts), y si no puede verlo no le llega.
 */
export type Registro = { t: "orden"; id: string } | { t: "ruta"; /** Id de perfil. */ chofer: string; /** AAAA-MM-DD. */ dia: string };
export const TOPE_DE_REGISTROS = 5;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const DIA = /^(\d{4})-(\d{2})-(\d{2})$/;
/** En minúsculas, como los devuelve la base: es la llave con la que se busca lo leído. */
const leeId = (x: unknown): string | null => (typeof x === "string" && UUID.test(x) ? x.toLowerCase() : null);
function leeDia(x: unknown): string | null {
  const m = typeof x === "string" ? DIA.exec(x) : null;
  if (!m) return null;
  // Un 30 de febrero lo corre a marzo: si no vuelve igual, no es un día.
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === m[0] ? m[0] : null;
}

/** Uno, armado solo con las claves que se conocen, o null. */
function leeRegistro(x: unknown): Registro | null {
  if (typeof x !== "object" || x === null) return null;
  const r = x as Record<string, unknown>;
  if (r.t === "orden") { const id = leeId(r.id); return id ? { t: "orden", id } : null; }
  if (r.t !== "ruta") return null;
  const chofer = leeId(r.chofer), dia = leeDia(r.dia);
  return chofer && dia ? { t: "ruta", chofer, dia } : null;
}

/** La llave de una ruta en los mapas de la fuente. */
export const claveDeRuta = (chofer: string, dia: string): string => chofer.toLowerCase() + "|" + dia;
/** La llave de un registro cualquiera (para no repetir, y para las listas de la pantalla). */
export const claveDeRegistro = (r: Registro): string => (r.t === "orden" ? "orden|" + r.id.toLowerCase() : "ruta|" + claveDeRuta(r.chofer, r.dia));

/** Al LEER: se queda con lo que entiende. Lo mal formado, lo repetido y lo que pase del tope se tira. Nunca lanza. */
export function leeRegistros(meta: unknown): Registro[] {
  const lista = typeof meta === "object" && meta !== null ? (meta as Record<string, unknown>).registros : null;
  if (!Array.isArray(lista)) return [];
  const vistos = new Map<string, Registro>();
  for (const x of lista) {
    const r = leeRegistro(x);
    if (r && !vistos.has(claveDeRegistro(r))) vistos.set(claveDeRegistro(r), r);
    if (vistos.size === TOPE_DE_REGISTROS) break;
  }
  return [...vistos.values()];
}

/** Al ENVIAR: todo o nada. Sin registros, []; con algo mal formado, repetido o de más, null (y se rechaza el envío). */
export function validaRegistros(x: unknown): Registro[] | null {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.length > TOPE_DE_REGISTROS) return null;
  const lista: Registro[] = [];
  for (const y of x) {
    const r = leeRegistro(y);
    if (!r || lista.some((z) => claveDeRegistro(z) === claveDeRegistro(r))) return null;
    lista.push(r);
  }
  return lista;
}

/** Lo que va en `meta`. Se arma clave por clave: lo que un registro traiga de más no se guarda. */
export function metaDeRegistros(registros: readonly Registro[]): Record<string, unknown> {
  return registros.length ? { registros: registros.map((r) => (r.t === "orden" ? { t: r.t, id: r.id } : { t: r.t, chofer: r.chofer, dia: r.dia })) } : {};
}

// ---- El mensaje que solo lleva registros ----
// La base no acepta un mensaje sin texto, así que el navegador pone una de estas frases (sabe el idioma de quien envía). Es lo
// que se lee donde solo llega el cuerpo: el aviso del teléfono, la búsqueda, la vista de administrador. No dice nada del registro.
const FRASES = {
  orden: { en: "Shared an order", es: "Compartió una orden" },
  ruta: { en: "Shared a route", es: "Compartió una ruta" },
  varios: { en: "Shared records from the hub", es: "Compartió registros del hub" },
} as const;
const TODAS: ReadonlySet<string> = new Set(Object.values(FRASES).flatMap((f) => [f.en, f.es]));

export const fraseDe = (registros: readonly Registro[], lang: "en" | "es"): string => FRASES[registros.length === 1 ? registros[0].t : "varios"][lang];

/** Las dos cosas a la vez: quien escriba esa frase a mano, sin registros, manda un mensaje normal. */
export const esSoloRegistros = (m: { cuerpo: string; meta: unknown }): boolean => TODAS.has(m.cuerpo) && leeRegistros(m.meta).length > 0;
/** El texto que se pinta, se copia y se edita: sin la frase. */
export const textoVisible = (m: { cuerpo: string; meta: unknown }): string => (esSoloRegistros(m) ? "" : m.cuerpo);
