import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_VERSIONS } from "@/lib/app-versions";
import { CALMA_MS, ESPERA_MAXIMA_MS, ESPERA_MINIMA_MS, esperaDeEstaPestana, queVersionToca, tocaRecargar } from "@/lib/pestanas-juntas";

const base = { delante: false, ocupada: false, estuvoOcupada: false, quietaMs: 0 };

describe("cuándo se recarga la pestaña que recibe el aviso", () => {
  it("detrás y libre, sí; con algo a medias, nunca", () => {
    expect(tocaRecargar(base)).toBe(true);
    expect(tocaRecargar({ ...base, ocupada: true })).toBe(false);
    expect(tocaRecargar({ delante: true, ocupada: true, estuvoOcupada: true, quietaMs: 1e9 })).toBe(false);
  });
  it("volver a la pestaña no la recarga, por mucho que se quede mirando", () => {
    expect(tocaRecargar({ ...base, delante: true, quietaMs: 1e9 })).toBe(false);
  });
  it("si lo que la frenaba era algo a medias, al quedar libre y en calma sí", () => {
    expect(tocaRecargar({ delante: true, ocupada: false, estuvoOcupada: true, quietaMs: CALMA_MS - 1 })).toBe(false);
    expect(tocaRecargar({ delante: true, ocupada: false, estuvoOcupada: true, quietaMs: CALMA_MS })).toBe(true);
  });
  it("cada una espera lo suyo, unos segundos", () => {
    expect([0, 1, -3, 9].map(esperaDeEstaPestana)).toEqual([ESPERA_MINIMA_MS, ESPERA_MAXIMA_MS, ESPERA_MINIMA_MS, ESPERA_MAXIMA_MS]);
  });
});

describe("qué versión mira cada app", () => {
  const con = (x: object) => ({ ...APP_VERSIONS, ...x });
  it("sin cambios, sin respuesta o con un campo roto: no está vieja", () => {
    for (const r of ["/", "/home/chat", "/customers", "/timetracker"]) {
      expect(queVersionToca(r, con({})).vieja).toBe(false);
      expect(queVersionToca(r, null).vieja).toBe(false);
    }
  });
  it("Entregas y el hub, la suya; Clientes, la suya o la común; Time Tracker solo la suya", () => {
    const entregas = con({ deliveries: "x" });
    expect(["/", "/home/chat", "/customers", "/erp/catalog"].map((r) => queVersionToca(r, entregas).vieja)).toEqual([true, true, true, true]);
    expect(["/timetracker", "/timetracker/clock-in", "/recruiting"].map((r) => queVersionToca(r, entregas).vieja)).toEqual([false, false, false]);
    expect(queVersionToca("/timetracker/clock-in", con({ timetracker: "x" }))).toEqual({ vieja: true, marca: "x" });
    expect(queVersionToca("/customers", con({ customers: "x" })).vieja).toBe(true);
  });
  it("la marca es la de la barra donde la hay, para que las dos cuenten la misma recarga", () => {
    expect(queVersionToca("/home", con({ deliveries: "9" })).marca).toBe("9");
    expect(queVersionToca("/leads", con({ deliveries: "9", leads: "8" })).marca).toBe("9+8");
  });
});

describe("cómo está puesto", () => {
  const barra = readFileSync("src/components/AppUpdateBanner.tsx", "utf8"), oyente = readFileSync("src/components/ActualizaConLasDemas.tsx", "utf8");
  it("solo avisa el botón: ni la recarga automática ni la obligatoria se propagan", () => {
    expect(barra.match(/avisaALasDemas\(\)/g)).toHaveLength(1);
    expect(barra).toContain("onClick={() => { avisaALasDemas(); reloadNow(); }}");
    expect(oyente.match(/avisaALasDemas\(\)/g)).toHaveLength(1);
    expect(oyente).toContain("onClick={() => { avisaALasDemas(); reloadNow(); }}");
  });
  it("se apunta la versión antes de recargar, y va en el layout raíz", () => {
    expect(oyente).toMatch(/markSoftReload\(marca\);\s+reloadSola\(\);/);
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("<ActualizaConLasDemas />");
  });
});
