import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codigoDeTiendaDelPerfil, filasQueVe, suTiendaVeTodo, tiendasSinVendedorQueVe, veLaFila } from "./visibilidad";
import { puedeAbrirCliente } from "./vendedor-por-tienda";

/**
 * D-793: la regla de «quién ve qué cliente» vive en un solo sitio y es el gemelo de la 217. Las demás apps (el Quote
 * Builder la primera) la importan; ninguna escribe la suya.
 */
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").replace(/\r\n/g, "\n");

const fila = (store: string, rep_id: string | null = null, created_by: string | null = null) => ({ store, rep_id, created_by });

describe("el gemelo de erp.customers_ve_la_fila", () => {
  it("admin: todo", () => {
    expect(veLaFila(fila("MCA"), { id: "a", role: "admin", store: null })).toBe(true);
  });
  it("los demás: su tienda, por el NOMBRE del perfil contra el código de la fila", () => {
    expect(veLaFila(fila("MCA"), { id: "m", role: "manager", store: "RDZ McAllen" })).toBe(true);
    expect(veLaFila(fila("bro "), { id: "m", role: "accounting", store: "RDZ Brownsville" })).toBe(true);
    expect(veLaFila(fila("PHR"), { id: "m", role: "manager", store: "RDZ McAllen" })).toBe(false);
    expect(veLaFila(fila("MCA"), { id: "m", role: "manager", store: null })).toBe(false);
  });
  it("el vendedor, además, los suyos por rep_id o created_by; un gerente no", () => {
    expect(veLaFila(fila("PHR", "v"), { id: "v", role: "sales", store: "RDZ McAllen" })).toBe(true);
    expect(veLaFila(fila("PHR", null, "v"), { id: "v", role: "sales", store: null })).toBe(true);
    expect(veLaFila(fila("PHR", "v"), { id: "v", role: "manager", store: "RDZ McAllen" })).toBe(false);
    expect(veLaFila(fila("PHR", "otro"), { id: "v", role: "sales", store: "RDZ McAllen" })).toBe(false);
  });
  it("filasQueVe filtra con la misma regla", () => {
    const filas = [fila("MCA"), fila("PHR", "v"), fila("BRO")];
    expect(filasQueVe(filas, { id: "v", role: "sales", store: "RDZ McAllen" })).toEqual([filas[0], filas[1]]);
  });
  it("el código de la tienda del perfil: nombre → código, código → código, vacío → vacío", () => {
    expect(codigoDeTiendaDelPerfil("RDZ Pharr")).toBe("PHR");
    expect(codigoDeTiendaDelPerfil(" mca ")).toBe("MCA");
    expect(codigoDeTiendaDelPerfil("RDZ Mission")).toBe("MIS");
    expect(codigoDeTiendaDelPerfil("")).toBe("");
    expect(codigoDeTiendaDelPerfil(null)).toBe("");
  });
});

describe("D-NEXT (385): el vendedor, según su tienda", () => {
  const wes = { id: "v", role: "sales" as const, store: "RDZ Weslaco" };
  const phr = { id: "v", role: "sales" as const, store: "RDZ Pharr" };
  it("D-NEXT (389): WES y BRO (de partida) ya NO ven los de otro vendedor; los sin vendedor y los suyos, sí", () => {
    expect(suTiendaVeTodo(wes)).toBe(false);
    expect(suTiendaVeTodo({ store: "RDZ Brownsville" })).toBe(false);
    expect(veLaFila(fila("WES", "otro"), wes)).toBe(false);
    expect(veLaFila(fila("WES"), wes)).toBe(true);
    expect(veLaFila(fila("WES", "v"), wes)).toBe(true);
    expect(veLaFila(fila("BRO", "otro"), { ...wes, store: "RDZ Brownsville" })).toBe(false);
  });
  it("D-NEXT (389): Mission ve también los SIN vendedor de McAllen, no los de otro vendedor ni de otras tiendas", () => {
    const mis = { id: "v", role: "sales" as const, store: "RDZ Mission" };
    expect(tiendasSinVendedorQueVe(mis)).toEqual(["MIS", "MCA"]);
    expect(veLaFila(fila("MCA"), mis)).toBe(true);
    expect(veLaFila(fila("MCA", "otro"), mis)).toBe(false);
    expect(veLaFila(fila("PHR"), mis)).toBe(false);
    expect(veLaFila(fila("MIS"), mis)).toBe(true);
    // McAllen no recibe los de Mission (es de un solo sentido) y un gerente de Mission no gana McAllen.
    expect(veLaFila(fila("MIS"), { ...mis, store: "RDZ McAllen" })).toBe(false);
    expect(veLaFila(fila("MCA"), { id: "m", role: "manager", store: "RDZ Mission" })).toBe(false);
    // Manda lo leído de la base.
    expect(veLaFila(fila("MCA"), { ...mis, sinVendedorDeOtras: {} })).toBe(false);
    expect(puedeAbrirCliente({ rep_id: null, created_by: null, store: "MCA" }, { esVendedor: true, userId: "v", miTienda: "RDZ Mission" })).toBe(true);
    expect(puedeAbrirCliente({ rep_id: "otro", created_by: null, store: "MCA" }, { esVendedor: true, userId: "v", miTienda: "RDZ Mission" })).toBe(false);
  });
  it("la 389 en la base: columna por tienda, las dos firmas desde la viva y sin perder nada", () => {
    const sql = leer("supabase/migrations/389_clientes_visibilidad_junta.sql");
    expect(sql).toContain("add column if not exists reps_see_unassigned_from text[] not null default '{}'");
    expect((sql.match(/-- 389: Mission/g) ?? []).length).toBe(2);
    expect(sql).toContain("p_rep = auth.uid() or p_rep2 = auth.uid() or p_creador = auth.uid()");
    expect(sql).toContain("p.customers_role = 'admin'");
    expect(sql).toContain("grant execute on function erp.tiendas_de_clientes() to authenticated;");
    expect(sql).not.toMatch(/update erp\.stores/);
    expect(sql).toContain("values ('389_clientes_visibilidad_junta.sql'");
  });
  it("MIS, MCA, PHR, EDG: los suyos y los sin vendedor de su tienda; no los de otro vendedor", () => {
    expect(veLaFila(fila("PHR"), phr)).toBe(true);
    expect(veLaFila(fila("PHR", "v"), phr)).toBe(true);
    expect(veLaFila(fila("PHR", "otro"), phr)).toBe(false);
    expect(veLaFila(fila("EDG", "otro"), { ...phr, store: "RDZ Edinburg" })).toBe(false);
  });
  it("manda el ajuste leído de la base, no la lista de partida", () => {
    expect(veLaFila(fila("PHR", "otro"), { ...phr, tiendasQueVenTodo: ["PHR"] })).toBe(true);
    expect(veLaFila(fila("WES", "otro"), { ...wes, tiendasQueVenTodo: [] })).toBe(false);
  });
  it("gerente y oficina: su tienda entera, como antes", () => {
    expect(veLaFila(fila("PHR", "otro"), { id: "m", role: "manager", store: "RDZ Pharr" })).toBe(true);
    expect(veLaFila(fila("PHR", "otro"), { id: "m", role: "accounting", store: "RDZ Pharr" })).toBe(true);
  });
  it("abrir: los suyos y los sin vendedor de su tienda; ni los de otro vendedor ni los sin vendedor de otra tienda", () => {
    const yo = { esVendedor: true, userId: "v", miTienda: "RDZ Weslaco" };
    expect(puedeAbrirCliente({ rep_id: null, created_by: null, store: "WES" }, yo)).toBe(true);
    expect(puedeAbrirCliente({ rep_id: "v", created_by: null, store: "PHR" }, yo)).toBe(true);
    expect(puedeAbrirCliente({ rep_id: "otro", created_by: null, store: "WES" }, yo)).toBe(false);
    expect(puedeAbrirCliente({ rep_id: null, created_by: null, store: "PHR" }, yo)).toBe(false);
    expect(puedeAbrirCliente({ rep_id: "otro", created_by: null, store: "WES" }, { esVendedor: false, userId: "m" })).toBe(true);
  });
  it("la 385 lo dice en la base: ajuste por tienda, WES y BRO encendidas, solo el vendedor cambia, el admin de Clientes sigue", () => {
    const sql = leer("supabase/migrations/385_clientes_vendedor_por_tienda.sql");
    expect(sql).toContain("add column if not exists reps_see_all_customers boolean not null default false");
    expect(sql).toContain("where id in ('WES', 'BRO')");
    expect(sql).toContain("p.role is distinct from 'sales'");
    expect(sql).toContain("or p_rep is null");
    expect(sql).toContain("p.customers_role = 'admin'");
    expect(sql).toContain("if not erp.es_admin_de_clientes() then");
    expect((sql.match(/\$fn\$/g) ?? []).length % 2).toBe(0);
    expect(sql).toContain("values ('385_clientes_vendedor_por_tienda.sql'");
    // Revisión de seguridad: los lectores security definer de erp.customers también exigen la regla de la fila.
    for (const f of ["public.cuentas_de_clientes()", "erp.busca_clientes_para_asociar(p_q text)", "erp.empresa_en_mis_tiendas(p_company uuid)", "public.leads_cruce_en_mi_tienda(p_customer bigint)"]) {
      expect(sql).toContain("CREATE OR REPLACE FUNCTION " + f);
    }
    expect(sql).toContain("sin la regla de la fila");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION erp.asociados_de_la_empresa(p_company uuid)");
    expect(sql).toContain("CREATE OR REPLACE FUNCTION erp.asociaciones_pendientes(p_company uuid)");
  });
});

describe("una sola regla en todas las apps", () => {
  it("la 217 sigue diciendo lo mismo que el gemelo: admin; tienda; y el vendedor los suyos", () => {
    const sql = leer("supabase/migrations/217_clientes_solo_su_tienda.sql");
    expect(sql).toContain("when p.role = 'admin' then true");
    expect(sql).toContain("upper(btrim(coalesce(p_store, ''))) = erp.customers_codigo_de_tienda(p.store)");
    expect(sql).toContain("or (p.role = 'sales' and (p_rep = auth.uid() or p_creador = auth.uid()))");
  });
  it("el Quote Builder importa la regla, no la reescribe", () => {
    const lib = leer("src/lib/estimator/clientes-para-cotizar.ts");
    expect(lib).toContain('from "@/lib/customers/visibilidad"');
    expect(lib).toContain("veLaFila(c, yo)");
    expect(lib).not.toContain("codigoDeMiTienda");
    expect(lib).not.toContain("rep_id === yo.id");
  });
});
