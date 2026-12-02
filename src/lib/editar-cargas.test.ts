import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  ajustaAlCambiar, cambiosDelReparto, parteOtraCarga, pedidoDeEdicion, quitaCarga, validaEdicion, cargasEditables, sePuedenEditarLasCargas, textoDelErrorDelReparto, validaReparto, type CargaMinima,
} from "./cargas-partidas";

// 366 · Editar cargas: el dueño, 2026-12-01 (orden partida en 10 y 4): «que uno también pueda cambiar esos montos a 8 y 6».

const c = (id: string, suf: string, est: number, extra: Partial<CargaMinima> = {}): CargaMinima => ({ id, order_no: 122, order_suffix: suf, est_pallets: est, actual_pallets: null, stage: "approved", ...extra });

describe("366 · editar cargas: la cuenta", () => {
  it("con dos cargas, cambiar una mueve la otra: 10/4 → 8/6", () => {
    expect(ajustaAlCambiar([10, 4], 0, 8, 14)).toEqual([8, 6]);
    expect(ajustaAlCambiar([10, 4], 1, 6, 14)).toEqual([8, 6]);
    expect(ajustaAlCambiar([7.5, 2.5], 0, 6.2, 10)).toEqual([6.2, 3.8]);
  });
  it("con tres o más no toca las demás; el campo vacío no mueve nada", () => {
    expect(ajustaAlCambiar([10, 10, 5], 2, 7, 25)).toEqual([10, 10, 7]);
    expect(ajustaAlCambiar([10, 4], 0, null, 14)).toEqual([null, 4]);
  });
  it("valida: 8/6 vale; la suma tiene que dar el total; cada una ≥ 1; algo tiene que cambiar", () => {
    expect(validaReparto([10, 4], [8, 6])).toEqual({ ok: true });
    expect(validaReparto([10, 10, 5], [9, 9, 7])).toEqual({ ok: true });
    expect(validaReparto([10, 10, 5], [9, 9, 9])).toMatchObject({ ok: false, error: "suma", suma: 27, total: 25 });
    expect(validaReparto([10, 4], [14, 0])).toMatchObject({ ok: false, error: "minimo" });
    expect(validaReparto([10, 4], [14.5, -0.5])).toMatchObject({ ok: false, error: "minimo" });
    expect(validaReparto([10, 4], [null, 4])).toMatchObject({ ok: false, error: "vacio" });
    expect(validaReparto([10, 4], [10, 4])).toMatchObject({ ok: false, error: "sin_cambios" });
    expect(validaReparto([14], [14])).toMatchObject({ ok: false, error: "pocas" });
    // Decimales sin errores de coma flotante.
    expect(validaReparto([0.1 + 0.2, 2.7], [1.5, 1.5])).toEqual({ ok: true });
  });
  it("los cambios escriben el campo en uso de cada carga, y solo las que cambian", () => {
    const a = c("a", "a", 10), b = c("b", "b", 4, { actual_pallets: 4 }), z = c("z", "c", 5);
    expect(cambiosDelReparto([a, b, z], [8, 6, 5])).toEqual([{ id: "a", cambio: { est_pallets: 8 } }, { id: "b", cambio: { actual_pallets: 6 } }]);
  });
  it("el texto del error dice la suma y el total", () => {
    const v = validaReparto([10, 4], [9, 6]);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(textoDelErrorDelReparto(v).es).toBe("Las cargas suman 15; tienen que sumar 14.");
  });
});

describe("366 · editar cargas: quién y cuándo", () => {
  const fam = [c("a", "a", 10), c("b", "b", 4)];
  it("solo las cargas pendientes de ruta, y quien hoy puede partir", () => {
    expect(sePuedenEditarLasCargas(fam[0], fam, "logistics")).toBe(true);
    expect(sePuedenEditarLasCargas(fam[0], fam, "sales")).toBe(false);
    expect(sePuedenEditarLasCargas(fam[0], fam, "driver")).toBe(false);
    const recogida = [c("a", "a", 10, { stage: "picked_up" }), c("b", "b", 4)];
    expect(sePuedenEditarLasCargas(recogida[1], recogida, "admin")).toBe(false);   // queda una sola editable
    const tres = [c("a", "a", 10, { stage: "delivered" }), c("b", "b", 10), c("z", "c", 5)];
    expect(cargasEditables(tres).map((x) => x.id)).toEqual(["b", "z"]);
    expect(sePuedenEditarLasCargas(tres[0], tres, "admin")).toBe(false);           // la entregada no abre el cuadro
  });
  it("un paso de relevo no es una carga", () => {
    const relevo = [c("a", "a", 10, { relay_step: 1 }), c("b", "b", 10, { relay_step: 2 })];
    expect(cargasEditables(relevo)).toEqual([]);
  });
});

const MARK = "-- @ledger-below";
const aLF = (t: string) => t.split("\r\n").join("\n").split("\r").join("\n");
const checksum = (t: string) => createHash("sha256").update(aLF(t).split(MARK)[0], "utf8").digest("hex");
const m366 = aLF(readFileSync("supabase/migrations/366_editar_cargas.sql", "utf8"));
const cuerpo = m366.split(MARK)[0];

describe("366 · la función de la base", () => {
  it("el registro declara el checksum del cuerpo", () => {
    const d = m366.match(/values \('366_editar_cargas\.sql', '([0-9a-f]{64})'\)/);
    expect(d?.[1]).toBe(checksum(m366));
  });
  it("invoker, mismo permiso que partir, bloqueo en orden, mismas etapas y notas", () => {
    expect(cuerpo).toContain("create or replace function public.reparte_cargas_varias(p_cargas uuid[], p_pallets numeric[])");
    const funcion = cuerpo.slice(cuerpo.indexOf("create or replace function"), cuerpo.indexOf("revoke execute"));
    expect(funcion).not.toMatch(/security definer/i);
    expect(cuerpo).toContain("if auth.uid() is null or not public.puede_partir_cargas() then");
    expect(cuerpo).toContain("order by d.id for update");
    expect(cuerpo).toContain("not in ('pending', 'approved', 'fulfilling', 'ready')");
    expect(cuerpo).toContain("relay_step is not null");
    expect(cuerpo).toContain("'Loads re-split: #%s%s takes %s of %s pallets'");
    expect(cuerpo).toContain("revoke execute on function public.reparte_cargas_varias(uuid[], numeric[]) from public, anon;");
    // No toca la de dos cargas (los clientes publicados la siguen llamando).
    expect(cuerpo).not.toMatch(/create (or replace )?function public\.reparte_cargas\(/);
  });
  it("el cliente la llama y, sin la 366, con dos cargas usa reparte_cargas", () => {
    const real = readFileSync("src/lib/data-provider.tsx", "utf8");
    expect(real).toContain('supabase.rpc("reparte_cargas_varias", { p_cargas: cargas.map((c) => c.id), p_pallets: cargas.map((c) => c.pallets) })');
    expect(real).toContain("esFuncionAusente(error) && cargas.length === 2");
    expect(readFileSync("src/lib/ensenanza-general.ts", "utf8")).toContain('"reparte_cargas_varias"');
  });
});

describe("366 · partir otra carga y quitar una", () => {
  const act = [{ id: "a", pallets: 8 }, { id: "b", pallets: 6 }];
  it("«+ Partir otra carga» parte la más grande en dos; 8/6 → 4/6/4, y se ajusta a 8/4/2", () => {
    const r = parteOtraCarga(act)!;
    expect(r).toEqual([{ id: "a", pallets: 4 }, { id: "b", pallets: 6 }, { id: null, pallets: 4 }]);
    const ajustado = [{ id: "a", pallets: 8 }, { id: "b", pallets: 4 }, { id: null, pallets: 2 }];
    expect(validaEdicion(act, ajustado)).toEqual({ ok: true });
    expect(pedidoDeEdicion(act, ajustado)).toEqual({ cargas: [{ id: "a", pallets: 8 }, { id: "b", pallets: 4 }], quitar: [], nuevas: [2] });
    expect(parteOtraCarga([{ id: "a", pallets: 1 }, { id: "b", pallets: 1 }])).toBeNull();
  });
  it("quitar una devuelve sus pallets a la primera: el total no cambia, y nunca quedan cero", () => {
    const tres = [{ id: "a", pallets: 8 }, { id: "b", pallets: 4 }, { id: "c", pallets: 2 }];
    expect(quitaCarga(tres, 2)).toEqual([{ id: "a", pallets: 10 }, { id: "b", pallets: 4 }]);
    expect(quitaCarga(tres, 0)).toEqual([{ id: "b", pallets: 12 }, { id: "c", pallets: 2 }]);
    expect(quitaCarga([{ id: "a", pallets: 14 }], 0)).toHaveLength(1);
    const p = pedidoDeEdicion(tres, quitaCarga(tres, 2));
    expect(p).toEqual({ cargas: [{ id: "a", pallets: 10 }, { id: "b", pallets: 4 }], quitar: ["c"], nuevas: [] });
    expect(validaEdicion(tres, quitaCarga(tres, 2))).toEqual({ ok: true });
  });
  it("valida la suma, el mínimo, y que algo cambie", () => {
    expect(validaEdicion(act, [{ id: "a", pallets: 8 }, { id: "b", pallets: 6 }])).toMatchObject({ error: "sin_cambios" });
    expect(validaEdicion(act, [{ id: "a", pallets: 8 }, { id: "b", pallets: 6 }, { id: null, pallets: 1 }])).toMatchObject({ error: "suma" });
    expect(validaEdicion(act, [{ id: "a", pallets: 8 }, { id: "b", pallets: 6 }, { id: null, pallets: 0 }])).toMatchObject({ error: "minimo" });
  });
  it("la base: editar_cargas compone juntar, repartir y partir en una transacción, invoker", () => {
    const f = cuerpo.slice(cuerpo.indexOf("create or replace function public.editar_cargas("));
    const fn = f.slice(0, f.indexOf("revoke execute"));
    expect(fn).not.toMatch(/security definer/i);
    expect(fn.indexOf("perform public.juntar_cargas(p_cargas[1], q)")).toBeLessThan(fn.indexOf("perform public.reparte_cargas_varias(p_cargas, repartir)"));
    expect(fn.indexOf("perform public.reparte_cargas_varias(p_cargas, repartir)")).toBeLessThan(fn.indexOf("perform public.partir_carga(p_cargas[1], n)"));
    expect(fn).toContain("if final <> total then");
    expect(cuerpo).toContain("revoke execute on function public.editar_cargas(uuid[], numeric[], uuid[], numeric[]) from public, anon;");
    expect(readFileSync("src/lib/data-provider.tsx", "utf8")).toContain('supabase.rpc("editar_cargas"');
  });
});
