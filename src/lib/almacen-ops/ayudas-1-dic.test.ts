import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nombreDeSlot, mensajePendienteDeFirma } from "./firmas";
import { estadoDelGrupo } from "./grupos";
import { ATAJO_INICIAL, eleccionDeUrl, rangoDeEleccion } from "./rango-de-merma";
import { COLUMNAS_DE_HOJA } from "./columnas-de-hoja";

const src = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("ayudas del 1 dic", () => {
  it("2619bb52: la firma de «gerente» se llama Office / Oficina en la hoja y en los avisos", () => {
    expect(nombreDeSlot("gerente", "en")).toBe("Office");
    expect(nombreDeSlot("gerente", "es")).toBe("Oficina");
    for (const f of ["src/app/operaciones/HojaDeGrupo.tsx", "src/app/operaciones/HojaBorrador.tsx", "src/app/operaciones/HojaImprimible.tsx", "src/app/operaciones/reportes/hoja-de-aprobacion/page.tsx"]) {
      expect(src(f)).toContain('t("Office (approval)", "Oficina (autorización)")');
      expect(src(f)).not.toContain("Manager (approval)");
    }
    const merma = { kind: "scrap", stage: "photographed", firmas: [{ slot: "supervisor", signer_id: "s", signer_name: "S", signed_at: "2026-12-01" }] } as unknown as Parameters<typeof mensajePendienteDeFirma>[0];
    expect(mensajePendienteDeFirma(merma, "es")).toBe("Pendiente: firma de oficina");
    expect(mensajePendienteDeFirma(merma, "en")).toBe("Pending: office signature");
    const grupo = { firmas: [{ slot: "supervisor", signer_id: "s", signer_name: "S", signed_at: "2026-12-01" }] } as unknown as Parameters<typeof estadoDelGrupo>[0];
    expect(estadoDelGrupo(grupo, "es")).toBe("Pendiente: firma de oficina");
  });

  it("2619bb52: el pad de firma es blanco con trazo oscuro, y la hoja usa los colores claros también en modo oscuro", () => {
    const ops = src("src/app/operaciones/operaciones.css");
    const canvas = ops.slice(ops.indexOf(".ops-firma-canvas {"), ops.indexOf("}", ops.indexOf(".ops-firma-canvas {")));
    expect(canvas).toContain("background: #fff");
    expect(canvas).toContain("color: #111");
    const hoja = src("src/app/operaciones/reportes/hoja-de-aprobacion/hoja.css");
    expect(hoja).toMatch(/\.hoja-aprobacion \{\s*--ink-soft:[^}]*--card: #ffffff;[^}]*--accent: #2456c9;/);
  });

  it("89c63e38: Reportes abre en «Últimos 30 días»", () => {
    expect(ATAJO_INICIAL).toBe("30-dias");
    expect(rangoDeEleccion(eleccionDeUrl(null), "2026-12-01")).toEqual({ desde: "2026-11-02", hasta: "2026-12-01" });
  });

  it("8455396c: la columna de folio se ofrece como «Report #» en inglés", () => {
    expect(COLUMNAS_DE_HOJA.find((c) => c.key === "folio")).toMatchObject({ en: "Report #", es: "Folio" });
    expect(src("src/app/operaciones/reportes/hoja-de-aprobacion/page.tsx")).toContain('t("Report #", "Folio")');
  });

  it("006ebbbc: el Gestor le pasa quién mira a la celda de etapa (si no, la cámara 📷 nunca sale)", () => {
    const rutas = src("src/app/(app)/routes/page.tsx");
    const ctx = rutas.slice(rutas.indexOf("const ctxDeOrdenes"), rutas.indexOf("\n", rutas.indexOf("const ctxDeOrdenes")));
    expect(ctx).toMatch(/nombreDe: nombresPorId\(users\), me(, marcadoPor)? \}\)/);
    expect(ctx).toMatch(/users, me(, marcadoPor)?\]\)/);
  });

  it("1ba2456b: con el mapa del pin abierto, una dirección nueva se busca y el mapa salta a ella", () => {
    const om = src("src/components/OrderModal.tsx");
    const i = om.indexOf("const direccionBuscada = useRef");
    expect(i).toBeGreaterThan(0);
    const bloque = om.slice(i, i + 900);
    expect(bloque).toContain("buscarDireccionDelSelector()");
    expect(bloque).toContain("[showPinPicker, d.delivery_address]");
  });
});
