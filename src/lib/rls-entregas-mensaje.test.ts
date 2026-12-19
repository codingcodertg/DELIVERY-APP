import { describe, expect, it } from "vitest";
import { mensajeDelRelevo } from "./relevo-etiqueta";

describe("un 42501 de la RLS de deliveries se dice en claro (ayuda de Angel, 2026-12-19)", () => {
  it("dice que la orden quedaría en tiendas que no ve", () => {
    const m = 'new row violates row-level security policy for table "deliveries"';
    expect(mensajeDelRelevo(m, "es")).toMatch(/tiendas que usted no ve/);
    expect(mensajeDelRelevo(m, "en")).toMatch(/stores you can't see/);
  });
  it("otros errores siguen sin traducir", () => {
    expect(mensajeDelRelevo("algo distinto", "es")).toBeNull();
  });
});
