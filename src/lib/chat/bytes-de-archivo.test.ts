import { describe, expect, it } from "vitest";
import {
  APP1_EXIF, APP1_XMP, bytes, COMENTARIO_GIF, contiene, CUADRO_GIF, exif, ftyp, gif, ICC, IDAT, IMAGEN_JPEG, jpeg, LUGAR, png, segmento, trozoPng, trozoWebp, VP8, webp, XMP, XMP_GIF,
} from "@/components/chat/archivos/fotos-de-prueba";
import { estaLimpia, metadatosDeFoto, recorreFoto, sinMetadatos, tipoCuadra, tipoReal, TOPE_DE_TROZOS } from "./bytes-de-archivo";

const J = "image/jpeg", P = "image/png", W = "image/webp", G = "image/gif";
const hay = (b: Uint8Array, t: string) => { const m = metadatosDeFoto(b, t); return m.se_sabe ? m.hay : "no se sabe"; };
const ZIP = bytes("PK", 3, 4, 20, 0), OLE = bytes(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0);
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("qué es de verdad", () => {
  it.each<[string, Uint8Array, string | null]>([
    ["jpeg", jpeg(), J], ["png", png(), P], ["webp", webp(0), W], ["gif", gif(), G], ["pdf", bytes("%PDF-1.7"), "application/pdf"], ["zip", ZIP, "application/zip"], ["ole", OLE, "application/x-ole-storage"],
    ["heic", ftyp("heic", "mif1"), "image/heic"], ["heic que se dice mif1", ftyp("mif1", "heic"), "image/heic"], ["heif", ftyp("mif1", "miaf"), "image/heif"], ["avif", ftyp("mif1", "avif"), null],
    ["mp4", ftyp("isom", "mp41"), "video/mp4"], ["mp4 de marca rara", ftyp("XAVC", "mp42"), "video/mp4"], ["mov", ftyp("qt  "), "video/quicktime"], ["mov sin ftyp", bytes(0, 0, 0, 8, "wide", 0, 0), "video/quicktime"], ["solo sonido", ftyp("M4A ", "isom"), null],
    ["html", bytes("<!doctype html>"), null], ["texto con «free»", bytes("The free one"), null], ["vacío", bytes(), null], ["un JPEG de dos bytes", bytes(0xff, 0xd8), null],
  ])("%s", (_n, b, sale) => expect(tipoReal(b)).toBe(sale));

  it.each<[string, Uint8Array, boolean]>([
    [P, png(), true], [P, bytes("<html><script>1</script>"), false], [P, jpeg(), false], [J, ftyp("heic"), false], ["application/pdf", bytes("<html>%PDF-"), false],
    [DOCX, ZIP, true], [DOCX, OLE, false], ["application/msword", OLE, true], ["application/vnd.ms-excel", bytes("<table>"), false], ["video/mp4", ftyp("isom"), true], ["video/mp4", ftyp("qt  "), false],
    ["text/plain;charset=utf-8", bytes("hola"), true], ["text/csv", bytes("a,b", 10), true], ["text/plain", bytes("a", 0, "b"), false], ["text/csv", bytes("%PDF-1.4"), false], ["text/plain", bytes(), false],
    ["image/svg+xml", bytes("<svg/>"), false], ["text/html", bytes("<p>"), false], ["", bytes("x"), false],
  ])("«%s» contra sus bytes (%#): %s", (t, b, sale) => expect(tipoCuadra(t, b)).toBe(sale));
});

describe("lo que una foto lleva de más", () => {
  const cola = (b: Uint8Array) => bytes(b, "algo detrás");
  const CASOS: [string, string, Uint8Array, string[]][] = [
    ["JPEG con el lugar en el EXIF", J, jpeg(APP1_EXIF()), ["exif"]], ["JPEG con XMP", J, jpeg(APP1_XMP), ["xmp"]],
    ["JPEG con de todo", J, cola(jpeg(APP1_EXIF(), APP1_XMP, segmento(0xed, "autor"), segmento(0xfe, "nota"), segmento(0xf3, "algo"), segmento(0xeb, "JP"), segmento(0xe2, "MPF\0"))), ["exif", "xmp", "iptc", "comentario", "texto", "cola"]],
    ["PNG con eXIf y tEXt", P, png(trozoPng("eXIf", exif()), trozoPng("tEXt", "Comment\x0010N")), ["exif", "texto"]],
    ["PNG con XMP, fecha y un trozo raro", P, cola(png(trozoPng("iTXt", "XML:com.adobe.xmp\0\0\0\0\0", XMP), trozoPng("tIME", 7, 234, 1, 1, 0, 0, 0), trozoPng("raRo", 1))), ["xmp", "texto", "cola"]],
    ["WebP con EXIF", W, webp(0x28, trozoWebp("EXIF", exif())), ["exif"]], ["WebP con XMP y otro trozo", W, cola(webp(0x24, trozoWebp("XMP ", XMP), trozoWebp("otro", "x"))), ["xmp", "texto", "cola"]],
    ["GIF con comentario y XMP", G, cola(gif(COMENTARIO_GIF, XMP_GIF)), ["comentario", "xmp", "cola"]],
  ];
  const IMAGEN: Record<string, Uint8Array> = { [J]: IMAGEN_JPEG, [P]: IDAT, [W]: VP8, [G]: CUADRO_GIF };
  it.each(CASOS)("%s: se detecta, y al quitarlo queda la misma imagen y ni rastro", (_n, t, b, que) => {
    const antes = b.slice();
    expect(hay(b, t)).toEqual(que);
    const s = sinMetadatos(b, t)!;
    expect(hay(s, t)).toEqual([]);
    expect([contiene(s, IMAGEN[t]), contiene(s, LUGAR), contiene(s, bytes("GPS")), contiene(s, bytes("10N")), contiene(s, bytes("detr"))]).toEqual([true, false, false, false, false]);
    if (t !== G) expect(contiene(s, bytes("perfil"))).toBe(true);
    expect(b).toEqual(antes);   // el original no se toca
    expect(tipoReal(s)).toBe(t);
  });
  it("queda byte a byte la foto que nunca los tuvo", () => {
    expect(sinMetadatos(jpeg(APP1_EXIF(), APP1_XMP), J)).toEqual(jpeg());
    expect(sinMetadatos(png(trozoPng("eXIf", exif())), P)).toEqual(png());
    expect(sinMetadatos(webp(0x2c, trozoWebp("EXIF", exif()), trozoWebp("XMP ", XMP)), W)).toEqual(webp(0x20));   // banderas y tamaño corregidos
    expect(sinMetadatos(gif(COMENTARIO_GIF, XMP_GIF), G)).toEqual(gif());
  });
  it("una limpia lo está, y se queda igual", () => {
    for (const [t, b] of [[J, jpeg()], [P, png()], [W, webp(0x20)], [G, gif()]] as const) { expect(estaLimpia(b, t)).toBe(true); expect(sinMetadatos(b, t)).toEqual(b); }
  });

  it("una foto guardada de lado: en JPEG queda el giro y nada más; en PNG y WebP no se puede", () => {
    const s = sinMetadatos(jpeg(APP1_EXIF(6)), J)!;
    expect(s.length).toBe(jpeg().length + 36);
    expect([hay(s, J), contiene(s, LUGAR), contiene(s, bytes(0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6))]).toEqual([[], false, true]);
    expect(sinMetadatos(s, J)).toEqual(s);
    expect(sinMetadatos(png(trozoPng("eXIf", exif(6))), P)).toBeNull();
    expect(sinMetadatos(webp(8, trozoWebp("EXIF", exif(6))), W)).toBeNull();
  });
  it("en ese EXIF de giro no cabe nada: un solo byte distinto ya cuenta como EXIF", () => {
    const s = sinMetadatos(jpeg(APP1_EXIF(6)), J)!, en = Array.from(s.keys()).find((i) => s[i] === 0xff && s[i + 1] === 0xe1)!;
    const otro = s.slice(); otro[en + 35] = 1;
    expect(hay(otro, J)).toEqual(["exif"]);
  });
  it("un EXIF que no se entiende: no se sabe cómo va girada, así que no", () => {
    expect(sinMetadatos(jpeg(segmento(0xe1, "Exif\0\0", "basura que no es un TIFF")), J)).toBeNull();
    expect(sinMetadatos(jpeg(APP1_EXIF(6), APP1_EXIF(8)), J)).toBeNull();
  });
  it("en un JPEG por pasadas, lo que va entre una y otra también se ve", () => {
    const b = bytes(jpeg().slice(0, -2), segmento(0xfe, "en medio"), IMAGEN_JPEG);
    expect(hay(b, J)).toEqual(["comentario"]);
    expect(sinMetadatos(b, J)).toEqual(bytes(jpeg().slice(0, -2), IMAGEN_JPEG));
    expect(contiene(sinMetadatos(b, J)!, ICC)).toBe(true);
  });

  it("cortada por cualquier sitio, no se sabe; y nunca se da por limpia ni se inventa una", () => {
    for (const [t, b] of [[J, jpeg(APP1_EXIF())], [P, png(trozoPng("eXIf", exif()))], [W, webp(8, trozoWebp("EXIF", exif()))], [G, gif(COMENTARIO_GIF, XMP_GIF)]] as const) {
      for (let n = 0; n < b.length; n++) { expect(metadatosDeFoto(b.slice(0, n), t), t + " " + n).toEqual({ se_sabe: false, hay: [] }); expect(sinMetadatos(b.slice(0, n), t)).toBeNull(); }
    }
  });
  it("un HEIC, algo que no es foto, o una foto con el tipo de otra: no se sabe", () => {
    for (const [b, t] of [[ftyp("heic"), "image/heic"], [bytes("%PDF-"), "application/pdf"], [jpeg(), P], [png(), J], [bytes("<html>"), P]] as const) expect(metadatosDeFoto(b, t).se_sabe).toBe(false);
  });
  it("bytes al azar no la cuelgan ni la hacen lanzar", () => {
    let s = 7; const azar = () => (s = (s * 48271) % 2147483647);
    for (const [t, base] of [[J, jpeg(APP1_EXIF())], [P, png()], [W, webp(0)], [G, gif(XMP_GIF)]] as const) for (let k = 0; k < 400; k++) {
      const b = base.slice(); for (let j = 0; j < 3; j++) b[azar() % b.length] = azar() & 255;
      const r = sinMetadatos(b, t);
      if (r) expect(estaLimpia(r, t)).toBe(true);
    }
  });
});

describe("un fichero hecho para dar trabajo", () => {
  /** cabeza + n veces el trozo + pie, sin pasar por listas. */
  const lleno = (cabeza: Uint8Array, trozo: Uint8Array, n: number, pie: Uint8Array) => {
    const b = new Uint8Array(cabeza.length + trozo.length * n + pie.length);
    b.set(cabeza); for (let k = 0; k < n; k++) b.set(trozo, cabeza.length + k * trozo.length); b.set(pie, b.length - pie.length);
    return b;
  };
  const enWebp = (b: Uint8Array) => { const n = b.length - 8; for (let k = 0; k < 4; k++) b[4 + k] = (n >>> (8 * k)) & 255; return b; };
  const CUADRO_WEBP = (n: number) => { const c = bytes("ANMF", 0, 0, 0, 0, Array(16).fill(0)), b = lleno(c, trozoWebp("ALPH"), n, VP8), d = b.length - 8; for (let k = 0; k < 4; k++) b[4 + k] = (d >>> (8 * k)) & 255; return b; };
  const J0 = jpeg(), P0 = png(), W0 = webp(0), G0 = gif(), enP = P0.length - IDAT.length - 12, enG = G0.length - CUADRO_GIF.length - 1;
  const con: Record<string, (trozo: Uint8Array, n: number) => Uint8Array> = {
    [J]: (x, n) => lleno(J0.slice(0, 2), x, n, J0.slice(2)), [P]: (x, n) => lleno(P0.slice(0, enP), x, n, P0.slice(enP)),
    [W]: (x, n) => enWebp(lleno(W0, x, n, bytes())), [G]: (x, n) => lleno(G0.slice(0, enG), x, n, G0.slice(enG)),
  };
  const N = 600_000;
  const TROZOS: [string, string, Uint8Array][] = [
    ["segmentos de JPEG vacíos", J, segmento(0xdd)], ["comentarios de JPEG vacíos", J, segmento(0xfe)], ["trozos de PNG vacíos", P, trozoPng("IDAT")], ["textos de PNG vacíos", P, trozoPng("tEXt")],
    ["trozos de WebP vacíos", W, trozoWebp("ALPH")], ["trozos de WebP de un byte", W, trozoWebp("otro", 1)], ["cuadros de GIF", G, CUADRO_GIF], ["comentarios de GIF vacíos", G, bytes(0x21, 0xfe, 0)],
  ];
  const rapido = <T,>(f: () => T): T => { const antes = performance.now(), r = f(); expect(performance.now() - antes).toBeLessThan(5000); return r; };   // holgado: con toda la suite a la vez, 24 MB tardan más de medio segundo; lo que prueba el tope son las vueltas contadas

  it.each(TROZOS)("%s: hasta el tope pasa por el recorrido; cientos de miles se cortan ahí, y rápido", (_n, t, x) => {
    expect(metadatosDeFoto(con[t](x, TOPE_DE_TROZOS - 20), t).se_sabe).toBe(true);
    const b = con[t](x, N);
    expect(b.length).toBeGreaterThan(1_500_000);
    let vueltas = 0;
    expect(rapido(() => recorreFoto(b, t, () => { vueltas++; return true; }))).toBe(false);
    expect(vueltas).toBe(TOPE_DE_TROZOS);
    expect(rapido(() => metadatosDeFoto(b, t))).toEqual({ se_sabe: false, hay: [] });
    expect(rapido(() => sinMetadatos(b, t))).toBeNull();
  });
  it("los trozos dentro de los cuadros de un WebP también tienen tope", () => {
    const de = (n: number) => enWebp(bytes(W0.slice(0, W0.length - VP8.length), CUADRO_WEBP(n)));
    expect(metadatosDeFoto(de(1000), W)).toEqual({ se_sabe: true, hay: [] });
    expect(metadatosDeFoto(de(TOPE_DE_TROZOS + 1), W).se_sabe).toBe(false);
  });
  it("lo que no cuenta como trozo (relleno, reinicios, sub-bloques) se salta de una pasada", () => {
    const M = 12_000_000, sinFin = IMAGEN_JPEG.slice(0, -2);
    const antesDeSos = J0.length - IMAGEN_JPEG.length;
    for (const x of [bytes(0xff, 0), bytes(0xff, 0xd0), bytes(0xff, 0xff)]) expect(rapido(() => metadatosDeFoto(lleno(bytes(J0.slice(0, antesDeSos), sinFin), x, M, bytes(0xff, 0xd9)), J).se_sabe)).toBe(true);
    expect(rapido(() => metadatosDeFoto(lleno(J0.slice(0, 2), bytes(0xff), M, J0.slice(2)), J).se_sabe)).toBe(true);
    expect(rapido(() => metadatosDeFoto(lleno(bytes(G0.slice(0, enG), CUADRO_GIF.slice(0, -1)), bytes(1, 7), M, bytes(0, 0x3b)), G).se_sabe)).toBe(true);
  });
  it("con longitudes cero o absurdas no da vueltas: no se sabe, y fuera", () => {
    const largoPng = (n: readonly number[]) => bytes(P0.slice(0, enP), n, "tEXt", 1, 2, 3, 4, P0.slice(enP)), largoWebp = (n: readonly number[]) => enWebp(bytes(W0, "otro", n));
    const FF = [255, 255, 255, 255], malos: [string, Uint8Array][] = [
      ...[[0, 0], [0, 1], [255, 255]].map((n): [string, Uint8Array] => [J, bytes(J0.slice(0, 2), 0xff, 0xfe, n, J0.slice(2))]), [J, bytes(J0.slice(0, 2), 0xff, 0x01, J0.slice(2))], [J, bytes(0xff, 0xd8, Array(5000).fill(0xff))],
      [P, largoPng(FF)], [P, largoPng([128, 0, 0, 0])], [P, lleno(P0.slice(0, enP), bytes(0), 5000, bytes())],
      [W, largoWebp(FF)], [W, largoWebp([0, 0, 0, 128])], [W, lleno(W0, bytes(0), 5000, bytes()).map((x, i) => (i === 5 ? 20 : x))], [W, bytes("RIFF", 0, 0, 0, 0, "WEBP", VP8)], [W, bytes("RIFF", FF, "WEBP", VP8)],
      [G, bytes(G0.slice(0, enG), 0x21, 0xfe, Array(5000).fill(255))], [G, bytes(G0.slice(0, enG), Array(5000).fill(0))], [G, bytes(G0.slice(0, enG), 0x2c, Array(3).fill(0))],
    ];
    for (const [k, [t, b]] of malos.entries()) { expect(rapido(() => metadatosDeFoto(b, t)), t + " " + k).toEqual({ se_sabe: false, hay: [] }); expect(sinMetadatos(b, t)).toBeNull(); }
    for (const [t, x] of [[P, trozoPng("tEXt")], [W, trozoWebp("otro")], [G, bytes(0x21, 0xfe, 0)]] as const) expect(sinMetadatos(con[t](x, 3), t), t).toEqual({ [P]: P0, [W]: W0, [G]: G0 }[t]);   // vacío, pero válido
  });
});
