import { describe, expect, it } from "vitest";
import { recortarTraslape, type Tramo } from "./recorta-traslape";

// Hora local de un día fijo, como fromRange() de la página (marco local del navegador).
const at = (d: string, hms: string) => new Date(`${d}T${hms}`).getTime();
const T = (d: string, a: string, b: string): Tramo => ({ startMs: at(d, a), endMs: b === "24:00:00" ? at(d, "00:00:00") + 86_400_000 : at(d, b) });
const min = (ms: number) => ms / 60_000;

describe("recortarTraslape — casos reales de Nick", () => {
  it("22 nov: 19:18–19:42 con una sesión que acaba a las 19:18:40 → aprueba 19:18:40–19:42", () => {
    const r = recortarTraslape([T("2026-11-22", "19:18:00", "19:42:00")], [T("2026-11-22", "18:00:00", "19:18:40")]);
    expect(r.piezas).toEqual([T("2026-11-22", "19:18:40", "19:42:00")]);
    expect(r.recortadoMs).toBe(40_000);
  });
  it("23 nov: 21:18–21:58 con 21:08–21:18:25 y una de 11 s a las 21:58 → 21:18:25–21:58", () => {
    const r = recortarTraslape([T("2026-11-23", "21:18:00", "21:58:00")], [
      T("2026-11-23", "21:08:00", "21:18:25"), T("2026-11-23", "21:58:00", "21:58:11"),
    ]);
    expect(r.piezas).toEqual([T("2026-11-23", "21:18:25", "21:58:00")]);
  });
  it("2 dic (ajuste): 09:27–09:50 con otra sesión 09:28–09:32 dentro → dos piezas", () => {
    const r = recortarTraslape([T("2026-12-02", "09:27:00", "09:50:00")], [T("2026-12-02", "09:28:00", "09:32:00")]);
    expect(r.piezas).toEqual([T("2026-12-02", "09:27:00", "09:28:00"), T("2026-12-02", "09:32:00", "09:50:00")]);
    expect(min(r.aprobadoMs)).toBe(19);
    expect(min(r.recortadoMs)).toBe(4);
  });
});

describe("recortarTraslape — bordes", () => {
  const d = "2026-12-01";
  it("tocarse en el extremo no recorta (igual que la base, [inicio, fin))", () => {
    const r = recortarTraslape([T(d, "10:00:00", "11:00:00")], [T(d, "09:00:00", "10:00:00"), T(d, "11:00:00", "12:00:00")]);
    expect(r.piezas).toEqual([T(d, "10:00:00", "11:00:00")]);
    expect(r.recortadoMs).toBe(0);
  });
  it("totalmente cubierto → sin piezas", () => {
    const r = recortarTraslape([T(d, "10:00:00", "11:00:00")], [T(d, "09:59:00", "11:00:30")]);
    expect(r.piezas).toEqual([]);
    expect(r.aprobadoMs).toBe(0);
    expect(min(r.recortadoMs)).toBe(60);
  });
  it("varios huecos y ocupados desordenados que se pisan", () => {
    const r = recortarTraslape([T(d, "08:00:00", "12:00:00")], [
      T(d, "11:00:00", "11:30:00"), T(d, "09:00:00", "09:30:00"), T(d, "09:15:00", "10:00:00"),
    ]);
    expect(r.piezas).toEqual([T(d, "08:00:00", "09:00:00"), T(d, "10:00:00", "11:00:00"), T(d, "11:30:00", "12:00:00")]);
  });
  it("restos menores a 30 s se descartan", () => {
    const r = recortarTraslape([T(d, "10:00:00", "10:10:00")], [T(d, "10:00:20", "10:09:50")]);
    expect(r.piezas).toEqual([]);
  });
  it("hasta medianoche (24:00)", () => {
    const r = recortarTraslape([T(d, "23:00:00", "24:00:00")], [T(d, "23:30:00", "23:45:00")]);
    expect(r.piezas).toEqual([T(d, "23:00:00", "23:30:00"), T(d, "23:45:00", "24:00:00")]);
  });
  it("ignora ocupados sin fin o de 0 s (la base tampoco los cuenta)", () => {
    const r = recortarTraslape([T(d, "10:00:00", "11:00:00")], [{ startMs: at(d, "10:10:00"), endMs: at(d, "10:10:00") }, { startMs: at(d, "10:20:00"), endMs: NaN }]);
    expect(r.piezas).toEqual([T(d, "10:00:00", "11:00:00")]);
  });
  it("dos bloques pedidos: cada uno se recorta por separado", () => {
    const r = recortarTraslape([T(d, "08:00:00", "10:00:00"), T(d, "13:00:00", "15:00:00")], [T(d, "09:50:00", "13:10:00")]);
    expect(r.piezas).toEqual([T(d, "08:00:00", "09:50:00"), T(d, "13:10:00", "15:00:00")]);
  });
});
