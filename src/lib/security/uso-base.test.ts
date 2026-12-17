import { describe, expect, it } from "vitest";
import { avisoDeCrecimiento, escritoEntre, lunesDe, semanasDeUso, tablasQueCrecen, type FotoDeUso } from "./uso-base";

const f = (dia: string, db: number, wal: number | null, desde = "r1", tablas: FotoDeUso["tablas"] = []): FotoDeUso =>
  ({ dia, db_bytes: db, tablas, wal_bytes: wal, wal_desde: desde, io_bytes: wal, io_desde: desde });

describe("uso de la base", () => {
  it("lunes de la semana", () => {
    expect(lunesDe("2026-12-16")).toBe("2026-12-14");
    expect(lunesDe("2026-12-14")).toBe("2026-12-14");
    expect(lunesDe("2026-12-20")).toBe("2026-12-14");
  });
  it("contador acumulado: resta, y si se reinició toma el nuevo", () => {
    expect(escritoEntre(100, "a", 150, "a")).toBe(50);
    expect(escritoEntre(100, "a", 30, "b")).toBe(30);
    expect(escritoEntre(100, "a", 30, "a")).toBe(30);
    expect(escritoEntre(null, "a", 30, "a")).toBeNull();
  });
  it("agrupa por semana con crecimiento y escrituras", () => {
    const s = semanasDeUso([f("2026-12-08", 100, 10), f("2026-12-10", 100, 30), f("2026-12-15", 120, 50), f("2026-12-16", 125, 60)]);
    expect(s.map((x) => x.semana)).toEqual(["2026-12-07", "2026-12-14"]);
    expect(s[0]).toMatchObject({ dbBytes: 100, crecimientoPct: null, walBytes: 20, dias: 2 });
    expect(s[1]).toMatchObject({ dbBytes: 125, crecimientoPct: 25, walBytes: 30, dias: 2 });
    expect(avisoDeCrecimiento(s)?.semana).toBe("2026-12-14");
    expect(avisoDeCrecimiento(s, 30)).toBeNull();
  });
  it("tablas que crecen contra hace una semana", () => {
    const t = tablasQueCrecen([
      f("2026-12-08", 1, 0, "r", [{ nombre: "public.a", bytes: 10 }]),
      f("2026-12-16", 1, 0, "r", [{ nombre: "public.a", bytes: 25 }, { nombre: "public.b", bytes: 5 }]),
    ]);
    expect(t).toEqual([{ nombre: "public.a", bytes: 25, crecioBytes: 15 }, { nombre: "public.b", bytes: 5, crecioBytes: null }]);
  });
});
