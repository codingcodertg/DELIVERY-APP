import { describe, expect, it } from "vitest";
import { horasDelDia, minutosDeLaOrden, notaDiaLleno, PREFIJO_NOTA_DIA_LLENO, proximoDiaConEspacio, horasDeVariosDias, textoDiaLleno, TURNO_HORAS, TURNO_HORAS_SABADO, turnoHoras, vaLleno } from "./dia-lleno-en-horas";

// 2026-12-15 es martes; 2026-12-19 sábado; 2026-12-20 domingo.
const orden = (o: Record<string, unknown>) => ({ delivery_date: "2026-12-15", stage: "approved", pickup_name: "McAllen", route_duration: "1 h 0 min", est_pallets: 4, ...o });

describe("día lleno en horas", () => {
  it("el turno: 9 h entre semana, 7.5 el sábado, 0 el domingo", () => {
    expect(TURNO_HORAS).toBe(9);
    expect(turnoHoras("2026-12-15")).toBe(9);
    expect(turnoHoras("2026-12-19")).toBe(TURNO_HORAS_SABADO);
    expect(turnoHoras("2026-12-20")).toBe(0);
  });
  it("una orden: manejo ida y vuelta + carga por pallets + descarga", () => {
    // 60×2 + 4 (carga por pallet) + 12+4 (descarga) = 140
    expect(minutosDeLaOrden(orden({}))).toBe(140);
    // sin route_duration usa las millas a 39.5 mph
    expect(minutosDeLaOrden(orden({ route_duration: null, route_miles: 39.5, est_pallets: 0 }))).toBe(120 + 12);
  });
  it("suma por tienda y cobra UNA visita fija de carga por camión", () => {
    const filas = [orden({ id: "a" }), orden({ id: "b" }), orden({ id: "c", pickup_name: "Pharr" }), orden({ id: "d", stage: "canceled" }), orden({ id: "e", is_training: true })];
    const d = horasDelDia(filas, "2026-12-15", "mcallen");
    expect(d.ordenes).toBe(2);
    // 140×2 + (18+8) fijo McAllen = 306 min = 5.1 h
    expect(d.horas).toBe(5.1);
    expect(d.capacidad).toBe(9);
    expect(horasDelDia(filas, "2026-12-15", "McAllen", "a").ordenes).toBe(1);
  });
  it("cada chofer asignado suma un turno de capacidad", () => {
    const filas = [orden({ id: "a", assigned_driver: "x" }), orden({ id: "b", assigned_driver: "y" })];
    const d = horasDelDia(filas, "2026-12-15", "McAllen");
    expect(d.camiones).toBe(2);
    expect(d.capacidad).toBe(18);
  });
  it("lleno solo al pasar el turno, contando la orden nueva", () => {
    const filas = Array.from({ length: 3 }, (_, i) => orden({ id: String(i) }));
    const d = horasDelDia(filas, "2026-12-15", "McAllen"); // 420 + 26 = 446 min = 7.4 h
    expect(vaLleno(d)).toBe(false);
    expect(vaLleno(d, 140)).toBe(true);
  });
  it("la sugerencia salta días llenos y domingos", () => {
    const filas = [
      ...Array.from({ length: 4 }, (_, i) => orden({ id: "m" + i })),
      ...Array.from({ length: 4 }, (_, i) => orden({ id: "w" + i, delivery_date: "2026-12-16" })),
    ];
    const dias = horasDeVariosDias(filas, "2026-12-15", 14, "McAllen");
    expect(proximoDiaConEspacio(dias, "2026-12-15", 140)).toBe("2026-12-17");
    const sabado = horasDeVariosDias([], "2026-12-19", 3, "McAllen");
    expect(proximoDiaConEspacio(sabado, "2026-12-19")).toBe("2026-12-21");
  });
  it("texto del aviso y nota estándar", () => {
    const d = { fecha: "2026-12-15", horas: 9.6, capacidad: 9, camiones: 1, ordenes: 4 };
    expect(textoDiaLleno(d, "2026-12-17", true)).toBe("Ese día ya va lleno (9.6 h de ruta). Sugerencia: 2026-12-17");
    expect(notaDiaLleno(d, "McAllen").startsWith(PREFIJO_NOTA_DIA_LLENO)).toBe(true);
  });
});
