/** SOLO para las pruebas: fotos mínimas hechas byte a byte. Ninguna es de nadie; el lugar (10° N, 20° E) es inventado. */
export const bytes = (...x: (number | string | Uint8Array | readonly number[])[]): Uint8Array =>
  Uint8Array.from(x.flatMap((y) => (typeof y === "number" ? [y] : typeof y === "string" ? [...y].map((c) => c.charCodeAt(0)) : [...y])));
const be16 = (n: number) => [n >> 8, n & 255], be32 = (n: number) => [...be16(n >>> 16), ...be16(n & 0xffff)], le32 = (n: number) => be32(n).reverse();
export const contiene = (b: Uint8Array, aguja: Uint8Array): boolean => Array.from(b.keys()).some((i) => aguja.every((x, k) => b[i + k] === x));

/** Las coordenadas como van en un EXIF: tres fracciones, grados, minutos y segundos. */
export const LUGAR = bytes(be32(10), be32(1), be32(0), be32(1), be32(0), be32(1), be32(20), be32(1), be32(0), be32(1), be32(0), be32(1));
/** Un TIFF (lo de dentro de un EXIF) con el giro y un IFD de GPS. */
export function exif(giro = 1): Uint8Array {
  const e = (tag: number, tipo: number, n: number, valor: readonly number[]) => [...be16(tag), ...be16(tipo), ...be32(n), ...valor];
  const gps = 8 + 2 + 24 + 4, datos = gps + 2 + 48 + 4;
  return bytes("MM", 0, 42, be32(8), be16(2), e(0x0112, 3, 1, [...be16(giro), 0, 0]), e(0x8825, 4, 1, be32(gps)), be32(0),
    be16(4), e(1, 2, 2, [78, 0, 0, 0]), e(2, 5, 3, be32(datos)), e(3, 2, 2, [69, 0, 0, 0]), e(4, 5, 3, be32(datos + 24)), be32(0), LUGAR);
}
export const XMP = "<x:xmpmeta><exif:GPSLatitude>10,0.0N</exif:GPSLatitude></x:xmpmeta>";

// ---- JPEG
export const segmento = (marca: number, ...d: Parameters<typeof bytes>) => { const c = bytes(...d); return bytes(0xff, marca, be16(c.length + 2), c); };
export const JFIF = segmento(0xe0, "JFIF\0", 1, 1, 0, 0, 1, 0, 1, 0, 0), ICC = segmento(0xe2, "ICC_PROFILE\0", 1, 1, "perfil");
export const APP1_EXIF = (giro = 1) => segmento(0xe1, "Exif\0\0", exif(giro)), APP1_XMP = segmento(0xe1, "http://ns.adobe.com/xap/1.0/\0", XMP);
/** Desde SOS: con un FF escapado y un reinicio en medio, que no son el final. */
export const IMAGEN_JPEG = bytes(segmento(0xda, 1, 1, 0, 0, 63, 0), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xd9);
export const jpeg = (...mas: Uint8Array[]) => bytes(0xff, 0xd8, JFIF, ...mas, ICC, segmento(0xc0, 8, 0, 1, 0, 1, 1, 1, 0x11, 0), IMAGEN_JPEG);

// ---- PNG
export const trozoPng = (id: string, ...d: Parameters<typeof bytes>) => { const c = bytes(...d); return bytes(be32(c.length), id, c, 1, 2, 3, 4); };
export const IDAT = trozoPng("IDAT", "puntos de color");
export const png = (...mas: Uint8Array[]) => bytes(0x89, "PNG", 13, 10, 26, 10, trozoPng("IHDR", be32(1), be32(1), 8, 2, 0, 0, 0), trozoPng("iCCP", "perfil"), ...mas, IDAT, trozoPng("IEND"));

// ---- WebP
export const trozoWebp = (id: string, ...d: Parameters<typeof bytes>) => { const c = bytes(...d); return bytes(id, le32(c.length), c, c.length % 2 ? [0] : []); };
export const VP8 = trozoWebp("VP8 ", "puntos de color");   // 15 bytes: lleva relleno
export const webp = (banderas: number, ...mas: Uint8Array[]) => { const c = bytes("WEBP", trozoWebp("VP8X", banderas, 0, 0, 0, 0, 0, 0, 0, 0, 0), trozoWebp("ICCP", "perfil"), VP8, ...mas); return bytes("RIFF", le32(c.length), c); };

// ---- GIF
const enBloques = (s: string | Uint8Array) => { const c = bytes(s); return bytes(c.length, c, 0); };
export const CUADRO_GIF = bytes(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0), REPITE_GIF = bytes(0x21, 0xff, 11, "NETSCAPE2.0", 3, 1, 0, 0, 0), COMENTARIO_GIF = bytes(0x21, 0xfe, enBloques("en 10N 20E"));
/** El XMP de un GIF no va en bloques: lleva detrás una rampa de 257 bytes para que quien lo salte por bloques caiga en el final. */
export const XMP_GIF = bytes(0x21, 0xff, 11, "XMP DataXMP", XMP, 1, Array.from({ length: 256 }, (_, i) => 255 - i), 0);
export const gif = (...mas: Uint8Array[]) => bytes("GIF89a", 1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255, REPITE_GIF, ...mas, CUADRO_GIF, 0x3b);

export const ftyp = (...marcas: string[]) => bytes(be32(12 + marcas.length * 4), "ftyp", marcas[0], 0, 0, 0, 0, ...marcas.slice(1), 0, 0, 0, 8, "mdat");
