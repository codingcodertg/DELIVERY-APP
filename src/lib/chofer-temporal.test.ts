import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { choferesTemporales, esChoferTemporal, nombreOcupado } from "./chofer-temporal";
import { carrilesDelDia } from "./mapa-de-rutas";
import { hechasQueSePintan } from "./hechas-del-gestor";

const lee = (r: string) => readFileSync(join(process.cwd(), r), "utf8").replace(/\s+/g, " ");
const pagina = lee("src/app/(app)/routes/page.tsx");

describe("chofer temporal o ruta sin chofer: lo dice el nombre", () => {
  it("el nombre automático es una ruta; cualquier otro, una persona", () => {
    for (const n of ["Route 2", "route 12", "Ruta 2", " Ruta 3 ", "RUTA #4", "Route2"]) expect(esChoferTemporal(n), n).toBe(false);
    for (const n of ["Temp Juan", "Juan 2", "Ruta de Juan", "Router", "Route"]) expect(esChoferTemporal(n), n).toBe(true);
  });
  it("ni vacío ni «Warehouse …» (lo entregó el almacén) son una persona", () => {
    for (const n of [null, undefined, "", "  ", "Warehouse Pharr", "warehouse"]) expect(esChoferTemporal(n)).toBe(false);
  });
  it("en los menús: los temporales, sin las rutas ni quien ya tiene cuenta (aunque esté de baja o cambie la mayúscula)", () => {
    const usuarios = [{ full_name: "Diego Driver", role: "driver" }, { full_name: "Sam Sales", role: "sales" }];
    expect(choferesTemporales(["Route 2", "Temp Juan", "diego driver", "Ana Temp"], usuarios)).toEqual(["Ana Temp", "Temp Juan"]);
    expect(choferesTemporales(null, usuarios)).toEqual([]);
  });
  it("un nombre ya en uso no se repite, tampoco con otras mayúsculas o espacios", () => {
    expect(nombreOcupado("diego driver ", [], ["Diego Driver"])).toBe(true);
    expect(nombreOcupado("Temp Juan", ["temp juan"], [])).toBe(true);
    expect(nombreOcupado("Temp Ana", ["Temp Juan"], ["Diego Driver"])).toBe(false);
  });
});

describe("el chofer temporal en el Gestor, como cualquier chofer", () => {
  it("con todo entregado su carril sigue, con lo entregado de ese día aunque no lleve hora", () => {
    const orden = { id: "a", assigned_driver: "Temp Juan", stage: "delivered", delivery_date: "2026-12-29", pod_delivered_at: null, order_no: 1 };
    const hechas = hechasQueSePintan([orden] as never, "2026-12-29" as never, "dia" as never);
    expect([...(hechas as Map<string, unknown[]>).keys()]).toEqual(["Temp Juan"]);
    expect(carrilesDelDia([], ["Temp Juan"], [], (hechas as Map<string, unknown[]>).keys()).map((c) => c.key)).toEqual(["Temp Juan"]);
  });
  it("vaciar, unir o pasar su ruta no lo quita de la lista; solo la ✕ del panel, y no si le quedan órdenes", () => {
    expect(pagina).toContain("plan.removeBuckets.filter((b) => !esTemporal(b))");
    expect(pagina).toContain("if (!esTemporal(bucket)) await removeBucket(bucket);");
    expect(pagina).toContain("const seRetira = isBucket(laneKey) && (!temporal || quitar);");
    expect(pagina).toContain("void clearLane(u.key, true);");
    expect(pagina).toContain("onClick={() => clearLane(u.key)}>🗑");
    expect(pagina).toContain("if (leQuedan) { notify(");
  });
  it("sin la insignia de «sin chofer», con ⇄ y en los menús junto a los choferes; la ruta con número, como antes", () => {
    expect(pagina).toContain("{needsDriver && !temporal && <span");
    expect(pagina).toContain("(!needsDriver || temporal) && stops.some(");
    expect(pagina).toContain("esRuta: !esTemporal(n)");
    expect(pagina).toContain("bucketNames.filter((n) => !temporales.includes(n))");
    for (const f of ["src/components/OrderModal.tsx", "src/app/(app)/page.tsx", "src/components/RelevoDeLaOrden.tsx"]) expect(lee(f), f).toContain("choferesTemporales(settings.route_buckets, users)");
  });
  it("«Cambiar etapa» conserva su rótulo en todas las tarjetas", () => {
    expect(pagina).toContain('>🔁 {t("Change stage", "Cambiar etapa")}</button>');
  });
});
