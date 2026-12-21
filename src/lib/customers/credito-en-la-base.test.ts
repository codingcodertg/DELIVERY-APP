import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { almacenDeLaBase, COLUMNAS, COLUMNAS_AL_PEDIR, COLUMNAS_DE_SOLICITUD_429, leeFichas, VISTA_DE_CLIENTES, VISTA_DE_SOLICITUDES } from "./almacen";
import { CAMPOS, clienteDeLaBase, GRUPOS_QUE_NO_VE_EL_VENDEDOR } from "./reglas";

/**
 * 432: el crédito y los términos no le llegan al vendedor desde la BASE (el #1247 solo los escondía en pantalla). Lo que
 * ve cada rol lo comprueba la propia migración con sesiones simuladas, al ensayarla y al aplicarla; aquí, que el código y
 * el SQL hablan de los mismos campos y que ninguna lectura de la app se salta la vista.
 */
const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const NOMBRE = "432_clientes_credito_no_llega_al_vendedor.sql";
const sql = leer(`supabase/migrations/${NOMBRE}`);
const DE_CREDITO = CAMPOS.filter((c) => GRUPOS_QUE_NO_VE_EL_VENDEDOR.includes(c.grupo)).map((c) => c.key as string).sort();
const lista = (s: string) => s.split(",").map((x) => x.trim());
const enComillas = (s: string) => [...s.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
type R = { data: unknown; error: { code: string; message: string } | null };

describe("la migración 432", () => {
  it("tapa los mismos campos que la pantalla: los del grupo «credito»", () => {
    expect(DE_CREDITO).toEqual(["account_no", "credit_limit", "euler_limit", "tax_terms", "terms"]);
    const listas = [...sql.matchAll(/array\[('terms'[^\]]*)\]/g)].map((m) => enComillas(m[1]));
    expect(listas).toHaveLength(3); // sin_credito, el permiso por columna y la comprobación
    for (const l of listas) expect(l).toEqual(DE_CREDITO);
  });
  it("las vistas traen todas las columnas que pide la app, y solo se pueden leer", () => {
    const vista = (n: string) => sql.slice(sql.indexOf(`view erp.${n} with`), sql.indexOf(";", sql.indexOf(`view erp.${n} with`)));
    for (const c of lista(COLUMNAS)) expect(vista(VISTA_DE_CLIENTES)).toMatch(new RegExp(`\\b[ck]\\.${c}\\b`));
    for (const c of lista(COLUMNAS_DE_SOLICITUD_429)) expect(vista(VISTA_DE_SOLICITUDES)).toMatch(new RegExp(`(r\\.|as )${c}\\b`));
    expect(vista(VISTA_DE_CLIENTES)).toContain("security_invoker = true");
    for (const c of DE_CREDITO) expect(vista(VISTA_DE_CLIENTES)).not.toMatch(new RegExp(`\\bc\\.${c}\\b`));
    expect(sql).toContain("revoke all on erp.customers_credito, erp.customers_ficha from public, anon, authenticated, service_role;");
    expect(sql).toContain("revoke all on erp.customer_requests_ficha from public, anon, authenticated, service_role;");
  });
  it("lleva su registro con el checksum del cuerpo, sin transacción propia ni roles de conexión", () => {
    const [cuerpo, registro] = sql.split("-- @ledger-below");
    expect(registro).toContain(`'${NOMBRE}'`);
    expect(registro).toContain(createHash("sha256").update(cuerpo).digest("hex"));
    expect(cuerpo).not.toMatch(/^\s*(begin|commit);|alter (role|database)/im);
  });
});

describe("la app lee por las vistas", () => {
  it("con la 432, por la vista; sin ella, por la tabla como antes; otro error no se reintenta", async () => {
    const prueba = async (respuestas: R[]) => {
      const tablas: string[] = [];
      const r = await leeFichas(async (tabla) => { tablas.push(tabla); return respuestas.shift()!; });
      return { tablas, r };
    };
    expect((await prueba([{ data: [1], error: null }])).tablas).toEqual([VISTA_DE_CLIENTES]);
    const sin = await prueba([{ data: null, error: { code: "PGRST205", message: "no view" } }, { data: [2], error: null }]);
    expect(sin.tablas).toEqual([VISTA_DE_CLIENTES, "customers"]);
    expect(sin.r.data).toEqual([2]);
    expect((await prueba([{ data: null, error: { code: "42501", message: "denied" } }])).tablas).toEqual([VISTA_DE_CLIENTES]);
  });
  it("lo que una solicitud devuelve al escribirse no pide las tres jsonb, y la solicitud vuelve entera con lo que se mandó", async () => {
    for (const c of ["payload", "before", "payload_original"]) expect(lista(COLUMNAS_AL_PEDIR)).not.toContain(c);
    const pedido: unknown[] = [];
    const sb = { from: (tabla: string) => ({ insert: (v: unknown) => { pedido.push(tabla, v); return { select: (c: string) => { pedido.push(c); return { maybeSingle: async () => ({ data: { id: 9, requested_by: "u", status: "pending", kind: "edicion", customer_id: 7 }, error: null }) }; } }; } }) };
    const cliente = clienteDeLaBase({ id: 7, store: "MCA", account: "ACME", phone: "1" });
    const r = await almacenDeLaBase(sb as never).solicitarEdicion(cliente, { phone: "2" }, "");
    expect(pedido[0]).toBe("customer_requests");
    expect(pedido[2]).toBe(COLUMNAS_AL_PEDIR);
    expect(r.ok && [r.valor.id, r.valor.payload, r.valor.before]).toEqual([9, { phone: "2" }, { account: "ACME", phone: "1" }]);
  });
  it("si al vendedor le llega el crédito en null, su edición no lo lleva: ni lo borra ni sale como cambio", async () => {
    const { parcheDe, formDe } = await import("./reglas");
    const visto = clienteDeLaBase({ id: 7, store: "MCA", account: "ACME", website: null, terms: null, credit_limit: null });
    const { parche } = parcheDe({ ...formDe(visto), website: "acme.example" }, formDe(visto));
    expect(Object.keys(parche)).toEqual(["website"]);
  });
  it("ninguna lectura de la app pide crédito a la tabla ni las jsonb de una solicitud", () => {
    const ficheros = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true })
      .flatMap((d) => (d.isDirectory() ? ficheros(`${dir}/${d.name}`) : /\.tsx?$/.test(d.name) && !/\.test\./.test(d.name) ? [`${dir}/${d.name}`] : []));
    const malas: string[] = [];
    for (const f of ficheros("src")) {
      for (const m of leer(f).matchAll(/\.from\("(customers|customer_requests)"\)([\s\S]{0,160}?)\.select\(([^)]*)\)/g)) {
        // Escribir y contar piden "id" o COLUMNAS_AL_PEDIR; el Estimador, sus columnas (sin crédito).
        if (!/^("id"|COLUMNAS_AL_PEDIR|COLUMNAS_PARA_COTIZAR(_SIN_382)?)$/.test(m[3])) malas.push(`${f}: ${m[0].slice(0, 120)}`);
      }
    }
    expect(malas).toEqual([]);
    const estimador = leer("src/lib/estimator/clientes-para-cotizar.ts");
    for (const c of DE_CREDITO) expect(estimador).not.toMatch(new RegExp(`COLUMNAS_PARA_COTIZAR_SIN_382 = "[^"]*\\b${c}\\b`));
  });
});
