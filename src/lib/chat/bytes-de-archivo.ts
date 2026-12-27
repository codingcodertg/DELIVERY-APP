/**
 * Los bytes de un archivo: qué es DE VERDAD y, si es una foto, qué lleva dentro además de la imagen (una foto de teléfono suele
 * llevar el lugar donde se tomó). Puro: solo Uint8Array, sin página ni servidor; lo usan los dos.
 *
 * Se decide por lista de lo que SÍ puede ir, no de lo que no: un trozo que no se conoce cuenta como dato de más, y un fichero que
 * no se puede recorrer de punta a punta «no se sabe» (y quien pregunta no lo deja pasar). No descifra la imagen: lo que alguien
 * esconda a mano dentro de los propios puntos de color no se ve desde aquí.
 */

export type Metadato = "exif" | "xmp" | "iptc" | "comentario" | "texto" | "cola";
export interface MetadatosDeFoto {
  /** false: truncado, raro, o de una clase que aquí no se recorre (HEIC). Entonces «hay» no prueba nada. */
  se_sabe: boolean;
  /** «texto»: cualquier otro dato que no es imagen (fecha, notas, trozos desconocidos). «cola»: bytes después del final. */
  hay: Metadato[];
}

// ---- Leer -------------------------------------------------------------------------------------------------------------

const letras = (b: Uint8Array, en: number, n: number): string => { let s = ""; for (let i = en; i < en + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
const empieza = (b: Uint8Array, bytes: readonly number[]): boolean => b.length >= bytes.length && bytes.every((x, i) => b[i] === x);
const n16 = (b: Uint8Array, i: number): number => b[i] * 256 + b[i + 1];
const n32 = (b: Uint8Array, i: number): number => b[i] * 0x1000000 + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const n32le = (b: Uint8Array, i: number): number => b[i + 3] * 0x1000000 + (b[i + 2] << 16) + (b[i + 1] << 8) + b[i];

const FIRMA_PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const FIRMA_OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] as const;
export const TIPO_ZIP = "application/zip";
export const TIPO_OLE = "application/x-ole-storage";

const MARCAS_HEIC = ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs"];
const esMarcaDeVideo = (m: string): boolean => /^(iso[0-9a-z]|mp4[12]|avc1|M4V[ HP]|MSNV|dash|mmp4|3g[p2].)$/.test(m);

/** Lo que dice un «ftyp»: la marca principal manda, y las compatibles deciden si la principal no dice nada. */
function tipoDeFtyp(b: Uint8Array): string | null {
  const fin = Math.min(n32(b, 0), b.length, 256);
  const principal = letras(b, 8, 4), marcas = [principal];
  for (let i = 16; i + 4 <= fin; i += 4) marcas.push(letras(b, i, 4));
  if (marcas.some((m) => MARCAS_HEIC.includes(m))) return "image/heic";
  if (marcas.some((m) => m === "avif" || m === "avis")) return null;
  if (principal === "mif1" || principal === "msf1") return "image/heif";
  if (principal === "qt  ") return "video/quicktime";
  if (/^M4[AB]/.test(principal)) return null;   // solo sonido
  return marcas.some(esMarcaDeVideo) ? "video/mp4" : null;
}

/** Qué es, por su cabecera. null: no se reconoce (un texto tampoco tiene cabecera). */
export function tipoReal(b: Uint8Array): string | null {
  if (empieza(b, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (empieza(b, FIRMA_PNG)) return "image/png";
  const seis = letras(b, 0, 6);
  if (seis === "GIF87a" || seis === "GIF89a") return "image/gif";
  if (letras(b, 0, 4) === "RIFF" && letras(b, 8, 4) === "WEBP") return "image/webp";
  if (letras(b, 0, 5) === "%PDF-") return "application/pdf";
  if (empieza(b, [0x50, 0x4b, 0x03, 0x04])) return TIPO_ZIP;
  if (empieza(b, FIRMA_OLE)) return TIPO_OLE;
  if (b.length >= 12 && letras(b, 4, 4) === "ftyp") return tipoDeFtyp(b);
  // Un video de los de antes, sin «ftyp». El primer byte (un tamaño) lo distingue de un texto que diga «free» o «wide».
  if (b.length >= 8 && b[0] <= 1 && ["moov", "mdat", "wide", "free", "skip"].includes(letras(b, 4, 4))) return "video/quicktime";
  return null;
}

const EXACTOS: readonly string[] = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf", "video/mp4", "video/quicktime"];
const DE_OFICINA_VIEJOS: readonly string[] = ["application/msword", "application/vnd.ms-excel", "application/vnd.ms-powerpoint"];
/** ¿Los bytes son de lo que el archivo dice ser? */
export function tipoCuadra(declarado: string, b: Uint8Array): boolean {
  const tipo = declarado.split(";")[0].trim().toLowerCase(), real = tipoReal(b);
  if (EXACTOS.includes(tipo)) return real === tipo;
  if (tipo === "image/heic" || tipo === "image/heif") return real === "image/heic" || real === "image/heif";
  if (tipo.startsWith("application/vnd.openxmlformats-officedocument.")) return real === TIPO_ZIP;
  if (DE_OFICINA_VIEJOS.includes(tipo)) return real === TIPO_OLE;
  if (tipo === "text/plain" || tipo === "text/csv") return b.length > 0 && real === null && !b.includes(0);
  return false;
}

// ---- Recorrer una foto: en trozos, cada uno con lo que es -----------------------------------------------------------------

/** Un trozo del fichero, [ini, fin). que null: es de la imagen y se queda. */
interface Pieza { ini: number; fin: number; que: Metadato | null; id: string }

/** El giro que dice un EXIF (1 a 8). 1 si no lo dice o dice algo sin sentido; null si no se puede leer. */
function giroDe(b: Uint8Array, ini: number, fin: number): number | null {
  if (letras(b, ini, 6) === "Exif\0\0") ini += 6;
  if (fin - ini < 14) return null;
  const orden = letras(b, ini, 2);
  if (orden !== "II" && orden !== "MM") return null;
  const corto = (i: number) => (orden === "MM" ? n16(b, i) : b[i + 1] * 256 + b[i]), largo = (i: number) => (orden === "MM" ? n32(b, i) : n32le(b, i));
  if (corto(ini + 2) !== 42) return null;
  const ifd = ini + largo(ini + 4);
  if (ifd + 2 > fin) return null;
  const cuantos = corto(ifd);
  if (ifd + 2 + cuantos * 12 > fin) return null;
  for (let k = 0; k < cuantos; k++) {
    const e = ifd + 2 + k * 12;
    if (corto(e) !== 0x0112) continue;
    if (corto(e + 2) !== 3) return null;
    const g = corto(e + 8);
    return g >= 1 && g <= 8 ? g : 1;
  }
  return 1;
}

/** Un segmento EXIF que SOLO dice el giro: siempre estos mismos 36 bytes, así que nada más cabe dentro. */
const soloGiro = (giro: number): Uint8Array => Uint8Array.from([
  0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,   // APP1, su largo, «Exif»
  0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1,               // cabecera y una sola etiqueta
  0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, giro, 0, 0, 0, 0, 0, 0]);
function esSoloGiro(b: Uint8Array, ini: number, fin: number): boolean {
  const g = b[ini + 29];
  return fin - ini === 36 && g >= 1 && g <= 8 && soloGiro(g).every((x, i) => b[ini + i] === x);
}

/** Lo que hace falta para pintar un JPEG: SOF, DHT, DAC, SOS, DQT, DNL y DRI. */
const esDeLaImagen = (m: number): boolean => (m >= 0xc0 && m <= 0xcf && m !== 0xc8) || (m >= 0xda && m <= 0xdd);
function queEsElSegmento(b: Uint8Array, marca: number, ini: number, fin: number): Metadato | null {
  if (marca === 0xfe) return "comentario";
  if (marca < 0xe0 || marca > 0xef) return esDeLaImagen(marca) ? null : "texto";
  const nombre = letras(b, ini + 4, Math.min(14, fin - ini - 4));
  if (marca === 0xe0 && nombre.startsWith("JFIF\0")) return null;
  if (marca === 0xe2 && nombre.startsWith("ICC_PROFILE\0")) return null;   // el perfil de color
  if (marca === 0xee && nombre.startsWith("Adobe")) return null;           // cómo leer los colores
  if (marca === 0xe1) return !nombre.startsWith("Exif\0") ? "xmp" : esSoloGiro(b, ini, fin) ? null : "exif";
  return marca === 0xed ? "iptc" : "texto";
}

function recorreJpeg(b: Uint8Array): Pieza[] | null {
  if (!empieza(b, [0xff, 0xd8])) return null;
  const piezas: Pieza[] = [{ ini: 0, fin: 2, que: null, id: "SOI" }];
  let i = 2, conImagen = false;
  for (;;) {
    if (b[i] !== 0xff) return null;
    while (b[i + 1] === 0xff) i++;   // relleno
    const marca = b[i + 1];
    if (marca === undefined) return null;
    if (marca === 0xd9) {
      if (!conImagen) return null;
      piezas.push({ ini: i, fin: i + 2, que: null, id: "EOI" });
      if (i + 2 < b.length) piezas.push({ ini: i + 2, fin: b.length, que: "cola", id: "cola" });
      return piezas;
    }
    if (marca < 0xc0 || (marca >= 0xd0 && marca <= 0xd8) || i + 4 > b.length) return null;
    const fin = i + 2 + n16(b, i + 2);
    if (fin < i + 4 || fin > b.length) return null;
    piezas.push({ ini: i, fin, que: queEsElSegmento(b, marca, i, fin), id: "FF" + marca.toString(16).toUpperCase() });
    i = fin;
    if (marca !== 0xda) continue;
    // Los puntos de la imagen van detrás de SOS, sin largo: siguen hasta la próxima marca de verdad.
    conImagen = true;
    for (;;) {
      i = b.indexOf(0xff, i);
      if (i < 0 || i + 1 >= b.length) return null;
      const m = b[i + 1];
      if (m === 0 || (m >= 0xd0 && m <= 0xd7)) i += 2; else if (m === 0xff) i++; else break;
    }
    piezas.push({ ini: fin, fin: i, que: null, id: "imagen" });
  }
}

/** Lo opcional de un PNG que es de la imagen: transparencia, color, medidas y animación. */
const PNG_DE_LA_IMAGEN: readonly string[] = ["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "sBIT", "bKGD", "hIST", "pHYs", "sPLT", "cICP", "mDCV", "cLLI", "acTL", "fcTL", "fdAT"];
function recorrePng(b: Uint8Array): Pieza[] | null {
  if (!empieza(b, FIRMA_PNG)) return null;
  const piezas: Pieza[] = [{ ini: 0, fin: 8, que: null, id: "firma" }];
  let conImagen = false;
  for (let i = 8; ;) {
    if (i + 12 > b.length) return null;
    const id = letras(b, i + 4, 4), fin = i + 12 + n32(b, i);
    if (fin > b.length || !/^[A-Za-z]{4}$/.test(id) || (i === 8) !== (id === "IHDR")) return null;
    const suyo = PNG_DE_LA_IMAGEN.includes(id);
    if (!suyo && id[0] < "a") return null;   // mayúscula: hace falta para pintar la imagen, y no se conoce
    piezas.push({ ini: i, fin, id, que: suyo ? null : id === "eXIf" ? "exif" : id === "iTXt" && letras(b, i + 8, 17) === "XML:com.adobe.xmp" ? "xmp" : "texto" });
    if (id === "IDAT") conImagen = true;
    i = fin;
    if (id !== "IEND") continue;
    if (!conImagen) return null;
    if (i < b.length) piezas.push({ ini: i, fin: b.length, que: "cola", id: "cola" });
    return piezas;
  }
}

const WEBP_IMAGEN: readonly string[] = ["VP8 ", "VP8L", "ANMF"];
const WEBP_DE_LA_IMAGEN: readonly string[] = [...WEBP_IMAGEN, "VP8X", "ALPH", "ANIM", "ICCP"];
/** Los trozos de un WebP entre dos lugares. null: no cuadran. Al último, si es impar, puede faltarle el byte de relleno. */
function trozosDeWebp(b: Uint8Array, desde: number, hasta: number): Pieza[] | null {
  const piezas: Pieza[] = [];
  for (let i = desde; i < hasta;) {
    if (i + 8 > hasta) return null;
    const id = letras(b, i, 4), largo = n32le(b, i + 4), justo = i + 8 + largo;
    if (justo > hasta) return null;
    const fin = Math.min(hasta, justo + (largo % 2));
    piezas.push({ ini: i, fin, id, que: WEBP_DE_LA_IMAGEN.includes(id) ? null : id === "EXIF" ? "exif" : id === "XMP " ? "xmp" : "texto" });
    i = fin;
  }
  return piezas;
}
function recorreWebp(b: Uint8Array): Pieza[] | null {
  if (b.length < 12 || letras(b, 0, 4) !== "RIFF" || letras(b, 8, 4) !== "WEBP") return null;
  const final = 8 + n32le(b, 4);
  if (final < 12 || final > b.length) return null;
  const piezas = trozosDeWebp(b, 12, final);
  if (!piezas?.some((p) => WEBP_IMAGEN.includes(p.id))) return null;
  for (const p of piezas) {
    if (p.id === "VP8X" && p.fin - p.ini < 18) return null;
    if (p.id !== "ANMF") continue;   // cada cuadro de una animación lleva trozos dentro: ahí tampoco vale cualquiera
    if (p.fin - p.ini < 24 || trozosDeWebp(b, p.ini + 24, p.fin)?.some((d) => !["VP8 ", "VP8L", "ALPH"].includes(d.id)) !== false) return null;
  }
  if (final < b.length) piezas.push({ ini: final, fin: b.length, que: "cola", id: "cola" });
  return [{ ini: 0, fin: 12, que: null, id: "RIFF" }, ...piezas];
}

function recorreGif(b: Uint8Array): Pieza[] | null {
  if (tipoReal(b) !== "image/gif" || b.length < 14) return null;
  const tabla = (banderas: number) => (banderas & 0x80 ? 3 * 2 ** ((banderas & 7) + 1) : 0);
  /** Salta los bloques que cuelgan de aquí; -1 si se acaba el fichero antes que ellos. */
  const salta = (i: number) => { while (i < b.length) { if (b[i] === 0) return i + 1; i += b[i] + 1; } return -1; };
  let i = 13 + tabla(b[10]), conImagen = false;
  const piezas: Pieza[] = [{ ini: 0, fin: i, que: null, id: "GIF" }];
  while (i < b.length) {
    const ini = i;
    if (b[i] === 0x3b) {
      if (!conImagen) return null;
      piezas.push({ ini, fin: i + 1, que: null, id: "fin" });
      if (i + 1 < b.length) piezas.push({ ini: i + 1, fin: b.length, que: "cola", id: "cola" });
      return piezas;
    }
    if (b[i] === 0x2c) {
      if (i + 10 >= b.length) return null;
      i = salta(i + 10 + tabla(b[i + 9]) + 1);
      if (i < 0) return null;
      conImagen = true;
      piezas.push({ ini, fin: i, que: null, id: "imagen" });
      continue;
    }
    if (b[i] !== 0x21) return null;
    const clase = b[i + 1], app = clase === 0xff && b[i + 2] === 11 ? letras(b, i + 3, 11) : "";
    i = salta(i + 2);
    if (i < 0) return null;
    const suyo = clase === 0xf9 || app === "NETSCAPE2.0" || app === "ANIMEXTS1.0" || app === "ICCRGBG1012";
    piezas.push({ ini, fin: i, id: clase === 0x01 ? "letrero" : "extension", que: suyo ? null : clase === 0xfe ? "comentario" : app === "XMP DataXMP" ? "xmp" : "texto" });
  }
  return null;
}

function recorre(b: Uint8Array, tipo: string): Pieza[] | null {
  switch (tipo.split(";")[0].trim().toLowerCase()) {
    case "image/jpeg": return recorreJpeg(b);
    case "image/png": return recorrePng(b);
    case "image/webp": return recorreWebp(b);
    case "image/gif": return recorreGif(b);
    default: return null;
  }
}

// ---- Lo que se pregunta -------------------------------------------------------------------------------------------------

/** Qué lleva una foto además de la imagen. Limpia es se_sabe true Y hay vacío: las dos cosas. */
export function metadatosDeFoto(b: Uint8Array, tipo: string): MetadatosDeFoto {
  const piezas = recorre(b, tipo);
  if (!piezas) return { se_sabe: false, hay: [] };
  return { se_sabe: true, hay: [...new Set(piezas.flatMap((p) => p.que ?? []))] };
}
export const estaLimpia = (b: Uint8Array, tipo: string): boolean => { const m = metadatosDeFoto(b, tipo); return m.se_sabe && m.hay.length === 0; };

function junta(trozos: readonly Uint8Array[]): Uint8Array {
  const todo = new Uint8Array(trozos.reduce((n, t) => n + t.length, 0));
  let i = 0;
  for (const t of trozos) { todo.set(t, i); i += t.length; }
  return todo;
}

/**
 * La misma foto sin nada de más: los bytes de la imagen y el perfil de color no se tocan. null: no se puede con seguridad, y
 * entonces no hay foto que subir. Una foto de teléfono suele estar guardada de lado y decir en su EXIF cómo girarla: en un JPEG
 * se deja SOLO ese giro; en PNG y WebP, si hace falta girarla, null.
 */
export function sinMetadatos(b: Uint8Array, tipo: string): Uint8Array | null {
  const piezas = recorre(b, tipo);
  if (!piezas) return null;
  const esJpeg = piezas[0].id === "SOI", esWebp = piezas[0].id === "RIFF";
  const trozos: Uint8Array[] = [];
  let conGiro = false;
  for (const p of piezas) {
    if (p.id === "letrero") return null;   // un texto que un GIF pinta como si fuera un cuadro: quitarlo descuadra la animación
    if (p.que === "exif") {
      const giro = giroDe(b, p.ini + (esJpeg ? 4 : 8), p.fin - (esJpeg || esWebp ? 0 : 4));
      if (giro === null) return null;
      if (giro !== 1) {
        if (!esJpeg || conGiro) return null;
        conGiro = true;
        trozos.push(soloGiro(giro));
      }
      continue;
    }
    if (p.que) continue;
    if (esJpeg && p.id === "FFE1") { if (conGiro) return null; conGiro = true; }   // ya traía su giro suelto
    trozos.push(b.slice(p.ini, p.fin));
    if (esWebp && p.id === "VP8X") trozos[trozos.length - 1][8] &= ~0x0c;   // ya no hay ni EXIF ni XMP
    if (esWebp && (p.fin - p.ini) % 2) trozos.push(new Uint8Array(1));
  }
  const limpia = junta(trozos);
  if (esWebp) { const n = limpia.length - 8; for (let k = 0; k < 4; k++) limpia[4 + k] = (n >>> (8 * k)) & 255; }
  return estaLimpia(limpia, tipo) ? limpia : null;
}
