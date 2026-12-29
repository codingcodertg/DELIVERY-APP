import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CamionDelChofer } from "@/components/CamionDelChofer";
import { duenoRuta } from "@/lib/tracksolid/camion-del-dia";

// El camión de una ruta temporal (472) en el Gestor: cuándo sale el selector y cuándo se suelta o sigue a la ruta.
const pagina = readFileSync(join(process.cwd(), "src/app/(app)/routes/page.tsx"), "utf8").split("\r\n").join("\n");
const cuerpo = (desde: string, hasta: string) => { const i = pagina.indexOf(desde), j = pagina.indexOf(hasta, i); expect(i).toBeGreaterThan(-1); expect(j).toBeGreaterThan(i); return pagina.slice(i, j); };

describe("camión de una ruta temporal en el Gestor", () => {
  it("el selector sale para un chofer, o para una ruta temporal solo si la base ya la admite", () => {
    expect(pagina).toContain("(choferIdDe(u.driver) || camionDeLaRuta(u) || (bucket && camionesDelDia.puedeAsignarRutas))");
    expect(pagina).toContain("choferIdDe(u.driver) ? camionesDelDia.puedeAsignar : bucket && camionesDelDia.puedeAsignarRutas");
  });
  it("al renombrar, su camión la sigue: después de guardar la lista", () => {
    const c = cuerpo("const renameBucket = async", "const assignRouteToDriver = async");
    expect(c.indexOf("await saveSettings({ route_buckets:")).toBeLessThan(c.indexOf("await camionesDelDia.renombraRuta(oldName, newName)"));
  });
  it("al entregarla, unirla o vaciarla, se suelta después de quitar la ruta", () => {
    const e = cuerpo("const assignRouteToDriver = async", "const intercambiaRutas = async");
    expect(e.indexOf("await removeBucket(bucket)")).toBeLessThan(e.indexOf("await sueltaSuCamion(bucket)"));
    const u = cuerpo("const mergeSelectedLanes = async", "const addBucket =");
    expect(u.indexOf("await removeBucket(...plan.removeBuckets)")).toBeLessThan(u.indexOf("await sueltaSuCamion(b)"));
    const v = cuerpo("const clearLane = async", "const unavailableToday");
    expect(v.indexOf("await removeBucket(laneKey)")).toBeLessThan(v.indexOf("if (isBucket(laneKey)) await sueltaSuCamion(laneKey);"));
  });
  it("la foto de la ruta lleva su camión", () => {
    expect(pagina).toContain("camion={camionDeLaRuta(u)?.truck ?? null}");
  });
  it("sin camión se puede elegir; en solo lectura no se pinta nada", () => {
    const pinta = (puedeCambiar: boolean) => renderToStaticMarkup(createElement(CamionDelChofer, { chofer: "Route 2", driverId: duenoRuta("Route 2"), asignado: undefined, asignaciones: [], camiones: [], puedeCambiar, asigna: async () => ({ ok: true as const }), t: (_e: string, s: string) => s }));
    expect(pinta(true)).toContain("sin camión");
    expect(pinta(false)).toBe("");
  });
});
