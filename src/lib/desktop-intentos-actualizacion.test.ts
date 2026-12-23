import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const m = require("../../desktop/intentos-actualizacion.js") as any;
const tienda = require("../../desktop/tienda.js") as any;

/** Un actualizacion.log como lo escribe main.js: «<fecha> v<versión> <texto>». */
const log = (...l: [string, string][]) => l.map(([v, t], i) => `2026-12-1${i % 10}T10:00:00.000Z v${v} ${t}`).join("\n");

describe("desktop: una actualización que no se instala no hace bucle", () => {
  it("si la versión subió, el intento salió bien y se limpia", () => {
    const e = m.registraIntento(null, "1.7.2");
    const r = m.alArrancar(e, "1.7.2", "");
    expect(r.fallo).toBe(false);
    expect(r.estado.version).toBeNull();
  });
  it("1.7.2: UN fallo basta: misma versión tras un intento = bloqueada para siempre (esa versión)", () => {
    const e = m.registraIntento(null, "1.7.2");
    const r = m.alArrancar(e, "1.6.7", "");
    expect(r).toMatchObject({ fallo: true, bloqueada: true });
    expect(m.puedeInstalar(r.estado, "1.7.2")).toBe(false);
    // un arranque más sin intento no cuenta otro fallo, y sigue bloqueada
    const r2 = m.alArrancar(r.estado, "1.6.7", "");
    expect(r2).toMatchObject({ fallo: false, bloqueada: true });
    expect(m.puedeInstalar(r2.estado, "1.7.2")).toBe(false);
    // una versión más nueva no hereda el bloqueo: se ofrece (una vez)
    expect(m.puedeInstalar(r.estado, "1.7.3")).toBe(true);
    expect(m.registraIntento(r.estado, "1.7.3")).toMatchObject({ version: "1.7.3", fallos: 0, enCurso: true, bloqueada: false });
  });
  it("un estado viejo (1.6.8–1.7.1, con pausaHasta) que ya contaba un fallo queda bloqueado", () => {
    expect(m.puedeInstalar({ version: "1.7.2", fallos: 1, enCurso: false, pausaHasta: 0 }, "1.7.2")).toBe(false);
  });
  it("sin marcador, el registro basta: «instalando X» y luego «arranca» con una versión menor = fallo", () => {
    const texto = log(["1.6.7", "arranca (control inteligente: activo)"], ["1.6.7", "bajada 1.7.2"], ["1.6.7", "instalando 1.7.2"], ["1.6.7", "arranca (control inteligente: activo)"]);
    expect(m.fallosDesdeLog(texto)).toBe("1.7.2");
    const r = m.alArrancar(null, "1.6.7", texto);
    expect(r).toMatchObject({ fallo: true, bloqueada: true });
    expect(r.estado.version).toBe("1.7.2");
    // al arrancar otra vez, ya contado: no suma otro fallo
    const otra = texto + "\n" + log(["1.6.7", "arranca (control inteligente: activo)"]);
    expect(m.alArrancar(r.estado, "1.6.7", otra)).toMatchObject({ fallo: false, bloqueada: true });
  });
  it("el registro de una instalación que SÍ subió la versión no es fallo", () => {
    const texto = log(["1.7.1", "instalando 1.7.2"], ["1.7.2", "arranca (control inteligente: apagado)"]);
    expect(m.fallosDesdeLog(texto)).toBeNull();
    expect(m.alArrancar(null, "1.7.2", texto).fallo).toBe(false);
  });
  it("un «instalando» sin «arranca» detrás (aún no se ha vuelto a abrir) no es fallo todavía", () => {
    expect(m.fallosDesdeLog(log(["1.6.7", "arranca"], ["1.6.7", "instalando 1.7.2"]))).toBeNull();
  });
  it("marcador y registro hablan del mismo intento: cuenta una sola vez", () => {
    const e = m.registraIntento(null, "1.7.2");
    const texto = log(["1.6.7", "instalando 1.7.2"], ["1.6.7", "arranca"]);
    const r = m.alArrancar(e, "1.6.7", texto);
    expect(r.estado.fallos).toBe(1);
  });
  it("estado o registro rotos o vacíos no rompen", () => {
    expect(m.alArrancar("basura", "1.6.6", undefined).fallo).toBe(false);
    expect(m.alArrancar(null, "1.6.6", "líneas\nsin formato").fallo).toBe(false);
    expect(m.puedeInstalar(undefined, "1.6.7")).toBe(true);
  });
  it("sin ficha en la Store: ni botón ni consejo de la Store; solo el instalador oficial y cerrar", () => {
    for (const idioma of ["es-MX", "en-US"]) {
      const a = m.avisoBloqueo("1.7.2", idioma);
      expect(a.acciones).toEqual(["instalador", "cerrar"]);
      expect(a.buttons).toHaveLength(2);
      expect(a.message).toContain("Smart App Control");
      expect(JSON.stringify(a)).not.toContain("Store");
    }
  });
  it("con ficha en la Store, el aviso dice Smart App Control y Microsoft Store, en español y en inglés", () => {
    const es = m.avisoBloqueo("1.7.2", "es-MX", true);
    expect(es.acciones).toEqual(["tienda", "instalador", "cerrar"]);
    expect(es.message).toBe("Windows bloqueó la actualización (Smart App Control). Instala iFloor desde la Microsoft Store.");
    expect(es.buttons).toHaveLength(3);
    const en = m.avisoBloqueo("1.7.2", "en-US", true);
    expect(en.message).toContain("Smart App Control");
    expect(en.message).toContain("Microsoft Store");
    expect(en.buttons).toHaveLength(3);
  });
  it("el enlace de la Store: la ficha de iFloor (9NGBSVQSDTK1); sin un ID válido, ninguno (nunca una búsqueda por nombre)", () => {
    expect(tienda.STORE_PRODUCT_ID).toBe("9NGBSVQSDTK1");
    expect(tienda.enlaceTienda()).toBe("ms-windows-store://pdp/?productid=9NGBSVQSDTK1");
    expect(tienda.enlaceTienda("")).toBeNull();
    expect(tienda.enlaceTienda("iFloor")).toBeNull();
    expect(tienda.enlaceTienda("9NBLGGH4R32N")).toBe("ms-windows-store://pdp/?productid=9NBLGGH4R32N");
    expect(tienda.INSTALADOR_MANUAL).toBe("https://rtg-hub.vercel.app/api/descargas/ifloor");
  });
  it("main.js apunta el intento antes de instalar, respeta el bloqueo, lee el registro y avisa (fuera de la Store)", () => {
    const main = readFileSync("desktop/main.js", "utf8");
    expect(main).toContain("apuntaIntento(version)");
    expect(main).toContain("autoUpdater.autoInstallOnAppQuit = false");
    expect(main).toContain("intentos.alArrancar(leeJson(INTENTOS()), app.getVersion(), logTexto)");
    expect(main).toContain("avisaBloqueo(info.version)");
    expect(main).toContain('if (acciones[response] === "tienda" && tienda) shell.openExternal(tienda)');
    expect(main).toContain("shell.openExternal(INSTALADOR_MANUAL)");
    // todo el actualizador vive dentro de «if (!TIENDA)»: la build de la Store no cambia
    expect(main.indexOf("if (!TIENDA) {")).toBeLessThan(main.indexOf("avisaBloqueo"));
    const pkg = JSON.parse(readFileSync("desktop/package.json", "utf8"));
    expect(pkg.build.files).toContain("intentos-actualizacion.js");
    expect(pkg.build.files).toContain("tienda.js");
  });
});
