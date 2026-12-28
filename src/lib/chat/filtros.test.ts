import { describe, expect, it } from "vitest";
import { aFiltros, cuantosFiltros, fallanLasFechas, SIN_FILTROS } from "./filtros";
import { diaDe } from "./vista";

const con = (f: Partial<typeof SIN_FILTROS>) => ({ ...SIN_FILTROS, ...f });
const menos = (iso: string, ms: number) => new Date(Date.parse(iso) - ms).toISOString();

describe("de lo elegido a los filtros", () => {
  it("sin ninguno, null: va la búsqueda de siempre; con uno basta, y solo van los puestos", () => {
    expect([cuantosFiltros(SIN_FILTROS), aFiltros(SIN_FILTROS)]).toEqual([0, null]);
    expect(aFiltros(con({ de: "ana" }))).toEqual({ autor_id: "ana" });
    expect(aFiltros(con({ en: "ventas" }))).toEqual({ conversacion_id: "ventas" });
    const todos = con({ de: "ana", en: "ventas", desde: "2026-12-01", hasta: "2026-12-05" });
    expect(cuantosFiltros(todos)).toBe(4);
    expect(aFiltros(todos)).toEqual({ autor_id: "ana", conversacion_id: "ventas", desde: "2026-12-01T06:00:00.000Z", hasta: "2026-12-06T06:00:00.000Z" });
  });
  it.each([["2026-03-08", 23], ["2026-11-01", 25], ["2026-07-15", 24], ["2026-12-31", 24]])("%s, un solo día: entra entero (%i horas) y nada del de al lado", (dia, horas) => {
    const f = aFiltros(con({ desde: dia, hasta: dia }))!, desde = f.desde!, hasta = f.hasta!;
    expect([diaDe(desde), diaDe(menos(hasta, 1))]).toEqual([dia, dia]);
    expect(diaDe(menos(desde, 1)) < dia && diaDe(hasta) > dia).toBe(true);
    expect((Date.parse(hasta) - Date.parse(desde)) / 3600_000).toBe(horas);
  });
});

it("las fechas: el mismo día vale, al revés no, y un año a medio teclear tampoco", () => {
  for (const f of [{}, { desde: "2026-12-05" }, { hasta: "2026-12-05" }, { desde: "2026-12-05", hasta: "2026-12-05" }, { desde: "2025-12-31", hasta: "2026-01-01" }]) expect(fallanLasFechas(con(f))).toBeNull();
  expect(fallanLasFechas({ desde: "2026-12-05", hasta: "2026-12-04" })).toBe("orden");
  for (const f of [{ desde: "0202-12-05" }, { hasta: "0002-12-05" }, { desde: "2026-12-05", hasta: "0020-12-06" }]) expect(fallanLasFechas(con(f))).toBe("incompleta");
});
