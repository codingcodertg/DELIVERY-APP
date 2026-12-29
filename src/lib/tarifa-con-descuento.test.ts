import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLUMNAS_DE_DELIVERY } from "@/lib/columnas-de-la-lista";

// v4 (dueño, 2026-12-03): el precio con descuento solo cuando el vendedor marca «Discounted delivery fee»; la elección se
// guarda en deliveries.fee_discounted (migración 374).
const lee = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\s+/g, " ");

describe("botón de tarifa con descuento", () => {
  const comp = lee("src/components/BotonesDeTarifa.tsx");
  const modal = lee("src/components/OrderModal.tsx");
  it("los dos botones salen solo con precio de descuento y quien deja cambiarlo (sin casilla, Roberto 2026-12-28)", () => {
    expect(comp).not.toContain('type="checkbox"');
    expect(comp).toContain("const eligeEntreDos = !!alDescontar && discount != null;");
    expect(comp).toContain('{boton(discount, true, "tarifa-con-descuento")}');
  });
  it("pulsar uno guarda la elección y pone su precio; pulsar el puesto lo quita", () => {
    expect(comp).toContain("if (eligeEntreDos) alDescontar?.(puesto ? false : esDescuento); elegir(puesto ? null : precio);");
  });
  it("la ficha guarda la elección en las dos entradas", () => {
    expect(modal.split('descontada={!!d.fee_discounted} alDescontar={(v) => set("fee_discounted", v)}').length - 1).toBe(2);
  });
  it("la lista baja la columna y la 374 la crea", () => {
    expect(COLUMNAS_DE_DELIVERY).toContain("fee_discounted");
    expect(lee("supabase/migrations/374_tarifa_con_descuento.sql")).toContain("add column if not exists fee_discounted boolean not null default false");
  });
});
