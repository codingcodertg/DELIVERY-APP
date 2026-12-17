import { describe, expect, it } from "vitest";
import { agrupaEnEmpresas, codigoDeMiTienda, principalDe } from "./empresas";
import type { Cliente } from "./reglas";

const fila = (id: number, store: string, extra: Partial<Cliente> = {}): Cliente =>
  ({ id, store, account: "JAIMES GROUP", company_id: "c1", rep_id: "ev", archived_at: null, ...extra }) as unknown as Cliente;
const F = { busca: "", tienda: "", estado: "", qb: "", archivados: false };

describe("ayuda 2026-12-16: el vendedor ve la empresa por la fila de su tienda", () => {
  const phr = fila(1997, "PHR", { phone: "1", email: "a@b.c", terms: "Net 30" } as Partial<Cliente>);
  const mca = fila(6822, "MCA");
  it("sin tienda preferida, manda la más llena (como siempre)", () => {
    expect(principalDe([phr, mca]).id).toBe(1997);
    expect(agrupaEnEmpresas([phr, mca], F)[0].principal.id).toBe(1997);
  });
  it("con la tienda del vendedor, la fila de esa tienda", () => {
    expect(agrupaEnEmpresas([phr, mca], F, "MCA")[0].principal.id).toBe(6822);
  });
  it("si la empresa no tiene fila en su tienda, la de siempre", () => {
    expect(principalDe([phr], "MCA").id).toBe(1997);
  });
  it("traduce profiles.store al código", () => {
    expect(codigoDeMiTienda("RDZ McAllen")).toBe("MCA");
    expect(codigoDeMiTienda("phr")).toBe("PHR");
    expect(codigoDeMiTienda("Oficina")).toBeNull();
    expect(codigoDeMiTienda(null)).toBeNull();
  });
});
