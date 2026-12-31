import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * El clic derecho del selector de pin, encima de una marca (dueño, 2026-12-30: «le estoy dando right click y no se salva el
 * pin»). Google se lo da a la marca y el mapa no se entera: cada marca que se pinta en el selector tiene que marcar también.
 */
const google = readFileSync(join(process.cwd(), "src/components/GoogleMapView.tsx"), "utf8").replace(/\r\n/g, "\n");
const trozo = (desde: string, hasta: string) => google.slice(google.indexOf(desde), google.indexOf(hasta));

describe("el clic derecho encima de una marca también pone el pin", () => {
  it("en la tienda y en el punto de la dirección, y solo en el selector", () => {
    for (const capa of [trozo("// ---- Store landmarks", "// ---- Live drivers"), trozo("// ---- Order pins", "// ---- Store landmarks")])
      expect(capa).toContain("if (pickable) marcaTambienElige(marker);");
  });
  it("va al punto de la marca", () => {
    const f = trozo("const marcaTambienElige", "// ---- Create the map once");
    expect(f).toContain('addListener("rightclick"');
    expect(f).toContain("marker.getPosition()");
    expect(f).toContain("onPickRef.current?.(p.lat(), p.lng())");
  });
  it("el pin ya puesto deja pasar el clic al mapa", () => {
    expect(google.slice(google.indexOf("// ---- Manual pin picker"))).toContain("clickable: false");
  });
});
