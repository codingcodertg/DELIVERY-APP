import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { almacenDeLaBase } from "./almacen";
import { cambiosDeOtraPersona, camposCambiados } from "./candado";
import { almacenDemoNuevo } from "./demo";
import { clienteDeLaBase, type Cliente } from "./reglas";

/** Dos personas con el mismo cliente abierto: la segunda no pisa a la primera sin saberlo. */

const V1 = "2026-12-20T10:00:00.123456+00:00", V2 = "2026-12-20T10:05:00.654321+00:00";

/** Una tabla de una fila que se comporta como PostgREST: el UPDATE solo toca lo que pasa los filtros y sube `updated_at`. */
function base(fila: Record<string, unknown>, { puede = true } = {}) {
  const escrituras: Record<string, unknown>[] = [];
  const consulta = (accion: (pasa: boolean) => unknown) => {
    const filtros: [string, unknown][] = [];
    const q: Record<string, unknown> = {
      eq: (c: string, v: unknown) => { filtros.push([c, v]); return q; },
      is: (c: string, v: unknown) => { filtros.push([c, v]); return q; },
      select: () => q, order: () => q,
      in: () => Promise.resolve({ data: [{ ...fila }], error: null }),
      maybeSingle: () => Promise.resolve({ data: accion(filtros.every(([c, v]) => fila[c] === v)), error: null }),
    };
    return q;
  };
  const sb = {
    schema: () => ({ from: () => consulta(() => null) }),
    from: () => ({
      select: () => consulta(() => ({ ...fila })),
      update: (p: Record<string, unknown>) => consulta((pasa) => {
        if (!pasa || !puede) return null;
        escrituras.push(p);
        Object.assign(fila, p, { updated_at: V2 + escrituras.length });
        return { id: fila.id };
      }),
    }),
  };
  return { almacen: almacenDeLaBase(sb as never), fila, escrituras };
}

const FILA = { id: 7, store: "BRO", account: "DEMO", phone: "1", notes: null, updated_at: V1 };

describe("guardar un cliente con su versión", () => {
  it("si nadie lo tocó, guarda", async () => {
    const b = base({ ...FILA });
    const r = await b.almacen.guardar(7, { notes: "mía" }, clienteDeLaBase(FILA));
    expect(r.ok && r.valor.notes).toBe("mía");
  });
  it("si otra persona lo cambió, no escribe nada y devuelve cómo está", async () => {
    const b = base({ ...FILA, phone: "2", updated_at: V2 });
    const r = await b.almacen.guardar(7, { notes: "mía" }, clienteDeLaBase(FILA));
    expect(r).toMatchObject({ ok: false, sinPermiso: false, conflicto: { phone: "2", updated_at: V2 } });
    expect(b.escrituras).toEqual([]);
    // Con la versión nueva a la vista, el segundo guardado entra y conserva lo de la otra persona.
    const otra = await b.almacen.guardar(7, { notes: "mía" }, r.ok ? undefined : r.conflicto);
    expect(otra.ok && otra.valor).toMatchObject({ notes: "mía", phone: "2" });
  });
  it("si solo se movió la fecha (un cambio propio ya pintado en la lista), no es un conflicto", async () => {
    const b = base({ ...FILA, phone: "2", updated_at: V2 });
    const r = await b.almacen.guardar(7, { notes: "mía" }, clienteDeLaBase({ ...FILA, phone: "2" }));
    expect(r.ok).toBe(true);
    expect(b.escrituras).toHaveLength(1);
  });
  it("sin permiso sigue siendo «sin permiso», no un conflicto", async () => {
    const r = await base({ ...FILA }, { puede: false }).almacen.guardar(7, { notes: "x" }, clienteDeLaBase(FILA));
    expect(r).toMatchObject({ ok: false, sinPermiso: true });
    expect(r.ok ? null : r.conflicto).toBeUndefined();
  });
  it("sin la versión en la ficha, tampoco se escribe a ciegas", async () => {
    const b = base({ ...FILA, phone: "2" });
    const r = await b.almacen.guardar(7, { notes: "x" }, clienteDeLaBase({ ...FILA, updated_at: null }));
    expect(r.ok ? null : r.conflicto?.phone).toBe("2");
    expect(b.escrituras).toEqual([]);
  });
});

describe("qué cambió la otra persona", () => {
  const c = (x: Record<string, unknown>) => clienteDeLaBase({ ...FILA, ...x });
  it("el mismo instante escrito de dos maneras, vacío y nulo no son cambios", () => {
    expect(camposCambiados(c({ archived_at: "2026-12-20T10:00:00.000Z", notes: "" }), c({ archived_at: "2026-12-20T10:00:00+00:00" }))).toEqual([]);
  });
  it("sale con su rótulo, y el vendedor por su nombre", () => {
    const l = cambiosDeOtraPersona(c({ rep_id: "a", rep_name: "Ana Demo" }), c({ rep_id: "b", rep_name: "Beto Demo", phone: "2" }));
    expect(l.map((x) => [x.es, x.antes, x.despues])).toEqual(expect.arrayContaining([["Vendedor de comisión", "Ana Demo", "Beto Demo"], ["Teléfono", "1", "2"]]));
    expect(l).toHaveLength(2);
  });
});

describe("el demo y la ficha", () => {
  it("el demo hace lo mismo que la base", async () => {
    const a = almacenDemoNuevo();
    const r = await a.leer();
    const tenia = (r.ok ? r.valor[0] : null) as Cliente;
    await new Promise((f) => setTimeout(f, 2));
    await a.guardar(tenia.id, { notes: "de otra persona" });
    const choque = await a.guardar(tenia.id, { terms: "Net 10" }, tenia);
    expect(choque.ok ? null : choque.conflicto?.notes).toBe("de otra persona");
    expect((await a.guardar(tenia.id, { terms: "Net 10" }, choque.ok ? undefined : choque.conflicto)).ok).toBe(true);
  });
  it("todos los guardados de la ficha llevan la versión abierta", () => {
    const ficha = readFileSync("src/app/customers/FichaDeCliente.tsx", "utf8");
    const guardados = ficha.match(/almacen\.guardar\(.*?\), t\(/g) ?? [];
    expect(guardados).toHaveLength(4);
    for (const g of guardados) expect(g).toContain(", abierta), t(");
  });
});
