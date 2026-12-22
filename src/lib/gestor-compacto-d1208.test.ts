import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { horasCortas } from "@/components/PanelDeChoferes";

// D-1208: Gestor de Rutas, vista compacta (solicitud de ayuda del dueño, 27 nov, y sus notas sobre la maqueta).
const lee = (ruta: string) => readFileSync(ruta, "utf8").split("\r\n").join("\n");
const pagina = lee("src/app/(app)/routes/page.tsx");
const panel = lee("src/components/PanelDeChoferes.tsx");

describe("Gestor compacto (D-1208)", () => {
  it("la hora del chofer va como 4:36", () => {
    expect(horasCortas(276)).toBe("4:36");
    expect(horasCortas(5)).toBe("0:05");
    expect(horasCortas(-3)).toBe("0:00");
  });
  it("en la compacta el selector de vista ocupa el lugar del título", () => {
    expect(pagina).toContain("{!soloLectura && eficiente && selectorDeVista}"); // D-1209: dentro de la fila de la fecha
    expect(pagina).toContain("{!soloLectura && !eficiente && selectorDeVista}");
  });
  it("sin «＋ Ruta» en la compacta; el chofer en 2 filas y sin barra", () => {
    expect(pagina).toContain('{!eficiente && <button className="btn btn-ghost btn-sm" onClick={() => addBucket()}');
    expect(panel).not.toContain('background: over ? "var(--red)" : "var(--green)"');
    // D-NEXT: la jornada entera (manejo + paradas), como la tarjeta; solo el manejo, al pasar el ratón.
    expect(panel).toContain("⏱ {horasCortas(u.info.dayMinutes)}");
  });
  it("encabezado de la ruta: sin punto, camión solo icono, textos cortos", () => {
    expect(pagina).toContain("soloIcono={eficienteAqui}");
    expect(pagina).toContain('eficienteAqui ? "+8 h"');
    expect(pagina).toContain("eficienteAqui ? `${entregas.entregadas}/${entregas.total}`");
  });
});
