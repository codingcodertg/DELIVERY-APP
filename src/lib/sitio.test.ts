import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { SITIO_ACTUAL, ORIGENES_PROPIOS, sitioPublico } from "@/lib/sitio";

const requerir = createRequire(import.meta.url);
const dominios = requerir("../../desktop/dominios.js") as { SITIO_ACTUAL: string; DOMINIO_NUEVO: string; ORIGENES_PROPIOS: string[] };
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8");

describe("dominios: un solo sitio (desktop/dominios.js)", () => {
  it("el dominio de siempre sigue siendo rtg-hub.vercel.app (las apps instaladas apuntan a él)", () => {
    expect(dominios.SITIO_ACTUAL).toBe("https://rtg-hub.vercel.app");
    expect(SITIO_ACTUAL).toBe(dominios.SITIO_ACTUAL);
    expect(ORIGENES_PROPIOS).toEqual(dominios.ORIGENES_PROPIOS);
    expect(dominios.ORIGENES_PROPIOS[0]).toBe("https://rtg-hub.vercel.app");
  });

  it("DOMINIO_NUEVO vacío no añade nada; si se llena, es un origen https sin ruta", () => {
    if (!dominios.DOMINIO_NUEVO) {
      expect(dominios.ORIGENES_PROPIOS).toEqual(["https://rtg-hub.vercel.app"]);
    } else {
      expect(new URL(dominios.DOMINIO_NUEVO).origin).toBe(dominios.DOMINIO_NUEVO);
      expect(dominios.DOMINIO_NUEVO.startsWith("https://")).toBe(true);
      expect(dominios.ORIGENES_PROPIOS).toContain(dominios.DOMINIO_NUEVO);
    }
  });

  it("escritorio, Android y la web leen de dominios.js, no un literal propio", () => {
    expect(leer("desktop/main.js")).toContain('require("./dominios.js")');
    expect(leer("desktop/main.js")).toContain("crearConfianza(ORIGEN, ORIGENES_PROPIOS)");
    expect(leer("mobile/capacitor.config.ts")).toContain('require("../desktop/dominios.js")');
    expect(leer("mobile/capacitor.config.ts")).toContain("allowNavigation");
    const pkg = JSON.parse(leer("desktop/package.json"));
    expect(pkg.build.files).toContain("dominios.js");
    // El auto-update de las apps instaladas sigue en el dominio de siempre.
    expect(pkg.build.publish[0].url).toBe("https://rtg-hub.vercel.app/api/desktop-update");
  });
});

describe("sitioPublico: el dominio de los enlaces que salen", () => {
  const PET = "https://x-123-team.vercel.app/api/cron/y";
  it("NEXT_PUBLIC_SITE_URL manda (con o sin https, sin barra final)", () => {
    expect(sitioPublico(PET, { NEXT_PUBLIC_SITE_URL: "https://ifloorhub.com/" })).toBe("https://ifloorhub.com");
    expect(sitioPublico(PET, { NEXT_PUBLIC_SITE_URL: "ifloorhub.com", VERCEL: "1" })).toBe("https://ifloorhub.com");
  });
  it("en Vercel sin la variable: rtg-hub, NUNCA el dominio propio más corto (tarjetas o iFloor)", () => {
    expect(sitioPublico(PET, { VERCEL: "1", VERCEL_PROJECT_PRODUCTION_URL: "businesscard.rdztilegroup.com" })).toBe("https://rtg-hub.vercel.app");
    expect(sitioPublico(PET, { VERCEL_PROJECT_PRODUCTION_URL: "ifloorhub.com" })).toBe("https://rtg-hub.vercel.app");
  });
  it("en local, el origen de la petición", () => {
    expect(sitioPublico("http://localhost:3000/api/x", {})).toBe("http://localhost:3000");
  });
});
