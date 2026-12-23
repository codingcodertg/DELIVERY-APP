import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// `desktop/` es CommonJS y vive fuera de `src` (como desktop-dispositivo.test.ts).
const requerir = createRequire(import.meta.url);
const C = requerir("../../desktop/clasica.js") as any;
const env = { LOCALAPPDATA: "C:\\Users\\Prueba\\AppData\\Local" };
const REG = "\r\nHKEY_CURRENT_USER\\Software\\X\r\n    DisplayName    REG_SZ    iFloor 1.7.4\r\n\r\n";
const conCodigo = (status: number | null) => () => { throw Object.assign(new Error("reg"), { status }); };

describe("¿está instalada la clásica?", () => {
  it("con su .exe y su clave: sí, con el nombre de «Aplicaciones instaladas»", () => {
    let dir = "", args: string[] = [];
    const r = C.detectaClasica({ env, readdir: (d: string) => { dir = d; return ["iFloor.exe"]; }, ejecuta: (_: string, a: string[]) => { args = a; return REG; } });
    expect(r).toEqual({ nombre: "iFloor 1.7.4" });
    expect(dir).toBe("C:\\Users\\Prueba\\AppData\\Local\\Programs\\rtg-hub-desktop");
    expect(args).toEqual(["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\6518596e-df58-5bd6-8ce5-00520ccbd59d", "/v", "DisplayName"]);
  });
  it("sin carpeta, carpeta sin .exe, sin clave o sin LOCALAPPDATA: no", () => {
    expect(C.detectaClasica({ env, readdir: () => { throw new Error("ENOENT"); }, ejecuta: () => REG })).toBeNull();
    expect(C.detectaClasica({ env, readdir: () => ["resto.log"], ejecuta: () => REG })).toBeNull();
    expect(C.detectaClasica({ env, readdir: () => ["iFloor.exe"], ejecuta: conCodigo(1) })).toBeNull();
    expect(C.detectaClasica({ env: {}, readdir: () => ["iFloor.exe"], ejecuta: () => REG })).toBeNull();
  });
  it("si reg no se pudo ejecutar, basta la carpeta", () => {
    expect(C.detectaClasica({ env, readdir: () => ["RTG Hub.exe"], ejecuta: conCodigo(null) })).toEqual({ nombre: null });
  });
});

describe("una vez al día", () => {
  it("el mismo día no; al siguiente sí", () => {
    const hoy = new Date(2026, 11, 21, 8);
    expect(C.tocaAvisar(null, hoy)).toBe(true);
    expect(C.tocaAvisar({ dia: C.diaDe(hoy) }, new Date(2026, 11, 21, 23, 59))).toBe(false);
    expect(C.tocaAvisar({ dia: C.diaDe(hoy) }, new Date(2026, 11, 22, 0, 1))).toBe(true);
  });
});

describe("¿quién tiene el candado?", () => {
  it("la propia app de la Store si su pid vive; si no, la clásica", () => {
    expect(C.loTieneLaTienda({ pid: 10 }, () => true)).toBe(true);
    expect(C.loTieneLaTienda({ pid: 10 }, () => false)).toBe(false);
    expect(C.loTieneLaTienda(null, () => true)).toBe(false);
  });
  it("un pid heredado por otro programa tras apagar Windows no cuenta", () => {
    expect(C.esEstePrograma(10, () => '"iFloor.exe","10","Console","1","90,000 K"', "iFloor.exe")).toBe(true);
    expect(C.esEstePrograma(10, () => '"svchost.exe","10","Services","0","9,000 K"', "iFloor.exe")).toBe(false);
    expect(C.esEstePrograma(10, () => { throw new Error("tasklist"); }, "iFloor.exe")).toBe(false);
  });
});

describe("el aviso", () => {
  it("en español y en inglés, nombra cuál quitar y avisa de que iFloor se cerrará", () => {
    const es = C.avisoClasica({ idioma: "es-MX", nombre: "iFloor 1.7.4" });
    expect(es.detail).toContain("«iFloor 1.7.4»");
    expect(es.detail).toContain("se cerrará");
    expect(es.buttons).toEqual(["Abrir Aplicaciones instaladas", "Más tarde"]);
    const en = C.avisoClasica({ idioma: "en-US", nombre: null, abierta: true });
    expect(en.message).toContain("The older iFloor is open");
    expect(en.detail).toContain("with a version number in its name");
    expect(en.buttons).toEqual(["Open Installed apps", "Later"]);
  });
});

describe("main.js", () => {
  const main = readFileSync("desktop/main.js", "utf8").split("\r\n").join("\n");
  it("solo en la Store, apunta el día antes de enseñarlo y nunca desinstala", () => {
    expect(main).toContain("if (!TIENDA || !clasica.tocaAvisar(leeJson(AVISO_CLASICA))) return;");
    const f = main.slice(main.indexOf("async function avisaSiHayClasica"), main.indexOf("/** Una sola ventana por máquina"));
    expect(f.indexOf("fs.writeFileSync(AVISO_CLASICA")).toBeLessThan(f.indexOf("dialog.showMessageBox"));
    expect(f).toContain("shell.openExternal(clasica.APPS_INSTALADAS)");
    expect(C.APPS_INSTALADAS).toBe("ms-settings:appsfeatures");
    expect(readFileSync("desktop/clasica.js", "utf8")).not.toMatch(/UninstallString|spawn\(|"delete"/);
  });
  it("con el candado en manos de la clásica, avisa y se cierra; con la propia de la Store, solo se cierra", () => {
    expect(main).toContain("if (!unica && TIENDA && !clasica.loTieneLaTienda(leeJson(ABIERTA_TIENDA))) {");
    expect(main).toContain("app.whenReady().then(() => avisaSiHayClasica(true)).catch(() => undefined).finally(() => app.quit());");
  });
});
