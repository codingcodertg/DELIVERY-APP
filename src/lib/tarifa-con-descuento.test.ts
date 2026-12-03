import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLUMNAS_DE_DELIVERY } from "@/lib/columnas-de-la-lista";

// v4 (dueño, 2026-12-03): el precio con descuento solo cuando el vendedor marca «Discounted delivery fee»; la elección se
// guarda en deliveries.fee_discounted (migración 374).
const lee = (p: string) => readFileSync(join(process.cwd(), p), "utf8").replace(/\s+/g, " ");

describe("casilla de tarifa con descuento", () => {
  const comp = lee("src/components/BotonesDeTarifa.tsx");
  const modal = lee("src/components/OrderModal.tsx");
  it("la casilla existe y solo se pinta con precio de descuento y quien la deja cambiar", () => {
    expect(comp).toContain('type="checkbox" data-campo="tarifa-con-descuento"');
    expect(comp).toContain("{alDescontar && discount != null && (");
  });
  it("un precio tecleado no se pisa al marcar o desmarcar", () => {
    expect(comp).toContain("if (ahora != null && (tarifa == null || tarifa === antes)) elegir(ahora);");
  });
  it("la ficha guarda la elección en las dos entradas", () => {
    expect(modal.split('descontada={!!d.fee_discounted} alDescontar={(v) => set("fee_discounted", v)}').length - 1).toBe(2);
  });
  it("la lista baja la columna y la 374 la crea", () => {
    expect(COLUMNAS_DE_DELIVERY).toContain("fee_discounted");
    expect(lee("supabase/migrations/374_tarifa_con_descuento.sql")).toContain("add column if not exists fee_discounted boolean not null default false");
  });
});
