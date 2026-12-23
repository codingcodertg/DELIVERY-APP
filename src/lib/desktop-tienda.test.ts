import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";

// `desktop/` es CommonJS y vive fuera de `src` (como desktop-dispositivo.test.ts).
const requerir = createRequire(import.meta.url);
const { esTienda, identidadDeTienda } = requerir("../../desktop/tienda.js") as {
  esTienda: (p?: { windowsStore?: boolean }) => boolean;
  identidadDeTienda: (env?: Record<string, string>, archivo?: string) => { identityName: string; publisher: string; publisherDisplayName: string; faltan: string[] };
};
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");

describe("Microsoft Store: ¿corre como app de la Store?", () => {
  it("solo con process.windowsStore === true", () => {
    expect(esTienda({ windowsStore: true })).toBe(true);
    expect(esTienda({})).toBe(false);
    expect(esTienda({ windowsStore: false })).toBe(false);
  });
});

describe("Microsoft Store: identidad del paquete (Partner Center)", () => {
  it("el archivo del repo trae la identidad de iFloor publicada en la Store (si cambia, la Store rechaza la actualización)", () => {
    expect(identidadDeTienda({})).toEqual({ identityName: "RTGgroup.iFloor", publisher: "CN=0E3779AB-35DC-4FCC-BA6E-1B7B177CB4A9", publisherDisplayName: "RTG group", faltan: [] });
  });
  it("los placeholders se notan que faltan", () => {
    const f = join(mkdtempSync(join(tmpdir(), "tienda-")), "id.json");
    writeFileSync(f, JSON.stringify({ identityName: "PEGAR_x", publisher: "CN=PEGAR_x", publisherDisplayName: "PEGAR_x" }));
    expect(identidadDeTienda({}, f).faltan).toEqual(["identityName", "publisher", "publisherDisplayName"]);
  });
  it("las variables de entorno mandan sobre el archivo", () => {
    const dir = mkdtempSync(join(tmpdir(), "tienda-"));
    const f = join(dir, "id.json");
    writeFileSync(f, JSON.stringify({ identityName: "Arch.Nombre", publisher: "CN=ARCH", publisherDisplayName: "Arch" }));
    expect(identidadDeTienda({ RTG_STORE_PUBLISHER: "CN=1234-ABCD" }, f)).toEqual({ identityName: "Arch.Nombre", publisher: "CN=1234-ABCD", publisherDisplayName: "Arch", faltan: [] });
  });
  it("un publisher sin CN= se marca", () => {
    expect(identidadDeTienda({ RTG_STORE_IDENTITY_NAME: "a", RTG_STORE_PUBLISHER: "1234", RTG_STORE_PUBLISHER_DISPLAY_NAME: "b" }, "/no/existe").faltan).toEqual(["publisher (debe empezar por CN=)"]);
  });
});

describe("Microsoft Store: la app no se actualiza ni instala el .cer por su cuenta", () => {
  const main = leer("desktop/main.js");
  it("electron-updater, el certificado y el arranque con Windows por registro quedan fuera cuando TIENDA", () => {
    expect(main).toContain("const TIENDA = esTienda();");
    expect(main).toMatch(/if \(!TIENDA\) \{\n {2}autoUpdater\.autoDownload = true;/);
    expect(main).toContain("if (!TIENDA) setTimeout(() => { confiaEnCertificado(");
    expect(main).toContain('process.platform !== "win32" || TIENDA) return;');
  });
  it("el build nsis no cambia y el de Store es aparte, sin firma propia", () => {
    const pkg = JSON.parse(leer("desktop/package.json"));
    expect(pkg.scripts.dist).toBe("electron-builder --win --publish never");
    expect(pkg.build.win.target).toEqual(["nsis"]);
    expect(pkg.scripts["dist:store"]).toContain("--config electron-builder.store.js");
    expect(pkg.build.files).toContain("tienda.js");
    const conf = requerir("../../desktop/electron-builder.store.js");
    expect(conf.win.target).toEqual(["appx"]);
    expect(conf.win.signtoolOptions).toBeUndefined();
    expect(conf.publish).toBeNull();
    expect(conf.files).not.toContain("build/rtg-hub-codesign.cer");
    expect(conf.appx).toMatchObject({ applicationId: "iFloor", identityName: "RTGgroup.iFloor", publisher: "CN=0E3779AB-35DC-4FCC-BA6E-1B7B177CB4A9", publisherDisplayName: "RTG group", displayName: "iFloor" });
  });
  it("la de la Store se abre con Windows: tarea en el manifiesto, encendida, con un TaskId que no cambia", () => {
    const conf = requerir("../../desktop/electron-builder.store.js");
    expect(conf.appx.customExtensionsPath).toBe("build/appx-extensiones.xml");
    expect(conf.appx.addAutoLaunchExtension).toBeUndefined();   // pondría TaskId="SlackStartup"
    const xml = leer("desktop/build/appx-extensiones.xml");
    expect(xml).toContain('Category="windows.startupTask" Executable="app\\iFloor.exe" EntryPoint="Windows.FullTrustApplication"');
    expect(xml).toContain('<desktop:StartupTask TaskId="iFloorStartup" Enabled="true" DisplayName="iFloor" />');
  });
  it("todo lo propio que la app carga (require, preload, html) va dentro del paquete de la Store", () => {
    const files: string[] = requerir("../../desktop/electron-builder.store.js").files;
    const vistos = new Set<string>();
    const mirar = (f: string) => {
      if (vistos.has(f)) return;
      vistos.add(f);
      expect(files).toContain(f);
      if (!f.endsWith(".js")) return;
      const t = leer(`desktop/${f}`);
      for (const x of t.matchAll(/require\("\.\/([^"]+)"\)/g)) mirar(x[1].endsWith(".js") ? x[1] : `${x[1]}.js`);
      for (const x of t.matchAll(/path\.join\(__dirname, "([^"/]+\.(?:js|html))"\)/g)) mirar(x[1]);
    };
    mirar("main.js");
    expect(vistos.size).toBeGreaterThan(12);
  });
});
