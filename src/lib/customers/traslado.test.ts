import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AvisoDeTraslado, MarcaDelTraslado } from "@/app/customers/AvisoDeTraslado";
import { almacenDeLaBase } from "./almacen";
import { CLIENTES_DEMO } from "./demo";
import { solicitudDeLaBase } from "./solicitud-de-cliente";
import { marcaDeLaEmpresa, trasladoDeLaBase, trasladoDeLaDemo, type ClienteDelTraslado } from "./traslado";
import { veLaFila } from "./visibilidad";

/** D-NEXT (438): el vendedor que cambia de tienda conserva 30 días sus cuentas de la anterior. */
const NOMBRE = "438_clientes_treinta_dias_tras_traslado.sql";
const sql = readFileSync(join(process.cwd(), "supabase/migrations", NOMBRE), "utf8").replace(/\r\n/g, "\n");
type T = (a: string, b: string) => string;
const en: T = (a) => a;
const es: T = (_a, b) => b;
const dato = (x: Partial<ClienteDelTraslado> = {}): ClienteDelTraslado => ({ customer_id: 10, from_store: "MCA", to_store: "PHR", add_to_store: "PHR", last_day: "2027-01-19", days_left: 12, requested: false, in_new_store: false, ...x });
const aviso = (x: Partial<ClienteDelTraslado>, t = en) => renderToStaticMarkup(createElement(AvisoDeTraslado, { dato: dato(x), cliente: CLIENTES_DEMO[0], hermanas: [], almacen: {} as never, onPedida: () => {}, t }));

describe("lo que llega de la base", () => {
  it("por id; las asignadas después del traslado no llevan cuenta atrás", () => {
    const m = trasladoDeLaBase([
      { customer_id: 10, from_store: "MCA", to_store: "PHR", add_to_store: "PHR", last_day: "2027-01-19", days_left: 12, requested: false, in_new_store: false, assigned_after: false },
      { customer_id: 11, from_store: "MCA", to_store: "PHR", add_to_store: "PHR", last_day: "2027-01-19", days_left: 12, requested: false, in_new_store: false, assigned_after: true },
    ]);
    expect([...m.keys()]).toEqual([10]);
    expect(m.get(10)).toEqual(dato());
  });
  it("sin la 438 (la función no existe) se dice sinTabla, y la pantalla sigue como antes", async () => {
    for (const code of ["PGRST202", "42883"]) {
      const sb = { rpc: async () => ({ data: null, error: { code, message: "no function" } }) };
      const r = await almacenDeLaBase(sb as never).clientesDelTraslado!();
      expect(!r.ok && r.sinTabla).toBe(true);
    }
  });
});

describe("la marca de la lista", () => {
  const m = (...d: ClienteDelTraslado[]) => new Map(d.map((x) => [x.customer_id, x]));
  it("los días; pedida; nada si ya está en la tienda nueva o no es de un traslado", () => {
    expect(marcaDeLaEmpresa([{ id: 10 }], m(dato()))).toEqual({ tipo: "dias", dias: 12 });
    expect(marcaDeLaEmpresa([{ id: 10 }], m(dato({ requested: true, days_left: 0 })))).toEqual({ tipo: "pedida" });
    expect(marcaDeLaEmpresa([{ id: 10 }], m(dato({ in_new_store: true })))).toBeNull();
    expect(marcaDeLaEmpresa([{ id: 99 }], m(dato()))).toBeNull();
    expect(renderToStaticMarkup(createElement(MarcaDelTraslado, { marca: { tipo: "dias", dias: 12 }, t: es }))).toContain("Quedan 12 días");
  });
});

describe("el aviso al abrir la cuenta", () => {
  it("los días que quedan, el último que la ve y el botón a la tienda nueva", () => {
    const h = aviso({});
    expect(h).toContain("12 days left");
    expect(h).toContain("01/19/2027");
    expect(h).toContain("data-pedir-mi-tienda-nueva");
    expect(aviso({}, es)).toContain("Quedan 12 días");
    expect(aviso({ days_left: 1 })).toContain("Last day");
  });
  it("pedida: espera al admin, sin botón; pasado el plazo no promete una fecha", () => {
    const h = aviso({ requested: true });
    expect(h).toContain("waiting for the admin");
    expect(h).not.toContain("data-pedir-mi-tienda-nueva");
    expect(aviso({ requested: true, days_left: 0 })).not.toContain("01/19/2027");
  });
  it("ya está en la tienda nueva: no la pierde; sin tienda hoy: no hay a dónde pedirla", () => {
    expect(aviso({ in_new_store: true })).toContain('data-aviso-traslado="ya-esta"');
    expect(aviso({ to_store: null, add_to_store: null })).not.toContain("data-pedir-mi-tienda-nueva");
  });
});

describe("Mission comparte los clientes de McAllen", () => {
  const de = (tienda: string) => trasladoDeLaDemo(CLIENTES_DEMO.map((c) => (c.id === 4 ? { ...c, rep_id: "demo-ana" } : c)), [], { id: "demo-ana", store: "RDZ Mission" }, { tienda, dias: 12 });
  it("de McAllen a Mission no hay cuenta atrás; de otra tienda a Mission se pide en McAllen", () => {
    expect(de("MCA").size).toBe(0);
    expect(de("EDG").get(4)).toMatchObject({ to_store: "MIS", add_to_store: "MCA" });
    const h = aviso({ to_store: "MIS", add_to_store: "MCA" });
    expect(h).toContain("Request to add to RDZ McAllen");
  });
  it("si su tienda no se puede pedir, no hay botón (nunca otra en su lugar)", () => {
    expect(aviso({ to_store: "MIS", add_to_store: "MIS" })).not.toContain("data-pedir-mi-tienda-nueva");
  });
});

describe("el gemelo y la demo", () => {
  const yo = { id: "v", role: "sales" as const, store: "RDZ Pharr" };
  it("vencida, ni los suyos de la tienda anterior; los de otras tiendas y los sin vendedor de la suya, igual", () => {
    const suya = { store: "MCA", rep_id: "v", created_by: null };
    expect(veLaFila(suya, yo)).toBe(true);
    expect(veLaFila(suya, { ...yo, tiendasVencidas: ["MCA"] })).toBe(false);
    expect(veLaFila({ ...suya, store: "EDG" }, { ...yo, tiendasVencidas: ["MCA"] })).toBe(true);
    expect(veLaFila({ store: "PHR", rep_id: null, created_by: null }, { ...yo, tiendasVencidas: ["MCA"] })).toBe(true);
    expect(veLaFila(suya, { ...yo, role: "admin", tiendasVencidas: ["MCA"] })).toBe(true);
  });
  it("solo una solicitud abierta y a SU tienda nueva cuenta como pedida, y la sostiene pasado el plazo", () => {
    const pide = (status: string, tienda: string) => solicitudDeLaBase({ id: 1, kind: "tienda", customer_id: 10, requested_by: "demo-ana", stores: [tienda], status, payload: { modo: "agregar" } });
    const de = (dias: number, ...s: ReturnType<typeof pide>[]) => trasladoDeLaDemo(CLIENTES_DEMO, s, { id: "demo-ana", store: "RDZ Pharr" }, { tienda: "MCA", dias });
    expect(de(12).get(10)).toMatchObject({ days_left: 12, requested: false, in_new_store: false });
    expect(de(12).get(1)).toMatchObject({ in_new_store: true });
    expect(de(0).size).toBe(0);
    expect(de(0, pide("review", "PHR")).get(10)).toMatchObject({ requested: true, days_left: 0 });
    expect(de(0, pide("pending", "EDG")).size).toBe(0);
    expect(de(0, pide("rejected", "PHR")).size).toBe(0);
  });
});

describe("la migración 438", () => {
  const [cuerpo, registro] = sql.split("-- @ledger-below");
  it("lleva su registro con el checksum, sin transacción propia ni roles de conexión", () => {
    expect(registro).toContain(`'${NOMBRE}'`);
    expect(registro).toContain(createHash("sha256").update(cuerpo).digest("hex"));
    expect(cuerpo).not.toMatch(/^\s*(begin|commit);|alter (role|database)/im);
    expect(cuerpo).toContain("set local lock_timeout");
  });
  it("no pierde nada de la regla viva y añade solo los 30 días de Texas", () => {
    for (const x of ["p.customers_role = 'admin'", "p.role is distinct from 'sales'", "s.reps_see_all_customers", "s.reps_see_unassigned_from", "p_rep = auth.uid() or p_rep2 = auth.uid() or p_creador = auth.uid()"]) expect(cuerpo).toContain(x);
    expect(cuerpo).toContain("(now() at time zone 'America/Chicago')::date >= t.moved_on + 30");
  });
  it("las dos políticas de lectura llevan la misma condición (si no, Postgres llama a la regla dos veces por fila)", () => {
    const cond = "(id = any (array(select m.customer_id from erp.mis_clientes_del_traslado() m)) or erp.customers_ve_la_fila(rep_id, rep2_id, created_by, store))";
    expect(cuerpo.split(cond)).toHaveLength(3);
  });
  it("solo cuenta como asignación posterior un cambio real de la fila, no una solicitud ('review'/'corrected')", () => {
    expect(cuerpo).toContain("h.kind in ('create', 'edit', 'rep', 'approved', 'merge', 'restore')");
    expect(cuerpo).toContain("h.before ->> 'rep_id' is distinct from y.id::text");
  });
  it("el registro de traslados solo lo escribe el disparador", () => {
    expect(cuerpo).toContain("revoke all on erp.customer_rep_relocations from public, anon, authenticated, service_role;");
    expect(cuerpo).not.toMatch(/grant (all|insert|update|delete)[^;]*customer_rep_relocations/i);
    expect(cuerpo).not.toMatch(/delete from erp\.customers|update erp\.customers /i);
  });
});
