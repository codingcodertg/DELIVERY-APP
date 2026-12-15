import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { escrituraDejarEnTienda, EVENTO_DEJADO } from "./leave-at-store";
import { avisoDeEventoFallido, esEventoRepetido } from "./evento-fallido";

const raiz = join(__dirname, "..", "..");
const sql = readFileSync(join(raiz, "supabase", "migrations", "412_dejar_en_tienda_chofer.sql"), "utf8");
const provider = readFileSync(join(raiz, "src", "lib", "data-provider.tsx"), "utf8");

describe("412: «Dejar en tienda» del chofer por la función dejar_en_tienda", () => {
  it("la función escribe exactamente las columnas de escrituraDejarEnTienda, más la etapa", () => {
    const { patch } = escrituraDejarEnTienda({ pedido: { stage: "picked_up", store: "A" }, tienda: { name: "B" }, me: { role: "driver", full_name: "X" }, t: (en) => en });
    const update = sql.slice(sql.indexOf("update public.deliveries d set"), sql.indexOf("where d.id = p_delivery_id;", sql.indexOf("update public.deliveries d set")));
    const columnas = [...update.matchAll(/^\s+(\w+) = /gm)].map((m) => m[1]).sort();
    expect(columnas).toEqual([...Object.keys(patch), "stage"].sort());
  });

  it("security definer con search_path fijo, sin anon, y el evento con su kind", () => {
    expect(sql).toMatch(/security definer\s+set search_path to ''/);
    expect(sql).toContain("revoke all on function public.dejar_en_tienda(uuid, text, text) from public, anon;");
    expect(sql).toContain("grant execute on function public.dejar_en_tienda(uuid, text, text) to authenticated;");
    expect(sql).toContain(`'${EVENTO_DEJADO}'`);
    expect(sql).toContain("fila.assigned_driver is distinct from mi_nombre");
    expect(sql).toContain("for update");
    expect(sql).not.toMatch(/alter\s+(role|database)/i);
    expect(sql).not.toMatch(/^\s*(commit|rollback)\s*;/im);
  });

  it("el proveedor usa la función sólo para el chofer real, y no escribe el evento dos veces", () => {
    expect(provider).toContain('const viaFuncion = kind === EVENTO_DEJADO && realRole === "driver";');
    expect(provider).toContain('supabase.rpc("dejar_en_tienda"');
    expect(provider).toContain("} else void logEvent(id, kind ?? stage, note);");
  });
});

describe("logEvent reporta sus errores", () => {
  it("el proveedor mira el error del insert", () => {
    expect(provider).toContain('const { data, error } = await supabase.from("order_events").insert({');
    expect(provider).toContain("avisoDeEventoFallido(error, lang)");
  });
  it("una etapa repetida (reintento del outbox) no avisa; cualquier otro error sí", () => {
    const rep = { message: "order_events: ready repetido (la orden ya entró en esa etapa)", code: "23514" };
    expect(esEventoRepetido(rep)).toBe(true);
    expect(avisoDeEventoFallido(rep, "es")).toBeNull();
    expect(avisoDeEventoFallido({ message: "new row violates row-level security policy for table \"order_events\"" }, "es")).toMatch(/historial/);
    expect(avisoDeEventoFallido({ message: "x" }, "en")).toMatch(/history/);
  });
});
