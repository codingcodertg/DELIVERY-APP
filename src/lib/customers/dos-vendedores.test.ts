import { describe, expect, it } from "vitest";
import { claveDeFiltro } from "@/lib/orden-y-filtro";
import { filtraEmpresas, opcionesDeColumna } from "./cabeceras";
import { CLIENTES_DEMO } from "./demo";
import { agrupaEnEmpresas } from "./empresas";
import { celda, FILTRO_INICIAL, nombreDeComision, textoDeCampo, CAMPOS, type Cliente } from "./reglas";
import { filtrosDeEntrada } from "./vista-por-defecto";
import { puedeAbrirCliente } from "./vendedor-por-tienda";
import { veLaFila } from "./visibilidad";
import { hechosClientes } from "../alcance-por-rol";

// D-NEXT (382) · El dueño, 2026-12-05, sobre la lista de Roberto (EL CHAMIZAL: FR y MR-PRE; RICH HERITAGE: EP y FR):
// «al mismo cliente asígnale ambos».
const en = (a: string) => a;
const es = (_a: string, b: string) => b;
const base = CLIENTES_DEMO[0];
const chamizal: Cliente = { ...base, id: 1741, company_id: "c-1741", store: "PHR", account: "EL CHAMIZAL CONSTRUCTION LLC",
  rep_id: "u-mr", rep_name: "Melecio Rodriguez", rep_store: "MR-PRE", rep2_id: "u-fr", rep2_name: "Francisca Reyes", rep2_store: "FR" };
const rich: Cliente = { ...base, id: 2393, company_id: "c-2393", store: "PHR", account: "RICH HERITAGE CONSTRUCTION",
  rep_id: "u-fr", rep_name: "Francisca Reyes", rep_store: "FR", rep2_id: "u-ep", rep2_name: "Everto Prado", rep2_store: "EP" };
const solo: Cliente = { ...base, id: 3, company_id: "c-3", store: "MCA", account: "SOLO EP", rep_id: "u-ep", rep_name: "Everto Prado", rep_store: "EP", rep2_id: null };

describe("dos vendedores de comisión", () => {
  it("la columna enseña los dos, con «Pre-existing» al final", () => {
    expect(nombreDeComision(chamizal, en)).toBe("Francisca Reyes + Melecio Rodriguez · Pre-existing");
    expect(celda(chamizal, "rep_id", es)).toBe("Francisca Reyes + Melecio Rodriguez · Preexistente");
    expect(nombreDeComision(rich, en)).toBe("Francisca Reyes + Everto Prado");
    expect(nombreDeComision(solo, en)).toBe("Everto Prado");
    expect(nombreDeComision({ ...solo, rep_id: null, rep2_id: "u-fr", rep2_name: "Francisca Reyes" }, en)).toBe("Francisca Reyes");
    expect(nombreDeComision({ ...rich, rep2_id: "u-fr" }, en)).toBe("Francisca Reyes");
  });
  it("la ficha: cada desplegable el suyo", () => {
    const r1 = CAMPOS.find((c) => c.key === "rep_id")!, r2 = CAMPOS.find((c) => c.key === "rep2_id")!;
    expect(textoDeCampo(chamizal, r1, en)).toBe("Melecio Rodriguez · Pre-existing");
    expect(textoDeCampo(chamizal, r2, en)).toBe("Francisca Reyes");
    expect(textoDeCampo(solo, r2, en)).toBe("Unassigned");
  });
  it("filtrar por un vendedor encuentra los clientes donde es cualquiera de los dos", () => {
    const empresas = agrupaEnEmpresas([chamizal, rich, solo], FILTRO_INICIAL);
    const opciones = opcionesDeColumna(empresas, {}, "rep_id", en).map((o) => o.label);
    expect(opciones).toEqual(["Everto Prado", "Francisca Reyes", "Melecio Rodriguez · Pre-existing"]);
    const por = (n: string) => filtraEmpresas(empresas, { rep_id: new Set([claveDeFiltro(n)]) }).map((e) => e.principal.id).sort((a, b) => a - b);
    expect(por("Francisca Reyes")).toEqual([1741, 2393]);
    expect(por("Everto Prado")).toEqual([3, 2393]);
    expect(por("Melecio Rodriguez · Pre-existing")).toEqual([1741]);
  });
  it("«mis clientes» de entrada incluye donde es el segundo", () => {
    const f = filtrosDeEntrada([chamizal, rich, solo], "u-fr", false);
    expect([...(f.rep_id ?? [])]).toEqual([claveDeFiltro("Francisca Reyes")]);
    const empresas = agrupaEnEmpresas([chamizal, rich, solo], FILTRO_INICIAL);
    expect(filtraEmpresas(empresas, f).map((e) => e.principal.id).sort((a, b) => a - b)).toEqual([1741, 2393]);
  });
  it("el segundo vendedor ve y abre la fila (gemelo de la 4-argumentos de la 382)", () => {
    const fr = { id: "u-fr", role: "sales" as const, store: "RDZ Weslaco" };
    expect(veLaFila({ store: chamizal.store, rep_id: chamizal.rep_id, rep2_id: chamizal.rep2_id, created_by: null }, fr)).toBe(true);
    expect(veLaFila({ store: solo.store, rep_id: solo.rep_id, rep2_id: solo.rep2_id, created_by: null }, fr)).toBe(false);
    expect(puedeAbrirCliente(chamizal, { esVendedor: true, userId: "u-fr" })).toBe(true);
    expect(hechosClientes(chamizal, { id: "u-fr", role: "sales", store: "RDZ McAllen" } as never, "MCA").mio).toBe(true);
  });
});
