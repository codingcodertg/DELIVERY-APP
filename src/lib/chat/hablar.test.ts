import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FilaDeResumen, Persona } from "./contrato";
import { buscaDestinos, deEntrada, noVeraLaOrden, nombreDelCanalDeTienda, sugeridos, type OrdenDeLaQueSeHabla } from "./hablar";
import { baseCon455 } from "./pruebas/base-de-ordenes";
import type { BaseDePrueba } from "./pruebas/base-de-prueba";

const persona = (id: string, full_name: string, role: string, left_at: string | null = null): Persona => ({ id, full_name, role, store: null, title: null, avatar_url: null, left_at });
const canal = (conversacion_id: string, nombre: string, mas: Partial<FilaDeResumen> = {}) => ({ conversacion_id, tipo: "canal", privado: true, nombre, archivado: false, miembros: null, ...mas }) as FilaDeResumen;
const ana = persona("ana", "Ana Prueba", "sales"), gema = persona("gema", "Gema Supuesta", "manager"), hugo = persona("hugo", "Hugo Simulado", "driver"), otro = persona("otro", "Hugo Simulado", "driver");
const stores = [{ name: "Casa Norte", address: "", group: "casa" }, { name: "Casa Sur", address: "", group: "casa" }, { name: "Otra", address: "" }];
const orden = (mas: Partial<OrdenDeLaQueSeHabla> = {}): OrdenDeLaQueSeHabla => ({ id: "o", stage: "approved", created_by: "ana", assigned_sales_rep: null, assigned_driver: "Hugo Simulado", store: "Casa Sur", pickup_name: null, ...mas });
const mira = (d: OrdenDeLaQueSeHabla, a: { yo?: string; personas?: Persona[]; filas?: FilaDeResumen[] } = {}) =>
  sugeridos(d, { yo: a.yo ?? "yo", personas: a.personas ?? [ana, gema, hugo], filas: a.filas ?? [canal("c1", "casa-norte-sur")], stores });

describe("a quién se le habla de una orden", () => {
  it("vendedor, chofer y canal de la tienda; sale marcado el vendedor", () => {
    const l = mira(orden());
    expect(l.map((x) => [x.papel, x.destino.id])).toEqual([["vendedor", "ana"], ["chofer", "hugo"], ["tienda", "c1"]]);
    expect(deEntrada(l)?.id).toBe("ana");
  });
  it("manda el vendedor asignado sobre quien la creó, y quien la creó no se llama vendedor si no lo es", () => {
    expect(mira(orden({ created_by: "gema", assigned_sales_rep: "ana" }))[0]).toMatchObject({ papel: "vendedor", destino: { id: "ana" } });
    expect(mira(orden({ created_by: "gema" }))[0]).toMatchObject({ papel: "creador", destino: { id: "gema" } });
  });
  it("a mí mismo no, y entonces no sale nadie marcado", () => {
    const l = mira(orden(), { yo: "ana" });
    expect(l.map((x) => x.papel)).toEqual(["chofer", "tienda"]);
    expect(deEntrada(l)).toBeNull();
  });
  it("quien ya no está no se ofrece", () => { expect(mira(orden(), { personas: [{ ...ana, left_at: "2026-01-01" }, hugo] }).map((x) => x.papel)).toEqual(["chofer", "tienda"]); });
  it("con dos choferes del mismo nombre no se ofrece ninguno, tampoco si uno soy yo", () => {
    for (const yo of ["yo", "hugo"]) expect(mira(orden(), { yo, personas: [ana, hugo, otro] }).some((x) => x.papel === "chofer")).toBe(false);
  });
  it("el canal de la tienda, solo si estoy en él y sigue abierto", () => {
    expect(mira(orden(), { filas: [] }).some((x) => x.papel === "tienda")).toBe(false);
    for (const mal of [{ archivado: true }, { privado: false }]) expect(mira(orden(), { filas: [canal("c1", "casa-norte-sur", mal)] }).some((x) => x.papel === "tienda")).toBe(false);
  });
  it("el nombre del canal es el que pone la 455", () => {
    expect(nombreDelCanalDeTienda("Casa Norte", stores)).toBe("casa-norte-sur");
    expect(nombreDelCanalDeTienda("Otra", stores)).toBe("otra");
    expect(nombreDelCanalDeTienda("No Está", stores)).toBeNull();
  });
  it("buscar: mis canales y la gente, sin mí", () => {
    const a = { yo: "ana", personas: [ana, gema, hugo], filas: [canal("c1", "gerencia"), canal("c2", "gemas-viejas", { archivado: true })] };
    expect(buscaDestinos("ge", a).map((d) => d.id)).toEqual(["c1", "gema"]);
    expect(buscaDestinos("ana", a)).toEqual([]);
    expect(buscaDestinos(" ", a)).toEqual([]);
  });
  it("se avisa solo de quien se sabe que no la puede abrir", () => {
    expect([noVeraLaOrden(ana, orden()), noVeraLaOrden(ana, orden({ created_by: "x" })), noVeraLaOrden(ana, orden({ created_by: "x", stage: "draft" }))]).toEqual([false, true, false]);
    expect([noVeraLaOrden(hugo, orden()), noVeraLaOrden(hugo, orden({ assigned_driver: null })), noVeraLaOrden(gema, orden())]).toEqual([false, true, false]);
    expect([noVeraLaOrden(persona("w", "W", "warehouse"), orden()), noVeraLaOrden(persona("w", "W", "warehouse"), orden({ stage: "pending" }))]).toEqual([false, true]);
  });
});

describe("el nombre del canal, contra la función de la 455", () => {
  let b: BaseDePrueba;
  beforeAll(async () => { b = await baseCon455(); }, 90_000);
  afterAll(() => b.cierra());
  it("sale igual aquí y en la base: grupos, tildes, eñes, signos, palabras repetidas y nombres larguísimos", async () => {
    const todas = [{ name: "Casa Norte", address: "", group: "GR" }, { name: "Suelta", address: "" }, { name: " Casa  Sur ", address: "", group: " GR " }, { name: "Casa Éste", address: "", group: "" }, { name: "Peñón & Ágata #2", address: "" },
      { name: "La Larga " + "palabra".repeat(9) + " otra más y otra más", address: "" }, { name: "Über / Ünica", address: "" }];
    await b.dueno("update public.settings set stores = $1", [JSON.stringify(todas)]);
    const deLaBase = await b.dueno("select nombre, tiendas from public.chat_hub_tiendas()");
    expect(deLaBase).toHaveLength(6);
    for (const x of deLaBase) for (const tienda of x.tiendas as string[]) expect(nombreDelCanalDeTienda(tienda, todas), tienda).toBe(x.nombre);
  }, 90_000);
});
