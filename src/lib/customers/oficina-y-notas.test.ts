import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { almacenDemoNuevo } from "./demo";
import { cuandoDeNota, MAX_NOTA, notaDeLaBase, notaValida, notasEnOrden } from "./notas-internas";
import { edicionEsSolicitud } from "./edicion-como-solicitud";
import { altaEsSolicitud, puedeDarDeAlta } from "./solicitud-de-cliente";
import { puedeEditar } from "./reglas";
import { veNotasInternas } from "./admin-de-clientes";

/** D-NEXT (427): la oficina ve los clientes de su tienda y pide como ventas; notas internas en la ficha. */
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const MIG = "supabase/migrations/427_clientes_oficina_y_notas_internas.sql";

describe("la oficina (accounting) pide como ventas, sin editar directo", () => {
  it("alta y edición como solicitud; editar directo no", () => {
    expect(altaEsSolicitud("accounting")).toBe(true);
    expect(puedeDarDeAlta("accounting")).toBe(true);
    expect(edicionEsSolicitud("accounting")).toBe(true);
    expect(puedeEditar("accounting")).toBe(false);
  });
  it("la migración abre la lectura de la tienda a la oficina y las asociaciones a customers_can_request", () => {
    const sql = leer(MIG);
    expect(sql).toContain("p.role = any (array['admin','manager','sales','accounting'])");
    expect(sql).not.toMatch(/alter\s+(role|database)/i);
    expect(sql).toContain("-- @ledger-below");
    // Las dos funciones recreadas ya no exigen customers_can_write (salvo en los comentarios y la autocomprobación).
    const cuerpo = sql.split("-- Autocomprobacion")[0].replace(/^\s*--.*$/gm, "");
    expect(cuerpo).not.toContain("erp.customers_can_write()");
    expect(cuerpo.match(/erp\.customers_can_request\(\)/g)?.length).toBe(2);
  });
});

describe("notas internas", () => {
  it("valida el texto como la base (1–4000 sin espacios de los lados)", () => {
    expect(notaValida("   ")).toBe(false);
    expect(notaValida(" llamé ")).toBe(true);
    expect(notaValida("x".repeat(MAX_NOTA))).toBe(true);
    expect(notaValida("x".repeat(MAX_NOTA + 1))).toBe(false);
  });
  it("lee la fila de la base y ordena lo más nuevo primero", () => {
    const a = notaDeLaBase({ id: 1, customer_id: "7", body: "a", created_by: null, created_at: "2026-12-01T10:00:00Z" });
    const b = notaDeLaBase({ id: 2, customer_id: 7, body: "b", created_by: "u", created_at: "2026-12-02T10:00:00Z" });
    expect(a.customer_id).toBe(7);
    expect(a.created_by_name).toBeNull();
    expect(notasEnOrden([a, b]).map((n) => n.id)).toEqual([2, 1]);
    expect(cuandoDeNota("no-fecha")).toBe("no-fecha");
    expect(cuandoDeNota("2026-12-02T16:05:00Z")).toBe("12/02/2026 10:05");
  });
  it("el almacén demo lista y agrega notas por cliente", async () => {
    const al = almacenDemoNuevo();
    const antes = await al.notas!(1);
    expect(antes.ok && antes.valor.length).toBe(1);
    const r = await al.agregarNota!(1, "  Llamé por el saldo  ");
    expect(r.ok && r.valor.body).toBe("Llamé por el saldo");
    const despues = await al.notas!(1);
    expect(despues.ok && despues.valor.length).toBe(2);
    const otra = await al.notas!(2);
    expect(otra.ok && otra.valor.length).toBe(0);
    const mal = await al.agregarNota!(999999, "x");
    expect(mal.ok).toBe(false);
  });
  it("D-NEXT (428): las notas solo para oficina y admins (no vendedor, gerente ni tienda)", () => {
    expect(veNotasInternas("admin")).toBe(true);
    expect(veNotasInternas("accounting")).toBe(true);
    for (const r of ["sales", "manager", "store", "driver", null]) expect(veNotasInternas(r)).toBe(false);
    const f = leer("src/app/customers/FichaDeCliente.tsx");
    expect(f).toContain("{cliente && !editando && veNotas && <NotasInternas clienteId={cliente.id} almacen={almacen} t={t} />}");
    expect(leer("src/app/customers/page.tsx")).toContain("veNotas={veNotasInternas(role)}");
    const sql = leer("supabase/migrations/428_notas_internas_solo_oficina.sql");
    expect(sql).toContain("as restrictive");
    expect(sql).toContain("'accounting'");
    expect(sql).not.toMatch(/alter\s+(role|database)/i);
    expect(sql).toContain("-- @ledger-below");
    expect(f).toContain("puedeEditar={puedeSubirArchivos ?? puedeEditar}");
  });
  it("la tabla: solo agregar, autor y fecha de la base, RLS por la fila visible", () => {
    const sql = leer(MIG);
    expect(sql).toContain("grant select, insert on erp.customer_notes to authenticated;");
    expect(sql).toContain("NEW.created_by := auth.uid();");
    expect(sql).toContain("alter table erp.customer_notes enable row level security;");
    expect(sql).toContain("using (exists (select 1 from erp.customers c where c.id = customer_notes.customer_id));");
  });
});
