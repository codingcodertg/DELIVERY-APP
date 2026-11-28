import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const hoja = readFileSync(join(__dirname, "..", "..", "app", "operaciones", "HojaDeGrupo.tsx"), "utf8");

describe("D-1215 · Scrap: editar desde la hoja del grupo pendiente", () => {
  it("each row of a pending group has ✏️ Edit for whoever manages the store", () => {
    expect(hoja).toContain('data-accion="editar-en-grupo"');
    expect(hoja).toContain("{editaGrupo && <td");
  });
  it("opens the same edit form and reloads the sheet (signatures cleared) after saving", () => {
    expect(hoja).toContain("<EditarReporteDeMerma r={editando}");
    expect(hoja).toContain("void recarga();");
  });
});
