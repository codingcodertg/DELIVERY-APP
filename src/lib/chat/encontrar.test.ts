import { describe, expect, it } from "vitest";
import { ErrorDeChat, type Fijado, type Guardado, type Mensaje } from "./contrato";
import {
  GUARDADOS_PARA_MARCAR, GUARDADOS_POR_PAGINA, conMensaje, creaFijados, creaGuardados, cuantosFijados, permisosEn, puedeFijar, puedeGuardar, puedoFijarAqui,
  renglonesDeGuardados, textoDelFallo,
} from "./encontrar";

const es = (_en: string, x: string) => x;
const msj = (id: string, mas: Partial<Mensaje> = {}): Mensaje => ({
  id, seq: 1, conversacion_id: "a", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "hola " + id, hilo_de: null, tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: "2026-12-26T18:00:00Z", editado_en: null, borrado_en: null, ...mas,
});
const fijado = (id: string, mas: Partial<Fijado> = {}): Fijado => ({ mensaje_id: id, conversacion_id: "a", fijado_por: "ana", fijado_en: "2026-12-26T18:00:00Z", mensaje: msj(id), ...mas });
const guardado = (id: string, mas: Partial<Guardado> = {}): Guardado => ({ mensaje_id: id, conversacion_id: "a", guardado_en: "en-" + id, hecho_en: null, mensaje: msj(id), ...mas });
const pasa = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
/** Algo que contesta cuando la prueba quiere. */
function aMano<A, R>() {
  const pedidos: { con: A; da: (r: R) => Promise<void>; falla: (e?: unknown) => Promise<void> }[] = [];
  const pide = (con: A) => new Promise<R>((da, no) => { pedidos.push({ con, da: (r) => { da(r); return pasa(); }, falla: (e = new ErrorDeChat("sin-conexion")) => { no(e); return pasa(); } }); });
  return { pedidos, pide };
}

describe("cuándo se puede", () => {
  const p = { soyMiembro: true, archivada: false, puedoPublicar: true };
  it("fijar: miembro, sin archivar y pudiendo publicar; de la línea principal, de un hilo o de un bot; ni borrado ni de sistema", () => {
    for (const m of [msj("1"), msj("1", { hilo_de: "0" }), msj("1", { tipo: "bot" })]) expect(puedeFijar(m, p)).toBe(true);
    for (const x of [{ soyMiembro: false }, { archivada: true }, { puedoPublicar: false }]) expect(puedeFijar(msj("1"), { ...p, ...x })).toBe(false);
    for (const x of [{ tipo: "sistema" as const }, { borrado_en: "x" }]) { expect(puedeFijar(msj("1", x), p)).toBe(false); expect(puedeGuardar(msj("1", x))).toBe(false); }
    expect(puedeGuardar(msj("1"))).toBe(true);
  });
  it("los permisos de la ventana: en un canal de anuncios solo un admin; archivada o sin estar, nadie", () => {
    const abierta = { archivado_en: null, solo_admin_publica: false }, anuncios = { archivado_en: null, solo_admin_publica: true }, fila = { archivado: false };
    const puedo = (...a: Parameters<typeof permisosEn>) => puedoFijarAqui(permisosEn(...a));
    expect([puedo(fila, abierta, false), puedo(fila, undefined, false), puedo(fila, anuncios, true)]).toEqual([true, true, true]);
    expect([puedo(fila, anuncios, false), puedo(null, abierta, true), puedo({ archivado: true }, abierta, true), puedo(fila, { ...abierta, archivado_en: "x" }, true)]).toEqual([false, false, false, false]);
  });
});

describe("los textos", () => {
  it("la cuenta", () => expect([cuantosFijados(1, es), cuantosFijados(3, es)]).toEqual(["1 mensaje fijado", "3 mensajes fijados"]));
  it("el tope solo al poner y solo con «no-valido»; lo demás, como siempre", () => {
    const lleno = new ErrorDeChat("no-valido"), dice = (e: unknown, que: "fijar" | "guardar", si: boolean) => textoDelFallo(e, que, si, es, () => "lo de siempre");
    expect(dice(lleno, "fijar", true)).toBe("Ya hay 50 mensajes fijados en esta conversación");
    expect(dice(lleno, "guardar", true)).toContain("500");
    expect([dice(lleno, "fijar", false), dice(new ErrorDeChat("sin-permiso"), "fijar", true), dice(new Error("red"), "guardar", true)]).toEqual(Array(3).fill("lo de siempre"));
  });
  it("lo que ya no se puede leer, se borró o vi desaparecer se salta", () => {
    expect(conMensaje([fijado("1"), fijado("2", { mensaje: null }), fijado("3", { mensaje: msj("3", { borrado_en: "x" }) }), fijado("4")], new Set(["4"])).map((x) => x.mensaje_id)).toEqual(["1"]);
  });
});

describe("la libreta de los fijados", () => {
  function monta() {
    const lee = aMano<string, Fijado[]>(), pone = aMano<[string, boolean], void>();
    const l = creaFijados({ fijados: lee.pide, fijar: (id, si) => pone.pide([id, si]) }, "yo", () => "ahora");
    return { l, lee: lee.pedidos, pone: pone.pedidos, ve: () => l.mira("a").fijados.map((x) => x.mensaje_id).join(" ") };
  }
  it("una lectura al abrir (aunque React monte dos veces), y sin cambios la misma foto", async () => {
    const m = monta();
    expect(m.l.mira("a").leida).toBe(false);
    m.l.abre("a"); m.l.cierra("a"); m.l.abre("a");
    expect(m.lee.map((x) => x.con)).toEqual(["a"]);
    await m.lee[0].da([fijado("1")]);
    expect(m.lee).toHaveLength(1);
    expect(m.l.mira("a")).toMatchObject({ leida: true, fallo: false });
    expect(m.l.mira("a")).toBe(m.l.mira("a"));
    expect(m.l.mira("otra")).toBe(m.l.mira("otra-mas"));
  });
  it("la señal relee la abierta; varias mientras se lee son UNA más; cerrada u otra conversación, nada", async () => {
    const m = monta();
    m.l.abre("a"); m.l.senal("b"); await m.lee[0].da([]);
    m.l.senal("a"); m.l.senal("a"); m.l.senal("a");
    expect(m.lee).toHaveLength(2);
    await m.lee[1].da([fijado("1")]);
    expect(m.lee).toHaveLength(3);
    await m.lee[2].da([fijado("2"), fijado("1")]);
    expect([m.lee.length, m.ve()]).toEqual([3, "2 1"]);
    m.l.cierra("a"); m.l.senal("a");
    expect(m.lee).toHaveLength(3);
    m.l.abre("a");   // las señales de mientras no se oyeron: se lee otra vez, con lo de antes a la vista
    expect([m.lee.length, m.ve()]).toEqual([4, "2 1"]);
  });
  it("un mensaje que se edita o se borra: se relee solo si está fijado, y así la ventana enseña su texto de ahora", async () => {
    const m = monta();
    m.l.abre("a"); await m.lee[0].da([fijado("1")]);
    m.l.senal("a", "7");   // no está fijado
    expect(m.lee).toHaveLength(1);
    m.l.senal("a", "1");
    expect(m.lee).toHaveLength(2);
    await m.lee[1].da([{ ...fijado("1"), mensaje: { ...fijado("1").mensaje!, cuerpo: "corregido" } }]);
    expect(m.l.mira("a").fijados[0].mensaje?.cuerpo).toBe("corregido");
    m.l.cierra("a"); m.l.senal("a", "1");
    expect(m.lee).toHaveLength(2);
  });
  it("lo mío se ve al instante, y una lectura que empezó antes no lo borra", async () => {
    const m = monta();
    m.l.abre("a"); await m.lee[0].da([fijado("1")]);
    m.l.senal("a");
    const va = m.l.cambia(msj("2"), true);
    expect(m.ve()).toBe("2 1");
    expect(m.l.mira("a").fijados[0]).toMatchObject({ fijado_por: "yo", fijado_en: "ahora" });
    await m.pone[0].da();
    expect(await va).toBe(true);
    await m.lee[1].da([fijado("1")]);   // vieja
    expect([m.ve(), m.lee.length]).toEqual(["2 1", 3]);
    await m.lee[2].da([fijado("1")]);   // empezó después: si no está, otra persona lo quitó
    expect(m.ve()).toBe("1");
  });
  it("si la base dice que no, se deshace y lanza; al quitar vuelve a su sitio", async () => {
    const m = monta();
    m.l.abre("a"); await m.lee[0].da([fijado("1"), fijado("2")]);
    const quita = m.l.cambia(msj("1"), false).catch((e: unknown) => e);
    expect(m.ve()).toBe("2");
    await m.pone[0].falla(new ErrorDeChat("sin-permiso"));
    expect(await quita).toMatchObject({ codigo: "sin-permiso" });
    expect([m.ve(), m.lee.length]).toEqual(["1 2", 1]);
  });
  it("dos toques seguidos en el mismo mensaje son un cambio", async () => {
    const m = monta();
    m.l.abre("a"); await m.lee[0].da([]);
    void m.l.cambia(msj("1"), true);
    expect(await m.l.cambia(msj("1"), false)).toBe(false);
    expect(m.pone.map((x) => x.con)).toEqual([["1", true]]);
  });
  it("lo que falla no se repite solo: «Reintentar»; y si ya había algo, se queda", async () => {
    const m = monta();
    m.l.abre("a"); await m.lee[0].falla();
    expect([m.lee.length, m.l.mira("a").leida, m.l.mira("a").fallo]).toEqual([1, false, true]);
    m.l.reintenta("a"); m.l.reintenta("a");
    expect(m.lee).toHaveLength(2);
    await m.lee[1].da([fijado("1")]);
    m.l.senal("a"); await m.lee[2].falla();
    expect([m.ve(), m.l.mira("a").fallo, m.lee.length]).toEqual(["1", true, 3]);
  });
});

describe("la libreta de los guardados", () => {
  function monta() {
    const lee = aMano<unknown, Guardado[]>(), escribe = aMano<unknown[], void>();
    const l = creaGuardados({ guardados: (o) => lee.pide(o), guardar: (id, si) => escribe.pide(["guardar", id, si]), guardadoHecho: (id, h) => escribe.pide(["hecho", id, h]) });
    return { l, lee: lee.pedidos, escribe: escribe.pedidos, marcas: () => [...l.mira().ids].join(" "), ve: () => renglonesDeGuardados(l.mira().lista!).map((x) => x.mensaje_id).join(" ") };
  }
  const pagina = (desde: number, n = GUARDADOS_POR_PAGINA) => Array.from({ length: n }, (_, i) => guardado("m" + (desde + i)));

  it("las marcas se leen una vez por sesión; si falló, con la siguiente conversación", async () => {
    const m = monta();
    void m.l.abre(); void m.l.abre();
    await m.lee[0].falla();
    void m.l.abre(); await m.lee[1].da([guardado("1")]); void m.l.abre();
    expect(m.lee.map((x) => x.con)).toEqual(Array(2).fill({ hecho: false, limite: GUARDADOS_PARA_MARCAR }));
    expect(m.marcas()).toBe("1");
  });
  it("lo mío se marca al instante, manda sobre la lectura que venía, y se deshace si falla", async () => {
    const m = monta();
    void m.l.abre();
    const pon = m.l.guardar("2", true), quita = m.l.guardar("1", false);
    expect(m.marcas()).toBe("2");
    expect(await m.l.guardar("2", false)).toBe(false);   // aún de camino
    await m.lee[0].da([guardado("1")]);
    expect(m.marcas()).toBe("2");
    await m.escribe[0].da(); expect(await pon).toBe(true);
    const falla = quita.catch((e: unknown) => e);
    await m.escribe[1].falla();
    expect(await falla).toMatchObject({ codigo: "sin-conexion" });
    expect(m.marcas()).toBe("1 2");
  });
  it("la vista: de 30 en 30, con la hora del último TAL CUAL aunque ese no se pueda leer", async () => {
    const m = monta();
    void m.l.abreLista(false); await pasa();
    expect(m.l.mira().lista!.carga).toBe("cargando");
    await m.lee[0].da([...pagina(1, 29), guardado("m30", { mensaje: null, guardado_en: "2026-12-26T18:00:00.123456+00:00" })]);
    expect(m.ve().split(" ")).toHaveLength(29);
    void m.l.masLista(); void m.l.masLista();
    expect(m.lee.map((x) => x.con)).toEqual([{ hecho: false, limite: 30 }, { hecho: false, antes: "2026-12-26T18:00:00.123456+00:00", limite: 30 }]);
    await m.lee[1].falla();
    expect(m.l.mira().lista).toMatchObject({ mas: "error", hayMas: true, carga: "lista" });
    void m.l.masLista(); await m.lee[2].da(pagina(31, 2));
    expect(m.l.mira().lista).toMatchObject({ mas: "quieto", hayMas: false });
    expect(m.ve().split(" ")).toHaveLength(31);
  });
  it("«Hecho» y «Quitar» sacan el renglón y la marca al instante; si falla, vuelve a su sitio", async () => {
    const m = monta();
    void m.l.abre(); await m.lee[0].da(pagina(1, 3));
    void m.l.abreLista(false); await pasa(); await m.lee[1].da(pagina(1, 3));
    const hecho = m.l.hecho("m2", true).catch((e: unknown) => e);
    void m.l.guardar("m1", false);
    expect([m.ve(), m.marcas()]).toEqual(["m3", "m3"]);
    expect(m.escribe.map((x) => x.con)).toEqual([["hecho", "m2", true], ["guardar", "m1", false]]);
    await m.escribe[1].da(); await m.escribe[0].falla(); await hecho;
    expect([m.ve(), m.marcas()]).toEqual(["m2 m3", "m2 m3"]);
  });
  it("pasar de pestaña espera a lo que va de camino, y la lectura de la otra pestaña ya no cuenta", async () => {
    const m = monta();
    void m.l.abreLista(false); await pasa(); await m.lee[0].da(pagina(1, 2));
    void m.l.hecho("m1", true);
    void m.l.abreLista(true); await pasa();
    expect(m.lee).toHaveLength(1);
    await m.escribe[0].da();
    expect(m.lee[1].con).toEqual({ hecho: true, limite: 30 });
    void m.l.abreLista(false); await pasa();
    await m.lee[1].da([guardado("m1", { hecho_en: "x" })]);
    expect(m.l.mira().lista).toMatchObject({ hecho: false, carga: "cargando" });
    await m.lee[2].falla();
    expect(m.l.mira().lista!.carga).toBe("error");
    m.l.cierraLista();
    expect(m.l.mira().lista).toBeNull();
  });
  it("guardar otra vez algo que está hecho lo devuelve a «Por hacer» con una sola escritura: la base lo hace", async () => {
    const m = monta();
    void m.l.guardar("9", true); await m.escribe[0].da();
    void m.l.hecho("9", true); await m.escribe[1].da();
    expect(m.marcas()).toBe("");
    const va = m.l.guardar("9", true);
    await m.escribe[2].da(); await va;
    expect(m.escribe.map((x) => x.con)).toEqual([["guardar", "9", true], ["hecho", "9", true], ["guardar", "9", true]]);
    expect(m.marcas()).toBe("9");
  });
});
