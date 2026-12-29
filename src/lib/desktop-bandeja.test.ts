import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AL_FRENTE, ESCRITORIO_CON_BANDEJA, conBandeja } from "@/lib/avisos-escritorio/oyente";

const requerir = createRequire(import.meta.url);
const B = requerir("../../desktop/bandeja.js") as any;
const main = readFileSync("desktop/main.js", "utf8");

describe("la X y la bandeja (1.7.7)", () => {
  it("la primera vez explica; después solo se esconde", () => {
    expect(B.alCerrar({ hayBandeja: true, saliendo: false })).toBe("explicar");
    expect(B.alCerrar({ hayBandeja: true, saliendo: false, explicado: true })).toBe("ocultar");
  });
  it("«Salir del todo», o no haber icono, cierran de verdad", () => {
    expect(B.alCerrar({ hayBandeja: true, saliendo: true, cronometro: true })).toBe("cerrar");
    expect(B.alCerrar({ hayBandeja: false, saliendo: false, explicado: true })).toBe("cerrar");
  });
  it("con Time Tracker abierto pregunta siempre: escondida seguiría contando horas", () => {
    expect(B.alCerrar({ hayBandeja: true, saliendo: false, cronometro: true, explicado: true })).toBe("preguntar");
  });
  it("los textos están en los dos idiomas y con los mismos botones", () => {
    const [es, en] = [B.textos("es-MX"), B.textos("en-US")];
    expect(Object.keys(es)).toEqual(Object.keys(en));
    for (const k of ["explica", "cronometro", "sinGuardar"]) expect(es[k].buttons.length).toBe(en[k].buttons.length);
  });
});

describe("arrancar escondida", () => {
  it("sin sesión y escondida lo recuerda una vez al día: ya al arrancar; si se cerró a las 20:00, a la mañana siguiente", () => {
    const r = (o: object) => B.tocaRecordar({ escondida: true, fuera: true, ahora: new Date(2026, 11, 28, 8), ...o });
    expect(r({})).toBe(true);
    expect(r({ recordado: "2026-12-28" })).toBe(false);
    expect(r({ recordado: "2026-12-27" })).toBe(true);
    expect(r({ escondida: false })).toBe(false);
    expect(r({ fuera: false })).toBe(false);
    const noche = new Date(2026, 11, 27, 20, 1);
    expect(r({ ahora: noche })).toBe(false);
    expect(r({ ahora: noche, alArrancar: true })).toBe(true);
  });
  it("el arranque que ya existía conserva su nombre, y a quien lo apagó no se le prende", () => {
    const x = (o: object) => ({ name: "electron.app.iFloor", scope: "user", enabled: true, args: [], ...o });
    expect(B.arranquesPorArreglar([x({ enabled: false })])).toEqual([{ openAtLogin: true, name: "electron.app.iFloor", enabled: false, args: ["--oculta"] }]);
    expect(B.arranquesPorArreglar([x({ args: ["--oculta"] }), x({ scope: "machine" })])).toEqual([]);
    expect(B.arranquesPorArreglar(undefined)).toEqual([]);
  });
  it("la tarea de la Store lleva el mismo argumento, y el manifiesto lo declara sin subir la versión mínima", () => {
    expect(readFileSync("desktop/build/appx-extensiones.xml", "utf8")).toContain(`uap10:Parameters="${B.OCULTA}"`);
    const conf = requerir("../../desktop/electron-builder.store.js");
    const f = join(mkdtempSync(join(tmpdir(), "appx-")), "AppxManifest.xml");
    writeFileSync(f, '<?xml version="1.0"?>\n<Package\n   xmlns="x">\n</Package>');
    conf.appxManifestCreated(f);
    expect(readFileSync(f, "utf8")).toMatch(/<Package IgnorableNamespaces="uap10" xmlns:uap10="[^"]+\/uap\/windows10\/10"\s+xmlns="x">/);
    expect(() => conf.appxManifestCreated(f)).toThrow();
    expect(conf.appx.minVersion).toBe("10.0.17763.0");
  });
});

describe("sacar la ventana al frente al tocar un aviso", () => {
  it("la web y la app dicen el mismo nombre, y la web solo lo usa desde la 1.7.7", () => {
    expect(B.AL_FRENTE).toBe(AL_FRENTE);
    expect(ESCRITORIO_CON_BANDEJA).toBe("1.7.7");
    expect(conBandeja("Chrome/130 RTGHub/1.7.7")).toBe(true);
    expect(conBandeja("Chrome/130 RTGHub/1.10.0")).toBe(true);
    expect(conBandeja("Chrome/130 RTGHub/1.7.6")).toBe(false);
    expect(conBandeja("Chrome/130")).toBe(false);
  });
  it("solo si la página que lo pide y la dirección son nuestras, y nunca abre nada", () => {
    expect(main).toMatch(/frameName === bandeja\.AL_FRENTE\) \{\s+if \(esNuestro\(url\) && esNuestro\(wc\.getURL\(\)\)\) muestraVentana\(id\);\s+return \{ action: "deny" \};/);
  });
});

describe("la protección de capturas al volver a mostrar la ventana (electron#45844)", () => {
  it("se muestra transparente, se protege otra vez y entonces se ve", () => {
    const f = main.slice(main.indexOf("muestraVentana = (id = null)"), main.indexOf("const hayCronometro"));
    const pasos = ["win.setOpacity(0)", "win.restore()", "win.show()", "aplicaTodas()", "win.setOpacity(1)"].map((x) => f.indexOf(x));
    expect(pasos.every((p) => p > 0)).toBe(true);
    expect([...pasos].sort((a, b) => a - b)).toEqual(pasos);
  });
  it("nadie más muestra la ventana, y la principal y las hijas se protegen al mostrarse, restaurarse o maximizarse", () => {
    expect(main.match(/\bwin\.show\(\)/g)).toHaveLength(1);
    expect(main).toContain('for (const ev of ["show", "restore", "maximize", "unmaximize"]) w.on(ev, () => aplica(w, url()));');
    expect(main).toContain("reprotege(win, urlVisible);");
    expect(main).toContain("reprotege(hija, () => hija.webContents.getURL());");
  });
  it("«escondida» no se confunde con minimizada, que en Electron 33 tampoco es visible", () => {
    expect(main).not.toMatch(/win\.isVisible\(\)/);
  });
});

describe("el instalador propio", () => {
  it("dice a Windows quién es con el mismo id del instalador; la de la Store no lo toca", () => {
    const appId = JSON.parse(readFileSync("desktop/package.json", "utf8")).build.appId;
    expect(main).toContain(`if (!TIENDA && app.isPackaged && process.platform === "win32") app.setAppUserModelId("${appId}");`);
  });
});
