import { describe, expect, it } from "vitest";
import { excelDeLaLista, nombreDelExcel } from "./excel-de-la-lista";
import type { Cliente } from "./reglas";

const t = (en: string) => en;
const c = (o: Partial<Cliente>) => ({ id: 1, account: "ACME", store: "EDI", rep_id: null, ...o }) as unknown as Cliente;

describe("excelDeLaLista", () => {
  it("una fila por empresa, columnas visibles en su orden, todas las tiendas", () => {
    const a = c({ id: 1, store: "EDI" });
    const b = c({ id: 2, store: "PHA" });
    const r = excelDeLaLista([{ filas: [a, b], principal: a }], [{ key: "store", en: "Store", es: "Tienda" }, { key: "account", en: "Account", es: "Cuenta" }, { key: "store_count", en: "# Stores", es: "N.º tiendas" }], t);
    expect(r.filas[0][2]).toBe("2");
    expect(r.cabeceras).toEqual(["Store", "Account", "# Stores"]);
    expect(r.filas).toHaveLength(1);
    expect(r.filas[0][1]).toBe("ACME");
    expect(r.filas[0][0].split(", ")).toHaveLength(2);
  });
  it("nombre con fecha", () => {
    expect(nombreDelExcel(new Date("2026-12-06T10:00:00Z"))).toBe("customers-2026-12-06.xlsx");
  });
});
