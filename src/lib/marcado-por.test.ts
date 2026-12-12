import { describe, expect, it } from "vitest";
import { eventosPorOrden, idDelChofer, inicioDeLaRacha, marcaDeLaEtapa, textoMarcadoPor, type EventoDeMarca } from "@/lib/marcado-por";
import { pastillaDeEtapa } from "@/lib/recibir";
import { COLOR_MARCADO_POR_OTRO } from "@/lib/marcado-por";

const personas = [
  { id: "u-drv", full_name: "Diego Driver" },
  { id: "u-log", full_name: "Laura Logistics" },
  { id: "u-sales", full_name: "Sam Sales" },
];
let n = 0;
const ev = (kind: string, por: string | null, at: string, delivery_id = "o1"): EventoDeMarca => ({ id: `e${++n}`, delivery_id, kind, created_by: por, created_at: at });
const orden = (stage: string, assigned_driver: string | null = "Diego Driver") => ({ id: "o1", stage, assigned_driver });
const de = (evs: EventoDeMarca[]) => eventosPorOrden(evs).get("o1");

describe("marcado-por: quién marcó Recogido / Entregado", () => {
  it("el chofer mismo: no es rojo", () => {
    const m = marcaDeLaEtapa(orden("delivered"), de([ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-drv", "2026-12-01T16:00:00Z")]), personas);
    expect(m?.estado).toBe("chofer");
  });
  it("otra persona: «otro», con su nombre", () => {
    const m = marcaDeLaEtapa(orden("delivered"), de([ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-log", "2026-12-01T16:00:00Z")]), personas);
    expect(m).toMatchObject({ estado: "otro", porNombre: "Laura Logistics" });
    expect(textoMarcadoPor(m!, "es")).toBe("Marcado por Laura Logistics, no por el chofer");
  });
  it("se juzga la etapa ACTUAL: recogida por otro, pero en Recogido", () => {
    const m = marcaDeLaEtapa(orden("picked_up"), de([ev("ready", "u-sales", "2026-12-01T14:00:00Z"), ev("picked_up", "u-log", "2026-12-01T15:00:00Z")]), personas);
    expect(m?.estado).toBe("otro");
  });
  it("la nota de «Agregar material» (kind = etapa en curso) no cambia quién la marcó: cuenta el PRIMER evento de la racha", () => {
    const m = marcaDeLaEtapa(orden("delivered"), de([ev("delivered", "u-drv", "2026-12-01T16:00:00Z"), ev("delivered", "u-sales", "2026-12-01T17:00:00Z")]), personas);
    expect(m?.estado).toBe("chofer");
  });
  it("deshacer y volver a marcar abre racha nueva", () => {
    const evs = de([ev("delivered", "u-log", "2026-12-01T16:00:00Z"), ev("picked_up", "u-log", "2026-12-01T16:10:00Z"), ev("delivered", "u-drv", "2026-12-01T17:00:00Z")])!;
    expect(inicioDeLaRacha(evs)?.created_by).toBe("u-drv");
    expect(marcaDeLaEtapa(orden("delivered"), evs, personas)?.estado).toBe("chofer");
  });
  it("desconocido (nunca rojo): sin eventos, sin autor, otra racha, chofer que no es usuario, o nombre repetido", () => {
    expect(marcaDeLaEtapa(orden("delivered"), undefined, personas)?.estado).toBe("desconocido");
    expect(marcaDeLaEtapa(orden("delivered"), de([ev("delivered", null, "2026-12-01T16:00:00Z")]), personas)?.estado).toBe("desconocido");
    // Llegó a Entregado por «received» (almacén): la racha visible es la de Recogido.
    expect(marcaDeLaEtapa(orden("delivered"), de([ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("received", "u-log", "2026-12-01T16:00:00Z")]), personas)?.estado).toBe("desconocido");
    expect(marcaDeLaEtapa(orden("delivered", "Fulano"), de([ev("delivered", "u-log", "2026-12-01T16:00:00Z")]), personas)?.estado).toBe("desconocido");
    expect(idDelChofer("Diego Driver", [...personas, { id: "x", full_name: "diego  driver" }])).toBeNull();
  });
  it("FORJA 1: un «ready» falso y luego «delivered» del chofer no le quita la marca a quien entregó", () => {
    const evs = de([ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("delivered", "u-log", "2026-12-01T16:00:00Z"),
      ev("ready", "u-drv", "2026-12-01T18:00:00Z"), ev("delivered", "u-drv", "2026-12-01T18:01:00Z")])!;
    expect(marcaDeLaEtapa(orden("delivered"), evs, personas)).toMatchObject({ estado: "otro", porNombre: "Laura Logistics" });
  });
  it("FORJA 2: un «delivered» repetido del chofer después del de otra persona no cuenta", () => {
    const evs = de([ev("delivered", "u-log", "2026-12-01T16:00:00Z"), ev("delivered", "u-drv", "2026-12-01T16:01:00Z")])!;
    expect(marcaDeLaEtapa(orden("delivered"), evs, personas)?.estado).toBe("otro");
  });
  it("un deshacer legítimo de la misma persona sí abre racha nueva", () => {
    const evs = de([ev("picked_up", "u-drv", "2026-12-01T15:00:00Z"), ev("ready", "u-drv", "2026-12-01T15:05:00Z"), ev("picked_up", "u-drv", "2026-12-01T15:30:00Z")])!;
    expect(marcaDeLaEtapa(orden("picked_up"), evs, personas)?.estado).toBe("chofer");
  });
  it("solo Recogido y Entregado se juzgan", () => {
    expect(marcaDeLaEtapa(orden("ready"), de([ev("ready", "u-log", "2026-12-01T16:00:00Z")]), personas)).toBeNull();
  });
  it("la pastilla: roja con el aviso; Recibido nunca", () => {
    const m = marcaDeLaEtapa(orden("delivered"), de([ev("delivered", "u-log", "2026-12-01T16:00:00Z")]), personas);
    const p = pastillaDeEtapa({ id: "o1", stage: "delivered" }, undefined, "es", undefined, m);
    expect(p.color).toBe(COLOR_MARCADO_POR_OTRO);
    expect(p.marcadoPorOtro).toBe("Marcado por Laura Logistics, no por el chofer");
    const r = pastillaDeEtapa({ id: "o1", stage: "delivered" }, new Set(["o1"]), "es", undefined, m);
    expect(r.texto).toBe("Recibido");
    expect(r.marcadoPorOtro).toBeUndefined();
    const sin = pastillaDeEtapa({ id: "o1", stage: "delivered" }, undefined, "es");
    expect(sin.marcadoPorOtro).toBeUndefined();
  });
});
