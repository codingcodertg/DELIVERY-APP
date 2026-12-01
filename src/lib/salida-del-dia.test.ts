import { describe, expect, it } from "vitest";
import {
  faltaLaTablaDeSalidas, guardaSalidaDelDia, horaDeSalida, leeSalidasDelDia, minutosDeTexto, salidaTrasElCambio,
  salidasDeFilas, salidasPorNombreDelDia, textoDeMinutos, type ClienteDeSalidasDelDia,
} from "./salida-del-dia";
import { cuerpoDeLaMedida } from "./medida-de-ruta";
import { departureTimeFor } from "./google-routes";

describe("horaDeSalida: lo del día > turno > 08:00", () => {
  it("la elegida para ese día manda", () => expect(horaDeSalida({ delDia: 390, turno: 450, defecto: 480 })).toEqual({ min: 390, origen: "dia" }));
  it("sin la del día, el turno", () => expect(horaDeSalida({ delDia: null, turno: 450, defecto: 480 })).toEqual({ min: 450, origen: "turno" }));
  it("sin nada, las 08:00", () => expect(horaDeSalida({ defecto: 480 })).toEqual({ min: 480, origen: "defecto" }));
  it("una hora inválida no cuenta", () => expect(horaDeSalida({ delDia: 2000, turno: -5, defecto: 480 }).origen).toBe("defecto"));
});

describe("solo ese chofer, solo ese día", () => {
  const usuarios = [{ id: "a", full_name: "Julio " }, { id: "b", full_name: "Ernesto" }];
  it("por nombre, y los demás choferes no tienen entrada", () => {
    const m = salidasPorNombreDelDia({ a: 390 }, usuarios);
    expect(m.get("Julio")).toBe(390);
    expect(m.has("Ernesto")).toBe(false);
  });
  it("otro día no hereda nada (se lee por fecha)", async () => {
    const filas = [{ plan_date: "2026-12-01", driver_id: "a", start_min: 390 }];
    const cliente = { from: () => ({ select: () => ({ eq: (_c: string, v: string) => Promise.resolve({ data: filas.filter((f) => f.plan_date === v), error: null }) }) }) } as unknown as ClienteDeSalidasDelDia;
    expect(await leeSalidasDelDia(cliente, "2026-12-01")).toEqual({ fuente: "base", salidas: { a: 390 } });
    expect(await leeSalidasDelDia(cliente, "2026-12-02")).toEqual({ fuente: "base", salidas: {} });
  });
});

describe("texto y limpieza", () => {
  it("«06:30» ⇄ 390", () => {
    expect(minutosDeTexto("06:30")).toBe(390);
    expect(minutosDeTexto("6:30:00")).toBe(390);
    expect(minutosDeTexto("25:00")).toBeNull();
    expect(minutosDeTexto("")).toBeNull();
    expect(textoDeMinutos(390)).toBe("06:30");
  });
  it("elegir la de siempre es borrar", () => {
    expect(salidaTrasElCambio(480, 480)).toBeNull();
    expect(salidaTrasElCambio(null, 480)).toBeNull();
    expect(salidaTrasElCambio(390, 480)).toBe(390);
  });
  it("filas raras no cuentan", () => expect(salidasDeFilas([{ plan_date: "x", driver_id: "a", start_min: 9999 }, { plan_date: "x", driver_id: "b", start_min: 300 }])).toEqual({ b: 300 }));
});

describe("sin la 360 aplicada", () => {
  it("lee «sin_tabla» y guardar lo dice", async () => {
    const error = { code: "PGRST205", message: "Could not find the table 'public.driver_day_start_times'" };
    const cliente = {
      from: () => ({
        select: () => ({ eq: () => Promise.resolve({ data: null, error }) }),
        upsert: () => Promise.resolve({ data: null, error }),
        delete: () => ({ eq: () => ({ eq: () => Promise.resolve({ data: null, error }) }) }),
      }),
    } as unknown as ClienteDeSalidasDelDia;
    expect(faltaLaTablaDeSalidas(error)).toBe(true);
    expect(await leeSalidasDelDia(cliente, "2026-12-01")).toEqual({ fuente: "sin_tabla" });
    expect(await guardaSalidaDelDia(cliente, "2026-12-01", "a", 390)).toMatchObject({ ok: false, faltaLaTabla: true });
  });
});

describe("tráfico de Google a esa hora", () => {
  it("el cuerpo lleva salida_min solo si se cambió", () => {
    expect(cuerpoDeLaMedida([{ id: "x", lat: 1, lng: 1 }], [0, 0], "2026-12-01")).not.toHaveProperty("salida_min");
    expect(cuerpoDeLaMedida([{ id: "x", lat: 1, lng: 1 }], [0, 0], "2026-12-01", undefined, 390)).toMatchObject({ salida_min: 390 });
  });
  it("departureTimeFor con minutos", () => {
    const a = departureTimeFor("2099-06-01", 6, 30), b = departureTimeFor("2099-06-01", 8);
    expect(a && b && Date.parse(b) - Date.parse(a)).toBe(90 * 60 * 1000);
  });
});
