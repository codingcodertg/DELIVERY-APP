import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatCerrado, ChatSinComprobar, EntradaRapida } from "@/components/chat/entrada/EntradaRapida";
import { PrefsConIdioma } from "@/lib/prefs";
import { accessibleModules, canReachHub, HUB_TOOLS, herramientasDelLanzador, landingRoute, ROLE_ORDER } from "@/lib/constants";
import { alcanceDe, otrasApps } from "@/lib/mapa-de-apps";
import { EVENTO_ABRIR_CHAT, EVENTO_CHAT_SIN_LEER, sinBotonGeneral } from "@/lib/boton-general";
import { ayudaEnLaRuta } from "@/lib/ayuda-flotante";
import { ACCESO_CERRADO, ErrorDeChat, RUTA_DEL_CHAT, type Acceso, type ConversacionParaAdmin, type FilaDeResumen, type MensajeParaAdmin } from "./contrato";
import {
  conPersona, contadorDeFila, diasValidos, enElChat, errorEnPalabras, filtraConversaciones, juntaMensajes, mismaLista, modoDeLaEntrada, modoEnEstaSesion,
  nombreDeConversacion, paraElEnsayo, puedeCambiarElGeneral, recientesDelChat, sinLeerDelChat, sinPersona, tieneElChat, trozosDeTexto,
} from "./entrada";

const es = (_en: string, e: string) => e;
const fila = (x: Partial<FilaDeResumen>): FilaDeResumen => ({
  conversacion_id: "c", tipo: "directo", privado: true, nombre: null, tema: null, es_general: false, archivado: false, miembros: ["yo", "a"],
  avisos: "predeterminado", silenciado: false, destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: 1,
  ultimo_en: "2026-12-26T10:00:00Z", sin_leer: 0, menciones: 0, ...x,
});

describe("qué enseña la burbuja", () => {
  const bien = (x: Partial<Acceso>) => modoDeLaEntrada({ data: [{ ...ACCESO_CERRADO, ...x }], error: null });
  const falla = (code: unknown, data: unknown = null) => modoDeLaEntrada({ data, error: { code, message: "x" } });

  it("respuesta correcta: las combinaciones de puedo y para_todos; ser admin no cambia nada", () => {
    expect(bien({})).toBe("siempre");
    expect(bien({ puedo: true })).toBe("ensayo");
    expect(bien({ puedo: true, para_todos: true })).toBe("rapida");
    // Encendido para todos y esta sesión no: es «Cambiar usuario». No vuelve al chat de antes de esa persona.
    expect(bien({ para_todos: true })).toBe("cerrada");
    expect(bien({ soy_admin: true, vista_admin: true, aviso_aceptado: true })).toBe("siempre");
    expect(modoDeLaEntrada({ data: ACCESO_CERRADO, error: null })).toBe("siempre"); // la fila suelta también vale
  });

  it.each(["PGRST202", "42883"])("la función no existe (%s): la de siempre", (code) => expect(falla(code)).toBe("siempre"));

  it.each([
    ["la llamada no terminó (red, excepción)", null],
    ["fallo de red del cliente", { data: null, error: { code: "", message: "TypeError: Failed to fetch" } }],
    ["401", { data: null, error: { code: "PGRST301", message: "JWT expired" } }],
    ["403", { data: null, error: { code: "42501", message: "permission denied" } }],
    ["500", { data: null, error: { code: "XX000", message: "x" } }],
    ["504 sin código", { data: null, error: { message: "upstream" } }],
    ["otro código", { data: null, error: { code: "57014" } }],
    ["un error manda aunque traiga datos", { data: [ACCESO_CERRADO], error: { code: "57014" } }],
    ["un código que no es texto", { data: null, error: { code: 42883 } }],
    ["data null", { data: null, error: null }],
    ["data undefined", { data: undefined, error: null }],
    ["sin filas", { data: [], error: null }],
    ["dos filas", { data: [ACCESO_CERRADO, ACCESO_CERRADO], error: null }],
    ["una fila vacía", { data: [{}], error: null }],
    ["puedo como texto", { data: [{ ...ACCESO_CERRADO, puedo: "false" }], error: null }],
    ["para_todos null", { data: [{ ...ACCESO_CERRADO, para_todos: null }], error: null }],
    ["para_todos como número", { data: [{ ...ACCESO_CERRADO, para_todos: 0 }], error: null }],
    ["falta un dato", { data: [{ puedo: false, para_todos: false }], error: null }],
    ["un texto", { data: "false", error: null }],
  ])("no se sabe: %s", (_caso, r) => expect(modoDeLaEntrada(r)).toBe("sin-saber"));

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

describe("dentro de otra persona", () => {
  it("cerrada, conteste la base lo que conteste y aunque no haya contestado; fuera, o sin saberlo, el modo tal cual", () => {
    for (const modo of ["siempre", "ensayo", "rapida", "cerrada", "sin-saber", null] as const) {
      expect(modoEnEstaSesion(modo, true)).toBe("cerrada");
      expect(modoEnEstaSesion(modo, false)).toBe(modo);
    }
  });
});

describe("el panel de la burbuja", () => {
  const leer = (r: string) => readFileSync(r, "utf8").replace(/\r\n/g, "\n");
  const pinta = (x: React.ReactElement, lang: "en" | "es" = "es") => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as React.ComponentProps<typeof PrefsConIdioma>, x));

  it("la entrada rápida enlaza cada conversación y pinta los nombres como texto", () => {
    const html = pinta(createElement(EntradaRapida, {
      onCerrar: () => {},
      entrada: {
        modo: "rapida", yo: "yo", sinLeer: 2, fallo: false, refresca: () => {}, comprueba: () => {}, preguntando: false,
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

  it("si consta que es por «Cambiar usuario» se dice así, sin cuadro de escribir ni el nombre del chat nuevo", () => {
    const x = createElement(ChatCerrado, { onCerrar: () => {}, dentroDeOtra: true });
    expect(pinta(x)).toContain("El chat está cerrado mientras estás dentro de la cuenta de otra persona.");
    expect(pinta(x, "en")).toContain("Chat is closed while you&#x27;re inside another person&#x27;s account.");
    expect(pinta(x)).not.toMatch(/iFloor Chat|<textarea|<input/);
  });

  it("si no se pudo saber, una línea y «Reintentar», en los dos idiomas", () => {
    const x = createElement(ChatSinComprobar, { onCerrar: () => {}, onReintentar: () => {}, preguntando: false });
    expect(pinta(x)).toContain("No se pudo comprobar el chat. Reintenta.");
    expect(pinta(x)).toContain(">Reintentar</button>");
    expect(pinta(x, "en")).toContain("We couldn&#x27;t check the chat. Try again.");
  });

  it("puerta: el chat de siempre solo se pide en «siempre» y «ensayo», y la burbuja no abre canal en vivo del nuevo", () => {
    const chat = leer("src/components/ChatFlotante.tsx");
    expect(chat).toContain('const deSiempre = nuevo.modo === "siempre" || nuevo.modo === "ensayo";');
    expect(chat).toContain("if (!sale || !deSiempre) return;");
    expect(chat).toContain('{nuevo.modo === "ensayo" && (');
    const gancho = leer("src/components/chat/entrada/useEntradaDelChat.ts");
    expect(gancho.split(".acceso()").length - 1).toBe(1);
    expect(gancho).not.toMatch(/\.escuchar\(|setInterval|setTimeout/);
  });

  it("puerta: la vista de administrador solo lee", () => {
    const vista = leer("src/components/chat/admin/VistaDeAdministrador.tsx");
    expect([...vista.matchAll(/fuenteDelChat\(\)\.([\w.]+)\(/g)].map((m) => m[1]).sort()).toEqual(["admin.conversaciones", "admin.mensajes", "personas"]);
    expect(vista).not.toMatch(/dangerouslySetInnerHTML|<textarea/);
  });
});

/**
 * ChatFlotante con su gancho de verdad. Aquí no hay DOM: un React mínimo guarda el estado entre vueltas y corre los efectos
 * cuando cambian sus dependencias, y la base es de mentira y apunta todo lo que se le pide.
 */
describe("ChatFlotante, de la respuesta de la base a lo que pide y enseña", () => {
  type Res = { data: unknown; error: unknown };
  const SI = (x: Partial<Acceso>): Res => ({ data: [{ ...ACCESO_CERRADO, ...x }], error: null });
  const AUSENTE: Res = { data: null, error: { code: "PGRST202" } };
  const CAIDA: Res = { data: null, error: { code: "", message: "Failed to fetch" } };
  const DEL_VIEJO = ["getUser", "profiles", "perfiles_publicos", "chat_messages", "canal chat-yo"];
  const SIMULADOS = ["react", "next/navigation", "@/lib/prefs", "@/lib/supabase/client"];
  afterEach(() => { for (const m of SIMULADOS) vi.doUnmock(m); vi.unstubAllGlobals(); vi.resetModules(); });

  /** `estado`: lo que contesta /api/impersonate/state («¿estoy dentro de otra persona?»). Por defecto, no. */
  async function monta(contesta: () => Res | Promise<Res>, estado: () => Promise<unknown> = async () => ({})) {
    vi.resetModules();
    const base: string[] = [], cuentas: number[] = [];
    const mundo = { yo: "yo" as string | null, ruta: "/home", contesta };
    type Hueco = { v?: unknown; deps?: readonly unknown[]; suelta?: (() => void) | void };
    const huecos: Hueco[] = [];
    let i = 0, sucio = true, porCorrer: (() => void)[] = [];
    const hueco = (inicio: () => Hueco) => (huecos[i] ??= inicio(), huecos[i++]);
    const cambia = (h: Hueco, deps?: readonly unknown[]) => !h.deps || !deps || deps.some((d, k) => !Object.is(d, h.deps![k]));
    const memo = (f: () => unknown, deps: readonly unknown[]) => { const h = hueco(() => ({})); if (cambia(h, deps)) { h.v = f(); h.deps = deps; } return h.v; };
    vi.doMock("react", async (original) => ({
      ...(await original<typeof import("react")>()),
      useState: (x: unknown) => {
        const h = hueco(() => ({ v: typeof x === "function" ? x() : x }));
        return [h.v, (n: unknown) => { const v = typeof n === "function" ? n(h.v) : n; if (!Object.is(v, h.v)) { h.v = v; sucio = true; } }];
      },
      useRef: (x: unknown) => hueco(() => ({ v: { current: x } })).v,
      useMemo: memo,
      useCallback: (f: unknown, deps: readonly unknown[]) => memo(() => f, deps),
      useEffect: (f: () => (() => void) | void, deps?: readonly unknown[]) => {
        const h = hueco(() => ({}));
        if (cambia(h, deps)) porCorrer.push(() => { h.suelta?.(); h.deps = deps; h.suelta = f(); });
      },
    }));
    const oyentes = new Map<string, Set<(e: Event) => void>>();
    const oye = {
      addEventListener: (n: string, f: (e: Event) => void) => { oyentes.set(n, (oyentes.get(n) ?? new Set()).add(f)); },
      removeEventListener: (n: string, f: (e: Event) => void) => { oyentes.get(n)?.delete(f); },
    };
    vi.stubGlobal("window", { ...oye, dispatchEvent: (e: CustomEvent<number>) => { if (e.type === EVENTO_CHAT_SIN_LEER) cuentas.push(e.detail); oyentes.get(e.type)?.forEach((f) => f(e)); } });
    vi.stubGlobal("document", { hidden: false, ...oye });
    const pedidos: string[] = [];
    vi.stubGlobal("fetch", async (u: string) => { pedidos.push(u); const d = await estado(); return { json: async () => d }; });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem() {}, removeItem() {} });
    vi.doMock("next/navigation", () => ({ usePathname: () => mundo.ruta }));
    vi.doMock("@/lib/prefs", () => ({ usePrefs: () => ({ t: es, lang: "es" }) }));
    vi.doMock("@/lib/supabase/client", () => ({ createClient: () => ({
      auth: {
        getSession: async () => ({ data: { session: mundo.yo ? { user: { id: mundo.yo } } : null }, error: null }),
        getUser: async () => { base.push("getUser"); return { data: { user: { id: mundo.yo } } }; },
      },
      rpc: async (f: string) => { base.push("rpc " + f); return f === "chat_mi_acceso" ? mundo.contesta() : { data: [], error: null }; },
      from: (tabla: string) => {
        base.push(tabla);
        const filas = tabla === "chat_messages" ? [{ id: "m1", from_user: "otra", to_user: mundo.yo, body: "secreto", created_at: "2026-12-26T10:00:00Z", read_at: null }] : [];
        const q: Record<string, unknown> = { maybeSingle: async () => ({ data: { id: mundo.yo, full_name: "Persona Uno" } }), then: (r: (x: unknown) => void) => r({ data: filas, error: null }) };
        for (const k of ["select", "eq", "is", "order", "limit"]) q[k] = () => q;
        return q;
      },
      channel: (c: string) => { base.push("canal " + c); const ch = { on: () => ch, subscribe: () => ch, c }; return ch; },
      removeChannel: async (ch: { c: string }) => { base.push("suelta " + ch.c); },
    }) }));
    const { ChatFlotante } = await import("@/components/ChatFlotante");
    let vista: React.ReactElement<Record<string, unknown>> | null = null;
    const asienta = async () => {
      for (let n = 0, quieto = 0; quieto < 3; n++) {
        if (n > 80) throw new Error("no se asienta");
        if (sucio) {
          sucio = false; i = 0; porCorrer = [];
          vista = ChatFlotante({ sinBurbuja: true }) as typeof vista;
          for (const f of porCorrer) f();
          quieto = 0;
        } else quieto++;
        await new Promise((r) => setTimeout(r, 0));
      }
    };
    const pasa = async (f: () => void) => { f(); sucio = true; await asienta(); };
    await asienta();
    return {
      base, cuentas, mundo, pasa, pedidos, asienta,
      props: () => vista?.props ?? null,
      abre: () => pasa(() => { window.dispatchEvent(new CustomEvent(EVENTO_ABRIR_CHAT)); }),
      cierra: () => pasa(() => (vista!.props.onCerrar as () => void)()),
      reintenta: () => pasa(() => (vista!.props.onReintentar as () => void)()),
      panel: () => (vista === null ? null : typeof vista.type === "function" ? vista.type.name : "ChatDeSiempre"),
      preguntas: () => base.filter((x) => x === "rpc chat_mi_acceso").length,
      delViejo: () => base.filter((x) => DEL_VIEJO.includes(x)),
    };
  }

  const DENTRO = { como: "Persona Dos", inicio: 1 };
  it.each<[string, unknown]>([["dentro de otra persona", DENTRO], ["una sesión de «Entrar como» que perdió su marca", { marcaPerdida: true }]])(
    "%s: ni canal ni contador, y el panel dice que está cerrado", async (_n, d) => {
      const c = await monta(() => new Promise<Res>((r) => setTimeout(() => r(SI({})), 5)), async () => d); // el estado llega antes que la base
      await c.pasa(() => {}); await new Promise((r) => setTimeout(r, 20)); await c.asienta();
      expect(c.preguntas()).toBe(1);
      await c.abre();
      expect([c.panel(), c.props()?.dentroDeOtra]).toEqual(["ChatCerrado", true]);
      expect([c.delViejo(), new Set(c.cuentas)]).toEqual([[], new Set([0])]);
      expect(c.pedidos).toEqual(["/api/impersonate/state"]);
    }, 30_000);

  it("mientras no se sabe, como hoy; al saberse, se suelta lo cargado y su canal, y el número vuelve a 0", async () => {
    let llega: (d: unknown) => void = () => {};
    const c = await monta(() => SI({}), () => new Promise((r) => { llega = r; }));
    expect([c.delViejo(), c.cuentas.at(-1)]).toEqual([DEL_VIEJO, 1]);
    await c.abre();
    expect(c.panel()).toBe("ChatDeSiempre");
    await c.pasa(() => llega(DENTRO));
    expect([c.panel(), c.cuentas.at(-1), c.delViejo()]).toEqual(["ChatCerrado", 0, DEL_VIEJO]); // nada nuevo pedido
    expect(c.base).toContain("suelta chat-yo");
  }, 30_000);

  it("fuera de otra persona, o si el estado falla: el de siempre, sin esperar", async () => {
    for (const estado of [async () => ({}), async () => { throw new Error("red"); }]) {
      const c = await monta(() => SI({}), estado);
      await c.abre();
      expect([c.panel(), c.delViejo(), c.cuentas.at(-1)]).toEqual(["ChatDeSiempre", DEL_VIEJO, 1]);
    }
  }, 30_000);

  it("función ausente: el chat de siempre, como hoy, y con una sola pregunta por carga", async () => {
    const c = await monta(() => AUSENTE);
    expect(c.delViejo()).toEqual(DEL_VIEJO);
    expect(c.cuentas.at(-1)).toBe(1);
    await c.abre();
    expect(c.panel()).toBe("ChatDeSiempre");
    expect(c.preguntas()).toBe(1);
  }, 30_000);

  it("mientras se pregunta: ni lecturas, ni canal, ni panel, ni número", async () => {
    const c = await monta(() => new Promise<Res>(() => {}));
    await c.abre();
    expect([c.base, c.panel(), new Set(c.cuentas)]).toEqual([["rpc chat_mi_acceso"], null, new Set([0])]);
  }, 30_000);

  it("cerrada: ni lecturas ni canal, número 0 y la línea", async () => {
    const c = await monta(() => SI({ para_todos: true }));
    await c.abre();
    expect([c.base, c.panel(), new Set(c.cuentas)]).toEqual([["rpc chat_mi_acceso"], "ChatCerrado", new Set([0])]);
  }, 30_000);

  it.each<[string, () => Res]>([["sin red", () => CAIDA], ["la llamada revienta", () => { throw new Error("red"); }], ["data null", () => ({ data: null, error: null })]])(
    "no se sabe (%s): no toca el chat de siempre; pregunta al abrir y al reintentar, y con una respuesta buena pasa a su modo", async (_caso, falla) => {
      const c = await monta(falla);
      expect(c.preguntas()).toBe(1);
      await c.abre();
      expect([c.panel(), c.preguntas()]).toEqual(["ChatSinComprobar", 2]);
      await c.cierra(); await c.abre();
      expect(c.preguntas()).toBe(3);
      await c.reintenta();
      expect([c.panel(), c.preguntas()]).toEqual(["ChatSinComprobar", 4]); // sigue sin saberse, y no se queda preguntando
      expect([c.delViejo(), new Set(c.cuentas)]).toEqual([[], new Set([0])]);
      c.mundo.contesta = () => SI({ puedo: true, para_todos: true });
      await c.reintenta();
      expect([c.panel(), c.preguntas(), c.delViejo()]).toEqual(["EntradaRapida", 5, ["perfiles_publicos"]]); // los nombres del chat nuevo
    }, 30_000);

  it("no se sabe y al reintentar la función no existe, o está cerrada: a cada cual lo suyo", async () => {
    const c = await monta(() => CAIDA);
    await c.abre();
    c.mundo.contesta = () => SI({ para_todos: true });
    await c.reintenta();
    expect([c.panel(), c.delViejo()]).toEqual(["ChatCerrado", []]);
    const d = await monta(() => CAIDA);
    await d.abre();
    d.mundo.contesta = () => AUSENTE;
    await d.reintenta();
    expect([d.panel(), d.delViejo()]).toEqual(["ChatDeSiempre", DEL_VIEJO]);
  }, 30_000);

  it("si el de siempre ya estaba y deja de saberse, se suelta su canal, el número vuelve a 0 y no queda a la vista", async () => {
    const c = await monta(() => SI({}));
    expect([c.delViejo(), c.cuentas.at(-1)]).toEqual([DEL_VIEJO, 1]);
    c.mundo.contesta = () => CAIDA;
    await c.pasa(() => { c.mundo.ruta = "/home/chat"; });
    await c.pasa(() => { c.mundo.ruta = "/home"; });
    expect(c.base).toContain("suelta chat-yo");
    expect(c.cuentas.at(-1)).toBe(0);
    await c.abre();
    expect([c.panel(), c.delViejo()]).toEqual(["ChatSinComprobar", DEL_VIEJO]); // nada nuevo pedido
  }, 30_000);

  it("sin sesión no pregunta ni enseña nada", async () => {
    const c = await monta(() => AUSENTE);
    c.base.length = 0;
    await c.pasa(() => { c.mundo.yo = null; c.mundo.ruta = "/login"; });
    await c.pasa(() => { c.mundo.ruta = "/home"; });
    await c.abre();
    expect([c.panel(), c.preguntas(), c.delViejo(), c.cuentas.at(-1)]).toEqual([null, 0, [], 0]);
  }, 30_000);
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
  it("el interruptor general: apagar siempre; encender, solo si consta que el cierre está aplicado", () => {
    for (const listo of [true, false, null]) expect([listo, puedeCambiarElGeneral(true, listo)]).toEqual([listo, true]);
    expect([true, false, null].map((l) => puedeCambiarElGeneral(false, l))).toEqual([true, false, false]);
  });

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
