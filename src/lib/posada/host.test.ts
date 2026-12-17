import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { HOST_DE_POSADA, esHostDePosada, rutaEnHostDePosada } from "./host";
import { HOST_DE_TARJETAS } from "@/lib/tarjetas/host";
import { HTML_DE_LA_INVITACION } from "./invitacion";
import nextConfig from "../../../next.config.mjs";

describe("el dominio de la Posada 2026", () => {
  it("el nombre del host es el de la posada y no choca con el de tarjetas", () => {
    expect(HOST_DE_POSADA).toBe("posada.rdztilegroup.com");
    expect(HOST_DE_POSADA).not.toBe(HOST_DE_TARJETAS);
  });

  it("reconoce el host con mayúsculas, puerto o punto final, y no confunde otros", () => {
    for (const h of ["posada.rdztilegroup.com", "Posada.RDZTileGroup.com", "posada.rdztilegroup.com:3550", "posada.rdztilegroup.com."]) {
      expect([h, esHostDePosada(h)]).toEqual([h, true]);
    }
    for (const h of ["rtg-hub.vercel.app", "evil-posada.rdztilegroup.com", "posada.rdztilegroup.com.evil.com", "businesscard.rdztilegroup.com", "localhost:3550", "", null]) {
      expect([h, esHostDePosada(h)]).toEqual([h, false]);
    }
  });

  it("/ es la invitación; pasan sus ficheros y su API", () => {
    expect(rutaEnHostDePosada("/")).toEqual({ kind: "reescribe", to: "/posada" });
    for (const r of ["/_next/static/chunk.js", "/posada/logo.png", "/posada/og.png", "/api/posada/rsvp"]) {
      expect([r, rutaEnHostDePosada(r).kind]).toEqual([r, "pasa"]);
    }
  });

  it("todo lo demás es la 404 de la posada: el login, el hub, su API, las tarjetas", () => {
    for (const r of ["/login", "/login/x", "/home", "/surveys", "/api/notify", "/api/tarjetas/foto", "/tarjeta/jose", "/posada",
      "/posada/no-encontrada", "/posada/x.html", "/jose-perez", "/editar", "/api", "/auth/callback", "/timetracker"]) {
      expect([r, rutaEnHostDePosada(r).kind]).toEqual([r, "no-encontrada"]);
    }
  });

  it("next.config reescribe /og.png al de la posada con el mismo host", async () => {
    const cfg = nextConfig as unknown as { rewrites: () => Promise<{ beforeFiles: { source: string; has?: { value: string }[]; destination: string }[] }> };
    const reglas = (await cfg.rewrites()).beforeFiles.filter((r) => r.has?.[0]?.value === HOST_DE_POSADA);
    expect(reglas.find((r) => r.source === "/og.png")?.destination).toBe("/posada/og.png");
    expect(reglas.find((r) => r.source === "/manifest.webmanifest")?.destination).toBe("/posada/no-encontrada");
  });

  it("los ficheros de la invitación existen", () => {
    for (const f of ["public/posada/og.png", "public/posada/logo.png", "src/app/posada/route.ts", "src/app/posada/no-encontrada/route.ts"]) {
      expect([f, existsSync(join(process.cwd(), f))]).toEqual([f, true]);
    }
  });

  it("el middleware decide el host de la posada antes que la sesión", () => {
    const mw = readFileSync(join(process.cwd(), "src/middleware.ts"), "utf8");
    expect(mw.indexOf("esHostDePosada(")).toBeGreaterThan(0);
    expect(mw.indexOf("esHostDePosada(")).toBeLessThan(mw.indexOf("updateSession(request)"));
  });
});

describe("el HTML de la invitación", () => {
  it("las metas OG son absolutas y del dominio de la posada", () => {
    for (const m of ['property="og:url" content="https://posada.rdztilegroup.com/"',
      'property="og:image" content="https://posada.rdztilegroup.com/og.png"',
      'property="og:image:secure_url" content="https://posada.rdztilegroup.com/og.png"',
      'name="twitter:image" content="https://posada.rdztilegroup.com/og.png"']) {
      expect(HTML_DE_LA_INVITACION).toContain(m);
    }
    expect(HTML_DE_LA_INVITACION).not.toContain("netlify");
  });

  it("el RSVP va al hub y nunca da un falso ¡Confirmado!", () => {
    expect(HTML_DE_LA_INVITACION).toContain("fetch('/api/posada/rsvp'");
    expect(HTML_DE_LA_INVITACION).not.toContain("web3forms");
    expect(HTML_DE_LA_INVITACION).not.toContain("PENDIENTE");
    expect(HTML_DE_LA_INVITACION).toContain('src="/posada/logo.png"');
  });
});
