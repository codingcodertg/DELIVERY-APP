import { describe, expect, it, vi } from "vitest";
import type { Papel } from "./fuente-memoria";
import { ORDEN, P, hoyDe } from "./muestra-de-registros";
import { choferesQue, diaDe, exactasPrimero, leePregunta, responde, sugerencias, type Pregunta } from "./preguntas";
import type { OrdenBreve } from "./registros-fuente";
import { registrosDeMemoria } from "./registros-memoria";
import { cuentaMiDia, type OrdenDeHoy, type Yo } from "./registros-reglas";

const AHORA = Date.parse("2026-12-27T18:00:00Z"), HOY = hoyDe(AHORA);
const pregunta = (como: Papel, texto: string) => responde(leePregunta(texto)!, registrosDeMemoria({ como, ahora: () => AHORA }), HOY);

describe("leer la pregunta", () => {
  it.each<[string, Pregunta]>([
    ["/orden 123456", { es: "orden", busca: "123456" }], ["  /ORDER  #DM103 ", { es: "orden", busca: "#DM103" }],
    ["@iFloor 123456", { es: "orden", busca: "123456" }], ["@ifloor, orden 123456?", { es: "orden", busca: "123456" }],
    ["/ruta Hugo", { es: "ruta", chofer: "Hugo", dia: "hoy" }], ["/ruta Hugo mañana", { es: "ruta", chofer: "Hugo", dia: "manana" }],
    ["/route Hugo Simulado for tomorrow", { es: "ruta", chofer: "Hugo Simulado", dia: "manana" }], ["/ruta", { es: "ruta", chofer: null, dia: "hoy" }],
    ["@iFloor ruta Hugo 2026-12-30", { es: "ruta", chofer: "Hugo", dia: "2026-12-30" }], ["/hoy", { es: "hoy" }], ["@iFloor hoy", { es: "hoy" }],
    ["/orden", { es: "ayuda" }], ["/orden 17", { es: "ayuda" }], ["@iFloor", { es: "ayuda" }],
  ])("%s", (texto, sale) => { expect(leePregunta(texto)).toEqual(sale); });

  it("un mensaje normal no es una pregunta", () => {
    for (const x of ["hola", "", "la /orden 123456", "/ordenar todo", "/algo", "/", "/orden/123456", "dile a @iFloor", "@iFloorista 123456", "/constructor", "123456"]) expect(leePregunta(x)).toBeNull();
  });
  it("lo que alguien escribió para los demás no se toma por una pregunta contestada: sale la ayuda y no se pierde", () => {
    for (const x of ["@iFloor hoy no funcionó", "@iFloor no contesta desde las 3", "/orden 123456\nya salió", "@iFloor constructor"]) expect(leePregunta(x)).toEqual({ es: "ayuda" });
  });
  it("los comandos se ofrecen en el idioma, mientras se escribe el primero", () => {
    expect(sugerencias("/", "es")).toEqual(["/orden", "/ruta", "/hoy"]);
    expect(sugerencias("/", "en")).toEqual(["/order", "/route", "/today"]);
    expect(sugerencias("/or", "es")).toEqual(["/orden"]);
    expect(sugerencias("@iF", "es")).toEqual(["@iFloor"]);
    for (const x of ["", "@", "@an", "/orden ", "hola /"]) expect(sugerencias(x, "es")).toEqual([]);
  });
});

describe("a quién y qué día", () => {
  const lista = ["José Ríos", "Hugo Simulado", "Hugo Ramos Díaz", "Hugo"].map((nombre, i) => ({ id: "c" + i, nombre }));
  const quien = (x: string) => choferesQue(x, lista).map((c) => c.id);
  it("por el principio de sus palabras y sin tildes; el nombre entero manda", () => {
    expect(quien("jose")).toEqual(["c0"]);
    expect(quien("hugo dia")).toEqual(["c2"]);
    expect(quien("hugo")).toEqual(["c3"]);
    expect(quien("ugo")).toEqual([]);
    expect(quien(" ")).toEqual([]);
  });
  it("mañana y ayer, también al cambiar de mes", () => { expect([diaDe("manana", "2026-12-31"), diaDe("ayer", "2027-03-01"), diaDe("hoy", HOY)]).toEqual(["2027-01-01", "2027-02-28", HOY]); });
  it("la que se llama igual va delante", () => {
    const o = (id: string, numero: string, codigo: string | null = null) => ({ id, numero, codigo }) as OrdenBreve;
    expect(exactasPrimero([o("a", "1234560"), o("b", "9", "#ZZ1"), o("c", "PO 123456")], "123456").map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(exactasPrimero([o("a", "1"), o("b", "9", "#ZZ1")], "#zz1")[0].id).toBe("b");
  });
});

describe("contestar", () => {
  it("una orden mía sale como ficha; una ajena y una que no existe contestan lo mismo", async () => {
    expect(await pregunta("ventas", "/orden DEMO-1001")).toEqual({ es: "registros", registros: [{ t: "orden", id: ORDEN.entregada }], mas: false });
    const ajena = await pregunta("ventas", "/orden DEMO-1002"), noExiste = await pregunta("ventas", "/orden DEMO-9999");
    expect(ajena).toEqual({ es: "nada", de: "orden" });
    expect(noExiste).toEqual(ajena);
    expect(await pregunta("admin", "/orden DEMO-1002")).toMatchObject({ es: "registros", registros: [{ id: ORDEN.ajena }] });
  });
  it("hasta cinco, y dice que hay más", async () => {
    const r = await pregunta("admin", "/orden DEMO-1");
    expect(r).toMatchObject({ es: "registros", mas: expect.any(Boolean) });
    expect((r as { registros: unknown[] }).registros.length).toBeLessThanOrEqual(5);
  });
  it("la ruta de quien no veo contesta lo mismo que la de un nombre que no existe", async () => {
    expect(await pregunta("admin", "/ruta Bruno")).toEqual({ es: "registros", registros: [{ t: "ruta", chofer: P(3), dia: HOY }], mas: false });
    expect(await pregunta("ventas", "/ruta Hugo")).toEqual({ es: "nada", de: "ruta" });
    expect(await pregunta("ventas", "/ruta Nadie")).toEqual({ es: "nada", de: "ruta" });
  });
  it("sin nombre: a un chofer, la suya; a quien ve a varios, la ayuda", async () => {
    expect(await pregunta("chofer", "/ruta")).toEqual({ es: "registros", registros: [{ t: "ruta", chofer: P(3), dia: HOY }], mas: false });
    expect(await pregunta("admin", "/ruta")).toEqual({ es: "ayuda" });
  });
  it("solo lee: ninguna pregunta toca otra cosa que las lecturas de la fuente", async () => {
    const f = registrosDeMemoria({ como: "admin", ahora: () => AHORA }), red = vi.fn();
    vi.stubGlobal("fetch", red);
    for (const x of ["/orden DEMO", "/ruta Bruno", "/hoy", "@iFloor"]) await responde(leePregunta(x)!, f, HOY);
    expect(red).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("sin red lanza: no se confunde con «no la encontré»", async () => {
    const f = { ...registrosDeMemoria({ como: "admin", ahora: () => AHORA }), buscaOrdenes: () => Promise.reject(new Error("red")) };
    await expect(responde({ es: "orden", busca: "123456" }, f, HOY)).rejects.toThrow();
  });
});

describe("/hoy", () => {
  const a = { stores: [{ name: "Casa Norte", address: "", group: "casa" }, { name: "Casa Sur", address: "", group: "casa" }, { name: "Otra", address: "" }], driver_capacity: {}, default_truck_capacity: 10 };
  const yo = (role: Yo["role"], store: string | null = null, id = "yo"): Yo => ({ id, role, store, nombre: "Yo Mismo" });
  const o = (mas: Partial<OrdenDeHoy>): OrdenDeHoy => ({ id: "x", stage: "approved", created_by: "otra", assigned_sales_rep: null, store: "Casa Norte", pickup_name: null, assigned_driver: null, ...mas });
  const filas = [o({}), o({ stage: "delivered", store: "Casa Sur" }), o({ stage: "picked_up", store: "Otra", assigned_driver: "Yo Mismo" }), o({ store: null, pickup_name: "Casa Sur", assigned_driver: "Otro" }),
    o({ stage: "canceled" }), o({ stage: "draft", created_by: "yo" }), o({ stage: "rejected" }), o({ created_by: "yo", store: "Otra", stage: "ready" })];
  it("con tienda, la suya y las de su grupo", () => { expect(cuentaMiDia(yo("manager", "Casa Sur"), a, filas)).toEqual({ alcance: "tienda", tienda: "Casa Sur", total: 3, entregadas: 1, enCamino: 0, porSalir: 2, sinChofer: 1 }); });
  it("sin tienda, o con una que no está en Ajustes, todas", () => { for (const s of [null, "Oficina"]) expect(cuentaMiDia(yo("admin", s), a, filas)).toMatchObject({ alcance: "todas", total: 5, porSalir: 3, sinChofer: 2 }); });
  it("ventas, solo las suyas aunque tenga tienda; un chofer, las que lleva", () => {
    expect(cuentaMiDia(yo("sales", "Casa Norte"), a, filas)).toMatchObject({ alcance: "mias", tienda: null, total: 1, porSalir: 1 });
    expect(cuentaMiDia(yo("driver", "Casa Norte"), a, filas)).toMatchObject({ alcance: "mias", total: 1, enCamino: 1 });
  });
  it("por la fuente", async () => { expect(await pregunta("admin", "/hoy")).toMatchObject({ es: "hoy", dia: HOY, cuenta: { alcance: "todas" } }); });
});
