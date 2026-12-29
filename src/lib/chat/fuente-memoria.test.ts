import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ARCHIVOS_POR_MENSAJE, FIJADOS_POR_CONVERSACION, GUARDADOS_POR_PERSONA, SIN_PARTE_2, TAMANO_MAXIMO_DE_ARCHIVO, type CodigoDeError, type FuenteDelChat, type Senal } from "./contrato";
import { GRUPOS_DE_EMOJI } from "./reacciones";
import { escribeOtraPersona, fuenteDeMemoria, provocaEnLaParte2, rastroDeArchivos } from "./fuente-memoria";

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
    await dice(f.admin.conversaciones(), "sin-permiso");
    await f.admin.cambiarAjustes({ piloto: [a.yo!] });
    expect(await f.acceso()).toMatchObject({ puedo: true, para_todos: false });
  });
  it("sin aceptar nada se escribe, se abre un directo, y se crea, cambia o une a un canal", async () => {
    const f = nueva();
    const g = (await canal(f, "general")).conversacion_id;
    const ideas = (await f.canalesPublicos()).find((x) => x.nombre === "ideas")!.id;
    const hugo = await por(f, "Hugo Simulado");
    const intentos = [
      () => f.enviar({ conversacion_id: g, cuerpo: "hola", id: id(1) }), () => f.abrirDirecto([hugo]), () => f.crearCanal({ nombre: "nuevo", privado: false }),
      () => f.editarCanal(g, { tema: "x" }), () => f.cambiarMiembros(ideas, [hugo], []), () => f.unirse(ideas),
    ];
    for (const x of intentos) await x();
  });
  it("los parámetros del demo se leen de la dirección, y un valor raro no abre nada nuevo", async () => {
    vi.stubGlobal("window", { location: { search: "?como=chofer&acceso=cerrado" } });
    expect(await fuenteDeMemoria().acceso()).toMatchObject({ puedo: false, soy_admin: false });
    for (const [como, nombre] of [["almacen", "Fabián Modelo"], ["contabilidad", "Elena Inventada"], ["toString", "Alma Demo"]]) {
      vi.stubGlobal("window", { location: { search: "?como=" + como } });
      const f = fuenteDeMemoria();
      expect((await f.acceso()).yo).toBe(await por(f, nombre));
    }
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
    for (const como of ["admin", "ventas", "chofer", "almacen", "contabilidad"] as const) {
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

describe("órdenes y rutas compartidas", () => {
  const registros = [{ t: "orden" as const, id: id(50) }, { t: "ruta" as const, chofer: id(51), dia: "2026-12-26" }];
  it("se guardan y vuelven con el mensaje; editar el texto no las toca, y quien lee no las puede cambiar", async () => {
    const f = nueva();
    const c = (await canal(f, "general")).conversacion_id;
    await f.enviar({ conversacion_id: c, cuerpo: "Miren", id: id(1), registros });
    await f.editar(id(1), "Miren esto");
    const m = (await f.mensaje(id(1)))!;
    expect(m).toMatchObject({ cuerpo: "Miren esto", meta: { registros } });
    (m.meta.registros as unknown[]).length = 0;
    expect((await f.mensaje(id(1)))!.meta).toEqual({ registros });
    await f.enviar({ conversacion_id: c, cuerpo: "Sin nada", id: id(2) });
    expect((await f.mensaje(id(2)))!.meta).toEqual({});
  });
  it("sin texto no, aunque lleve una; y mal formadas tampoco", async () => {
    const f = nueva();
    const c = (await canal(f, "general")).conversacion_id;
    await dice(f.enviar({ conversacion_id: c, cuerpo: " ", id: id(1), registros }), "no-valido");
    await dice(f.enviar({ conversacion_id: c, cuerpo: "x", id: id(1), registros: [{ t: "orden", id: "falso" }] }), "no-valido");
    expect(await f.mensaje(id(1))).toBeNull();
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
    expect(await canal(f, "ventas")).toMatchObject({ sin_leer: 0, menciones: 0 });
    // El tope es el último mensaje de la conversación, contando las respuestas de hilo (chat_marcar_leido hace lo mismo).
    const tope = (await canal(f, "ventas")).leido_hasta;
    expect(tope).toBe(Math.max(...(await f.admin.mensajes(v.conversacion_id, { limite: 200 })).map((m) => m.seq)));
    await f.marcarLeido(v.conversacion_id, 1);
    expect((await canal(f, "ventas")).leido_hasta).toBe(tope);
    await f.marcarNoLeido(v.conversacion_id, v.ultimo_seq!);
    expect(await canal(f, "ventas")).toMatchObject({ sin_leer: 1, menciones: 1 });
  });
});

describe("mis avisos (450)", () => {
  it("el valor general, y los hilos de una conversación hasta que vuelven al general", async () => {
    const f = nueva();
    const v = await canal(f, "ventas");
    expect(await f.misAvisos()).toEqual({ canales: "menciones", hilos: true, hilos_en: {} });
    await f.cambiarMisAvisos({ canales: "nada" });
    await f.preferencias(v.conversacion_id, { avisos: "todo", avisos_hilos: false });
    expect(await f.misAvisos()).toEqual({ canales: "nada", hilos: true, hilos_en: { [v.conversacion_id]: false } });
    expect((await canal(f, "ventas")).avisos).toBe("todo");
    await f.preferencias(v.conversacion_id, { avisos_hilos: null });
    expect((await f.misAvisos())!.hilos_en).toEqual({});
  });
  it("sin la 450: null, y el nivel de cada canal se sigue guardando", async () => {
    const f = nueva({ avisos: "falta" });
    const v = await canal(f, "ventas");
    expect(await f.misAvisos()).toBeNull();
    await dice(f.cambiarMisAvisos({ hilos: false }), "no-disponible");
    await f.preferencias(v.conversacion_id, { avisos: "nada" });
    expect((await canal(f, "ventas")).avisos).toBe("nada");
  });
  it("favorita y sección: la sección se guarda como en la base (sin espacios en los bordes, 60 letras, vacía es ninguna)", async () => {
    const f = nueva();
    const { conversacion_id: c } = await canal(f, "ventas");
    const queda = async (x: Parameters<FuenteDelChat["preferencias"]>[1]) => { await f.preferencias(c, x); const { destacado, seccion } = await canal(f, "ventas"); return { destacado, seccion }; };
    expect(await queda({ seccion: "  Obras  " })).toEqual({ destacado: false, seccion: "Obras" });
    expect(await queda({ destacado: true })).toEqual({ destacado: true, seccion: "Obras" });
    expect((await queda({ seccion: "x".repeat(80) })).seccion).toHaveLength(60);
    expect((await queda({ seccion: "   " })).seccion).toBeNull();
    await queda({ seccion: "Obras" });
    expect(await queda({ seccion: null, destacado: false })).toEqual({ destacado: false, seccion: null });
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

// ---- Parte 2 --------------------------------------------------------------------------------------------------------
const ventasDe = async (f: FuenteDelChat) => (await canal(f, "ventas")).conversacion_id;
const manda = (f: FuenteDelChat, c: string, n: number, mas: object = {}) => f.enviar({ conversacion_id: c, cuerpo: "texto " + n, id: id(n), ...mas });
const TODO = Number.MAX_SAFE_INTEGER;

describe("parte 2: qué hay", () => {
  it("todo, salvo con ?parte2=falta o sin red; nunca lanza", async () => {
    expect(await nueva().capacidades()).toEqual({ hilos: true, reacciones: true, archivos: true, buscar: true, fijar: true, guardar: true, filtros: true, actividad: true, archivosDeConversacion: true });
    vi.stubGlobal("window", { location: { search: "?parte2=falta" } });
    expect(await fuenteDeMemoria().capacidades()).toEqual(SIN_PARTE_2);
    vi.stubGlobal("navigator", { onLine: false });
    expect(await nueva().capacidades()).toEqual(SIN_PARTE_2);
  });
  it("si falta, sus funciones no existen y la siembra es la de la parte 1; enviar un mensaje normal sigue igual", async () => {
    const f = nueva({ parte2: "falta" });
    const v = await ventasDe(f);
    for (const p of [f.misHilos(), f.hilosDe(v, 0, TODO), f.reacciones([]), f.adjuntos([]), f.buscar("piso"), f.reaccionar("x", "👍"), f.admin.adjuntos(v)]) await dice(p, "no-disponible");
    expect((await f.mensajes(v, { limite: 500 })).every((m) => !m.hilo_de)).toBe(true);
    await manda(f, v, 1);
    await dice(manda(f, v, 2, { adjuntos: [{ ruta: "x", nombre: "x", tipo: "image/png", tamano: 1 }] }), "no-valido");
  });
});

describe("parte 2: hilos", () => {
  it("la siembra: uno con respuestas y una nueva, otro con el primer mensaje borrado, para los tres papeles", async () => {
    for (const como of ["admin", "ventas", "chofer"] as const) {
      const f = nueva({ como });
      const hs = await f.misHilos();
      expect(hs.map((h) => [h.nuevas, h.raiz_borrada, h.respuestas])).toEqual([[1, false, 5], [0, true, 3]]);
      const roto = await f.hilo(hs[1].raiz_id);
      expect(roto.raiz).toBeNull();
      expect(roto.respuestas).toHaveLength(3);
      const enLinea = (await f.mensajes(await ventasDe(f))).filter((m) => m.hilo_de);
      expect(enLinea.map((m) => m.tambien_al_canal)).toEqual([true]);
      expect((await canal(f, "entregas-hoy"))).toMatchObject({ silenciado: true, sin_leer: 2 });
    }
  });
  it("una respuesta no sale en la línea principal ni cuenta como no leída, salvo «también al canal»", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    const antes = await canal(f, "ventas");
    await manda(f, v, 2, { hilo_de: id(1) });
    expect((await f.mensajes(v)).at(-1)!.id).toBe(id(1));
    expect((await f.mensajesDesde(v, antes.ultimo_seq!))).toEqual([]);
    expect(await canal(f, "ventas")).toMatchObject({ ultimo_seq: antes.ultimo_seq, sin_leer: antes.sin_leer });
    await manda(f, v, 3, { hilo_de: id(1), tambien_al_canal: true });
    expect((await f.mensajes(v)).at(-1)!.id).toBe(id(3));
    expect(await f.hilosDe(v, 0, TODO)).toContainEqual(expect.objectContaining({ raiz_id: id(1), respuestas: 2, raiz_borrada: false }));
  });
  it("un solo nivel, y de la misma conversación; bajo uno borrado se puede seguir respondiendo", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    await manda(f, v, 2, { hilo_de: id(1) });
    await dice(manda(f, v, 3, { hilo_de: id(2) }), "no-valido");
    await dice(manda(f, (await canal(f, "general")).conversacion_id, 3, { hilo_de: id(1) }), "no-valido");
    await dice(manda(f, v, 3, { hilo_de: "no-existe" }), "no-valido");
    await f.borrar(id(1));
    await manda(f, v, 3, { hilo_de: id(1) });
    expect((await f.hilosDe(v, 0, TODO)).find((h) => h.raiz_id === id(1))).toMatchObject({ raiz_borrada: true, respuestas: 2 });
  });
  it("lo borrado no cuenta, y un hilo sin respuestas deja de ser un hilo", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    await manda(f, v, 2, { hilo_de: id(1) });
    await manda(f, v, 3, { hilo_de: id(1) });
    await f.borrar(id(3));
    const suyo = async () => (await f.hilosDe(v, 0, TODO)).find((h) => h.raiz_id === id(1));
    expect(await suyo()).toMatchObject({ respuestas: 1, ultimo_seq: (await f.mensaje(id(2)))!.seq });
    await f.borrar(id(2));
    expect(await suyo()).toBeUndefined();
    expect((await f.misHilos()).some((h) => h.raiz_id === id(1))).toBe(false);
  });
  it("hilosDe mira solo el tramo pedido", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const [h] = await f.hilosDe(v, 0, TODO);
    expect(await f.hilosDe(v, h.raiz_seq, h.raiz_seq)).toHaveLength(1);
    expect(await f.hilosDe(v, h.raiz_seq + 1, TODO)).toEqual([]);
  });
  it("sigo el que respondo; dejar de seguir lo quita y volver a responder lo trae; leer solo avanza", async () => {
    const f = nueva();
    const [h] = await f.misHilos();
    await f.marcarHiloLeido(h.raiz_id, h.leido_hasta - 1);
    expect((await f.misHilos())[0]).toMatchObject({ nuevas: 1, leido_hasta: h.leido_hasta });
    await f.marcarHiloLeido(h.raiz_id, TODO);
    expect((await f.misHilos()).find((x) => x.raiz_id === h.raiz_id)).toMatchObject({ nuevas: 0, leido_hasta: h.ultimo_seq });
    await f.seguirHilo(h.raiz_id, false);
    expect((await f.misHilos()).some((x) => x.raiz_id === h.raiz_id)).toBe(false);
    provocaEnLaParte2(f, "hilo");   // otra persona responde sin mencionarme: sigo sin seguirlo
    expect((await f.misHilos()).some((x) => x.raiz_id === h.raiz_id)).toBe(false);
    provocaEnLaParte2(f, "mencion");   // ni aunque me mencione
    expect((await f.misHilos()).some((x) => x.raiz_id === h.raiz_id)).toBe(false);
    await manda(f, h.conversacion_id, 1, { hilo_de: h.raiz_id });
    expect((await f.misHilos()).find((x) => x.raiz_id === h.raiz_id)).toMatchObject({ sigo: true, nuevas: 0 });
  });
  it("empezar a seguir uno a mano no trae lo viejo como nuevo", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const ajeno = (await f.mensajes(v)).find((m) => m.autor_id !== null && !m.hilo_de)!;
    await f.seguirHilo(ajeno.id, true);
    expect((await f.misHilos()).some((h) => h.raiz_id === ajeno.id)).toBe(false);   // sin respuestas todavía
    await manda(f, v, 1, { hilo_de: ajeno.id });
    expect((await f.misHilos()).find((h) => h.raiz_id === ajeno.id)).toMatchObject({ nuevas: 0, respuestas: 1 });
  });
  it("para seguir un hilo basta con poder leerlo: también en un canal público en el que no estoy", async () => {
    const f = nueva({ como: "ventas" });
    const c = (await f.canalesPublicos()).find((x) => x.nombre === "entregas-hoy")!;
    await f.salir(c.id);
    expect((await f.resumen()).some((x) => x.conversacion_id === c.id)).toBe(false);
    await expect(f.seguirHilo((await f.mensajes(c.id))[0].id, true)).resolves.toBeUndefined();
  });
  it("en anuncios, quien no es admin responde en hilo, pero no también al canal", async () => {
    const f = nueva({ como: "ventas" });
    const a = (await canal(f, "anuncios")).conversacion_id;
    const raiz = (await f.mensajes(a)).at(-1)!;
    await dice(manda(f, a, 1, { hilo_de: raiz.id, tambien_al_canal: true }), "sin-permiso");
    await manda(f, a, 1, { hilo_de: raiz.id });
    await f.editar(id(1), "corregida");
    expect((await f.hilo(raiz.id)).respuestas.map((m) => m.cuerpo)).toEqual(["corregida"]);
  });
  it("de un privado ajeno no se ve ningún hilo", async () => {
    const f = nueva();
    const g = (await canal(f, "gerencia")).conversacion_id;
    const raiz = (await f.mensajes(g))[0];
    const chofer = nueva({ como: "chofer" });   // la misma siembra: los mismos ids
    expect(await chofer.hilo(raiz.id)).toEqual({ raiz: null, respuestas: [] });
    expect(await chofer.hilosDe(g, 0, TODO)).toEqual([]);
    await dice(chofer.seguirHilo(raiz.id, true), "sin-permiso");
  });
  it("la señal de una respuesta lleva su hilo, y k si va también al canal", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const oidas: Senal[] = [];
    f.escuchar((s) => oidas.push(s));
    await manda(f, v, 1); await manda(f, v, 2, { hilo_de: id(1) }); await manda(f, v, 3, { hilo_de: id(1), tambien_al_canal: true });
    await f.reaccionar(id(1), "👍");
    await luego();
    expect(oidas.map((s) => (s.t === "mensaje" ? [s.h, s.k] : s.t === "cambio" ? s.r : null))).toEqual([[undefined, undefined], [id(1), undefined], [id(1), 1], 1]);
    expect("h" in oidas[0]).toBe(false);
  });
});

describe("parte 2: reacciones", () => {
  it("un toque pone, otro quita; lo que no es emoji, no", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    await f.reaccionar(id(1), "👍");
    expect(await f.reacciones([id(1)])).toMatchObject([{ emoji: "👍", mensaje_id: id(1), conversacion_id: v }]);
    await f.reaccionar(id(1), "👍");
    expect(await f.reacciones([id(1)])).toEqual([]);
    for (const malo of ["", "hola", "a👍", "👍 👍", "👍".repeat(33)]) await dice(f.reaccionar(id(1), malo), "no-valido");
  });
  it("veinte emoji distintos y ni uno más; sumarse o quitar sí se puede", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    const muchos = GRUPOS_DE_EMOJI.flatMap((g) => g.emoji.map((e) => e[0]));
    for (const e of muchos.slice(0, 20)) await f.reaccionar(id(1), e);
    await dice(f.reaccionar(id(1), muchos[20]), "no-valido");
    await f.reaccionar(id(1), muchos[0]);
    await f.reaccionar(id(1), muchos[20]);
    expect(await f.reacciones([id(1)])).toHaveLength(20);
  });
  it("no en lo borrado, ni en una archivada, ni sin ser miembro", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    await manda(f, v, 1);
    await f.reaccionar(id(1), "👍");
    await f.borrar(id(1));
    expect(await f.reacciones([id(1)])).toEqual([]);
    await dice(f.reaccionar(id(1), "👍"), "sin-permiso");
    await dice(f.reaccionar((await f.mensajes((await canal(f, "feria-del-verano")).conversacion_id))[0].id, "👍"), "no-valido");
  });
});

describe("parte 2: archivos", () => {
  const png = (n = 10) => new Blob([new Uint8Array(n)], { type: "image/png" });
  const sube = (f: FuenteDelChat, c: string, b = png(), tipo = "image/png") => f.subirArchivo(c, b, { nombre: "../una foto.png", tipo, ancho: 4, alto: 3 });
  it("la siembra trae una foto PNG de verdad y un PDF", async () => {
    const f = nueva();
    const as = await f.adjuntos((await f.mensajes(await ventasDe(f))).map((m) => m.id));
    expect(as.map((a) => a.tipo).sort()).toEqual(["application/pdf", "image/png"]);
    const bytes = async (tipo: string) => new Uint8Array(await (await f.descargarArchivo(as.find((a) => a.tipo === tipo)!.ruta)).arrayBuffer());
    const b = await bytes("image/png");
    expect([...b.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    // Los datos se descomprimen y miden lo que dice la cabecera: 240 de ancho más el byte de cada renglón, por 160.
    const { inflateSync } = await import("node:zlib");
    const i = Buffer.from(b).indexOf("IDAT");
    expect(inflateSync(b.slice(i + 4, i + 4 + Buffer.from(b).readUInt32BE(i - 4)))).toHaveLength(241 * 160);
    expect(new TextDecoder().decode(await bytes("application/pdf"))).toMatch(/^%PDF-/);
  });
  it("con archivos el texto puede ir vacío; se lee mientras el mensaje se lea, y al borrarlo deja de leerse", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const a = await sube(f, v);
    expect(a).toMatchObject({ nombre: "una foto.png", tipo: "image/png", tamano: 10 });
    expect(a.ruta).toMatch(new RegExp("^" + v + "/[0-9a-f-]{36}\\.png$"));
    expect((await f.descargarArchivo(a.ruta)).size).toBe(10);   // subido y sin enviar: quien lo subió sí lo ve
    await dice(f.descargarArchivo(v + "/no-existe.png"), "sin-permiso");
    await f.enviar({ conversacion_id: v, cuerpo: "", id: id(1), adjuntos: [a] });
    expect(await f.adjuntos([id(1)])).toMatchObject([{ mensaje_id: id(1), ruta: a.ruta, ancho: 4, alto: 3 }]);
    expect((await f.descargarArchivo(a.ruta)).size).toBe(10);
    await dice(f.enviar({ conversacion_id: v, cuerpo: "", id: id(2), adjuntos: [a] }), "no-valido");   // ya cuelga de otro
    await f.borrar(id(1));
    await dice(f.descargarArchivo(a.ruta), "sin-permiso");
    expect(await f.adjuntos([id(1)])).toEqual([]);
  });
  it("los topes: tipo, tamaño, diez por mensaje, y solo a la conversación donde se subió", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    for (const tipo of ["text/html", "image/svg+xml", "application/zip"]) await dice(sube(f, v, png(), tipo), "no-valido");
    await dice(sube(f, v, new Blob([])), "no-valido");
    await dice(sube(f, v, { size: TAMANO_MAXIMO_DE_ARCHIVO + 1 } as Blob), "no-valido");
    const once = await Promise.all(Array.from({ length: ARCHIVOS_POR_MENSAJE + 1 }, () => sube(f, v)));
    await dice(f.enviar({ conversacion_id: v, cuerpo: "x", id: id(1), adjuntos: once }), "no-valido");
    await dice(f.enviar({ conversacion_id: (await canal(f, "general")).conversacion_id, cuerpo: "x", id: id(1), adjuntos: once.slice(0, 1) }), "no-valido");
    expect(await f.mensaje(id(1))).toBeNull();
    await f.enviar({ conversacion_id: v, cuerpo: "x", id: id(1), adjuntos: once.slice(0, 10) });
  });
  it("la vista de administrador ve también los de mensajes borrados, y cada archivo que abre deja rastro", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const a = await sube(f, v);
    await f.enviar({ conversacion_id: v, cuerpo: "", id: id(1), adjuntos: [a] });
    await f.borrar(id(1));
    const suyo = (await f.admin.adjuntos(v)).find((x) => x.ruta === a.ruta)!;
    expect(suyo.borrado_en).toEqual(expect.any(String));
    expect(rastroDeArchivos(f)).toEqual([]);
    expect((await f.admin.descargarArchivo(suyo.id)).size).toBe(10);
    expect(rastroDeArchivos(f)).toMatchObject([{ adjunto_id: suyo.id, admin_id: (await f.acceso()).yo }]);
    await f.admin.cambiarAjustes({ vista_admin: false });
    await dice(f.admin.descargarArchivo(suyo.id), "sin-permiso");
    expect(rastroDeArchivos(f)).toHaveLength(1);
    await dice(nueva({ como: "ventas" }).admin.adjuntos(v), "sin-permiso");
  });
});

describe("parte 2: buscar", () => {
  it("sin acentos ni mayúsculas, por principio de palabra, de lo más nuevo a lo más viejo, y se pagina", async () => {
    const f = nueva();
    const r = await f.buscar("COTIZACION mande");
    expect(r.length).toBeGreaterThan(1);
    expect(r.every((x) => /mandé la cotización/.test(x.cuerpo))).toBe(true);
    expect(r.map((x) => x.seq)).toEqual([...r.map((x) => x.seq)].sort((a, b) => b - a));
    expect(await f.buscar("otizacion")).toEqual([]);
    expect(await f.buscar("  ¡! ")).toEqual([]);
    const uno = await f.buscar("piso", { limite: 2 });
    const dos = await f.buscar("piso", { limite: 2, antes: uno[1].seq });
    expect(new Set([...uno, ...dos].map((x) => x.mensaje_id)).size).toBe(4);
  });
  it("hace falta una palabra de dos letras o más", async () => {
    const f = nueva();
    expect(await f.buscar("a")).toEqual([]);
    expect(await f.buscar(" . ")).toEqual([]);
    expect((await f.buscar("l")).length).toBe(0);
  });
  it("solo lo legible: nada de privados ajenos ni de lo borrado; las respuestas de hilo dicen su hilo", async () => {
    const f = nueva();
    expect(await f.buscar("revisar el mes")).toHaveLength(1);
    expect(await nueva({ como: "chofer" }).buscar("revisar el mes")).toEqual([]);
    expect(await f.buscar("cerramos cinco")).toEqual([]);   // el mensaje borrado de la siembra
    expect((await f.buscar("zoclo también"))[0].hilo_de).toEqual(expect.any(String));
    const g = (await canal(f, "gerencia")).conversacion_id;
    expect((await f.buscar("a", { conversacion_id: g })).every((x) => x.conversacion_id === g)).toBe(true);
  });
  it("mensajesAlrededor: ese mensaje con los de antes y después, solo de la línea principal", async () => {
    const f = nueva();
    const v = await ventasDe(f);
    const todos = await f.mensajes(v, { limite: 500 });
    const medio = todos[100];
    expect((await f.mensajesAlrededor(v, medio.seq, 3)).map((m) => m.id)).toEqual(todos.slice(97, 104).map((m) => m.id));
  });
});

// ---- Fase 3 · 1B ----------------------------------------------------------------------------------------------------
describe("1B: qué hay", () => {
  it("con ?parte3=falta, o sin la parte 2, sus funciones no existen; lo demás sigue", async () => {
    vi.stubGlobal("window", { location: { search: "?parte3=falta" } });
    const f = fuenteDeMemoria();
    vi.unstubAllGlobals();
    expect(await f.capacidades()).toEqual({ ...SIN_PARTE_2, hilos: true, reacciones: true, archivos: true, buscar: true });
    for (const x of [f, nueva({ parte2: "falta" })]) {
      const v = await ventasDe(x);
      await manda(x, v, 1);
      for (const p of [x.fijados(v), x.fijar(id(1), true), x.guardados(), x.guardar(id(1), true), x.guardadoHecho(id(1), true), x.buscarConFiltros({ texto: "piso" }), x.actividad(), x.archivosDe(v)]) await dice(p, "no-disponible");
      await x.borrar(id(1));
    }
  });
});

describe("1B: fijar", () => {
  it("la siembra trae dos; fijar y soltar señala una vez, y repetir no falla ni señala", async () => {
    const f = nueva(), v = await ventasDe(f), oidas: Senal[] = [];
    expect((await f.fijados(v)).map((x) => !!x.mensaje)).toEqual([true, true]);
    await manda(f, v, 1); await luego();
    f.escuchar((s) => oidas.push(s));
    await f.fijar(id(1), true); await f.fijar(id(1), true);
    expect((await f.fijados(v))[0]).toMatchObject({ mensaje_id: id(1), conversacion_id: v, fijado_por: (await f.acceso()).yo, mensaje: { cuerpo: "texto 1" } });
    await f.fijar(id(1), false); await f.fijar(id(1), false); await luego();
    expect(oidas).toEqual(Array(2).fill({ t: "fijados", c: v }));
    expect(await f.fijados(v)).toHaveLength(2);
  });
  it("en anuncios solo el admin; ni sin ser miembro, ni en una archivada, ni lo que no existe", async () => {
    const f = nueva({ como: "ventas" }), a = (await canal(f, "anuncios")).conversacion_id, m = (await f.mensajes(a))[0];
    await dice(f.fijar(m.id, true), "sin-permiso");
    await nueva().fijar(m.id, true);   // la misma siembra: los mismos ids
    await dice(f.fijar((await f.mensajes((await canal(f, "feria-del-verano")).conversacion_id))[0].id, true), "no-valido");
    await dice(f.fijar("no-existe", true), "sin-permiso");
    const e = (await canal(f, "entregas-hoy")).conversacion_id;
    await f.salir(e);
    await dice(f.fijar((await f.mensajes(e))[0].id, true), "sin-permiso");
    expect(await f.fijados(e)).toEqual([]);
  });
  it("cincuenta y ni uno más; al borrar uno deja de estar fijado y cabe otro", async () => {
    const f = nueva(), g = (await canal(f, "general")).conversacion_id;
    for (let n = 1; n <= FIJADOS_POR_CONVERSACION + 1; n++) { reloj += 2000; await manda(f, g, n); }
    for (let n = 1; n <= FIJADOS_POR_CONVERSACION; n++) await f.fijar(id(n), true);
    await dice(f.fijar(id(51), true), "no-valido");
    await f.fijar(id(1), true);
    await f.borrar(id(1));
    await f.fijar(id(51), true);
    const ids = (await f.fijados(g)).map((x) => x.mensaje_id);
    expect([ids.length, ids.includes(id(1)), ids.includes(id(51))]).toEqual([50, false, true]);
    await dice(f.fijar(id(1), true), "sin-permiso");
  });
});

describe("1B: guardar", () => {
  it("por hacer y hecho, por páginas, y repetir «hecho» conserva la fecha", async () => {
    const f = nueva(), v = await ventasDe(f);
    expect((await f.guardados()).map((x) => !!x.hecho_en)).toEqual([false, true]);
    await manda(f, v, 1); await f.guardar(id(1), true); await f.guardar(id(1), true);
    const [uno] = await f.guardados({ limite: 1 });
    expect(uno).toMatchObject({ mensaje_id: id(1), hecho_en: null, mensaje: { cuerpo: "texto 1" } });
    expect((await f.guardados({ antes: uno.guardado_en })).map((x) => x.mensaje_id)).not.toContain(id(1));
    await f.guardadoHecho(id(1), true);
    const hecho = (await f.guardados({ hecho: true })).find((x) => x.mensaje_id === id(1))!.hecho_en;
    reloj += 5000; await f.guardadoHecho(id(1), true);
    expect((await f.guardados({ hecho: true })).find((x) => x.mensaje_id === id(1))!.hecho_en).toBe(hecho);
    // guardar otra vez algo hecho lo devuelve a «por hacer», con su fecha de guardado
    reloj += 5000; await f.guardar(id(1), true);
    expect((await f.guardados({ hecho: false })).find((x) => x.mensaje_id === id(1))).toMatchObject({ hecho_en: null, guardado_en: uno.guardado_en });
    await f.guardadoHecho(id(1), true);
    await f.guardadoHecho(id(1), false);
    expect((await f.guardados({ hecho: false })).map((x) => x.mensaje_id)).toContain(id(1));
    await f.borrar(id(1));
    expect((await f.guardados()).map((x) => x.mensaje_id)).not.toContain(id(1));
  });
  it("lo que dejo de poder leer no se ve ni se cambia, no quita sitio, y se puede quitar", async () => {
    const f = nueva(), yo = (await f.acceso()).yo!, g = (await canal(f, "gerencia")).conversacion_id, m = (await f.mensajes(g))[0].id;
    await f.guardar(m, true);
    await f.cambiarMiembros(g, [], [yo]);
    expect((await f.guardados()).map((x) => x.mensaje_id)).not.toContain(m);
    await dice(f.guardadoHecho(m, true), "sin-permiso"); await dice(f.guardar(m, true), "sin-permiso");
    await f.cambiarMiembros(g, [yo], []);
    expect((await f.guardados()).map((x) => x.mensaje_id)).toContain(m);
    await f.cambiarMiembros(g, [], [yo]);
    await f.guardar(m, false); await f.guardar("no-existe", false);
    await f.cambiarMiembros(g, [yo], []);
    expect((await f.guardados()).map((x) => x.mensaje_id)).not.toContain(m);
  });
  it("quinientos y ni uno más", async () => {
    const f = nueva(), v = await ventasDe(f), faltan = GUARDADOS_POR_PERSONA - (await f.guardados()).length;
    for (let n = 1; n <= faltan + 1; n++) { reloj += 2000; await manda(f, v, n); }
    for (let n = 1; n <= faltan; n++) await f.guardar(id(n), true);
    await dice(f.guardar(id(faltan + 1), true), "no-valido");
    await f.guardar(id(1), false); await f.guardar(id(faltan + 1), true);
  });
});

describe("1B: buscar con filtros", () => {
  it("cada filtro y todos juntos; «desde» entra y «hasta» no; «meta» viene; sin nada, nada", async () => {
    const f = nueva(), g = (await canal(f, "general")).conversacion_id, yo = (await f.acceso()).yo!, H = 3600_000, en = (h: number) => new Date(AHORA + h * H).toISOString();
    reloj = AHORA + H; await manda(f, g, 1, { cuerpo: "calabaza uno", formato: true });
    reloj = AHORA + 2 * H; await manda(f, g, 2, { cuerpo: "calabaza dos" });
    const de = async (x: Parameters<FuenteDelChat["buscarConFiltros"]>[0]) => (await f.buscarConFiltros(x)).map((r) => r.mensaje_id);
    expect(await de({ desde: en(1) })).toEqual([id(2), id(1)]);
    expect(await de({ desde: en(1), hasta: en(2) })).toEqual([id(1)]);
    expect(await de({ texto: "CALAB", autor_id: yo, conversacion_id: g, desde: en(2), hasta: en(3) })).toEqual([id(2)]);
    expect(await de({ texto: "calabaza", autor_id: await por(f, "Carla Muestra") })).toEqual([]);
    expect((await f.buscarConFiltros({ texto: "calabaza uno" }))[0]).toMatchObject({ meta: { f: 1 }, tipo: "normal" });
    for (const nada of [{}, { texto: " " }, { antes: 5 }, { texto: "a", conversacion_id: g }, { texto: "¿?", autor_id: yo }]) expect(await de(nada)).toEqual([]);
    const carla = await por(f, "Carla Muestra"), suyos = await f.buscarConFiltros({ autor_id: carla, limite: 2 });
    expect(suyos.every((r) => r.autor_id === carla)).toBe(true);
    expect((await f.buscarConFiltros({ autor_id: carla, limite: 2, antes: suyos[1].seq })).map((r) => r.seq)[0]).toBeLessThan(suyos[1].seq);
  });
  it("nada de un privado ajeno, ni pidiéndolo por su id", async () => {
    const g = (await canal(nueva(), "gerencia")).conversacion_id, f = nueva({ como: "chofer" });
    expect(await f.buscarConFiltros({ conversacion_id: g })).toEqual([]);
    expect((await f.buscarConFiltros({ desde: "2020-01-01T00:00:00Z", limite: 100 })).some((r) => r.conversacion_id === g)).toBe(false);
  });
});

describe("1B: actividad", () => {
  it("la siembra trae las tres clases, de lo más nuevo a lo más viejo; nada mío", async () => {
    const f = nueva(), yo = (await f.acceso()).yo, a = await f.actividad({ limite: 100 });
    expect([...new Set(a.map((x) => x.clase))].sort()).toEqual(["mencion", "reaccion", "respuesta"]);
    expect(a.map((x) => x.creado_en)).toEqual(a.map((x) => x.creado_en).sort().reverse());
    expect(a.every((x) => x.de !== yo && x.mensaje?.id === x.mensaje_id && (x.clase === "reaccion") === !!x.emoji)).toBe(true);
  });
  it("una respuesta que además me nombra sale una vez; una reacción de ahora a algo viejo sale primera; por páginas no se pierde nada", async () => {
    const f = nueva();
    reloj += 60_000; provocaEnLaParte2(f, "mencion");
    const [x] = await f.actividad();
    expect(x.clase).toBe("mencion");
    expect((await f.actividad({ limite: 100 })).filter((y) => y.mensaje_id === x.mensaje_id)).toHaveLength(1);
    const v = await ventasDe(f);
    await manda(f, v, 1); reloj += 60_000; provocaEnLaParte2(f, "hilo"); reloj += 60_000; provocaEnLaParte2(f, "reaccion");
    expect((await f.actividad())[0]).toMatchObject({ clase: "reaccion", mensaje_id: id(1), emoji: "🎉" });
    const entera = await f.actividad({ limite: 100 }), pag: typeof entera = [];
    for (let antes: string | undefined; ;) { const p = await f.actividad({ antes, limite: 2 }); if (!p.length) break; pag.push(...p); antes = p.at(-1)!.creado_en; }
    expect(pag).toEqual(entera);
    await f.borrar(id(1));
    expect((await f.actividad())[0].clase).toBe("respuesta");
  });
});

describe("1B: los archivos de una conversación", () => {
  it("los más nuevos primero, los de un mensaje en su orden, y por páginas ni repite ni salta; lo borrado y lo ajeno, no", async () => {
    const f = nueva(), v = await ventasDe(f), sube = () => f.subirArchivo(v, new Blob(["abc"], { type: "image/png" }), { nombre: "f.png", tipo: "image/png" });
    await f.enviar({ conversacion_id: v, cuerpo: "", id: id(1), adjuntos: [await sube(), await sube(), await sube()] });
    const todos = await f.archivosDe(v);
    expect(todos.map((a) => [a.mensaje_id === id(1), a.orden])).toEqual([[true, 0], [true, 1], [true, 2], [false, 0], [false, 0]]);
    const pag: typeof todos = [];
    for (;;) { const p = await f.archivosDe(v, { tras: pag.at(-1), limite: 2 }); if (!p.length) break; pag.push(...p); }
    expect(pag).toEqual(todos);
    await f.borrar(id(1));
    expect(await f.archivosDe(v)).toHaveLength(2);
    expect(await nueva({ como: "chofer" }).archivosDe((await canal(f, "gerencia")).conversacion_id)).toEqual([]);
  });
});
