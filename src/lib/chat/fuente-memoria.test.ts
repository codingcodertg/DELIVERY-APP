import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CodigoDeError, FuenteDelChat, Senal } from "./contrato";
import { escribeOtraPersona, fuenteDeMemoria } from "./fuente-memoria";

const AHORA = Date.parse("2026-12-26T18:00:00Z");
let reloj = AHORA;
const nueva = (o: Parameters<typeof fuenteDeMemoria>[0] = {}) => { reloj = AHORA; return fuenteDeMemoria({ ahora: () => reloj, ...o }); };
const dice = (p: Promise<unknown>, codigo: CodigoDeError) => expect(p).rejects.toMatchObject({ name: "ErrorDeChat", codigo });
const canal = async (f: FuenteDelChat, nombre: string) => (await f.resumen()).find((x) => x.nombre === nombre)!;
const por = async (f: FuenteDelChat, nombre: string) => (await f.personas()).find((p) => p.full_name === nombre)!.id;
const id = (n: number) => `11111111-1111-4111-8111-${String(n).padStart(12, "0")}`;
const luego = () => new Promise((r) => setTimeout(r, 0));
afterEach(() => vi.unstubAllGlobals());

describe("acceso", () => {
  it("admin, ventas y chofer: quién es admin y quién ve la vista de administrador", async () => {
    expect(await nueva().acceso()).toMatchObject({ puedo: true, aviso_aceptado: true, para_todos: true, soy_admin: true, vista_admin: true });
    for (const como of ["ventas", "chofer"] as const) expect(await nueva({ como }).acceso()).toMatchObject({ puedo: true, soy_admin: false, vista_admin: false });
  });
  it("cerrado: nadie puede, tampoco el admin; pero el admin llega a los ajustes y entra al ponerse en la lista", async () => {
    const f = nueva({ acceso: "cerrado" });
    const a = await f.acceso();
    expect(a).toMatchObject({ puedo: false, para_todos: false, soy_admin: true, vista_admin: false });
    expect(await f.resumen()).toEqual([]);
    expect(await f.canalesPublicos()).toEqual([]);
    await dice(f.aceptarAviso(), "no-disponible");
    await dice(f.admin.conversaciones(), "sin-permiso");
    await f.admin.cambiarAjustes({ piloto: [a.yo!] });
    expect(await f.acceso()).toMatchObject({ puedo: true, para_todos: false });
  });
  it("sin aceptar el aviso se lee, pero no se escribe, ni se abre un directo, ni se crea, cambia o une a un canal", async () => {
    const f = nueva({ acceso: "sin-aviso" });
    const g = (await canal(f, "general")).conversacion_id;
    const ideas = (await f.canalesPublicos()).find((x) => x.nombre === "ideas")!.id;
    const hugo = await por(f, "Hugo Simulado");
    const intentos = [
      () => f.enviar({ conversacion_id: g, cuerpo: "hola", id: id(1) }), () => f.abrirDirecto([hugo]), () => f.crearCanal({ nombre: "nuevo", privado: false }),
      () => f.editarCanal(g, { tema: "x" }), () => f.cambiarMiembros(ideas, [hugo], []), () => f.unirse(ideas),
    ];
    for (const x of intentos) await dice(x(), "falta-aviso");
    await f.aceptarAviso();
    expect((await f.acceso()).aviso_aceptado).toBe(true);
    for (const x of intentos) await x();
  });
  it("los parámetros del demo se leen de la dirección, y un valor raro no abre nada nuevo", async () => {
    vi.stubGlobal("window", { location: { search: "?como=chofer&acceso=cerrado" } });
    expect(await fuenteDeMemoria().acceso()).toMatchObject({ puedo: false, soy_admin: false });
    vi.stubGlobal("window", { location: { search: "?como=otro&acceso=x" } });
    expect(await fuenteDeMemoria().acceso()).toMatchObject({ puedo: true });
  });
  it("listoParaTodos: sí, salvo con ?cierre=falta", async () => {
    expect(await nueva().admin.listoParaTodos()).toBe(true);
    for (const [search, esperado] of [["?cierre=falta", false], ["?cierre=x", true], ["", true]] as const) {
      vi.stubGlobal("window", { location: { search } });
      expect(await fuenteDeMemoria().admin.listoParaTodos()).toBe(esperado);
    }
  });
  it("solo se llega a ella por fuente.ts, con la variable de compilación del demo", () => {
    expect(readFileSync("src/lib/chat/fuente.ts", "utf8")).toMatch(/process\.env\.NEXT_PUBLIC_LOCAL_MODE === "true"[\s\S]*LOCAL_MODE \? fuenteDeMemoria\(\) : fuenteDeSupabase\(\)/);
  });
});

describe("leer", () => {
  it("la siembra: canales, directos, un grupo, 200 mensajes para paginar, algo sin leer y una mención", async () => {
    for (const como of ["admin", "ventas", "chofer"] as const) {
      const f = nueva({ como });
      const r = await f.resumen();
      expect(r.filter((x) => x.tipo === "directo")).toHaveLength(3);
      expect(r.filter((x) => x.tipo === "grupo")).toHaveLength(1);
      expect(await canal(f, "ventas")).toMatchObject({ sin_leer: 2, menciones: 1 });
      expect(r.filter((x) => x.sin_leer > 0).map((x) => x.nombre ?? x.tipo).sort()).toEqual(["directo", "entregas-hoy", "ventas"]);
    }
    const f = nueva();
    const c = (await canal(f, "ventas")).conversacion_id;
    let todos = await f.mensajes(c);
    expect(todos).toHaveLength(50);
    for (;;) { const mas = await f.mensajes(c, { antes: todos[0].seq }); if (!mas.length) break; todos = [...mas, ...todos]; }
    expect(todos.length).toBeGreaterThanOrEqual(200);
    expect(todos.map((m) => m.seq)).toEqual([...todos.map((m) => m.seq)].sort((a, b) => a - b));
    expect(todos.map((m) => m.creado_en)).toEqual([...todos.map((m) => m.creado_en)].sort());
    expect(new Set(todos.map((m) => m.id)).size).toBe(todos.length);
  });
  it("un privado ajeno no existe para quien no está: ni en el resumen, ni por id, ni sus mensajes, ni sus miembros", async () => {
    const c = (await canal(nueva(), "gerencia")).conversacion_id;
    const chofer = nueva({ como: "chofer" });
    expect(await canal(chofer, "gerencia")).toBeUndefined();
    expect(await chofer.conversacion(c)).toBeNull();
    expect(await chofer.mensajes(c)).toEqual([]);
    expect(await chofer.mensajesDesde(c, 0)).toEqual([]);
    expect(await chofer.miembros(c)).toEqual([]);
    expect((await chofer.canalesPublicos()).map((x) => x.nombre)).not.toContain("gerencia");
    await dice(chofer.enviar({ conversacion_id: c, cuerpo: "hola", id: id(1) }), "sin-permiso");
    await dice(chofer.unirse(c), "sin-permiso");
  });
  it("un canal público se lee sin ser miembro, pero no se escribe hasta unirse", async () => {
    const f = nueva();
    const ideas = (await f.canalesPublicos()).find((x) => x.nombre === "ideas")!.id;
    expect(await f.conversacion(ideas)).toMatchObject({ nombre: "ideas" });
    await dice(f.enviar({ conversacion_id: ideas, cuerpo: "hola", id: id(1) }), "sin-permiso");
    await f.unirse(ideas);
    await f.enviar({ conversacion_id: ideas, cuerpo: "hola", id: id(1) });
    await f.salir(ideas);
    expect(await canal(f, "ideas")).toBeUndefined();
  });
});

describe("escribir", () => {
  it("el mismo id no duplica, el texto se recorta y las menciones son solo de miembros y sin mí", async () => {
    const f = nueva();
    const g = await canal(f, "gerencia");
    const yo = (await f.acceso()).yo!;
    const e = { conversacion_id: g.conversacion_id, cuerpo: "  hola\r\n@todos  ", id: id(1), menciones: [yo, await por(f, "Carla Muestra"), await por(f, "Hugo Simulado")] };
    const uno = await f.enviar(e);
    expect(await f.enviar(e)).toEqual(uno);
    const m = (await f.mensaje(id(1)))!;
    expect(m.cuerpo).toBe("hola\n@todos");
    expect(m.menciones).toEqual([await por(f, "Carla Muestra")]);
    expect((await f.mensajes(g.conversacion_id)).filter((x) => x.id === id(1))).toHaveLength(1);
  });
  it("vacío, demasiado largo, anuncios y con quien ya no está: no", async () => {
    const f = nueva({ como: "ventas" });
    const g = (await canal(f, "general")).conversacion_id;
    await dice(f.enviar({ conversacion_id: g, cuerpo: "  \n ", id: id(1) }), "no-valido");
    await dice(f.enviar({ conversacion_id: g, cuerpo: "x".repeat(10001), id: id(1) }), "no-valido");
    await f.enviar({ conversacion_id: g, cuerpo: "x".repeat(10000), id: id(1) });
    await dice(f.enviar({ conversacion_id: (await canal(f, "anuncios")).conversacion_id, cuerpo: "x", id: id(2) }), "sin-permiso");
    const activos = new Set((await f.personas()).map((p) => p.id));
    const solo = (await f.resumen()).find((x) => x.tipo === "directo" && x.miembros!.some((m) => !activos.has(m)))!;
    await dice(f.enviar({ conversacion_id: solo.conversacion_id, cuerpo: "x", id: id(2) }), "no-valido");
    const admin = nueva();
    await admin.enviar({ conversacion_id: (await canal(admin, "anuncios")).conversacion_id, cuerpo: "x", id: id(2) });
  });
  it("archivada: ni enviar, ni editar, ni borrar (tampoco lo propio ni el admin); marcar leído sí", async () => {
    const f = nueva();
    const c = (await canal(f, "feria-del-verano")).conversacion_id;
    const mio = (await f.mensajes(c))[0];
    await dice(f.enviar({ conversacion_id: c, cuerpo: "x", id: id(1) }), "no-valido");
    await dice(f.editar(mio.id, "otro"), "no-valido");
    await dice(f.borrar(mio.id), "no-valido");
    await f.marcarNoLeido(c, mio.seq);
    expect((await canal(f, "feria-del-verano")).leido_hasta).toBe(mio.seq - 1);
    await f.marcarLeido(c, mio.seq);
    expect((await canal(f, "feria-del-verano")).leido_hasta).toBe(mio.seq);
  });
  it("anuncios: quien ya no puede publicar no edita lo que publicó cuando era abierto, pero sí lo borra", async () => {
    const f = nueva({ como: "ventas" });
    const yo = (await f.acceso()).yo;
    const mio = (await f.mensajes((await canal(f, "anuncios")).conversacion_id)).find((m) => m.autor_id === yo)!;
    await dice(f.editar(mio.id, "otro"), "sin-permiso");
    await f.borrar(mio.id);
    expect(await f.mensaje(mio.id)).toBeNull();
  });
  it("60 por minuto y el siguiente espera", async () => {
    const f = nueva();
    const g = (await canal(f, "general")).conversacion_id;
    for (let i = 0; i < 60; i++) await f.enviar({ conversacion_id: g, cuerpo: "x", id: id(i) });
    await dice(f.enviar({ conversacion_id: g, cuerpo: "x", id: id(60) }), "muy-seguido");
    reloj += 61000;
    await f.enviar({ conversacion_id: g, cuerpo: "x", id: id(60) });
  });
  it("editar es solo del autor, el mismo texto no marca nada, y lo borrado desaparece", async () => {
    const f = nueva({ como: "ventas" });
    const v = (await canal(f, "ventas")).conversacion_id;
    const ajeno = (await f.mensajes(v)).at(-1)!;
    await dice(f.editar(ajeno.id, "otro"), "sin-permiso");
    await dice(f.borrar(ajeno.id), "sin-permiso");
    await f.enviar({ conversacion_id: v, cuerpo: "mío", id: id(1) });
    await f.editar(id(1), " mío ");
    expect((await f.mensaje(id(1)))!.editado_en).toBeNull();
    await f.editar(id(1), "mío, corregido");
    expect(await f.mensaje(id(1))).toMatchObject({ cuerpo: "mío, corregido", editado_en: new Date(reloj).toISOString() });
    await f.borrar(id(1));
    expect(await f.mensaje(id(1))).toBeNull();
    expect((await f.mensajes(v)).some((m) => m.id === id(1))).toBe(false);
    await f.borrar(id(1));   // otra vez: no pasa nada
    await dice(f.editar(id(1), "x"), "sin-permiso");
  });
  it("el admin borra lo de otro donde es miembro; el texto solo queda en la vista de administrador", async () => {
    const f = nueva();
    const v = (await canal(f, "ventas")).conversacion_id;
    const ajeno = (await f.mensajes(v)).at(-1)!;
    await f.borrar(ajeno.id);
    expect(await f.mensaje(ajeno.id)).toBeNull();
    expect((await f.admin.mensajes(v)).find((m) => m.id === ajeno.id)).toMatchObject({ cuerpo: ajeno.cuerpo, borrado_en: expect.any(String) });
  });
});

describe("leído hasta", () => {
  it("solo avanza, con tope en el último de la conversación, y «no leído desde aquí» retrocede", async () => {
    const f = nueva();
    const v = await canal(f, "ventas");
    await f.marcarLeido(v.conversacion_id, 999999);
    expect(await canal(f, "ventas")).toMatchObject({ sin_leer: 0, menciones: 0, leido_hasta: v.ultimo_seq });
    await f.marcarLeido(v.conversacion_id, 1);
    expect((await canal(f, "ventas")).leido_hasta).toBe(v.ultimo_seq);
    await f.marcarNoLeido(v.conversacion_id, v.ultimo_seq!);
    expect(await canal(f, "ventas")).toMatchObject({ sin_leer: 1, menciones: 1 });
  });
});

describe("directos y canales", () => {
  it("un directo no se duplica, sea cual sea el orden; de 2 a 9 personas, todas activas", async () => {
    const f = nueva();
    const a = await por(f, "Hugo Simulado");
    const b = await por(f, "Gema Supuesta");
    const c = await f.abrirDirecto([a, b]);
    expect(await f.abrirDirecto([b, a, b])).toBe(c);
    await f.preferencias(c, { oculto: true });
    await f.abrirDirecto([a, b]);
    expect((await f.resumen()).find((x) => x.conversacion_id === c)).toMatchObject({ tipo: "grupo", oculto: false });
    const todos = (await f.personas()).map((p) => p.id);
    await dice(f.abrirDirecto([]), "no-valido");
    await dice(f.abrirDirecto(todos.slice(0, 10)), "no-valido");
    await dice(f.abrirDirecto(["no-existe"]), "no-valido");
  });
  it("solo el admin crea, cambia y archiva canales; nombre con reglas y sin repetir", async () => {
    const v = nueva({ como: "ventas" });
    const suyo = (await canal(v, "ventas")).conversacion_id;
    await dice(v.crearCanal({ nombre: "nuevo", privado: false }), "sin-permiso");
    await dice(v.editarCanal(suyo, { tema: "x" }), "sin-permiso");
    await dice(v.cambiarMiembros(suyo, [], []), "sin-permiso");
    const f = nueva();
    await dice(f.crearCanal({ nombre: "con espacios", privado: false }), "no-valido");
    await dice(f.crearCanal({ nombre: "ventas", privado: false }), "ya-existe");
    const hugo = await por(f, "Hugo Simulado");
    const c = await f.crearCanal({ nombre: "Nuevo", privado: true, descripcion: " d ", miembros: [hugo] });
    expect(await f.conversacion(c)).toMatchObject({ nombre: "nuevo", privado: true, descripcion: "d" });
    expect(await f.miembros(c)).toHaveLength(2);
    await f.cambiarMiembros(c, [], [hugo]);
    expect(await f.miembros(c)).toHaveLength(1);
    await f.editarCanal(c, { archivado: true });
    expect((await canal(f, "nuevo")).archivado).toBe(true);
  });
  it("del general no se sale, no se echa a nadie, no se archiva ni se hace privado", async () => {
    const f = nueva();
    const g = (await canal(f, "general")).conversacion_id;
    const antes = (await f.miembros(g)).length;
    await f.cambiarMiembros(g, [], [await por(f, "Hugo Simulado")]);
    expect(await f.miembros(g)).toHaveLength(antes);
    await dice(f.salir(g), "no-valido");
    await dice(f.editarCanal(g, { archivado: true }), "no-valido");
    await dice(f.editarCanal(g, { privado: true }), "no-valido");
  });
  it("un privado ajeno no lo cambia un admin que no está dentro, salvo con la vista de administrador encendida", async () => {
    const f = nueva();
    const yo = (await f.acceso()).yo!;
    const c = await f.crearCanal({ nombre: "reservado", privado: true });
    await f.salir(c);
    await f.admin.cambiarAjustes({ vista_admin: false });
    await dice(f.cambiarMiembros(c, [yo], []), "sin-permiso");
    await dice(f.editarCanal(c, { privado: false }), "sin-permiso");
    await f.admin.cambiarAjustes({ vista_admin: true });
    await f.cambiarMiembros(c, [yo], []);
    expect(await canal(f, "reservado")).toBeDefined();
  });
});

describe("en vivo y sin red", () => {
  it("la señal lleva ids, nunca texto; llega cuando otra persona escribe y deja de llegar al soltar", async () => {
    const f = nueva();
    const oidas: Senal[] = [];
    const estados: string[] = [];
    const deja = f.escuchar((s) => oidas.push(s), (e) => estados.push(e));
    await luego();
    expect(estados).toEqual(["conectado"]);
    expect(escribeOtraPersona(f)).toBe(true);
    await luego();
    expect(oidas).toHaveLength(1);
    expect(oidas[0]).toMatchObject({ t: "mensaje", x: 1 });
    expect(Object.keys(oidas[0]).sort()).toEqual(["a", "c", "m", "s", "t", "x"]);
    expect((await canal(f, "ventas")).menciones).toBe(2);
    deja();
    escribeOtraPersona(f);
    await luego();
    expect(oidas).toHaveLength(1);
  });
  it("sin red todo falla con «sin-conexion», menos acceso()", async () => {
    const f = nueva();
    vi.stubGlobal("navigator", { onLine: false });
    await dice(f.resumen(), "sin-conexion");
    await dice(f.enviar({ conversacion_id: "x", cuerpo: "x", id: id(1) }), "sin-conexion");
    expect(await f.acceso()).toMatchObject({ puedo: true });
  });
});
