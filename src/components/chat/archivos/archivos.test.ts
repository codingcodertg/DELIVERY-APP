import { readFileSync, readdirSync } from "node:fs";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cola, FalloAlPreparar, porSubir, type AccionDeCola, type ArchivoEnCola, type Preparado } from "@/lib/chat/adjuntos-de-pantalla";
import { ErrorDeChat, TAMANO_MAXIMO_DE_ARCHIVO, type Adjunto, type AdjuntoPorEnviar, type FuenteDelChat } from "@/lib/chat/contrato";
import { PrefsConIdioma } from "@/lib/prefs";
import { estaLimpia } from "@/lib/chat/bytes-de-archivo";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { BuscarMensajes } from "../buscar/BuscarMensajes";
import type { HUECOS } from "../HuecosDeLaParte2";
import { AdjuntosDelMensaje } from "./AdjuntosDelMensaje";
import { AdjuntosParaAdmin } from "./AdjuntosParaAdmin";
import { BotonDeAdjuntar } from "./BotonDeAdjuntar";
import { creaMemoria } from "./bytes";
import { APP1_EXIF, bytes, COMENTARIO_GIF, contiene, exif, ftyp, gif, jpeg, LUGAR, png, trozoPng, trozoWebp, webp, XMP_GIF } from "./fotos-de-prueba";
import { creaMotor } from "./motor";
import { preparaArchivo } from "./prepara";
import { noLoAbras } from "./soltar";
import { TiraDeArchivosPorEnviar } from "./TiraDeArchivosPorEnviar";

const respira = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };

describe("quien sube", () => {
  function monta(n: number) {
    let lista: readonly ArchivoEnCola[] = Array.from({ length: n }, (_, i) => porSubir(i + ".png", "image/png", new Blob(["x"]), String(i)));
    const cambia = (a: AccionDeCola) => { lista = cola(lista, a); };
    const van: { nombre: string; bien: (a: AdjuntoPorEnviar) => void; mal: (e: unknown) => void }[] = [];
    const prepara = vi.fn(async (a: Pick<Preparado, "blob" | "nombre" | "tipo">): Promise<Preparado> => ({ ...a, ancho: 1, alto: 1 }));
    const motor = creaMotor({ lee: () => lista, cambia, prepara, sube: (a) => new Promise((bien, mal) => van.push({ nombre: a.nombre, bien, mal })) });
    const sube = async (i: number) => { van[i].bien({ ruta: "c/" + van[i].nombre, nombre: van[i].nombre, tipo: "image/png", tamano: 1 }); await respira(); };
    return { motor, cambia, prepara, van, sube, estados: () => lista.map((x) => (x.enEspera ? "espera" : x.estado)), lista: () => lista };
  }
  it("de dos en dos: al terminar uno entra el siguiente, y cada uno sube una sola vez", async () => {
    const m = monta(4);
    m.motor.empuja(); m.motor.empuja(); await respira();
    expect([m.van.map((x) => x.nombre), m.estados()]).toEqual([["0.png", "1.png"], ["subiendo", "subiendo", "espera", "espera"]]);
    await m.sube(1);
    expect([m.van.map((x) => x.nombre), m.estados()]).toEqual([["0.png", "1.png", "2.png"], ["subiendo", "listo", "subiendo", "espera"]]);
    await m.sube(0); await m.sube(2); await m.sube(3);
    expect(m.estados()).toEqual(["listo", "listo", "listo", "listo"]);
    expect(m.van).toHaveLength(4);
  });
  it("uno que falla dice por qué; al reintentar sube otra vez sin volver a prepararse", async () => {
    const m = monta(1);
    m.motor.empuja(); await respira();
    m.van[0].mal(new ErrorDeChat("muy-seguido")); await respira();
    expect(m.lista()[0]).toMatchObject({ estado: "fallo", codigo: "muy-seguido" });
    m.cambia({ t: "reintenta", clave: "0" }); m.motor.empuja(); await respira();
    await m.sube(1);
    expect([m.estados(), m.prepara.mock.calls.length]).toEqual([["listo"], 1]);
  });
  it("uno que se quita a media subida deja el sitio al siguiente y no vuelve a la lista", async () => {
    const m = monta(3);
    m.motor.empuja(); await respira();
    m.cambia({ t: "quita", clave: "0" }); await m.sube(0);
    expect([m.lista().map((x) => x.clave), m.van.map((x) => x.nombre)]).toEqual([["1", "2"], ["0.png", "1.png", "2.png"]]);
  });
  it("si no se pudo preparar, o el servidor dice por qué, se dice y no se ofrece reintentar", async () => {
    const m = monta(2);
    m.prepara.mockRejectedValueOnce(new FalloAlPreparar("formato-de-iphone"));
    m.motor.empuja(); await respira();
    m.van[0].mal(Object.assign(new ErrorDeChat("no-valido"), { motivo: "tipo" })); await respira();
    expect([m.van.length, m.lista().map((x) => x.motivo)]).toEqual([1, ["formato-de-iphone", "tipo"]]);
    const html = pinta(createElement(TiraDeArchivosPorEnviar, { archivos: m.lista(), onCambia: () => {} }));
    for (const s of ["Envíala como JPG o PNG.", "El archivo no es lo que dice su nombre."]) expect(html).toContain(s);
    expect(html).not.toContain("Reintentar");
  });
  it("lo que ni preparado cabe no se sube", async () => {
    const m = monta(1), enorme = { size: TAMANO_MAXIMO_DE_ARCHIVO + 1, type: "image/png" } as Blob;
    m.prepara.mockResolvedValueOnce({ blob: enorme, nombre: "0.png", tipo: "image/png", ancho: 1, alto: 1 });
    m.motor.empuja(); await respira();
    expect([m.van.length, m.lista()[0].codigo]).toEqual([0, "no-valido"]);
    expect(pinta(createElement(TiraDeArchivosPorEnviar, { archivos: m.lista(), onCambia: () => {} }))).toContain("Pasa de 25 MB");
  });
  it("si el cuadro se fue, lo que termina después no toca la lista ni empieza otro", async () => {
    const m = monta(3);
    m.motor.empuja(); await respira();
    m.motor.para(); await m.sube(0);
    expect([m.estados(), m.van.length]).toEqual([["subiendo", "subiendo", "espera"], 2]);
  });
});

describe("preparar una foto (con un lienzo de mentira)", () => {
  afterEach(() => vi.unstubAllGlobals());
  /** guarda: los bytes que «pinta» el lienzo; null, uno que no puede. ancho 0: el navegador no sabe abrir la foto. */
  function navegador(ancho: number, alto: number, guarda: ((tipo: string) => Uint8Array | null) = (t) => (t === "image/png" ? png() : jpeg())) {
    const abrir = vi.fn(async () => { if (!ancho) throw new Error("no sabe"); return { width: ancho, height: alto, close: () => {} }; });
    vi.stubGlobal("createImageBitmap", abrir);
    vi.stubGlobal("Image", class { src = ""; decode() { return Promise.reject(new Error("no sabe")); } });
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: (f: (b: Blob | null) => void, type: string) => { const b = guarda(type); f(b && new Blob([b as BlobPart], { type })); } }) });
    return abrir;
  }
  const de = (nombre: string, tipo: string, b: Uint8Array) => ({ blob: new Blob([b as BlobPart], { type: tipo }), nombre, tipo });
  const dentro = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  const CON_LUGAR: [string, string, Uint8Array][] = [["a.jpg", "image/jpeg", jpeg(APP1_EXIF())], ["b.png", "image/png", png(trozoPng("eXIf", exif()))], ["c.webp", "image/webp", webp(8, trozoWebp("EXIF", exif()))]];
  const motivo = (p: Promise<unknown>) => p.then(() => "subió", (e: unknown) => (e as { motivo?: string }).motivo ?? e);

  it("una foto chica también se pinta de nuevo: la original, con el lugar, no sube", async () => {
    const abrir = navegador(800, 600);
    for (const [i, [n, t, b]] of CON_LUGAR.entries()) {
      const r = await preparaArchivo(de(n, t, b));
      expect(r).toMatchObject({ nombre: ["a.jpg", "b.png", "c.jpg"][i], tipo: ["image/jpeg", "image/png", "image/jpeg"][i], ancho: 800, alto: 600 });
      expect(await dentro(r.blob)).toEqual(t === "image/png" ? png() : jpeg());
    }
    expect(abrir).toHaveBeenCalledWith(expect.anything(), { imageOrientation: "from-image" });
  });
  it("una grande se reduce; un PDF y un video ni se miran", async () => {
    const abrir = navegador(4000, 3000);
    expect(await preparaArchivo(de("b.png", "image/png", png()))).toMatchObject({ nombre: "b.jpg", tipo: "image/jpeg", ancho: 2000, alto: 1500 });
    for (const x of [de("p.pdf", "application/pdf", bytes("%PDF-")), de("v.mp4", "video/mp4", ftyp("isom"))]) expect(await preparaArchivo(x)).toEqual({ ...x, ancho: null, alto: null });
    expect(abrir).toHaveBeenCalledTimes(1);
  });
  it("lo que el lienzo añade por su cuenta también se quita", async () => {
    navegador(800, 600, () => jpeg(APP1_EXIF()));
    expect(await dentro((await preparaArchivo(de("a.jpg", "image/jpeg", jpeg()))).blob)).toEqual(jpeg());
  });
  it.each([["no la abre", 0, (): null => null], ["la abre pero el lienzo no guarda", 800, (): null => null], ["la abre pero el lienzo lanza", 800, (): null => { throw new Error("sin memoria"); }], ["guarda algo que no se entiende", 800, () => bytes("basura")]] as const)(
    "si el navegador %s, nunca sale el lugar", async (_n, ancho, guarda) => {
      navegador(ancho, ancho, guarda);
      for (const [n, t, b] of CON_LUGAR) {
        const r = await preparaArchivo(de(n, t, b)).catch((e: { motivo?: string }) => e.motivo);
        if (typeof r === "string") { expect(r).toBe("no-se-puede-limpiar"); continue; }
        const s = await dentro(r!.blob);
        expect([r!.tipo, contiene(s, LUGAR), estaLimpia(s, t)]).toEqual([t, false, true]);
      }
    });
  it("sin abrirse, se limpian sus propios bytes; si no se puede, no sube", async () => {
    navegador(0, 0);
    expect(await dentro((await preparaArchivo(de("a.jpg", "image/jpeg", jpeg(APP1_EXIF())))).blob)).toEqual(jpeg());
    for (const [t, b] of [["image/jpeg", jpeg(APP1_EXIF()).slice(0, -4)], ["image/png", png(trozoPng("eXIf", exif(6)))], ["image/png", bytes("<html>")]] as const) expect(await motivo(preparaArchivo(de("x", t, b)))).toBe("no-se-puede-limpiar");
  });
  it("un HEIC que no se abre no sube, tampoco disfrazado de .jpg; si se abre, sale en JPEG; y nunca sale un HEIC", async () => {
    const heic = de("x.heic", "image/heic", ftyp("heic", "mif1"));
    navegador(0, 0);
    expect([await motivo(preparaArchivo(heic)), await motivo(preparaArchivo(de("x.jpg", "image/jpeg", ftyp("heic", "mif1"))))]).toEqual(["formato-de-iphone", "formato-de-iphone"]);
    navegador(800, 600);
    expect(await preparaArchivo(heic)).toMatchObject({ nombre: "x.jpg", tipo: "image/jpeg" });
    navegador(800, 600, () => null);
    expect(await motivo(preparaArchivo(heic))).toBe("no-se-puede-limpiar");
  });
  it("un GIF no se repinta: se queda igual, o sin lo que le sobra, o no sube", async () => {
    navegador(300, 200, () => { throw new Error("no se pinta"); });
    const limpio = de("g.gif", "image/gif", gif());
    expect(await preparaArchivo(limpio)).toEqual({ ...limpio, ancho: 300, alto: 200 });
    expect(await dentro((await preparaArchivo(de("g.gif", "image/gif", gif(COMENTARIO_GIF, XMP_GIF)))).blob)).toEqual(gif());
    expect(await motivo(preparaArchivo(de("g.gif", "image/gif", gif().slice(0, -1))))).toBe("no-se-puede-limpiar");
  });
});

it("soltar un archivo donde nadie lo recoge no lo abre encima del chat", () => {
  const e = (dentroDelChat: boolean, tipos = ["Files"], defaultPrevented = false) => ({ defaultPrevented, dataTransfer: { types: tipos, dropEffect: "copy" }, preventDefault: vi.fn(), target: { closest: (s: string) => (s === ".chat-marco" && dentroDelChat ? {} : null) } });
  const corta = (x: ReturnType<typeof e>) => { noLoAbras(x as unknown as DragEvent); return x.preventDefault.mock.calls.length === 1 && x.dataTransfer.dropEffect === "none"; };
  expect([corta(e(true)), corta(e(false)), corta(e(true, ["text/plain"])), corta(e(true, ["Files"], true))]).toEqual([true, false, false, false]);
});

describe("los bytes en memoria", () => {
  it("la misma ruta se baja una vez; un fallo no se guarda; con el tope se van los más viejos", async () => {
    const descargarArchivo = vi.fn(async (ruta: string) => { if (ruta === "mal") throw new ErrorDeChat("sin-permiso"); return new Blob(["x".repeat(40)]); });
    const de = creaMemoria(100), fuente = { descargarArchivo };
    await Promise.all([de(fuente, "a"), de(fuente, "a")]); await de(fuente, "b"); await de(fuente, "a");
    expect(descargarArchivo).toHaveBeenCalledTimes(2);
    await de(fuente, "c"); await respira();   // 120 > 100: se va «b», la que hace más que nadie pide
    await de(fuente, "a"); await de(fuente, "c");
    expect(descargarArchivo).toHaveBeenCalledTimes(3);
    await de(fuente, "b");
    expect(descargarArchivo).toHaveBeenCalledTimes(4);
    await expect(de(fuente, "mal")).rejects.toThrow(); await respira(); await expect(de(fuente, "mal")).rejects.toThrow();
    expect(descargarArchivo).toHaveBeenCalledTimes(6);
  });
});

const fuente = { descargarArchivo: vi.fn(), subirArchivo: vi.fn(), capacidades: vi.fn(), admin: { adjuntos: vi.fn(), descargarArchivo: vi.fn() } };
const F = fuente as unknown as FuenteDelChat;
const pinta = (x: ReactNode, lang: "es" | "en" = "es", telefono = false) => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as ComponentProps<typeof PrefsConIdioma>,
  createElement(ProveedorDelEntorno, { value: { telefono } as Entorno }, x)));
const adj = (id: string, nombre: string, tipo: string, mas: Partial<Adjunto> = {}): Adjunto =>
  ({ id, mensaje_id: "m", conversacion_id: "c", subido_por: "p", ruta: "c/" + id, nombre, tipo, tamano: 2048, ancho: 2000, alto: 1000, creado_en: "2026-12-26T18:00:00Z", orden: 0, ...mas });

describe("pintado", () => {
  it("una foto reserva su hueco sin pedir nada; lo demás es una ficha con nombre, tamaño y Descargar", () => {
    const html = pinta(createElement(AdjuntosDelMensaje, { mensajeId: "m", fuente: F, adjuntos: [adj("1", "piso.jpg", "image/jpeg"), adj("2", "<i>lista</i>.pdf", "application/pdf")] }));
    expect(html).toContain("width:360px;aspect-ratio:360 / 180");
    expect(html).toContain('aria-label="Ver piso.jpg"');
    expect(html).toContain("&lt;i&gt;lista&lt;/i&gt;.pdf");
    expect(html).toContain("2 KB");
    expect(html).toContain("Descargar");
    expect(html).not.toMatch(/<img|href=|c\/1/);
    expect(fuente.descargarArchivo).not.toHaveBeenCalled();
  });
  it("diez fotos: seis y «+4»; un HEIC va como ficha", () => {
    const html = pinta(createElement(AdjuntosDelMensaje, { mensajeId: "m", fuente: F, adjuntos: [...Array.from({ length: 10 }, (_, i) => adj("f" + i, i + ".png", "image/png")), adj("h", "x.heic", "image/heic")] }));
    expect(html.match(/chat-foto-hueco/g)).toHaveLength(6);
    expect(html).toContain("+4");
    expect(html.match(/class="chat-archivo"/g)).toHaveLength(1);
  });
  it("la tira dice cómo va cada uno, en los dos idiomas", () => {
    const x = (clave: string, mas: Partial<ArchivoEnCola>): ArchivoEnCola => ({ ...porSubir(clave + ".pdf", "application/pdf", new Blob(["x"]), clave), ...mas });
    const archivos = [x("a", { enEspera: true }), x("b", { enEspera: false }), x("c", { estado: "listo", enEspera: false }), x("d", { estado: "fallo", codigo: "sin-conexion" }), x("e", { estado: "fallo", codigo: "no-valido" })];
    const html = pinta(createElement(TiraDeArchivosPorEnviar, { archivos, onCambia: () => {} }));
    for (const s of ["En espera", "Subiendo…", "No se subió", 'aria-label="Quitar c.pdf"']) expect(html).toContain(s);
    expect(html.match(/>Reintentar</g)).toHaveLength(1);
    expect(pinta(createElement(TiraDeArchivosPorEnviar, { archivos, onCambia: () => {} }), "en")).toContain("Waiting");
  });
  it("bajo un video por enviar se dice que va tal cual; bajo una foto, no", () => {
    const uno = (tipo: string) => pinta(createElement(TiraDeArchivosPorEnviar, { archivos: [porSubir("x", tipo, new Blob(["x"]), "x")], onCambia: () => {} }));
    expect(uno("video/mp4")).toContain("pueden incluir dónde se grabaron");
    expect(uno("image/png")).not.toContain("se grabaron");
  });
  it("el «+»: un menú, con sus tres maneras de elegir archivos. Ni HTML ni SVG en lo que se ofrece", () => {
    const b = (telefono: boolean) => pinta(createElement(BotonDeAdjuntar, { conversacionId: "c", archivos: [], onCambia: () => {}, fuente: F, entradas: () => null }), "es", telefono);
    for (const x of ['aria-haspopup="menu"', 'aria-label="Añadir al mensaje"', 'capture="environment"']) { expect(b(false)).toContain(x); expect(b(true)).toContain(x); }
    expect(b(false)).not.toMatch(/svg\+xml|text\/html/);
  });
  it("sin la capacidad no se pinta nada", () => {
    for (const x of [
      createElement(AdjuntosDelMensaje, { hay: false, mensajeId: "m", fuente: F, adjuntos: [adj("1", "a.png", "image/png")] }),
      createElement(TiraDeArchivosPorEnviar, { hay: false, archivos: [porSubir("a", "image/png", new Blob(["x"]), "a")], onCambia: () => {} }),
      createElement(AdjuntosParaAdmin, { hay: false, conversacionId: "c", fuente: F }), createElement(AdjuntosParaAdmin, { conversacionId: "c", fuente: F }),
    ]) expect(pinta(x)).toBe("");
    // El «+» se queda, para órdenes y rutas, pero sin nada con que elegir archivos.
    const mas = pinta(createElement(BotonDeAdjuntar, { hay: false, conversacionId: "c", archivos: [], onCambia: () => {}, fuente: F, entradas: () => null }));
    expect(mas).toContain('aria-haspopup="menu"');
    expect(mas).not.toContain("type=\"file\"");
  });
  it("al administrador no se le pide nada hasta que abre la lista", () => {
    expect(pinta(createElement(AdjuntosParaAdmin, { hay: true, conversacionId: "c", fuente: F }))).toContain('aria-expanded="false"');
    expect([fuente.admin.adjuntos, fuente.admin.descargarArchivo].some((f) => f.mock.calls.length)).toBe(false);
  });
  it("caben en los huecos de la pantalla", () => {
    const enSuSitio: typeof HUECOS = { AdjuntosDelMensaje, BotonDeAdjuntar, TiraDeArchivos: TiraDeArchivosPorEnviar, BuscarMensajes };   // lo comprueba tsc
    expect(Object.values(enSuSitio).every((x) => typeof x === "function")).toBe(true);
  });
  it("puerta: ni HTML crudo, ni pestañas, ni enlaces al almacén, ni nada guardado en el navegador", () => {
    const dir = "src/components/chat/archivos/";
    for (const f of readdirSync(dir).filter((x) => /\.tsx?$/.test(x) && !x.includes(".test."))) {
      expect(readFileSync(dir + f, "utf8"), f).not.toMatch(/innerHTML|window\.open|<iframe|<object|localStorage|sessionStorage|setInterval\(|getPublicUrl|createSignedUrl|addListener\(/i);
    }
  });
});
