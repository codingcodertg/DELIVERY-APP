import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// 425: salud_bot_resumen ya no mide el tamaño de TODAS las tablas; mismo jsonb que la 397.
const sql = readFileSync(join(process.cwd(), "supabase/migrations/425_salud_bot_resumen_barata.sql"), "utf8").toLowerCase();

describe("migración 425 (salud_bot_resumen barata)", () => {
  it("re-crea la función con las mismas llaves de salida y el mismo encabezado", () => {
    expect(sql).toContain("create or replace function public.salud_bot_resumen()");
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path to ''");
    expect(sql).toContain("set statement_timeout to '5s'");
    for (const k of ["db_bytes", "conexiones", "conexiones_max", "tablas", "cron_fallas", "http_fallas", "errores_hora"]) {
      expect(sql).toContain(`'${k}'`);
    }
  });
  it("preselecciona candidatas por relpages antes de pg_total_relation_size", () => {
    expect(sql).toMatch(/order by c0\.relpages::bigint[\s\S]*limit 25\) k/);
    expect(sql.replace(/--.*$/gm, "")).not.toMatch(/alter role/);
    expect(sql).toContain("-- @ledger-below");
  });
});
