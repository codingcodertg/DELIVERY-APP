import { describe, it, expect } from "vitest";
import {
  cabe, capacidadDelDia, cargaDeOrden, choferesDelDia, estadoDelDia, masDias, minutosDelTurno, ordenesQueQuedan,
  siguienteDiaDisponible, usadoDelDia, diaDeLaSemana, estaFueraPorAusencia, type AusenciaDeChofer, type PerfilDeChofer,
} from "./cupo-del-dia";

const julio: PerfilDeChofer = { id: "j", nombre: "Julio", maxOrdenes: 10, maxMillas: 208 };
const ernesto: PerfilDeChofer = { id: "e", nombre: "Ernesto", maxOrdenes: 9, maxMillas: 199 };
// 2026-12-07 lunes, 2026-12-12 sábado, 2026-12-13 domingo
const LUN = "2026-12-07", SAB = "2026-12-12", DOM = "2026-12-13";

describe("cupo del día", () => {
  it("días de la semana y turnos", () => {
    expect(diaDeLaSemana(LUN)).toBe(1);
    expect(minutosDelTurno(LUN)).toBe(570);
    expect(minutosDelTurno(SAB)).toBe(450);
    expect(minutosDelTurno(DOM)).toBe(0);
  });

  it("una orden cuenta ida y vuelta, con 12 mi de ida si no tiene millas", () => {
    expect(cargaDeOrden({ route_miles: 30 })).toEqual({ ordenes: 1, millas: 60, minutos: 100 });
    expect(cargaDeOrden({ route_miles: null }).millas).toBe(24);
    expect(cargaDeOrden(null).minutos).toBe(52);
  });

  it("capacidad = suma de los choferes; el sábado escala por turno; el domingo es cero", () => {
    expect(capacidadDelDia(LUN, [julio, ernesto])).toEqual({ ordenes: 19, millas: 407, minutos: 1140 });
    const sab = capacidadDelDia(SAB, [julio]);
    expect(sab.ordenes).toBe(7); // floor(10 × 450/570)
    expect(sab.millas).toBeCloseTo(164.2, 1);
    expect(capacidadDelDia(DOM, [julio]).ordenes).toBe(0);
  });

  it("lo usado: recogidas e intertienda cuentan; canceladas, borradores y práctica no", () => {
    const filas = [
      { id: "1", delivery_date: LUN, stage: "approved", route_miles: 10 },
      { id: "2", delivery_date: LUN, stage: "picked_up", route_miles: 5 },
      { id: "3", delivery_date: LUN, stage: "canceled", route_miles: 50 },
      { id: "4", delivery_date: LUN, stage: "draft" },
      { id: "5", delivery_date: LUN, stage: "ready", is_training: true },
      { id: "6", delivery_date: SAB, stage: "ready" },
    ];
    expect(usadoDelDia(filas, LUN)).toEqual({ ordenes: 2, millas: 30, minutos: 40 + 20 + 20 });
    expect(usadoDelDia(filas, LUN, "1").ordenes).toBe(1);
  });

  it("se llena con el primer tope: órdenes", () => {
    const cap = capacidadDelDia(LUN, [julio]);
    expect(cabe(cap, { ordenes: 9, millas: 10, minutos: 100 })).toBe(true);
    expect(cabe(cap, { ordenes: 10, millas: 10, minutos: 100 })).toBe(false);
  });

  it("se llena con el primer tope: millas (150 mi en 5 órdenes)", () => {
    const cap = capacidadDelDia(LUN, [julio]);
    const usado = { ordenes: 5, millas: 190, minutos: 350 };
    expect(cabe(cap, usado, cargaDeOrden({ route_miles: 5 }))).toBe(true); // 190+10 ≤ 208
    expect(cabe(cap, usado, cargaDeOrden({ route_miles: 12 }))).toBe(false); // 190+24 > 208
  });

  it("se llena con el primer tope: minutos del turno", () => {
    const cap = { ordenes: 50, millas: 1000, minutos: 570 };
    expect(cabe(cap, { ordenes: 3, millas: 100, minutos: 530 })).toBe(false); // +52 > 570
    expect(ordenesQueQuedan(cap, { ordenes: 0, millas: 0, minutos: 0 })).toBe(10); // 570/52
  });

  it("estado: domingo, cerrado a mano y sin choferes son cerrados", () => {
    const u = { ordenes: 0, millas: 0, minutos: 0 };
    expect(estadoDelDia({ fecha: DOM, choferes: [julio], usado: u }).motivo).toBe("domingo");
    expect(estadoDelDia({ fecha: LUN, cerrado: { reason: "x" }, choferes: [julio], usado: u }).motivo).toBe("cerrado");
    expect(estadoDelDia({ fecha: LUN, choferes: [], usado: u }).motivo).toBe("sin_choferes");
    const abierto = estadoDelDia({ fecha: LUN, choferes: [julio], usado: u });
    expect(abierto.estado).toBe("abierto");
    expect(abierto.quedan).toBe(8); // 208 mi / 24 = 8 manda sobre 10 órdenes
    expect(estadoDelDia({ fecha: LUN, choferes: [julio], usado: { ordenes: 10, millas: 0, minutos: 0 } }).estado).toBe("lleno");
  });

  it("siguiente día disponible salta llenos y cerrados", () => {
    const u = { ordenes: 0, millas: 0, minutos: 0 };
    const dias = [
      estadoDelDia({ fecha: SAB, choferes: [julio], usado: { ordenes: 7, millas: 0, minutos: 0 } }),
      estadoDelDia({ fecha: DOM, choferes: [julio], usado: u }),
      estadoDelDia({ fecha: masDias(DOM, 1), choferes: [julio], usado: u }),
    ];
    expect(siguienteDiaDisponible(dias, SAB)).toBe("2026-12-14");
    expect(siguienteDiaDisponible(dias.slice(0, 2), SAB)).toBeNull();
  });

  it("choferes del día: patrón semanal y excepciones del día", () => {
    const semana = [{ dow: 1, driver_id: "j" }, { dow: 1, driver_id: "e" }, { dow: 2, driver_id: "j" }];
    expect(choferesDelDia(LUN, semana, []).sort()).toEqual(["e", "j"]);
    expect(choferesDelDia(LUN, semana, [{ day: LUN, driver_id: "e", works: false }])).toEqual(["j"]);
    expect(choferesDelDia("2026-12-08", semana, [{ day: "2026-12-08", driver_id: "s", works: true }]).sort()).toEqual(["j", "s"]);
    expect(choferesDelDia(DOM, [{ dow: 0, driver_id: "j" }], [])).toEqual([]);
  });

  it("369: tiempo libre aprobado de un chofer baja el cupo; la excepción del día lo devuelve", () => {
    const semana = [{ dow: 1, driver_id: "j" }, { dow: 1, driver_id: "e" }];
    const vac: AusenciaDeChofer = { employee_id: "e", type: "vacation", status: "approved", start_date: "2026-12-05", end_date: LUN };
    const perfiles = (ids: string[]) => [julio, ernesto].filter((p) => ids.includes(p.id));
    const sinNada = { ordenes: 0, millas: 0, minutos: 0 };
    const completo = estadoDelDia({ fecha: LUN, choferes: perfiles(choferesDelDia(LUN, semana, [])), usado: sinNada });
    const conVacaciones = estadoDelDia({ fecha: LUN, choferes: perfiles(choferesDelDia(LUN, semana, [], [vac])), usado: sinNada });
    expect(completo.capacidad.ordenes).toBe(19);
    expect(conVacaciones.choferes).toBe(1);
    expect(conVacaciones.capacidad).toEqual({ ordenes: 10, millas: 208, minutos: 570 });
    // El admin lo pone a trabajar ese día a mano: la excepción manda y el cupo vuelve.
    const aMano = choferesDelDia(LUN, semana, [{ day: LUN, driver_id: "e", works: true }], [vac]);
    expect(estadoDelDia({ fecha: LUN, choferes: perfiles(aMano), usado: sinNada }).capacidad.ordenes).toBe(19);
    // Fuera del rango de fechas, no cuenta.
    expect(choferesDelDia("2026-12-14", [{ dow: 1, driver_id: "e" }], [], [vac])).toEqual(["e"]);
  });

  it("369: pendientes, denegadas y cambios de turno no tocan el cupo", () => {
    const semana = [{ dow: 1, driver_id: "e" }];
    const base = { employee_id: "e", start_date: LUN, end_date: LUN };
    for (const a of [
      { ...base, type: "vacation", status: "pending" },
      { ...base, type: "sick", status: "denied" },
      { ...base, type: "shift_swap", status: "approved" },
      { ...base, type: "schedule_change", status: "approved" },
    ]) {
      expect(estaFueraPorAusencia(LUN, "e", [a])).toBe(false);
      expect(choferesDelDia(LUN, semana, [], [a])).toEqual(["e"]);
    }
    expect(estaFueraPorAusencia(LUN, "e", [{ ...base, type: "sick", status: "approved" }])).toBe(true);
  });
});
