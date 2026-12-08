import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { tipoBase, etiquetaDelTipo, gruposDelCentro } from "@/lib/centro-de-avisos";
import { nivelDeReprogramacion, vecesReprogramada } from "@/lib/arrastrada-de-otro-dia";
import type { AvisoUnificado } from "@/lib/notificaciones-todas";

describe("avisos de RRHH agrupados por tipo base (Roberto, 2026-12-08)", () => {
  it("quita el sufijo después de «:»", () => {
    expect(tipoBase("mgr_late:20848eee-06eb:7")).toBe("mgr_late");
    expect(tipoBase("assigned")).toBe("assigned");
  });
  it("los mgr_* tienen nombre en los dos idiomas", () => {
    expect(etiquetaDelTipo("mgr_late")).toEqual({ en: "Late", es: "Llegada tarde" });
    expect(etiquetaDelTipo("mgr_auto_clocked_out").en).toBe("Auto clocked out");
    expect(etiquetaDelTipo("mgr_forgot_clockout").en).toBe("Forgot clock-out");
  });
  it("tres «mgr_late:…» distintos salen en UN grupo", () => {
    const av = ["mgr_late:a:1", "mgr_late:b:2", "mgr_late:c:3"].map((tipo, i) => ({ key: "r" + i, id: "r" + i, app: "rrhh", read: false, tipo, base: null }) as unknown as AvisoUnificado);
    const g = gruposDelCentro(av);
    expect(g.apps[0].tipos).toEqual([{ tipo: "mgr_late", total: 3, sinLeer: 3 }]);
  });
});

describe("veces reprogramada (color de la recogida)", () => {
  const ev = (note: string, kind = "edited") => ({ delivery_id: "o1", kind, note });
  it("poner la fecha por primera vez no cuenta; cada cambio de día sí", () => {
    expect(vecesReprogramada("o1", [ev("Changed: Delivery Date: — → 2026-12-01")])).toBe(0);
    expect(vecesReprogramada("o1", [ev("Changed: Delivery Date: 2026-12-01 → 2026-12-02"), ev("Changed: Notes: x · Delivery Date: 2026-12-02 → 2026-12-04")])).toBe(2);
    expect(vecesReprogramada("o1", [ev("Rescheduled from 2026-12-01 to 2026-12-02: x", "note")])).toBe(0);
  });
  it("niveles: 0 verde, 1, 2, 3+", () => {
    expect([0, 1, 2, 3, 7].map(nivelDeReprogramacion)).toEqual([undefined, "1", "2", "3", "3"]);
  });
});

describe("tarjeta digital: Llamar = trabajo, WhatsApp = personal", () => {
  it("Llamar usa tarjeta.telefono (phone) antes que el celular", () => {
    const src = readFileSync("src/components/tarjetas/TarjetaPublica.tsx", "utf8");
    expect(src).toContain("enlaceLlamar(tarjeta.telefono || celular)");
    expect(src).toMatch(/enlaceWhatsApp\(celular,/);
  });
});
