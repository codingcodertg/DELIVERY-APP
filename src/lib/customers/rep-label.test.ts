import { describe, expect, it } from "vitest";
import { repLabel, esPreexistente } from "./vendedores";
import { celda, textoDeCampo, valorDeColumna, CAMPOS, type Cliente } from "./reglas";
import { CLIENTES_DEMO } from "./demo";

const en = (a: string) => a;
const es = (_a: string, b: string) => b;
const nombres = new Map([["u-mr", "Diego Ejemplo"], ["u-kg", "Karla Garza"]]);

describe("repLabel: nombre completo del vendedor QB", () => {
  it("con rep_id conocido, el nombre completo", () => {
    expect(repLabel({ rep_id: "u-kg", rep_store: "KG" }, nombres, en)).toBe("Karla Garza");
  });
  it("MR-PRE lleva la etiqueta, en los dos idiomas", () => {
    expect(repLabel({ rep_id: "u-mr", rep_store: "MR-PRE" }, nombres, en)).toBe("Diego Ejemplo · Pre-existing");
    expect(repLabel({ rep_id: "u-mr", rep_store: "MR-PRE" }, nombres, es)).toBe("Diego Ejemplo · Preexistente");
    expect(repLabel({ rep_id: "u-mr", rep_store: "MR" }, nombres, en)).toBe("Diego Ejemplo");
    expect(esPreexistente(" mr-pre ")).toBe(true);
  });
  it("sin rep_id, o con perfil no cargado, las iniciales", () => {
    expect(repLabel({ rep_id: null, rep_store: "EP" }, nombres, en)).toBe("EP");
    expect(repLabel({ rep_id: "u-x", rep_store: "FR" }, nombres, en)).toBe("FR");
    expect(repLabel({ rep_id: "u-x", rep_store: "FR", rep_name: "u-x" }, null, en)).toBe("FR");
    expect(repLabel({ rep_id: null, rep_store: null }, nombres, en)).toBeNull();
  });
  it("sin mapa, usa rep_name", () => {
    expect(repLabel({ rep_id: "u-mr", rep_store: "MR-PRE", rep_name: "Diego Ejemplo" }, null, es)).toBe("Diego Ejemplo · Preexistente");
  });
  it("D-NEXT: el vendedor de comisión (rep_id) lleva el nombre y «Pre-existing»; sin rep_id, sin asignar aunque haya iniciales viejas", () => {
    const c: Cliente = { ...CLIENTES_DEMO[0], rep_id: "u-mr", rep_name: "Diego Ejemplo", rep_store: "MR-PRE" };
    expect(valorDeColumna(c, "rep_id")).toBe("Diego Ejemplo · Pre-existing");
    expect(celda(c, "rep_id", es)).toBe("Diego Ejemplo · Preexistente");
    expect(textoDeCampo(c, CAMPOS.find((x) => x.key === "rep_id")!, es)).toBe("Diego Ejemplo · Preexistente");
    const viejo = { ...c, rep_id: null, rep_name: null, rep_store: "IM" };
    expect(celda(viejo, "rep_id", en)).toBe("Unassigned");
    expect(textoDeCampo(viejo, CAMPOS.find((x) => x.key === "rep_id")!, en)).toBe("Unassigned");
    // perfil no cargado: se dice que no se sabe; ni el id (D-707) ni las iniciales
    expect(valorDeColumna({ ...c, rep_id: "u-x", rep_name: null, rep_store: "IM" }, "rep_id")).toBe("Name not available");
    // las iniciales viejas de QuickBooks se ven tal cual, solo en su columna rotulada como antigua
    expect(celda(viejo, "rep_store", en)).toBe("IM");
    expect(celda(c, "rep_store", en)).toBe("MR-PRE");
    expect(celda({ ...c, rep_store: null }, "rep_store", en)).toBe("—");
  });
});
