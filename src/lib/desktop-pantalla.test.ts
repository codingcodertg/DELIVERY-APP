import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

// `desktop/` es CommonJS y vive fuera de `src`: se carga con `require` (igual que `desktop-protegidas.test.ts`).
const requerir = createRequire(import.meta.url);
type Fuente = { id: string; name: string };
const p = requerir("../../desktop/pantalla.js") as {
  AGENTE: string; LEE: string; PARA: string;
  seAtiende: (x: Record<string, unknown>) => boolean;
  opciones: (f: Fuente[] | null, propias?: string[]) => { pantallas: Fuente[]; ventanas: Fuente[] };
  elegida: (id: unknown, o: { pantallas: Fuente[]; ventanas: Fuente[] }) => Fuente | null;
  leeAviso: (x: unknown) => Record<string, string> | null;
  textos: (i: string) => Record<string, string>;
};
const lee = (f: string) => readFileSync("desktop/" + f, "utf8");

describe("compartir pantalla en la app de Windows", () => {
  it("solo una página nuestra, con un gesto, pidiendo vídeo y de una en una", () => {
    const bien = { nuestra: true, gesto: true, video: true, ocupado: false };
    expect(p.seAtiende(bien)).toBe(true);
    for (const mal of [{ nuestra: false }, { nuestra: undefined }, { gesto: false }, { gesto: undefined }, { video: false }, { ocupado: true }]) expect(p.seAtiende({ ...bien, ...mal })).toBe(false);
  });
  it("ofrece pantallas y ventanas con nombre, nunca las suyas, y solo acepta lo que ofreció", () => {
    const o = p.opciones([{ id: "window:1:0", name: "Excel" }, { id: "window:2:0", name: " " }, { id: "window:3:0", name: "Aviso" }, { id: "screen:0:0", name: "Screen" }], ["window:3:0"]);
    expect([o.pantallas.map((x) => x.id), o.ventanas.map((x) => x.id)]).toEqual([["screen:0:0"], ["window:1:0"]]);
    expect(p.elegida("window:1:0", o)?.name).toBe("Excel");
    expect(p.elegida("window:1:1", o)).toBeNull();
    for (const id of ["window:3:0", "window:99:0", null, undefined, {}]) expect(p.elegida(id, o)).toBeNull();
    expect(p.opciones(null)).toEqual({ pantallas: [], ventanas: [] });
  });
  it("una ventana nuestra se captura siempre por el sistema (:0): con :1 se vería aunque esté protegida", () => {
    const o = p.opciones([{ id: "window:77:1", name: "iFloor" }, { id: "window:88:1", name: "Aviso" }, { id: "screen:0:0", name: "S" }], ["window:88:1"]);
    expect([...o.ventanas, ...o.pantallas].map((x) => x.id)).toEqual(["window:77:0", "screen:0:0"]);
  });
  it("lo que dice la página llega como texto corto; si ya no comparte, null", () => {
    expect(p.leeAviso({ titulo: "a\n b".repeat(100), miran: null, boton: "Parar" })).toMatchObject({ miran: "", boton: "Parar" });
    expect(p.leeAviso({ titulo: "a".repeat(999) })!.titulo).toHaveLength(160);
    for (const x of [null, undefined, "x", {}]) expect(p.leeAviso(x)).toBeNull();
  });
  it("los textos existen en los dos idiomas", () => { expect(Object.keys(p.textos("es-MX")).sort()).toEqual(Object.keys(p.textos("en-US")).sort()); });
  it("nunca da sonido ni una página por dentro (se saltaría la protección de capturas), y sus ventanas van protegidas", () => {
    const s = lee("pantalla-ventanas.js");
    expect(s.match(/contesta\(\{.*\}\)/g)).toEqual(["contesta({ video: { id: f.id, name: f.name } })"]);
    expect(s).toContain("v.setContentProtection(true)");
    expect(s).not.toContain("setContentProtection(false)");
  });
  it("lo dice en su agente y todos sus ficheros van en el paquete", () => {
    expect(p.AGENTE).toMatch(/^IFloorPantalla\/\d+$/);
    expect(lee("main.js")).toContain("RTGHub/${app.getVersion()} ${AGENTE_DE_PANTALLA}");
    const { files } = (JSON.parse(lee("package.json")) as { build: { files: string[] } }).build;
    for (const f of ["pantalla.js", "pantalla-ventanas.js", "pantalla-preload.js", "pantalla-selector.html", "pantalla-aviso.html"]) expect(files).toContain(f);
  });
});
