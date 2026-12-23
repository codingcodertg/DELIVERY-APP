import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// `desktop/pestanas.js` es CommonJS (lo carga Electron); se prueba tal cual lo usa `main.js`.
const requerir = createRequire(import.meta.url);
const P = requerir("../../desktop/pestanas.js") as any;

const INICIO = "https://rtg-hub.vercel.app/home";
const esNuestro = (u: string) => u.startsWith("https://rtg-hub.vercel.app/");
const llena = () => {
  let e = P.crear(INICIO);
  for (let i = 0; i < 5; i++) e = P.nueva(e, `https://rtg-hub.vercel.app/p${i}`).estado;
  return e;
};

describe("estado de pestañas", () => {
  it("nace con la principal activa", () => {
    const e = P.crear(INICIO);
    expect(e.pestanas).toHaveLength(1);
    expect(e.pestanas[0]).toMatchObject({ principal: true, url: INICIO });
    expect(e.activa).toBe(e.pestanas[0].id);
  });

  it("abre al final y la activa; o junto a la de origen sin activarla", () => {
    let e = P.crear(INICIO);
    const a = P.nueva(e, INICIO + "?a");
    e = a.estado;
    expect(e.activa).toBe(a.id);
    const b = P.nueva(e, INICIO + "?b", { activar: false, junto: 1 });
    expect(b.estado.pestanas.map((p: { url: string }) => p.url)).toEqual([INICIO, INICIO + "?b", INICIO + "?a"]);
    expect(b.estado.activa).toBe(a.id);
  });

  it("límite de 6: la séptima no se abre y avisa", () => {
    const e = llena();
    expect(e.pestanas).toHaveLength(P.LIMITE);
    expect(P.LIMITE).toBe(6);
    const r = P.nueva(e, INICIO);
    expect(r.lleno).toBe(true);
    expect(r.id).toBeNull();
    expect(r.estado).toBe(e);
  });

  it("la principal no se cierra; cerrar la activa pasa a la de la derecha, o a la de la izquierda si era la última", () => {
    let e = llena();
    expect(P.cerrar(e, e.pestanas[0].id)).toBe(e);
    const [, , tercera, cuarta] = e.pestanas;
    e = P.activar(e, tercera.id);
    e = P.cerrar(e, tercera.id);
    expect(e.activa).toBe(cuarta.id);
    const ultima = e.pestanas[e.pestanas.length - 1];
    e = P.cerrar(P.activar(e, ultima.id), ultima.id);
    expect(e.activa).toBe(e.pestanas[e.pestanas.length - 1].id);
  });

  it("Ctrl+Tab da la vuelta; Ctrl+1..8 por posición; Ctrl+9 la última", () => {
    let e = llena();
    e = P.activar(e, e.pestanas[5].id);
    expect(P.vecina(e, 1)).toBe(e.pestanas[0].id);
    expect(P.vecina(P.activar(e, e.pestanas[0].id), -1)).toBe(e.pestanas[5].id);
    expect(P.porNumero(e, 2)).toBe(e.pestanas[1].id);
    expect(P.porNumero(e, 8)).toBeNull();
    expect(P.porNumero(e, 9)).toBe(e.pestanas[5].id);
  });

  it("reordenar: nada pasa delante de la principal y ella no se mueve", () => {
    const e = llena();
    const ids = e.pestanas.map((p: { id: number }) => p.id);
    expect(P.mover(e, ids[0], 3)).toBe(e);
    expect(P.mover(e, ids[4], 0).pestanas.map((p: { id: number }) => p.id)).toEqual([ids[0], ids[4], ids[1], ids[2], ids[3], ids[5]]);
    expect(P.mover(e, ids[1], 99).pestanas.map((p: { id: number }) => p.id)).toEqual([ids[0], ids[2], ids[3], ids[4], ids[5], ids[1]]);
  });

  it("1.7.4: con memoria libre, una pestaña de fondo no se duerme nunca, lleve lo que lleve sin usarse", () => {
    const e = llena();
    for (const ms of [5 * 60_000, P.DORMIR_MS, 24 * 60 * 60_000]) {
      expect(P.aDormir(e, ms, 16_000)).toEqual([]);
      expect(P.aDormir(e, ms, P.MEMORIA_MINIMA_MB)).toEqual([]);
    }
    expect(P.aDormir(e, 24 * 60 * 60_000, undefined)).toEqual([]);   // sin medida de memoria, no se duerme
    expect(P.aDormir(e, 24 * 60 * 60_000, NaN)).toEqual([]);
  });

  it("sin memoria libre: una sola, la más olvidada, tras una hora; nunca la principal ni la activa", () => {
    const poca = P.MEMORIA_MINIMA_MB - 1;
    let e = P.crear(INICIO);
    e = P.nueva(e, INICIO + "?a", { ahora: 20 }).estado;
    e = P.nueva(e, INICIO + "?b", { ahora: 10 }).estado;
    e = P.nueva(e, INICIO + "?c", { ahora: 0, activar: true }).estado;
    const [, a, b] = e.pestanas;
    expect(P.DORMIR_MS).toBe(60 * 60_000);
    expect(P.aDormir(e, P.DORMIR_MS - 1, poca)).toEqual([]);
    expect(P.aDormir(e, P.DORMIR_MS + 20, poca)).toEqual([b.id]);
    e = P.actualiza(e, b.id, { dormida: true });
    expect(P.aDormir(e, P.DORMIR_MS + 20, poca)).toEqual([a.id]);
    e = P.actualiza(e, a.id, { dormida: true });
    expect(P.aDormir(e, 10 * P.DORMIR_MS, poca)).toEqual([]);
    expect(P.activar(e, a.id, 5).pestanas[1]).toMatchObject({ dormida: false, ultimaVez: 5 });
  });

  it("main.js le pasa la memoria libre de verdad y respeta el cronómetro", () => {
    const main = readFileSync("desktop/main.js", "utf8");
    expect(main).toContain("aDormir(estado, Date.now(), os.freemem() / 1048576)");
    expect(main).toContain("!!window.__rtgSanarEscucha");
  });
});

describe("persistencia", () => {
  it("guarda solo URLs y cuál estaba activa, y vuelve igual", () => {
    let e = llena();
    e = P.activar(e, e.pestanas[3].id);
    const g = P.paraGuardar(e);
    expect(Object.keys(g).sort()).toEqual(["activa", "urls"]);
    const r = P.desdeGuardado(JSON.parse(JSON.stringify(g)), esNuestro, INICIO);
    expect(r.pestanas.map((p: { url: string }) => p.url)).toEqual(g.urls);
    expect(r.activa).toBe(r.pestanas[3].id);
    expect(r.pestanas[0]).toMatchObject({ principal: true, dormida: false });
    expect(r.pestanas.slice(1).every((p: { dormida: boolean }) => p.dormida)).toBe(true);
  });

  it("desconfía del fichero: fuera lo que no es nuestro, lo que no es http(s) y lo que pasa de 6", () => {
    const urls = ["https://evil.example/x", "javascript:alert(1)", 42, ...Array.from({ length: 9 }, (_, i) => `https://rtg-hub.vercel.app/q${i}`)];
    const r = P.desdeGuardado({ urls, activa: 99 }, esNuestro, INICIO);
    expect(r.pestanas).toHaveLength(6);
    expect(r.pestanas[0].url).toBe(INICIO);
    expect(r.pestanas.every((p: { url: string }) => esNuestro(p.url))).toBe(true);
    expect(r.activa).toBe(r.pestanas[0].id);
  });

  it("sin fichero, o roto: solo la principal en el inicio", () => {
    for (const g of [null, undefined, {}, { urls: "x" }]) {
      const r = P.desdeGuardado(g, esNuestro, INICIO);
      expect(r.pestanas.map((p: { url: string }) => p.url)).toEqual([INICIO]);
    }
  });
});

describe("reglas sueltas", () => {
  it("modo pestañas solo si el sitio dijo admin y no está apagado", () => {
    expect(P.modoAlArrancar(null)).toBe(false);
    expect(P.modoAlArrancar({})).toBe(false);
    expect(P.modoAlArrancar({ admin: false, activado: true })).toBe(false);
    expect(P.modoAlArrancar({ admin: true })).toBe(true);
    expect(P.modoAlArrancar({ admin: true, activado: false })).toBe(false);
  });

  it("solo _blank / Ctrl+clic van a pestaña; un window.open con medidas sigue siendo ventana", () => {
    expect(P.vaAPestana("foreground-tab")).toBe(true);
    expect(P.vaAPestana("background-tab")).toBe(true);
    expect(P.vaAPestana("new-window")).toBe(false);
    expect(P.vaAPestana("default")).toBe(false);
  });

  it("el título de la pestaña quita el «RTG Hub |» repetido", () => {
    expect(P.tituloDePestana("RTG Hub | Order & Dispatch")).toBe("Order & Dispatch");
    expect(P.tituloDePestana("RTG Hub")).toBe("RTG Hub");
    expect(P.tituloDePestana("")).toBe("RTG Hub");
  });

  it("el instalador lleva los ficheros de las pestañas y la versión es 1.7.6", () => {
    const pkg = JSON.parse(readFileSync("desktop/package.json", "utf8"));
    for (const f of ["pestanas.js", "pestanas-preload.js", "pestanas-barra.html"]) expect(pkg.build.files).toContain(f);
    expect(pkg.version).toBe("1.7.6");
  });

  it("el origen de confianza se aprende de INICIO, no de la URL guardada de la principal", () => {
    const main = readFileSync("desktop/main.js", "utf8");
    expect(main).toContain("if (p.principal && p.url !== INICIO) {");
    expect(main).toContain("wc.loadURL(INICIO, { userAgent: ua });");
    // y lo guardado ajeno ni siquiera llega: desdeGuardado lo descarta
    const r = P.desdeGuardado({ urls: ["https://evil.example/home", INICIO + "x"], activa: 0 }, esNuestro, INICIO);
    expect(r.pestanas[0].url).toBe(INICIO);
    expect(r.pestanas.every((p: { url: string }) => esNuestro(p.url))).toBe(true);
  });

  it("cerrar la activa puede dejar activa una dormida: main.js la despierta", () => {
    let e = P.desdeGuardado({ urls: [INICIO, INICIO + "a", INICIO + "b"], activa: 2 }, esNuestro, INICIO);
    e = P.cerrar(e, e.pestanas[2].id);
    expect(e.pestanas.find((p: { id: number }) => p.id === e.activa).dormida).toBe(true);
    expect(readFileSync("desktop/main.js", "utf8")).toContain("if (!vistas.has(estado.activa)) {");
  });

  it("el hub sigue sin preload: solo la ventana en modo pestañas (la barra) lo lleva", () => {
    const main = readFileSync("desktop/main.js", "utf8");
    expect(main).toContain('...(conPestanas ? { preload: path.join(__dirname, "pestanas-preload.js") } : {})');
    expect(main.match(/preload:/g)).toHaveLength(1);
  });
});

describe("descanso del fichaje (1.7.1)", () => {
  it("sin bloqueo no hay pestaña de descanso", () => {
    expect(P.pestanaDelDescanso(llena(), [])).toBeNull();
    expect(P.pestanaDelDescanso(llena(), [99])).toBeNull();
  });
  it("la activa si lo muestra; si no, la principal; si no, la primera que lo tenga", () => {
    const e = llena();
    expect(P.pestanaDelDescanso(e, [1, e.activa])).toBe(e.activa);
    expect(P.pestanaDelDescanso(e, [3, 1])).toBe(1);
    expect(P.pestanaDelDescanso(e, [3])).toBe(3);
  });
  it("la barra desaparece en descanso o plegado y vuelve al terminar", () => {
    expect(P.altoDeBarra(34)).toBe(34);
    expect(P.altoDeBarra(34, { descanso: true })).toBe(0);
    expect(P.altoDeBarra(34, { plegado: true })).toBe(0);
  });
  it("main.js tapa todo durante el descanso", () => {
    const main = readFileSync(new URL("../../desktop/main.js", import.meta.url), "utf8");
    expect(main).toContain("altoDeBarra(ALTO_BARRA, { plegado, descanso })");
    expect(main).toContain("[data-bloqueo-del-hub]");
    expect(main).toMatch(/plegado \|\| descanso \|\| enLogin\(\) \|\| !input\.control/);
  });
});
