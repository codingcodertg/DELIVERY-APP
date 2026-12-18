import { describe, expect, it } from "vitest";
import { cambiosParaLaFicha } from "./revision-de-solicitud";
import { clienteDeLaBase } from "./reglas";

const hoy = clienteDeLaBase({ id: 1, store: "MCA", account: "ACME", contact_name: "JOSE SALAS", terms: "Net 15" });
const s = { kind: "edicion" as const, customer_id: 1, stores: ["MCA"], payload: { contact_name: "JOSE SALAS", terms: "Net 15" }, before: { contact_name: "MARIA", terms: "Net 30" } };

describe("cambiosParaLaFicha (ayuda Robert, solicitud #51)", () => {
  it("aprobada: compara con lo que vio quien pidió, no con la fila de hoy (que ya lleva lo aprobado)", () => {
    const r = cambiosParaLaFicha({ ...s, status: "approved" }, hoy)!;
    expect(new Set(r.lista.map((c) => `${c.key}:${c.antes}>${c.despues}`))).toEqual(new Set(["terms:Net 30>Net 15", "contact_name:MARIA>JOSE SALAS"]));
    expect(r.lista).toHaveLength(2);
    expect(r.anterior.contact_name).toBe("MARIA");
    expect(r.lista.find((c) => c.key === "contact_name")?.en).toBe("Contact name");
  });
  it("pendiente: contra la fila de hoy, y sin los campos que ya son iguales", () => {
    const r = cambiosParaLaFicha({ ...s, status: "pending" }, hoy)!;
    expect(r.lista).toHaveLength(0);
  });
  it("un alta no lleva cambios", () => {
    expect(cambiosParaLaFicha({ ...s, kind: "alta", status: "pending" }, null)).toBeNull();
  });
});
