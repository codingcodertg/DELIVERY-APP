import { conFormato } from "./meta";
import { troceaCuerpo } from "./vista";

/**
 * iFloor Chat · el formato del texto de un mensaje. La parte PURA: leer las marcas, quitarlas y ponerlas.
 *
 * El formato va en el mismo texto: *negrita*, _cursiva_, ~tachado~, `código`, renglones que empiezan por «- », «1. » o «> », y
 * [texto](https://…). Solo se lee en los mensajes que nacieron con él (conFormato, meta.ts). De aquí salen DATOS, nunca HTML.
 *
 * Una sola lectura (`analiza`) para todo: pintar, quitar las marcas y saber qué botón está puesto. Es lineal: ninguna búsqueda
 * se repite sobre lo ya mirado, y no se anidan más de tres marcas.
 */
type Mencionada = { id: string; nombre: string };
export type MarcaDeTexto = "negrita" | "cursiva" | "tachado";
export type MarcaDeRenglon = "lista" | "numerada" | "cita";
export type Marca = MarcaDeTexto | "codigo" | "enlace" | MarcaDeRenglon;
export type EnLinea =
  | { clase: "texto"; texto: string }
  /** «dominio»: es un [texto](dirección). A dónde va de verdad, tal como lo da URL: se enseña siempre junto al texto. */
  | { clase: "enlace"; texto: string; href: string; dominio?: string }
  | { clase: "mencion"; texto: string; id: string; yo: boolean }
  | { clase: "codigo"; texto: string }
  | { clase: MarcaDeTexto; trozos: EnLinea[] };
export type Bloque =
  | { clase: "parrafo" | "cita"; trozos: EnLinea[] }
  | { clase: "lista"; puntos: EnLinea[][] }
  /** Cada punto con el número que se escribió: «3. piso» no se vuelve «1.». */
  | { clase: "numerada"; puntos: { n: number; trozos: EnLinea[] }[] };

const SIGNO = { negrita: "*", cursiva: "_", tachado: "~", codigo: "`" } as const;
const MARCA_DE: Record<string, MarcaDeTexto | undefined> = { "*": "negrita", _: "cursiva", "~": "tachado" };
/** Lo que no deja borde: entre letras o cifras un signo no es una marca (2*3*4, nombre_de_fichero). */
const PALABRA = /[\p{L}\p{N}\p{M}]/u;
const BLANCO = /\s/;

// ---- Direcciones ----------------------------------------------------------------------------------------------------
const ENLACE = /\[([^[\]\n]{1,300})\]\((https?:\/\/(?:[^\s()<>"]|\([^\s()<>"]*\))+)\)/iy;
const PARECE_DIRECCION = /https?:\/\/\S+|(?<![\p{L}\p{N}])(?:(?:[\p{L}\p{N}\p{M}-]+\.)+\p{L}{2,}|\d{1,3}(?:\.\d{1,3}){3})(?![\p{L}\p{N}])\S*/giu;
/** «plano.pdf» es un fichero, no un sitio: ninguna de estas terminaciones es de una dirección. Solo con signos de nombre: «banco.example?x.pdf» no lo es. */
const FICHERO = /^[\p{L}\p{N}\p{M}_.()-]+\.(?:pdf|xlsx?|docx?|pptx?|csv|txt|png|jpe?g|heic|webp|dwg)$/iu;
/** Lo que no se ve: metido en una dirección, la esconde a la comprobación y no a quien lee. */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
/** Signos que dan la vuelta al texto: lo que se ve no es lo que hay. */
const DE_VUELTA = /[\u{202A}-\u{202E}\u{2066}-\u{2069}]/u;

function lee(texto: string): URL | null {
  try {
    const u = new URL(texto);
    return (u.protocol === "http:" || u.protocol === "https:") && u.hostname ? u : null;
  } catch { return null; }
}
const lugar = (u: URL) => u.host + u.pathname.replace(/\/$/, "") + u.search + u.hash;
/** El texto visible parece una dirección y no es la del destino. Es la segunda barrera: la primera es enseñar siempre el dominio. */
function suplanta(rotulo: string, destino: URL): boolean {
  if (DE_VUELTA.test(rotulo)) return true;
  const limpio = rotulo.normalize("NFKC").replace(INVISIBLE, "").replace(/。/g, ".");
  return (limpio.match(PARECE_DIRECCION) ?? []).some((x) => {
    const suya = x.replace(/[.,;:!?)»”'"]+$/, "");
    if (FICHERO.test(suya)) return false;
    const u = lee(/^https?:/i.test(suya) ? suya : "https://" + suya);
    return !u || lugar(u) !== lugar(destino);
  });
}

// ---- Leer -----------------------------------------------------------------------------------------------------------
/** Un trozo que las marcas pueden envolver, pero no partir: código, enlace o mención. */
interface Atomo { desde: number; hasta: number; trozo: EnLinea }
/** Lo que ocupa una marca en el texto, con sus signos. */
interface Rango { marca: MarcaDeTexto; desde: number; hasta: number }
interface Renglon { desde: number; contenido: number; hasta: number; tipo: "parrafo" | MarcaDeRenglon; trozos: EnLinea[] }

/** Tapa unos tramos sin cambiar el largo. «<» corta una dirección y no es de ningún nombre. */
function tapa(s: string, tramos: readonly Atomo[]): string {
  let out = "", desde = 0;
  for (const a of tramos) { out += s.slice(desde, a.desde) + "<".repeat(a.hasta - a.desde); desde = a.hasta; }
  return out + s.slice(desde);
}
const enOrden = (x: Atomo[]): Atomo[] => x.sort((a, b) => a.desde - b.desde);

/** Lo que encuentra troceaCuerpo en un texto, con su sitio. */
function conSitio(s: string, menciones: readonly Mencionada[], yo: string, clase: "enlace" | "mencion"): Atomo[] {
  const out: Atomo[] = [];
  let i = 0;
  for (const trozo of troceaCuerpo(s, menciones, yo)) {
    if (trozo.clase === clase) out.push({ desde: i, hasta: i + trozo.texto.length, trozo });
    i += trozo.texto.length;
  }
  return out;
}

function atomosDe(s: string, menciones: readonly Mencionada[], yo: string): Atomo[] {
  const fijos: Atomo[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "`") {
      const j = s.indexOf("`", i + 1);
      if (j === -1) continue;
      const texto = s.slice(i + 1, j);
      if (!texto.trim() || texto.includes("\n") || s[i - 1] === "`" || s[j + 1] === "`" || PALABRA.test(s.charAt(i - 1)) || PALABRA.test(s.charAt(j + 1))) continue;
      fijos.push({ desde: i, hasta: j + 1, trozo: { clase: "codigo", texto } });
      i = j;
    } else if (s[i] === "[") {
      ENLACE.lastIndex = i;
      const m = ENLACE.exec(s), u = m && lee(m[2]);
      if (!m || !u || !m[1].replace(INVISIBLE, "").trim()) continue;
      fijos.push({ desde: i, hasta: i + m[0].length, trozo: suplanta(m[1], u) ? { clase: "texto", texto: m[0] } : { clase: "enlace", texto: m[1], href: u.href, dominio: u.hostname } });
      i += m[0].length - 1;
    }
  }
  // Las direcciones sueltas y las menciones las encuentra troceaCuerpo, como en un mensaje sin formato.
  const todos = enOrden([...fijos, ...conSitio(tapa(s, fijos), [], yo, "enlace")]);
  if (!menciones.length) return todos;
  // Para él «_» es una letra: el que abre o cierra una cursiva pegado a un nombre («_@Ana_») se tapa, o no vería la mención.
  const paraNombres = tapa(s, todos).replace(/(?<![\p{L}\p{N}\p{M}_])_(?=@)|(?<=[\p{L}\p{N}\p{M}])_(?![\p{L}\p{N}\p{M}_])/gu, "<");
  return enOrden([...todos, ...conSitio(paraNombres, menciones, yo, "mencion")]);
}

/** Junta los textos seguidos en uno. */
function junta(trozos: readonly EnLinea[]): EnLinea[] {
  const out: EnLinea[] = [];
  let textos: string[] = [];
  const suelta = () => { if (textos.length) out.push({ clase: "texto", texto: textos.join("") }); textos = []; };
  for (const x of trozos) { if (x.clase === "texto") textos.push(x.texto); else { suelta(); out.push(x); } }
  suelta();
  return out;
}

const PREFIJO = /^(?:(- )|(\d{1,3})\. |(> ))/;
function prefijoDe(renglon: string): { tipo: MarcaDeRenglon; largo: number; n: number } | null {
  const m = PREFIJO.exec(renglon);
  return m && { tipo: m[1] ? "lista" : m[3] ? "cita" : "numerada", largo: m[0].length, n: Number(m[2] ?? 0) };
}

function analiza(s: string, menciones: readonly Mencionada[] = [], yo = ""): { renglones: Renglon[]; rangos: Rango[]; atomos: Atomo[] } {
  const atomos = atomosDe(s, menciones, yo), rangos: Rango[] = [], renglones: Renglon[] = [];
  let siguiente = 0;   // el próximo átomo: se recorren una vez, a la par del texto

  const enLinea = (desde: number, hasta: number): EnLinea[] => {
    const out: EnLinea[] = [];
    // Las marcas abiertas: una de cada clase como mucho, así que nunca son más de tres.
    const abiertas: { marca: MarcaDeTexto; en: number; hueco: number }[] = [];
    let ini = desde;
    const pon = (fin: number) => { if (fin > ini) out.push({ clase: "texto", texto: s.slice(ini, fin) }); };
    for (let i = desde; i < hasta;) {
      const a = atomos[siguiente];
      if (a?.desde === i) {
        siguiente++;
        // El signo que cierra se quedó pegado a la dirección («_https://…_»).
        const marca = MARCA_DE[s[a.hasta - 1]];
        if (a.trozo.clase === "enlace" && !a.trozo.dominio && marca && abiertas.some((x) => x.marca === marca)) {
          const corta = troceaCuerpo(s.slice(a.desde, a.hasta - 1), [], yo);
          if (corta.length === 1 && corta[0].clase === "enlace") { a.trozo = corta[0]; a.hasta--; }
        }
        pon(i); out.push(a.trozo);
        ini = i = a.hasta;
        continue;
      }
      const marca = MARCA_DE[s[i]];
      if (marca && s[i - 1] !== s[i] && s[i + 1] !== s[i]) {
        const antes = i > desde ? s[i - 1] : "", despues = i + 1 < hasta ? s[i + 1] : "";
        const k = abiertas.findIndex((x) => x.marca === marca);
        if (k !== -1 && !BLANCO.test(antes) && !PALABRA.test(despues)) {
          pon(i);
          const { hueco, en } = abiertas[k];
          abiertas.length = k;   // lo que se abrió dentro y no se cerró queda literal
          out[hueco] = { clase: marca, trozos: junta(out.splice(hueco + 1)) };
          rangos.push({ marca, desde: en, hasta: i + 1 });
          ini = i + 1;
        } else if (despues && !BLANCO.test(despues) && !PALABRA.test(antes)) {
          if (k !== -1) abiertas.splice(k, 1);
          pon(i);
          abiertas.push({ marca, en: i, hueco: out.length });
          out.push({ clase: "texto", texto: s[i] });
          ini = i + 1;
        }
      }
      i++;
    }
    pon(hasta);
    return junta(out);
  };

  for (let desde = 0; desde <= s.length;) {
    const salto = s.indexOf("\n", desde), hasta = salto === -1 ? s.length : salto;
    const renglon = s.slice(desde, hasta), p = prefijoDe(renglon);
    // Un punto sin nada no es un punto; un renglón en blanco dentro de una cita sí es de ella.
    const vale = p && (renglon.slice(p.largo).trim() || (p.tipo === "cita" && renglones.at(-1)?.tipo === "cita")) ? p : null;
    const contenido = desde + (vale?.largo ?? 0);
    renglones.push({ desde, contenido, hasta, tipo: vale?.tipo ?? "parrafo", trozos: enLinea(contenido, hasta) });
    desde = hasta + 1;
  }
  return { renglones, rangos, atomos };
}

/** Varios renglones en uno, con sus saltos. */
const unidos = (rs: readonly Renglon[]): EnLinea[] => junta(rs.flatMap((r, i): EnLinea[] => (i ? [{ clase: "texto", texto: "\n" }, ...r.trozos] : r.trozos)));

/** El cuerpo de un mensaje con formato, en bloques. Sin ninguna marca: un solo párrafo con los mismos trozos que troceaCuerpo. */
export function leeFormato(cuerpo: string, menciones: readonly Mencionada[] = [], yo = ""): Bloque[] {
  const { renglones } = analiza(cuerpo, menciones, yo), out: Bloque[] = [];
  const lleno = (r: Renglon) => !!cuerpo.slice(r.desde, r.hasta).trim();
  for (let i = 0; i < renglones.length;) {
    const { tipo } = renglones[i];
    let j = i;
    while (j < renglones.length && renglones[j].tipo === tipo) j++;
    const suyos = renglones.slice(i, j);
    if (tipo === "lista") out.push({ clase: "lista", puntos: suyos.map((r) => r.trozos) });
    else if (tipo === "numerada") out.push({ clase: "numerada", puntos: suyos.map((r) => ({ n: parseInt(cuerpo.slice(r.desde, r.contenido), 10), trozos: r.trozos })) });
    else {
      // Junto a una lista o una cita, los renglones en blanco sobran: ya las separa la hoja de estilos.
      let a = 0, b = suyos.length;
      if (b < renglones.length) {
        while (a < b && !lleno(suyos[a])) a++;
        while (b > a && !lleno(suyos[b - 1])) b--;
      }
      if (b > a) out.push({ clase: tipo, trozos: unidos(suyos.slice(a, b)) });
    }
    i = j;
  }
  return out;
}

export function tieneFormato(cuerpo: string): boolean {
  const { renglones, rangos, atomos } = analiza(cuerpo);
  return rangos.length > 0 || renglones.some((r) => r.tipo !== "parrafo") || atomos.some(({ trozo: x }) => x.clase === "codigo" || (x.clase === "enlace" && !!x.dominio));
}

const llano = (trozos: readonly EnLinea[]): string => trozos.map((x) => ("trozos" in x ? llano(x.trozos) : x.texto)).join("");
/** El texto sin sus marcas de formato: para donde solo cabe texto llano (el aviso al teléfono, un resultado de búsqueda, una lista). */
export function textoLlano(cuerpo: string): string {
  return analiza(cuerpo).renglones.map((r) => (r.tipo === "lista" ? "• " : r.tipo === "numerada" ? cuerpo.slice(r.desde, r.contenido) : "") + llano(r.trozos)).join("\n");
}

/** El de un mensaje: solo se le quitan las marcas si nació con formato (meta.f). Si no, es su texto tal cual. */
export const cuerpoLlano = (m: { cuerpo: string; meta: unknown }): string => (conFormato(m.meta) ? textoLlano(m.cuerpo) : m.cuerpo);

// ---- Escribir: los botones y los atajos -----------------------------------------------------------------------------
export interface Seleccion { desde: number; hasta: number }
export interface TextoYSeleccion extends Seleccion { texto: string }
const deRenglon = (m: Marca): m is MarcaDeRenglon => m === "lista" || m === "numerada" || m === "cita";

/** Los renglones que toca la selección. Uno del que solo se cogió el principio, al arrastrar hasta él, no cuenta. */
function renglonesDe(texto: string, { desde, hasta }: Seleccion): Seleccion {
  const fin = hasta > desde && texto[hasta - 1] === "\n" ? hasta - 1 : hasta, salto = texto.indexOf("\n", fin);
  return { desde: desde ? texto.lastIndexOf("\n", desde - 1) + 1 : 0, hasta: salto === -1 ? texto.length : salto };
}

/** Una marca de texto, un código o un [texto](dirección), con lo que ocupa. */
type Tramo = { marca: Marca; desde: number; hasta: number };
const tramosDe = (rangos: readonly Rango[], atomos: readonly Atomo[]): Tramo[] => [...rangos, ...atomos.flatMap(({ desde, hasta, trozo: x }): Tramo[] =>
  (x.clase === "codigo" ? [{ marca: "codigo", desde, hasta }] : x.clase === "enlace" && x.dominio ? [{ marca: "enlace", desde, hasta }] : []))];
/** Un cursor tiene que estar dentro; una selección puede llevar los signos. */
const cubre = (r: Seleccion, p: Seleccion): boolean => (p.desde === p.hasta ? p.desde > r.desde && p.hasta < r.hasta : p.desde >= r.desde && p.hasta <= r.hasta);

/** Lo seleccionado en cada renglón, sin su prefijo y sin blancos en las puntas: una marca no pasa de un renglón. */
const partesDe = (texto: string, sel: Seleccion, renglones: readonly Renglon[]): Seleccion[] => renglones.flatMap((r) => {
  let desde = Math.max(sel.desde, r.contenido), hasta = Math.min(sel.hasta, r.hasta);
  while (desde < hasta && BLANCO.test(texto[desde])) desde++;
  while (hasta > desde && BLANCO.test(texto[hasta - 1])) hasta--;
  return desde < hasta ? [{ desde, hasta }] : [];
});

/** Las marcas puestas en todo lo seleccionado (o donde está el cursor): los botones que se ven apretados. */
export function marcasEn(texto: string, sel: Seleccion, menciones: readonly Mencionada[] = []): Marca[] {
  const { renglones, rangos, atomos } = analiza(texto, menciones), tramos = tramosDe(rangos, atomos);
  const suyas = partesDe(texto, sel, renglones), partes = suyas.length ? suyas : [{ desde: sel.hasta, hasta: sel.hasta }];
  const puestas: Marca[] = (["negrita", "cursiva", "tachado", "codigo", "enlace"] as const).filter((m) => partes.every((p) => tramos.some((r) => r.marca === m && cubre(r, p))));
  const { desde, hasta } = renglonesDe(texto, sel), todos = texto.slice(desde, hasta).split("\n");
  const tipos = new Set((todos.length > 1 ? todos.filter((r) => r.trim()) : todos).map((r) => prefijoDe(r)?.tipo));
  const tipo = tipos.size === 1 ? [...tipos][0] : undefined;
  return tipo ? [...puestas, tipo] : puestas;
}

interface Cambio { en: number; quita: number; pon: string }
function aplica(texto: string, cambios: Cambio[]): string {
  let out = "", i = 0;
  for (const c of cambios.sort((a, b) => a.en - b.en || a.quita - b.quita)) { out += texto.slice(i, c.en) + c.pon; i = c.en + c.quita; }
  return out + texto.slice(i);
}
/** A dónde va a parar una posición. «detras»: queda detrás de lo que se pone justo ahí. */
const movida = (p: number, cambios: readonly Cambio[], detras: boolean): number => cambios.reduce((n, c) =>
  n + (c.en < p || (detras && c.en === p) ? c.pon.length : 0) - Math.max(0, Math.min(p, c.en + c.quita) - c.en), p);

/** Pone la marca en lo seleccionado o, si ya la tiene entera, la quita. «menciones»: los nombres elegidos con @, que no se parten. */
export function aplicaMarca(texto: string, sel: Seleccion, marca: Marca, menciones: readonly Mencionada[] = []): TextoYSeleccion {
  if (deRenglon(marca)) return aplicaPrefijo(texto, sel, marca);
  const { renglones, rangos, atomos } = analiza(texto, menciones), tramos = tramosDe(rangos, atomos);
  let partes = partesDe(texto, sel, renglones), p = sel.hasta;
  const soloCursor = !partes.length;
  if (soloCursor) {
    const suyo = renglones.find((x) => p >= x.desde && p <= x.hasta)!;
    p = Math.max(p, suyo.desde + (prefijoDe(texto.slice(suyo.desde, suyo.hasta))?.largo ?? 0));
    // Al final de lo marcado, se sale de la marca; en medio, se quita; en una palabra, se le pone a la palabra.
    const r = tramos.find((x) => x.marca === marca && cubre(x, { desde: p, hasta: p }));
    if (r && marca !== "enlace" && p === r.hasta - 1) return { texto, desde: r.hasta, hasta: r.hasta };
    if (marca !== "enlace" && texto[p - 1] === SIGNO[marca] && texto[p] === SIGNO[marca]) return { texto: texto.slice(0, p - 1) + texto.slice(p + 1), desde: p - 1, hasta: p - 1 };
    if (!r && !atomos.some((a) => p > a.desde && p < a.hasta) && !PALABRA.test(texto.charAt(p - 1)) && !PALABRA.test(texto.charAt(p))) {
      const [abre, cierra] = marca === "enlace" ? ["[", "](https://)"] : [SIGNO[marca], SIGNO[marca]];
      return { texto: texto.slice(0, p) + abre + cierra + texto.slice(p), desde: p + 1, hasta: p + 1 };
    }
    partes = [{ desde: p, hasta: p }];
  }
  // El cursor se queda donde estaba, dentro de la marca: si se seleccionara la palabra, lo siguiente que se teclea la borraría.
  const vuelve = (cambios: Cambio[], a: number, b: number): TextoYSeleccion => {
    const desde = movida(soloCursor ? p : a, cambios, !soloCursor || p !== b);
    return { texto: aplica(texto, cambios), desde, hasta: soloCursor ? desde : movida(b, cambios, false) };
  };

  // ---- Quitar ----
  const puestas = partes.flatMap((x) => tramos.find((r) => r.marca === marca && cubre(r, x)) ?? []);
  if (puestas.length === partes.length) {
    if (marca === "enlace") {
      const r = puestas[0], rotulo = llano(atomos.filter((a) => a.desde === r.desde).map((a) => a.trozo));
      return { texto: texto.slice(0, r.desde) + rotulo + texto.slice(r.hasta), desde: r.desde, hasta: r.desde + rotulo.length };
    }
    return vuelve([...new Set(puestas)].flatMap((r) => [{ en: r.desde, quita: 1, pon: "" }, { en: r.hasta - 1, quita: 1, pon: "" }]), partes[0].desde, partes.at(-1)!.hasta);
  }

  // ---- Poner ----
  // Cada parte crece hasta donde la marca se pueda leer: palabras enteras, sin partir un enlace o una mención, sin cruzarse con
  // otra marca y sin quedar pegada a una igual (se hacen una).
  const crecidas = (marca === "enlace" ? partes.slice(0, 1) : partes).map((x): Seleccion => {
    let { desde, hasta } = x;
    const suyo = renglones.find((r) => desde >= r.desde && desde <= r.hasta)!;
    const cerca = [...atomos.map((a) => ({ desde: a.desde, hasta: a.hasta, entero: true })), ...rangos.map((r) => ({ desde: r.desde, hasta: r.hasta, entero: r.marca === marca }))]
      .filter((r) => r.desde < suyo.hasta && r.hasta > suyo.contenido);
    const iguales = marca === "enlace" ? [] : tramos.filter((r) => r.marca === marca);
    for (let crecio = true; crecio;) {
      const antes = hasta - desde;
      while (desde > suyo.contenido && PALABRA.test(texto[desde - 1])) desde--;
      while (hasta < suyo.hasta && PALABRA.test(texto[hasta])) hasta++;
      for (const r of [...cerca.filter((c) => c.desde < hasta && c.hasta > desde && (c.entero || desde <= c.desde || hasta >= c.hasta)), ...iguales.filter((c) => c.hasta === desde || c.desde === hasta)]) {
        desde = Math.min(desde, r.desde); hasta = Math.max(hasta, r.hasta);
      }
      crecio = hasta - desde > antes;
    }
    return { desde, hasta };
  });
  if (marca === "enlace") {
    const { desde, hasta } = crecidas[0], antes = texto.slice(0, desde), dicho = texto.slice(desde, hasta), despues = texto.slice(hasta);
    // Una dirección: falta su texto. Un texto: falta la dirección, y queda seleccionada para pegarla encima.
    if (atomos.some((a) => a.desde === desde && a.hasta === hasta && a.trozo.clase === "enlace")) return { texto: antes + "[](" + dicho + ")" + despues, desde: desde + 1, hasta: desde + 1 };
    const rotulo = llano(analiza(dicho).renglones[0].trozos).replace(/[[\]]/g, ""), en = desde + rotulo.length + 3;
    return { texto: antes + "[" + rotulo + "](https://)" + despues, desde: en, hasta: en + "https://".length };
  }
  const cambios = crecidas.flatMap((x): Cambio[] => {
    const sobran = marca === "codigo"
      ? [...texto.slice(x.desde, x.hasta).matchAll(/`/g)].map((m) => x.desde + m.index)   // dentro de código no puede haber otro
      : tramos.filter((r) => r.marca === marca && r.desde >= x.desde && r.hasta <= x.hasta).flatMap((r) => [r.desde, r.hasta - 1]);
    return [{ en: x.desde, quita: 0, pon: SIGNO[marca] }, ...sobran.map((en) => ({ en, quita: 1, pon: "" })), { en: x.hasta, quita: 0, pon: SIGNO[marca] }];
  });
  // Pegada a un signo suelto igual («*x**») no se leería: mejor no poner nada que dejar signos a la vista.
  const queda = vuelve(cambios, crecidas[0].desde, crecidas.at(-1)!.hasta);
  return marcasEn(queda.texto, queda, menciones).includes(marca) ? queda : { texto, ...sel };
}

/** Pone o quita «- », «1. » o «> » en cada renglón seleccionado. Si tenía otro, lo cambia. */
function aplicaPrefijo(texto: string, sel: Seleccion, marca: MarcaDeRenglon): TextoYSeleccion {
  const { desde, hasta } = renglonesDe(texto, sel), renglones = texto.slice(desde, hasta).split("\n");
  // Entre varios, los que están en blanco se dejan.
  const cuenta = (r: string) => renglones.length === 1 || !!r.trim();
  const quita = renglones.some(cuenta) && renglones.filter(cuenta).every((r) => prefijoDe(r)?.tipo === marca);
  // Una lista numerada sigue a la de encima.
  const encima = desde ? prefijoDe(texto.slice(desde > 1 ? texto.lastIndexOf("\n", desde - 2) + 1 : 0, desde - 1)) : null;
  let n = encima?.tipo === "numerada" ? encima.n : 0;
  let viejo = desde, nuevo = desde, a = sel.desde, b = sel.hasta;
  const out = renglones.map((r) => {
    const suyo = cuenta(r), tenia = suyo ? prefijoDe(r)?.largo ?? 0 : 0, fin = viejo + r.length;
    const prefijo = !suyo || quita ? "" : marca === "lista" ? "- " : marca === "cita" ? "> " : ++n + ". ";
    const queda = prefijo + r.slice(tenia);
    const mueve = (p: number) => nuevo + prefijo.length + Math.max(0, p - viejo - tenia);
    if (sel.desde >= viejo && sel.desde <= fin) a = mueve(sel.desde);
    if (sel.hasta >= viejo) b = sel.hasta <= fin ? mueve(sel.hasta) : nuevo + queda.length + sel.hasta - fin;
    viejo = fin + 1; nuevo += queda.length + 1;
    return queda;
  });
  return { texto: texto.slice(0, desde) + out.join("\n") + texto.slice(hasta), desde: a, hasta: Math.max(a, b) };
}

/**
 * Un renglón nuevo con el cursor en una lista: sigue la lista, con su número (y corre los de debajo); en un punto vacío, la
 * termina. null: no está en una lista, y el renglón nuevo es uno cualquiera. El cursor es el de ANTES del salto.
 */
export function saltoEnLista(texto: string, cursor: number): { texto: string; cursor: number } | null {
  const { desde, hasta } = renglonesDe(texto, { desde: cursor, hasta: cursor });
  const renglon = texto.slice(desde, hasta), p = prefijoDe(renglon);
  if (!p || p.tipo === "cita" || cursor < desde + p.largo) return null;
  if (!renglon.slice(p.largo).trim()) return { texto: texto.slice(0, desde) + texto.slice(hasta), cursor: desde };
  const [resto, ...debajo] = texto.slice(cursor).split("\n");
  if (p.tipo === "numerada") {
    for (let i = 0, n = p.n + 1; i < debajo.length; i++, n++) {
      const x = prefijoDe(debajo[i]);
      if (x?.tipo !== "numerada" || x.n !== n) break;
      debajo[i] = n + 1 + ". " + debajo[i].slice(x.largo);
    }
  }
  const antes = texto.slice(0, cursor) + "\n" + (p.tipo === "lista" ? "- " : p.n + 1 + ". ");
  return { texto: antes + [resto.trimStart(), ...debajo].join("\n"), cursor: antes.length };
}
