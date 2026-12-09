import { describe, expect, it } from "vitest";
import { canOpenTab, conRolAdjunto, extraCaps, hasCap, rolesAdjuntos, tieneRol } from "@/lib/constants";
import { readFileSync } from "node:fs";

const carlos = { role: "accounting" as const, permissions: ["create", "fulfill", "warehouse_ops_manager", "rol_adjunto:warehouse"] };
const sinAdjunto = { role: "accounting" as const, permissions: ["create", "fulfill"] };

describe("rol adjunto (D-NEXT, 389)", () => {
  it("se lee de permissions y solo para roles adjuntables", () => {
    expect(rolesAdjuntos(carlos)).toEqual(["warehouse"]);
    expect(rolesAdjuntos({ role: "accounting", permissions: ["rol_adjunto:admin"] })).toEqual([]);
    expect(rolesAdjuntos({ role: "warehouse", permissions: ["rol_adjunto:warehouse"] })).toEqual([]);
    expect(tieneRol(carlos, "warehouse")).toBe(true);
    expect(tieneRol(carlos, "accounting")).toBe(true);
    expect(tieneRol(sinAdjunto, "warehouse")).toBe(false);
  });
  it("abre a oficina las pestañas de almacén (Almacén, Choferes, Rutas) además de las suyas", () => {
    for (const id of ["warehouse", "wh-arrivals", "map"]) expect(canOpenTab(id, carlos)).toBe(true);
    // Sin adjunto, D-480 sigue: el permiso suelto fulfill no le abre Almacén.
    expect(canOpenTab("wh-arrivals", sinAdjunto)).toBe(false);
    // No le abre lo del chofer aunque almacén traiga «deliver».
    expect(canOpenTab("driver", carlos)).toBe(false);
    expect(canOpenTab("myroute", carlos)).toBe(false);
  });
  it("las capacidades del rol adjunto cuentan, y la marca no es una capacidad", () => {
    expect(hasCap(carlos, "deliver")).toBe(true);
    expect(hasCap(sinAdjunto, "deliver")).toBe(false);
    expect(extraCaps(carlos)).not.toContain("rol_adjunto:warehouse");
  });
  it("conRolAdjunto pone y quita sin tocar lo demás", () => {
    expect(conRolAdjunto(["create"], "warehouse", true)).toEqual(["create", "rol_adjunto:warehouse"]);
    expect(conRolAdjunto(["create", "rol_adjunto:warehouse"], "warehouse", true)).toEqual(["create", "rol_adjunto:warehouse"]);
    expect(conRolAdjunto(["rol_adjunto:warehouse", "create"], "warehouse", false)).toEqual(["create"]);
  });
  it("la migración 389 abre los pasos de almacén y no toca la puerta de dispositivos", () => {
    const sql = readFileSync("supabase/migrations/389_rol_adjunto.sql", "utf8");
    expect(sql).toContain("public.tiene_rol_adjunto('warehouse')");
    // La puerta de dispositivo/web NO se toca: sigue con el rol real (revisión de seguridad).
    expect(sql).not.toContain("security_gate(");
  });
});
