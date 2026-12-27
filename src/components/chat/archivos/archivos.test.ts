import { readFileSync, readdirSync } from "node:fs";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cola, porSubir, type AccionDeCola, type ArchivoEnCola, type Preparado } from "@/lib/chat/adjuntos-de-pantalla";
import { ErrorDeChat, TAMANO_MAXIMO_DE_ARCHIVO, type Adjunto, type AdjuntoPorEnviar, type FuenteDelChat } from "@/lib/chat/contrato";
import { PrefsConIdioma } from "@/lib/prefs";
import { ProveedorDelEntorno, type Entorno } from "../Comunes";
import { BuscarMensajes } from "../buscar/BuscarMensajes";
import type { HUECOS } from "../HuecosDeLaParte2";
import { AdjuntosDelMensaje } from "./AdjuntosDelMensaje";
import { AdjuntosParaAdmin } from "./AdjuntosParaAdmin";
import { BotonDeAdjuntar } from "./BotonDeAdjuntar";
import { creaMemoria } from "./bytes";
import { creaMotor } from "./motor";
import { preparaArchivo } from "./prepara";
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
  function navegador(ancho: number, alto: number, guarda = true) {
    const abrir = vi.fn(async () => ({ width: ancho, height: alto, close: () => {} }));
    vi.stubGlobal("createImageBitmap", abrir);
    vi.stubGlobal("document", { createElement: () => ({ getContext: () => ({ fillRect() {}, drawImage() {} }), toBlob: (f: (b: Blob | null) => void, type: string) => f(guarda ? new Blob(["una copia mas larga que la original"], { type }) : null) }) });
    return abrir;
  }
  const de = (nombre: string, tipo: string) => ({ blob: new Blob(["orig"], { type: tipo }), nombre, tipo });
  it("una foto chica también sale nueva, aunque pese más: la original, con sus metadatos, no sube", async () => {
    const abrir = navegador(800, 600);
    for (const [n, t, nombre, tipo] of [["a.jpg", "image/jpeg", "a.jpg", "image/jpeg"], ["b.png", "image/png", "b.png", "image/png"], ["c.webp", "image/webp", "c.jpg", "image/jpeg"]]) {
      const x = de(n, t), r = await preparaArchivo(x);
      expect(r).toMatchObject({ nombre, tipo, ancho: 800, alto: 600 });
      expect(r.blob).not.toBe(x.blob);
    }
    expect(abrir).toHaveBeenCalledWith(expect.anything(), { imageOrientation: "from-image" });
  });
  it("una grande se reduce; un GIF solo se mide; un PDF ni se abre", async () => {
    const abrir = navegador(4000, 3000);
    expect(await preparaArchivo(de("b.png", "image/png"))).toMatchObject({ nombre: "b.jpg", tipo: "image/jpeg", ancho: 2000, alto: 1500 });
    const gif = de("g.gif", "image/gif"), pdf = de("p.pdf", "application/pdf");
    expect(await preparaArchivo(gif)).toEqual({ ...gif, ancho: 4000, alto: 3000 });
    expect(await preparaArchivo(pdf)).toEqual({ ...pdf, ancho: null, alto: null });
    expect(abrir).toHaveBeenCalledTimes(2);
  });
  it("si se abrió pero no se pudo guardar, falla: no sube la original", async () => {
    navegador(800, 600, false);
    await expect(preparaArchivo(de("a.jpg", "image/jpeg"))).rejects.toThrow();
  });
  it("lo que el navegador no sabe abrir sube como está", async () => {
    vi.stubGlobal("createImageBitmap", async () => { throw new Error("no"); });
    const x = de("x.heic", "image/heic");
    expect((await preparaArchivo(x)).blob).toBe(x.blob);
  });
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
  it("el botón: en la computadora abre los archivos; en el teléfono pregunta de dónde. Ni HTML ni SVG en lo que se ofrece", () => {
    const b = (telefono: boolean) => pinta(createElement(BotonDeAdjuntar, { conversacionId: "c", archivos: [], onCambia: () => {}, fuente: F }), "es", telefono);
    expect(b(false)).toContain('aria-label="Adjuntar archivos"');
    expect(b(false)).not.toContain("aria-haspopup");
    expect(b(true)).toContain('aria-haspopup="menu"');
    expect(b(true)).toContain('capture="environment"');
    expect(b(false)).not.toMatch(/svg\+xml|text\/html/);
  });
  it("sin la capacidad no se pinta nada", () => {
    for (const x of [
      createElement(AdjuntosDelMensaje, { hay: false, mensajeId: "m", fuente: F, adjuntos: [adj("1", "a.png", "image/png")] }),
      createElement(BotonDeAdjuntar, { hay: false, conversacionId: "c", archivos: [], onCambia: () => {}, fuente: F }),
      createElement(TiraDeArchivosPorEnviar, { hay: false, archivos: [porSubir("a", "image/png", new Blob(["x"]), "a")], onCambia: () => {} }),
      createElement(AdjuntosParaAdmin, { hay: false, conversacionId: "c", fuente: F }), createElement(AdjuntosParaAdmin, { conversacionId: "c", fuente: F }),
    ]) expect(pinta(x)).toBe("");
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
