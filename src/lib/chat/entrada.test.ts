import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ChatCerrado, EntradaRapida } from "@/components/chat/entrada/EntradaRapida";
import { PrefsConIdioma } from "@/lib/prefs";
import { accessibleModules, canReachHub, HUB_TOOLS, herramientasDelLanzador, landingRoute, ROLE_ORDER } from "@/lib/constants";
import { alcanceDe, otrasApps } from "@/lib/mapa-de-apps";
import { sinBotonGeneral } from "@/lib/boton-general";
import { ayudaEnLaRuta } from "@/lib/ayuda-flotante";
import { ACCESO_CERRADO, ErrorDeChat, RUTA_DEL_CHAT, type Acceso, type ConversacionParaAdmin, type FilaDeResumen, type MensajeParaAdmin } from "./contrato";
import {
  conPersona, contadorDeFila, diasValidos, enElChat, errorEnPalabras, filtraConversaciones, juntaMensajes, mismaLista, modoDeLaEntrada,
  nombreDeConversacion, paraElEnsayo, recientesDelChat, sinLeerDelChat, sinPersona, tieneElChat, trozosDeTexto,
} from "./entrada";

const es = (_en: string, e: string) => e;
const fila = (x: Partial<FilaDeResumen>): FilaDeResumen => ({
  conversacion_id: "c", tipo: "directo", privado: true, nombre: null, tema: null, es_general: false, archivado: false, miembros: ["yo", "a"],
  avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: 1,
  ultimo_en: "2026-12-26T10:00:00Z", sin_leer: 0, menciones: 0, ...x,
});

describe("qué enseña la burbuja", () => {
  it("todas las combinaciones de puedo y para_todos", () => {
    expect(modoDeLaEntrada({ puedo: false, para_todos: false })).toBe("siempre");
    expect(modoDeLaEntrada({ puedo: true, para_todos: false })).toBe("ensayo");
    expect(modoDeLaEntrada({ puedo: true, para_todos: true })).toBe("rapida");
    // Encendido para todos y esta sesión no: es «Cambiar usuario». No vuelve al chat de antes de esa persona.
    expect(modoDeLaEntrada({ puedo: false, para_todos: true })).toBe("cerrada");
  });

  it("sin respuesta, cerrado o con basura: la de siempre; ser admin no cambia nada", () => {
    expect(modoDeLaEntrada(null)).toBe("siempre");
    expect(modoDeLaEntrada(undefined)).toBe("siempre");
    expect(modoDeLaEntrada(ACCESO_CERRADO)).toBe("siempre");
    expect(modoDeLaEntrada({ ...ACCESO_CERRADO, soy_admin: true, vista_admin: true, aviso_aceptado: true } as Acceso)).toBe("siempre");
    expect(modoDeLaEntrada({} as never)).toBe("siempre");
    expect(modoDeLaEntrada({ puedo: "true", para_todos: 1 } as never)).toBe("siempre");
  });

  it("en el chat y debajo no hay burbuja; la Ayuda sigue escuchando ahí; dentro de otra persona el botón sale siempre", () => {
    for (const r of ["/home/chat", "/home/chat/ajustes", "/home/chat/administrador"]) {
      expect([r, enElChat(r), sinBotonGeneral(r, false), sinBotonGeneral(r, true), ayudaEnLaRuta(r)]).toEqual([r, true, true, false, true]);
    }
    for (const r of ["/home", "/home/chatarra", "/", "/recruiting", null]) expect([r, enElChat(r), sinBotonGeneral(r, false)]).toEqual([r, false, false]);
  });

  it("el número: directos, todo lo nuevo; canales, solo menciones; archivadas, nada", () => {
    expect(contadorDeFila(fila({ sin_leer: 3 }))).toBe(3);
    expect(contadorDeFila(fila({ tipo: "canal", sin_leer: 9, menciones: 2 }))).toBe(2);
    expect(contadorDeFila(fila({ sin_leer: 3, archivado: true }))).toBe(0);
    expect(sinLeerDelChat([fila({ sin_leer: 3 }), fila({ tipo: "canal", sin_leer: 9, menciones: 2 })])).toBe(5);
    expect(sinLeerDelChat([])).toBe(0);
  });

  it("recientes: por el último mensaje, sin vacías ni archivadas, y una oculta solo si tiene algo nuevo", () => {
    const l = [
      fila({ conversacion_id: "vieja", ultimo_en: "2026-12-20T10:00:00Z" }),
      fila({ conversacion_id: "vacia", ultimo_en: null }),
      fila({ conversacion_id: "archivada", archivado: true }),
      fila({ conversacion_id: "oculta", oculto: true }),
      fila({ conversacion_id: "oculta-nueva", oculto: true, sin_leer: 1, ultimo_en: "2026-12-26T12:00:00Z" }),
      fila({ conversacion_id: "nueva" }),
    ];
    expect(recientesDelChat(l).map((f) => f.conversacion_id)).toEqual(["oculta-nueva", "nueva", "vieja"]);
    expect(recientesDelChat(l, 1)).toHaveLength(1);
  });

  it("nombres: el canal con #, el directo sin mí, y quien ya no está se dice", () => {
    const n = new Map([["yo", "Yo Prueba"], ["a", "Ana Prueba"]]);
    expect(nombreDeConversacion({ tipo: "canal", nombre: "ventas", miembros: null }, "yo", n, es)).toBe("# ventas");
    expect(nombreDeConversacion({ tipo: "directo", nombre: null, miembros: ["yo", "a"] }, "yo", n, es)).toBe("Ana Prueba");
    expect(nombreDeConversacion({ tipo: "grupo", nombre: null, miembros: ["yo", "a", "z"] }, "yo", n, es)).toBe("Ana Prueba, Alguien que ya no está");
    expect(nombreDeConversacion({ tipo: "directo", nombre: null, miembros: null }, "yo", n, es)).toBe("Mensaje directo");
    // Los nombres aún no llegaron: no se dice que se fue nadie.
    expect(nombreDeConversacion({ tipo: "directo", nombre: null, miembros: ["yo", "a"] }, "yo", null, es)).toBe("…");
  });
});

describe("el panel de la burbuja", () => {
  const leer = (r: string) => readFileSync(r, "utf8").replace(/\r\n/g, "\n");
  const pinta = (x: React.ReactElement, lang: "en" | "es" = "es") => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as React.ComponentProps<typeof PrefsConIdioma>, x));

  it("la entrada rápida enlaza cada conversación y pinta los nombres como texto", () => {
    const html = pinta(createElement(EntradaRapida, {
      onCerrar: () => {},
      entrada: {
        modo: "rapida", yo: "yo", sinLeer: 2, fallo: false, refresca: () => {},
        filas: [fila({ conversacion_id: "c-1", sin_leer: 2 })],
        personas: [{ id: "a", full_name: "Ana <b>Prueba</b>", store: null, role: null, title: null, avatar_url: null, left_at: null }],
      },
    }));
    expect(html).toContain('href="/home/chat?c=c-1"');
    expect(html).toContain("Ana &lt;b&gt;Prueba&lt;/b&gt;");
    expect(html).toContain(">2</span>");
    expect(html).toContain("Abrir iFloor Chat");
  });

  it("dentro de otra persona se dice que está cerrado, en los dos idiomas", () => {
    expect(pinta(createElement(ChatCerrado, { onCerrar: () => {} }))).toContain("iFloor Chat no está disponible en esta sesión");
    expect(pinta(createElement(ChatCerrado, { onCerrar: () => {} }), "en")).toContain("iFloor Chat is not available in this session");
  });

  it("cerrada: ChatFlotante no toca la base, no abre canal y cuenta 0; en «siempre», sí pide lo de antes", async () => {
    // Sin DOM: los efectos se apuntan al pintar y se corren después, con todo lo de fuera simulado.
    const corre = async (modo: string) => {
      vi.resetModules();
      const base: string[] = [];
      const cuentas: number[] = [];
      const efectos: (() => void)[] = [];
      vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, dispatchEvent: (e: CustomEvent<number>) => cuentas.push(e.detail) });
      vi.stubGlobal("localStorage", { getItem: () => null });
      vi.doMock("react", async (original) => ({ ...(await original<typeof import("react")>()), useEffect: (f: () => void) => { efectos.push(f); } }));
      vi.doMock("next/navigation", () => ({ usePathname: () => "/home" }));
      vi.doMock("@/lib/prefs", () => ({ usePrefs: () => ({ t: es, lang: "es" }) }));
      vi.doMock("@/lib/supabase/client", () => ({ createClient: () => ({
        auth: { getUser: async () => { base.push("getUser"); return { data: { user: { id: "yo" } } }; } },
        from: (tabla: string) => {
          base.push(tabla);
          const q = { select: () => q, eq: () => q, order: () => q, limit: () => q, maybeSingle: async () => ({ data: { id: "yo" } }), then: (r: (x: unknown) => void) => r({ data: [] }) };
          return q;
        },
        channel: (c: string) => { base.push("canal " + c); throw new Error("no toca"); },
      }) }));
      vi.doMock("@/components/chat/entrada/useEntradaDelChat", () => ({ useEntradaDelChat: () => ({ modo, yo: "yo", filas: null, personas: null, sinLeer: 7, fallo: false, refresca() {} }) }));
      try {
        const { ChatFlotante } = await import("@/components/ChatFlotante");
        const html = renderToStaticMarkup(createElement<{ sinBurbuja?: boolean }>(ChatFlotante, { sinBurbuja: true }));
        expect(efectos.length).toBeGreaterThan(5);
        efectos.forEach((f) => f());
        await new Promise((r) => setTimeout(r, 0));
        return { base, cuentas, html };
      } finally {
        for (const m of ["react", "next/navigation", "@/lib/prefs", "@/lib/supabase/client", "@/components/chat/entrada/useEntradaDelChat"]) vi.doUnmock(m);
        vi.unstubAllGlobals();
        vi.resetModules();
      }
    };
    const cerrada = await corre("cerrada");
    expect(cerrada.base).toEqual([]);
    expect(new Set(cerrada.cuentas)).toEqual(new Set([0]));
    expect(cerrada.html).toBe("");
    expect((await corre("siempre")).base).toContain("chat_messages"); // la prueba sí ve las consultas cuando las hay
    expect((await corre("rapida")).base).toEqual([]);
  }, 30_000); // carga el componente tres veces: con la máquina ocupada, 5 s se quedan cortos

  it("puerta: el chat de siempre solo se pide en «siempre» y «ensayo», y la burbuja no abre canal en vivo del nuevo", () => {
    const chat = leer("src/components/ChatFlotante.tsx");
    expect(chat).toContain('const deSiempre = nuevo.modo === "siempre" || nuevo.modo === "ensayo";');
    expect(chat).toContain("if (!sale || !deSiempre) return;");
    expect(chat).toContain('{nuevo.modo === "ensayo" && (');
    const gancho = leer("src/components/chat/entrada/useEntradaDelChat.ts");
    expect(gancho.split(".acceso()").length - 1).toBe(1);
    expect(gancho).not.toContain(".escuchar(");
  });

  it("puerta: la vista de administrador solo lee", () => {
    const vista = leer("src/components/chat/admin/VistaDeAdministrador.tsx");
    expect([...vista.matchAll(/fuenteDelChat\(\)\.([\w.]+)\(/g)].map((m) => m[1]).sort()).toEqual(["admin.conversaciones", "admin.mensajes", "personas"]);
    expect(vista).not.toMatch(/dangerouslySetInnerHTML|<textarea/);
  });
});

describe("la tarjeta del hub", () => {
  const chat = HUB_TOOLS.find((t) => t.key === "chat")!;

  it("sale solo con el dato de la base, nunca por el rol ni dentro de «Cambiar usuario»", () => {
    expect(chat.href).toBe(RUTA_DEL_CHAT);
    expect(HUB_TOOLS.filter((t) => t.emoji === chat.emoji)).toHaveLength(1);
    for (const role of ROLE_ORDER) {
      expect([role, chat.visible({ role }), chat.visible({ role, chat: false }), chat.visible({ role, chat: true }), chat.visible({ role, chat: true, suplantando: true })])
        .toEqual([role, false, false, true, false]);
    }
  });

  it("sin el dato, el lanzador, el mapa, canReachHub y landingRoute contestan como si la tarjeta no existiera", () => {
    const otras = HUB_TOOLS.filter((t) => t.key !== "chat");
    for (const role of ROLE_ORDER) for (const module_access of [[], ["deliveries"], ["deliveries", "recruiting"]]) for (const chatDato of [undefined, false]) {
      const me = { role, module_access, chat: chatDato };
      const caso = JSON.stringify(me);
      const esperadas = herramientasDelLanzador(otras.filter((t) => t.visible(me)));
      expect(herramientasDelLanzador(HUB_TOOLS.filter((t) => t.visible(me))), caso).toEqual(esperadas);
      expect(alcanceDe(me).herramientas, caso).toEqual(esperadas);
      expect(otrasApps(alcanceDe(me)).some((a) => a.key === "chat"), caso).toBe(false);
      expect(canReachHub(me), caso).toBe(role !== "driver" && (accessibleModules(module_access).length > 1 || otras.some((t) => t.visible(me))));
      expect(landingRoute(me), caso).toBe(landingRoute({ role, module_access }));
    }
  });

  it("con el dato, sale en el lanzador y en el mapa (en «Otras apps»)", () => {
    const al = alcanceDe({ role: "sales", module_access: ["deliveries"], chat: true });
    expect(al.herramientas.map((t) => t.key)).toContain("chat");
    expect(otrasApps(al).find((a) => a.key === "chat")?.href).toBe(RUTA_DEL_CHAT);
  });

  it("el servidor: una sola llamada; sin la función, con error, vacío o si revienta, no", async () => {
    const rpc = vi.fn(async () => ({ data: [{ ...ACCESO_CERRADO, puedo: true }] as unknown, error: null as unknown }));
    expect(await tieneElChat({ rpc })).toBe(true);
    expect(rpc.mock.calls).toEqual([["chat_mi_acceso"]]);
    const con = (data: unknown, error: unknown = null) => tieneElChat({ rpc: async () => ({ data, error }) });
    expect(await con([ACCESO_CERRADO])).toBe(false);
    expect(await con([{ ...ACCESO_CERRADO, soy_admin: true }])).toBe(false);
    expect(await con(null, { code: "PGRST202", message: "no existe" })).toBe(false);
    expect(await con([])).toBe(false);
    expect(await con(null)).toBe(false);
    expect(await tieneElChat({ rpc: async () => { throw new Error("sin red"); } })).toBe(false);
  });
});

describe("ajustes", () => {
  it("la lista del ensayo: añadir sin duplicar, quitar, y comparar sin importar el orden; no cambia la original", () => {
    const l = ["a", "b"];
    expect(conPersona(l, "c")).toEqual(["a", "b", "c"]);
    expect(conPersona(l, "a")).toEqual(["a", "b"]);
    expect(conPersona(["a", "a"], "b")).toEqual(["a", "b"]);
    expect(sinPersona(l, "a")).toEqual(["b"]);
    expect(sinPersona(l, "z")).toEqual(["a", "b"]);
    expect(l).toEqual(["a", "b"]);
    expect(mismaLista(["a", "b"], ["b", "a"])).toBe(true);
    expect(mismaLista(["a"], ["a", "b"])).toBe(false);
    expect(mismaLista(["a", "c"], ["a", "b"])).toBe(false);
    expect(mismaLista([], [])).toBe(true);
  });

  it("a quién se puede añadir: por nombre, sin acentos, sin los que ya están; sin búsqueda, nadie", () => {
    const p = [{ id: "a", full_name: "Ángela Prueba" }, { id: "b", full_name: "Persona Dos" }, { id: "c", full_name: "Persona Uno" }];
    expect(paraElEnsayo(p, [], "angela").map((x) => x.id)).toEqual(["a"]);
    expect(paraElEnsayo(p, ["b"], "PERSONA").map((x) => x.id)).toEqual(["c"]);
    expect(paraElEnsayo(p, [], "persona", 1).map((x) => x.id)).toEqual(["b"]);
    expect(paraElEnsayo(p, [], "  ")).toEqual([]);
  });

  it("los días: entero de 0 a 3650", () => {
    expect(["0", " 90 ", "3650"].map(diasValidos)).toEqual([0, 90, 3650]);
    expect(["", "3651", "-1", "1.5", "1e2", "noventa"].map(diasValidos)).toEqual([null, null, null, null, null, null]);
  });

  it("los errores se dicen en palabras, también los que no se conocen", () => {
    expect(errorEnPalabras(new ErrorDeChat("sin-permiso"), es)).toBe("No tienes permiso para esto.");
    expect(errorEnPalabras(new Error("x"), es)).toBe("Algo falló. Inténtalo otra vez.");
    expect(errorEnPalabras(null, es)).toBe("Algo falló. Inténtalo otra vez.");
  });
});

describe("la vista de administrador", () => {
  const conv = (id: string, x: Partial<ConversacionParaAdmin>): ConversacionParaAdmin => ({
    conversacion_id: id, tipo: "directo", privado: true, nombre: null, miembros: [], mensajes: 1, ultimo_en: null, soy_miembro: false, ...x,
  });
  const nombres = new Map([["a", "Ana Prueba"], ["b", "Persona Dós"]]);
  const l = [
    conv("sin-mensajes", { tipo: "canal", nombre: "almacén", miembros: null as never }),
    conv("viejo", { miembros: ["a", "b"], ultimo_en: "2026-12-01T10:00:00Z" }),
    conv("nuevo", { tipo: "canal", nombre: "ventas", miembros: ["a"], ultimo_en: "2026-12-26T10:00:00Z" }),
  ];
  const ids = (q: string) => filtraConversaciones(l, q, nombres).map((c) => c.conversacion_id);

  it("filtra por canal o persona, sin acentos, y ordena por lo más reciente", () => {
    expect(ids("")).toEqual(["nuevo", "viejo", "sin-mensajes"]);
    expect(ids("almacen")).toEqual(["sin-mensajes"]);
    expect(ids("#ventas")).toEqual(["nuevo"]);
    expect(ids("dos")).toEqual(["viejo"]);
    expect(ids("ana")).toEqual(["nuevo", "viejo"]);
    expect(ids("nadie")).toEqual([]);
  });

  it("junta páginas del más viejo al más nuevo, sin repetir", () => {
    const m = (seq: number): MensajeParaAdmin => ({ id: "m" + seq, seq, autor_id: "a", autor_nombre: "Ana Prueba", cuerpo: "x", hilo_de: null, creado_en: "2026-12-26T10:00:00Z", editado_en: null, borrado_en: null, versiones: 0 });
    expect(juntaMensajes([m(5), m(4)], [m(4), m(3), m(10)]).map((x) => x.seq)).toEqual([3, 4, 5, 10]);
  });

  it("solo http(s) se vuelve enlace; lo demás es texto tal cual", () => {
    expect(trozosDeTexto("mira https://ejemplo.test/a?b=1, y ya")).toEqual([
      { texto: "mira " }, { texto: "https://ejemplo.test/a?b=1", enlace: "https://ejemplo.test/a?b=1" }, { texto: ", y ya" },
    ]);
    for (const s of ["javascript:alert(1)", "<img src=x onerror=alert(1)>", "data:text/html,x", "ftp://ejemplo.test", "https://"]) expect(trozosDeTexto(s)).toEqual([{ texto: s }]);
    expect(trozosDeTexto('<a href="https://ejemplo.test">').map((x) => x.texto).join("")).toBe('<a href="https://ejemplo.test">');
    expect(trozosDeTexto("")).toEqual([]);
  });
});
