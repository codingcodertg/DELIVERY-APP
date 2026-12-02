import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

/**
 * 369 (calendario 2 en 1): el cupo solo se fía de una aprobación revisada, y un empleado no puede aprobarse solo.
 * La base no corre en las pruebas; se comprueba que la migración lleva las dos defensas.
 */
const sql = readFileSync("supabase/migrations/369_ausencias_en_cupo.sql", "utf8").replace(/\r\n/g, "\n");

describe("migración 369", () => {
  it("el filtro de cupo exige revisor y que no sea la misma persona (salvo admin), en las dos consultas", () => {
    expect(sql.match(/t\.status = 'approved' and t\.type in \('vacation','sick'\)/g)).toHaveLength(2);
    expect(sql.match(/and t\.reviewed_by is not null/g)).toHaveLength(2);
    expect(sql.match(/t\.reviewed_by <> t\.employee_id\s+or exists \(select 1 from public\.profiles r where r\.id = t\.reviewed_by and r\.role = 'admin'\)/g)).toHaveLength(2);
    expect(sql).toMatch(/or exists \(select 1 from public\.delivery_driver_day x where x\.day = d and x\.driver_id = cd\.id and x\.works\)/);
  });

  it("disparador: quien no es gerente solo inserta en pending y no decide ni cambia una decidida", () => {
    expect(sql).toMatch(/create trigger guarda_solicitud_de_tiempo_libre before insert or update on clockin\.time_off_requests/);
    expect(sql).toMatch(/if auth\.uid\(\) is null or clockin\.auth_is_manager\(\) then return new; end if;/);
    expect(sql).toMatch(/new\.status is distinct from 'pending'::clockin\.request_status/);
    for (const c of ["status", "reviewed_by", "reviewed_at", "manager_comment"]) expect(sql).toContain(`new.${c} is distinct from old.${c}`);
    expect(sql).toMatch(/old\.status <> 'pending'::clockin\.request_status/);
    expect(sql).toMatch(/revoke all on function clockin\.guarda_solicitud_de_tiempo_libre\(\) from public, anon, authenticated/);
  });

  it("cupo_de_dias_calc conserva la firma (el revoke de la 362 sigue valiendo)", () => {
    expect(sql).toContain("CREATE OR REPLACE FUNCTION public.cupo_de_dias_calc(p_desde date, p_hasta date, p_excluir uuid DEFAULT NULL::uuid)");
  });
});
