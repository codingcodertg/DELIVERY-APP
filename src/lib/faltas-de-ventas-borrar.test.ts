import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { checksum, shaDeclarado } from "../../scripts/db/ledger.mjs";
import { calculaKpis, estaAnulada, faltasDemo, faltasVivas, motivoDeBorrado, puedeBorrarFalta, MAX_MOTIVO_BORRADO } from "./faltas-de-ventas";

// Rama kpi-borrar-falta (migración 368): borrar una falta puesta por error, borrado suave, solo el admin.
const raiz = process.cwd();
const lee = (p: string) => readFileSync(join(raiz, p), "utf8");

describe("borrar una falta de ventas (puro)", () => {
  it("estaAnulada: solo con voided_at; sin la columna cuenta como viva", () => {
    expect(estaAnulada({ voided_at: "2026-12-01T10:00:00Z" })).toBe(true);
    expect(estaAnulada({ voided_at: null })).toBe(false);
    expect(estaAnulada({})).toBe(false);
    expect(estaAnulada({ voided_at: "" })).toBe(false);
    expect(estaAnulada(null)).toBe(false);
  });
  it("faltasVivas quita las borradas y los KPIs dejan de contarlas (también en el periodo anterior)", () => {
    const ahora = new Date("2026-12-01T18:00:00Z");
    const todas = faltasDemo(ahora);
    const borrada = { ...todas[0], voided_at: "2026-12-01T12:00:00Z" };
    const anterior = { ...todas[5], voided_at: "2026-12-01T12:00:00Z" };
    const lista = [borrada, ...todas.slice(1, 5), anterior, ...todas.slice(6)];
    expect(faltasVivas(lista)).toHaveLength(todas.length - 2);
    const r = { desde: "2026-11-02", hasta: "2026-12-01" };
    const antes = calculaKpis({ faltas: todas, ordenes: [], ...r });
    const despues = calculaKpis({ faltas: faltasVivas(lista), ordenes: [], ...r });
    const tot = (fs: typeof antes) => fs.reduce((s, f) => s + f.total, 0);
    const prev = (fs: typeof antes) => fs.reduce((s, f) => s + f.totalAnterior, 0);
    expect(tot(despues)).toBe(tot(antes) - 1);
    expect(prev(despues)).toBe(prev(antes) - 1);
  });
  it("el motivo es obligatorio, limpio y con tope", () => {
    expect(motivoDeBorrado("")).toBeNull();
    expect(motivoDeBorrado("   ")).toBeNull();
    expect(motivoDeBorrado(null)).toBeNull();
    expect(motivoDeBorrado("  vendedor   equivocado ")).toBe("vendedor equivocado");
    expect(motivoDeBorrado("x".repeat(900))!.length).toBe(MAX_MOTIVO_BORRADO);
  });
  it("solo el admin del hub borra", () => {
    expect(puedeBorrarFalta({ role: "admin" })).toBe(true);
    for (const role of ["manager", "logistics", "sales", "accounting", null]) expect(puedeBorrarFalta({ role })).toBe(false);
    expect(puedeBorrarFalta(null)).toBe(false);
  });
});

describe("borrar una falta de ventas (forma del servidor y de las pantallas)", () => {
  const acc = lee("src/app/(app)/faltas-de-ventas-actions.ts");
  const fn = acc.slice(acc.indexOf("export async function voidSalesFault"));
  it("motivo, sesión y admin ANTES de la llave de servicio; el UPDATE acotado a una falta viva", () => {
    const i = (s: string) => fn.indexOf(s);
    expect(i("motivoDeBorrado(")).toBeGreaterThan(-1);
    expect(i("motivoDeBorrado(")).toBeLessThan(i("quienSoy()"));
    expect(i("quienSoy()")).toBeLessThan(i("puedeBorrarFalta(yo)"));
    expect(i("puedeBorrarFalta(yo)")).toBeLessThan(i("createAdminClient()"));
    expect(fn).toMatch(/\.eq\("id", id\)\.eq\("kind", KIND_FALTA_DE_VENTAS\)\.is\("voided_at", null\)/);
    expect(fn).toMatch(/Migration 368 pending/);
  });
  it("los KPIs leen con «*» y quitan las borradas antes de contar", () => {
    expect(acc).toMatch(/faltas = faltasVivas\(faltas\);\s*\n[\s\S]*calculaKpis\(/);
  });
  it("las órdenes de las faltas se abren en tarjeta, no en otra pestaña", () => {
    for (const p of ["src/app/recruiting/(recruiting)/sales-kpis/page.tsx", "src/components/recruiting/HistorialDeRrhh.tsx"]) {
      const s = lee(p);
      expect(s, p).toMatch(/<OrdenEnTarjeta /);
      expect(s, p).not.toMatch(/target="_blank"/);
      expect(s, p).toMatch(/<BorrarFalta /);
    }
  });
  it("migración 368: solo agrega columnas y el check; ledger válido", () => {
    const nombre = "368_borrar_falta_de_ventas.sql";
    const sql = lee("supabase/migrations/" + nombre);
    for (const c of ["voided_at timestamptz", "voided_by uuid references public.profiles(id)", "voided_by_name text", "voided_reason text"]) expect(sql).toContain(c);
    expect(sql).toMatch(/voided_at is null or \(kind = 'employee_sales_fault' and length\(btrim\(coalesce\(voided_reason, ''\)\)\) > 0\)/);
    expect(sql).not.toMatch(/^\s*(begin|commit);/im);
    expect(sql).not.toMatch(/drop constraint if exists hr_history_kind_check/);
    expect(shaDeclarado(sql, nombre)).toBe(checksum(sql));
  });
});
