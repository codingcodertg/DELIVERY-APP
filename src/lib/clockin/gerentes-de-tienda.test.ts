import { describe, expect, it } from "vitest";
import { claveDeTienda, coberturaDeTardanzas, gerentesDelQueLlegaTarde, type PersonaDelFichaje } from "./gerentes-de-tienda";

const HOY = "2026-12-15";
const sitios = new Map([["s-pha", "Pharr"], ["s-bro", "Brownsville"], ["s-mis", "Palmhurst (Mission)"]]);
const p = (id: string, x: Partial<PersonaDelFichaje> = {}): PersonaDelFichaje =>
  ({ id, nivel: "employee", storeId: null, extraStoreIds: null, rolDelHub: "sales", tiendaDelHub: null, tiendasVisibles: null, leftAt: null, ...x });
const gerente = (id: string, tiendaDelHub: string | null, x: Partial<PersonaDelFichaje> = {}) => p(id, { rolDelHub: "manager", tiendaDelHub, ...x });
const admin = p("admin", { nivel: "owner", rolDelHub: "admin", tiendaDelHub: "RDZ Pharr" });
const quien = (id: string, ...gente: PersonaDelFichaje[]) => gerentesDelQueLlegaTarde(id, gente, sitios, HOY);

describe("a quién le llega que alguien llega tarde", () => {
  const ana = p("ana", { storeId: "s-pha" });
  it("al gerente de SU tienda; nunca al admin ni al gerente de otra", () => {
    expect(quien("ana", ana, admin, gerente("gp", "RDZ Pharr"), gerente("gb", "RDZ Brownsville"))).toEqual({ tienda: "Pharr", gerentes: ["gp"], motivo: null });
  });
  it("con varios gerentes en la tienda, a todos", () => {
    expect(quien("ana", ana, gerente("g1", "RDZ Pharr"), gerente("g2", "Pharr")).gerentes).toEqual(["g1", "g2"]);
  });
  it("el gerente de varias tiendas recibe las de todas", () => {
    const g = gerente("g", "RDZ Brownsville", { tiendasVisibles: ["RDZ Brownsville", "RDZ Pharr"] });
    expect(quien("ana", ana, g).gerentes).toEqual(["g"]);
    const tt = p("tt", { nivel: "manager", storeId: "s-bro", extraStoreIds: ["s-pha"] });
    expect(quien("ana", ana, tt).gerentes).toEqual(["tt"]);
  });
  it("si el que llega tarde es el gerente, a los otros gerentes de su tienda; si no hay otro, a nadie, y se dice", () => {
    const g1 = gerente("g1", "RDZ Pharr"), g2 = gerente("g2", "RDZ Pharr");
    expect(quien("g1", g1, g2, admin).gerentes).toEqual(["g2"]);
    expect(quien("g1", g1, admin)).toEqual({ tienda: "RDZ Pharr", gerentes: [], motivo: "es_el_gerente" });
  });
  it("sin tienda, o con una tienda sin gerente (o con el gerente de baja), a nadie, y se dice por qué", () => {
    expect(quien("x", p("x"), gerente("gp", "RDZ Pharr"), gerente("sin", null))).toEqual({ tienda: null, gerentes: [], motivo: "sin_tienda" });
    expect(quien("ana", ana, admin)).toEqual({ tienda: "Pharr", gerentes: [], motivo: "sin_gerente" });
    expect(quien("ana", ana, gerente("gp", "RDZ Pharr", { leftAt: "2026-12-14" })).motivo).toBe("sin_gerente");
    expect(quien("ana", ana, gerente("gp", "RDZ Pharr", { leftAt: "2026-12-16" })).gerentes).toEqual(["gp"]);
    expect(quien("no-existe", ana).motivo).toBe("sin_tienda");
  });
  it("manda la tienda de su ficha de Time Tracker; sin ella, la del hub", () => {
    const gente = [gerente("gp", "RDZ Pharr"), gerente("gb", "RDZ Brownsville")];
    expect(quien("m", p("m", { storeId: "s-pha", tiendaDelHub: "RDZ Brownsville" }), ...gente).gerentes).toEqual(["gp"]);
    expect(quien("m", p("m", { tiendaDelHub: "RDZ Brownsville" }), ...gente).gerentes).toEqual(["gb"]);
  });
  it("«RDZ Mission» y «Palmhurst (Mission)» son la misma tienda; una vacía no casa con nada", () => {
    expect(claveDeTienda("RDZ Mission")).toBe(claveDeTienda("Palmhurst (Mission)"));
    expect(quien("m", p("m", { storeId: "s-mis" }), gerente("gm", "RDZ Mission")).gerentes).toEqual(["gm"]);
    expect(quien("m", p("m", { tiendaDelHub: "  " }), gerente("g", " ")).motivo).toBe("sin_tienda");
  });
  it("un nivel de gerente de Time Tracker sin tienda no es gerente de ninguna, aunque tenga tiendas extra (D-237)", () => {
    expect(quien("ana", ana, p("tt", { nivel: "manager", extraStoreIds: ["s-pha"] })).motivo).toBe("sin_gerente");
  });
});

it("el cuadro del admin: el gerente de cada tienda y, de la gente con turno, quién no tiene a nadie", () => {
  const n = (x: PersonaDelFichaje) => ({ ...x, nombre: x.id.toUpperCase() });
  const c = coberturaDeTardanzas({
    personas: [gerente("gp", "RDZ Pharr"), p("ana", { storeId: "s-pha" }), p("bea", { storeId: "s-bro" }), p("sin"), p("sin-turno")].map(n),
    sitios, conTurno: new Set(["gp", "ana", "bea", "sin"]), hoy: HOY,
  });
  expect(c.tiendas).toEqual([{ tienda: "Brownsville", gerentes: [] }, { tienda: "Palmhurst (Mission)", gerentes: [] }, { tienda: "Pharr", gerentes: ["GP"] }]);
  expect(c.sinDestinatario).toEqual([
    { nombre: "GP", tienda: "RDZ Pharr", motivo: "es_el_gerente" },
    { nombre: "BEA", tienda: "Brownsville", motivo: "sin_gerente" },
    { nombre: "SIN", tienda: null, motivo: "sin_tienda" },
  ]);
});
