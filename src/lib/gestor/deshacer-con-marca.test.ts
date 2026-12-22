import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { anota, choquesAlVolver, HISTORIAL_VACIO, resella, type Foto } from "@/lib/arrastre-de-paradas";

/** Mover u optimizar pone o quita la 📌 (348) DESPUÉS de anotar el movimiento. Esa escritura cambia el sello de la fila. */
describe("deshacer lo que además cambió la 📌", () => {
  const foto = (seq: number) => ({ a: { assigned_driver: "Ana", route_seq: seq, load_no: null } }) as unknown as Foto;
  const h = anota(HISTORIAL_VACIO, { etiqueta: { en: "Move", es: "Mover" }, rutas: ["Ana"], antes: foto(1), despues: foto(2), sellos: { a: "10:00:00" } });
  const fila = { id: "a", assigned_driver: "Ana", route_seq: 2, load_no: null, updated_at: "10:00:01" };
  const choca = (x: typeof h, f = fila) => choquesAlVolver(x.deshacer[0], "deshacer", [f], { Ana: ["a"] }).length;
  it("sin volver a sellar, la propia 📌 parecía el cambio de otra persona", () => expect(choca(h)).toBe(1));
  it("sellada otra vez, se deshace; y un cambio posterior de otro sigue parándolo", () => {
    const x = resella(h, { a: "10:00:01" });
    expect(choca(x)).toBe(0);
    expect(choca(x, { ...fila, updated_at: "10:05:00" })).toBe(1);
  });
  it("la página sella después de poner y de quitar la marca", () => {
    const p = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8");
    expect(p).toContain("void fijaParadas(ids, true).catch(() => false).then(() => sellaOtraVez(ids));");
    expect(p).toContain("await sellaOtraVez(fijadas);");
    expect(p).toContain('if (m.fijadas?.length) await fijaParadas(m.fijadas, dir !== "deshacer")');
  });
});
