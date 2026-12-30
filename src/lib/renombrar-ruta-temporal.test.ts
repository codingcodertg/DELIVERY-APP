import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RenombrarRutaTemporal } from "@/components/RenombrarRutaTemporal";

// Renombrar una ruta temporal (2026-12-29): la app de Windows no tiene window.prompt, así que el lápiz no hacía nada.
const lee = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const pagina = lee("src/app/(app)/routes/page.tsx");
const dialogo = lee("src/components/RenombrarRutaTemporal.tsx");
const cuerpo = pagina.slice(pagina.indexOf("const renameBucket = async"), pagina.indexOf("const assignRouteToDriver = async"));

describe("renombrar una ruta temporal", () => {
  it("el Gestor ya no usa window.prompt", () => {
    expect(pagina).not.toContain("window.prompt(");
  });

  it("todos los lápices abren el mismo diálogo, y solo el diálogo renombra", () => {
    expect(pagina.split("setRenombrando(u.key)").length - 1).toBe(2);
    expect(pagina.split("<RenombrarRutaTemporal").length - 1).toBe(1);
    expect(pagina.split("renameBucket(").length - 1).toBe(1);
  });

  it("conserva las reglas: nombre en uso, órdenes de todas las fechas y la lista de rutas", () => {
    expect(cuerpo).toContain('nombreOcupado(newName, (settings.route_buckets ?? []).filter((b) => b !== oldName), todosLosChoferes.map((d) => d.full_name))');
    expect(cuerpo).toContain('return t("That name is already taken.", "Ese nombre ya está en uso.");');
    expect(cuerpo).toContain("deliveries.filter((x) => x.assigned_driver === oldName)");
    expect(cuerpo).not.toContain("dayOrders");
    expect(cuerpo.indexOf("if (sinMover) return")).toBeLessThan(cuerpo.indexOf("await saveSettings({ route_buckets:"));
  });

  it("lo marcado y lo abierto sigue a la ruta", () => {
    for (const x of ["setSelected(alNuevo)", "setAlternadas(alNuevo)", "setDesplegada((k) => (k === oldName ? newName : k))"]) expect(cuerpo).toContain(x);
  });

  it("el diálogo: overlay + modal, el nombre actual en el campo, Enter guarda y Escape cancela", () => {
    const html = renderToStaticMarkup(createElement(RenombrarRutaTemporal, { nombre: "Route 2", guarda: async () => null, onCerrar: () => {}, t: (_en: string, es: string) => es }));
    expect(html).toContain('class="overlay"');
    expect(html).toContain('role="dialog"');
    expect(html).toContain('value="Route 2"');
    expect(html).toContain('type="submit"');
    expect(dialogo).toContain('if (e.key === "Escape") { e.stopPropagation(); cierra(); }');
    expect(dialogo).toContain("if (motivo) setError(motivo); else onCerrar();");
  });
});
