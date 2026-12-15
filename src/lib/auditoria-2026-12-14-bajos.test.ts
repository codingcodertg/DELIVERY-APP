import { describe, expect, it } from "vitest";
import { MAX_VIOLACIONES_POR_REPORTE, soloHost, violacionesDelCuerpo } from "@/lib/csp-reporte";
import { direccionDe, esCorreoDeIndeed } from "@/lib/outlook/indeed";
import { ciudadDeEntrega } from "@/lib/ciudad-de-entrega";

// Hallazgos BAJOS de la auditoría 2026-12-14 que se arreglaron en código.

describe("CSP: el texto libre de un anónimo no llega a «Fallas de la app»", () => {
  it("una directiva inventada queda como «desconocida»", () => {
    const [v] = violacionesDelCuerpo({ "csp-report": { "effective-directive": "llamen-al-555", "blocked-uri": "https://x.test/a" } });
    expect(v.directiva).toBe("desconocida");
    expect(v.bloqueado).toBe("x.test");
  });
  it("una directiva real se conserva", () => {
    const [v] = violacionesDelCuerpo({ "csp-report": { "effective-directive": "script-src-elem", "blocked-uri": "inline" } });
    expect(v).toMatchObject({ directiva: "script-src-elem", bloqueado: "inline" });
  });
  it("lo bloqueado que no es URL ni palabra clave no se copia", () => {
    expect(soloHost("mensaje falso para el admin")).toBe("invalido");
  });
  it("como mucho unas pocas violaciones por POST", () => {
    const muchas = Array.from({ length: 20 }, () => ({ type: "csp-violation", body: { effectiveDirective: "img-src", blockedURL: "https://a.test" } }));
    expect(violacionesDelCuerpo(muchas)).toHaveLength(MAX_VIOLACIONES_POR_REPORTE);
  });
});

describe("Indeed: el nombre visible no cuela una dirección", () => {
  it("toma el último <…>, el de la dirección real", () => {
    expect(direccionDe('"<noreply@indeed.com>" <malo@ejemplo.com>')).toBe("malo@ejemplo.com");
    expect(esCorreoDeIndeed('"<noreply@indeed.com>" <malo@ejemplo.com>')).toBe(false);
    expect(esCorreoDeIndeed("Indeed <noreply@indeed.com>")).toBe(true);
  });
});

describe("ciudadDeEntrega: entrada enorme", () => {
  it("una dirección gigante termina enseguida", () => {
    const t = Date.now();
    ciudadDeEntrega("a" + " ".repeat(200_000) + "b, , TX");
    expect(Date.now() - t).toBeLessThan(1000);
  });
  it("una dirección normal sigue igual", () => {
    expect(ciudadDeEntrega("123 Main St, McAllen, TX 78501")).toBe("McAllen");
  });
});
