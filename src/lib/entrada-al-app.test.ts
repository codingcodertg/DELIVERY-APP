import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";
import { destinoAlEntrar } from "./auth-redirect";
import { destinoTrasCambio } from "./cambio-obligatorio";
import { MODULES } from "./constants";
import { appsDelHub, COOKIE_YA_ENTRO, destinoDeEntrada, entradaDeValor, guardaEntrada, tipoDeEntrada } from "./entrada-al-app";
import { guardaOrdenDelHub, leeOrdenDelHub } from "./orden-del-hub";
import type { PuertaDeDispositivo } from "./security/reglas";
import { updateSession, type DatosDeEntrada } from "./supabase/middleware";
import type { UserRole } from "./types";
import type { ClienteDePrefs } from "./user-prefs";

/** Cada persona elige a dónde cae al entrar (2026-12-23). */

const CHROME = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36";
const ESCRITORIO = CHROME + " RTGHub/1.9.0";
const APK = "Mozilla/5.0 (Linux; Android 14; wv) Chrome/140.0 Mobile Safari/537.36 RDZDeliveries/19";
const DE_FUERA = { "sec-fetch-site": "none", "sec-fetch-dest": "document" };

const quien = (role: UserRole, module_access: string[], elegida: string | null = null): DatosDeEntrada => ({ me: { role, module_access }, elegida });
const TODOS = ["deliveries", ...MODULES.map((m) => m.key)];

async function abre(url: string, o: { ua?: string; datos?: DatosDeEntrada | null; cabeceras?: Record<string, string>; cookie?: string; sesion?: boolean; debeCambiar?: boolean; puerta?: Partial<PuertaDeDispositivo>; entrada?: () => Promise<DatosDeEntrada | null> } = {}) {
  let leido = 0;
  const headers: Record<string, string> = { "user-agent": o.ua ?? CHROME, ...(o.cabeceras ?? DE_FUERA) };
  if (o.cookie) headers.cookie = o.cookie;
  const r = await updateSession(new NextRequest("https://hub.example" + url, { headers }), {
    getUser: async () => o.sesion !== false,
    debeCambiar: o.debeCambiar,
    gate: async () => null,
    dispositivo: async () => (o.puerta ?? null) as PuertaDeDispositivo | null,
    entrada: async () => { leido++; return o.entrada ? o.entrada() : o.datos ?? null; },
  });
  const l = r.headers.get("location");
  return { a: l ? l.replace("https://hub.example", "") : "(se sirve)", leido, marca: r.cookies.has(COOKIE_YA_ENTRO) };
}

describe("a dónde cae quien viene del login", () => {
  it("sin destino, con la raíz o con /home: a /entrar; un enlace concreto gana", () => {
    for (const n of [null, "", "/", "/home", "//evil.example", "https://evil.example"]) expect(destinoAlEntrar(n), String(n)).toBe("/entrar");
    for (const n of ["/?order=1", "/timetracker/payroll", "/home/ayuda", "/leads?x=1"]) expect(destinoAlEntrar(n)).toBe(n);
  });
  it("por defecto todos al menú del hub, sea cual sea el rol", async () => {
    for (const role of ["admin", "manager", "sales", "logistics", "accounting", "warehouse", "driver"] as const) {
      expect((await abre("/entrar", { datos: quien(role, TODOS) })).a, role).toBe("/home");
    }
  });
  it("con una app elegida, a esa app; Entregas, a la pantalla de su rol", async () => {
    expect((await abre("/entrar", { datos: quien("sales", ["leads"], "leads") })).a).toBe("/leads");
    expect((await abre("/entrar", { datos: quien("warehouse", ["deliveries"], "deliveries") })).a).toBe("/warehouse");
    expect((await abre("/entrar", { datos: quien("driver", ["deliveries"], "deliveries") })).a).toBe("/my-route");
  });
  it("si perdió el acceso, la app no existe o no se pudo leer: al menú", async () => {
    expect((await abre("/entrar", { datos: quien("sales", ["deliveries"], "leads") })).a).toBe("/home");
    expect((await abre("/entrar", { datos: quien("sales", TODOS, "app-que-no-existe") })).a).toBe("/home");
    expect((await abre("/entrar", { datos: null })).a).toBe("/home");
    expect((await abre("/entrar", { entrada: async () => { throw new Error("red"); } })).a).toBe("/home");
  });
  it("si la base tarda, no se queda esperando", async () => {
    expect((await abre("/entrar", { entrada: () => new Promise(() => undefined) })).a).toBe("/home");
  });
});

describe("el chofer en la app de Android: siempre a Mi ruta (el dueño, 2026-12-23), que es donde arrancan el GPS y el turno", () => {
  const TT = quien("driver", ["deliveries", "timetracker"], "timetracker");
  const ANDROID_WEB = APK.replace(" RDZDeliveries/19", "");
  const rol = (role: UserRole, extra: Partial<PuertaDeDispositivo> = {}) => ({ enforced: false, role, ...extra }) as Partial<PuertaDeDispositivo>;
  const colgada = () => new Promise<null>(() => undefined);
  it("después de la contraseña, elija lo que elija", async () => {
    for (const elegida of [null, "timetracker", "deliveries", "app-que-no-existe"]) {
      expect((await abre("/entrar", { ua: APK, datos: quien("driver", ["deliveries", "timetracker"], elegida) })).a, String(elegida)).toBe("/my-route");
    }
  });
  it("de punta a punta: login con la raíz o /home, y de ahí a Mi ruta, que se sirve", async () => {
    for (const next of ["/login", "/login?next=%2F", "/login?next=%2Fhome"]) {
      const uno = await abre(next, { ua: APK, datos: TT });
      expect(uno.a, next).toBe("/entrar");
      const dos = await abre(uno.a, { ua: APK, datos: TT });
      expect(dos.a, next).toBe("/my-route");
      expect(await abre(dos.a, { ua: APK, datos: TT }), next).toMatchObject({ a: "(se sirve)", leido: 0 });
    }
  });
  it("con contraseña temporal: primero a cambiarla, y al terminar a Mi ruta", async () => {
    const uno = await abre("/entrar", { ua: APK, datos: TT, debeCambiar: true });
    expect(uno).toMatchObject({ a: "/change-password?next=%2Fentrar", leido: 0 });
    const vuelve = destinoTrasCambio(new URL("https://hub.example" + uno.a).searchParams.get("next"));
    expect((await abre(vuelve, { ua: APK, datos: TT })).a).toBe("/my-route");
    expect((await abre("/my-route", { ua: APK, datos: TT, debeCambiar: true })).a, "y Mi ruta tampoco se salta esa puerta").toBe("/change-password?next=%2Fmy-route");
  });
  it("en la web, el teléfono sin la app o el escritorio: el menú, o lo que eligió", async () => {
    for (const ua of [CHROME, ANDROID_WEB, ESCRITORIO]) {
      expect((await abre("/entrar", { ua, datos: quien("driver", ["deliveries", "timetracker"]) })).a, ua).toBe("/home");
      expect((await abre("/entrar", { ua, datos: TT })).a, ua).toBe("/timetracker");
    }
  });
  it("los demás roles, en la misma app: el menú, o lo que eligieron", async () => {
    for (const role of ["admin", "manager", "sales", "logistics", "accounting", "warehouse"] as const) {
      expect((await abre("/entrar", { ua: APK, datos: quien(role, TODOS), puerta: rol(role) })).a, role).toBe("/home");
      expect((await abre("/entrar", { ua: APK, datos: quien(role, TODOS, "timetracker"), puerta: rol(role) })).a, role).toBe("/timetracker");
    }
  });
  it("un enlace, una notificación, F5 y el menú pedido a propósito se quedan donde estaban, sin bucles", async () => {
    for (const n of ["/?order=1", "/timetracker", "/home/ayuda", "/my-route"]) expect((await abre("/login?next=" + encodeURIComponent(n), { ua: APK, datos: TT })).a).toBe(n);
    for (const r of ["/home", "/home/personalizar", "/?order=1", "/timetracker", "/my-route"]) {
      for (const cabeceras of [DE_FUERA, { ...DE_FUERA, "sec-fetch-site": "same-origin" }, { ...DE_FUERA, "cache-control": "max-age=0" }]) {
        expect(await abre(r, { ua: APK, datos: TT, cabeceras }), r).toMatchObject({ a: "(se sirve)", leido: 0 });
      }
    }
  });
  it("si no se pudo leer el perfil, vale el rol que ya leyó la puerta de dispositivo; sin ninguno de los dos, el menú", async () => {
    for (const o of [{ datos: null }, { entrada: colgada }]) {
      expect((await abre("/entrar", { ua: APK, puerta: rol("driver"), ...o })).a).toBe("/my-route");
      expect((await abre("/entrar", { ua: APK, puerta: rol("sales"), ...o })).a).toBe("/home");
      expect((await abre("/entrar", { ua: APK, ...o })).a).toBe("/home");
      expect((await abre("/entrar", { ua: CHROME, puerta: rol("driver"), ...o })).a).toBe("/home");
    }
  });
  it("quien no tiene Entregas no va a Mi ruta: el menú, que lo lleva a /no-access si no tiene nada", async () => {
    expect((await abre("/entrar", { ua: APK, datos: quien("driver", []) })).a).toBe("/home");
    expect((await abre("/entrar", { ua: APK, datos: quien("driver", ["timetracker"], "timetracker") })).a).toBe("/timetracker");
  });
  it("las puertas se miran en /entrar y otra vez en Mi ruta, con el rol que tenga ahí", async () => {
    expect((await abre("/entrar", { ua: APK, datos: TT, sesion: false })).a).toBe("/login?next=%2Fentrar");
    const cerrado = rol("sales", { enforced: true, device_status: "pending", device_kind: "phone" });
    expect(await abre("/entrar", { ua: APK, datos: TT, puerta: cerrado })).toMatchObject({ a: "/device-blocked?motivo=no_autorizado&de=%2Fentrar", leido: 0 });
    expect((await abre("/my-route", { ua: APK, datos: TT, puerta: cerrado })).a).toBe("/device-blocked?motivo=no_autorizado&de=%2Fmy-route");
    expect((await abre("/my-route", { ua: APK, datos: TT, puerta: rol("sales", { web_blocked: true }) })).a).toBe("/timetracker?motivo=solo_telefono&de=%2Fmy-route");
  });
  it("Personalizar se lo dice como es, en los dos idiomas", () => {
    const f = readFileSync("src/components/profile/EligeLaEntrada.tsx", "utf8");
    expect(f).toContain("On the Android app you always start on My route, so the GPS and your shift start on their own. What you choose here is for the web and desktop.");
    expect(f).toContain("En la app de Android siempre entras a Mi ruta, para que el GPS y el turno arranquen solos. Lo que elijas aquí vale para la web y el escritorio.");
    expect(f).not.toMatch(/reopening it|al reabrirla/);
  });
});

describe("la dirección pelada, con la sesión viva (APK, PWA, el dominio tecleado)", () => {
  it("la oficina cae en el menú, o en su app", async () => {
    expect((await abre("/", { ua: APK, datos: quien("sales", ["deliveries"]) })).a).toBe("/home");
    expect((await abre("/", { datos: quien("admin", TODOS, "timetracker") })).a).toBe("/timetracker");
  });
  it("quien eligió Entregas y su pantalla ES la raíz: se sirve, sin dar vueltas", async () => {
    expect((await abre("/", { datos: quien("admin", TODOS, "deliveries") })).a).toBe("(se sirve)");
  });
  it("el chofer que reabre la APK se queda en Entregas, donde viven el turno y el GPS, elija lo que elija", async () => {
    expect((await abre("/", { ua: APK, datos: quien("driver", ["deliveries"]) })).a).toBe("(se sirve)");
    expect((await abre("/", { ua: APK, datos: quien("driver", ["deliveries", "timetracker"], "timetracker") })).a).toBe("(se sirve)");
    expect((await abre("/", { datos: quien("driver", ["deliveries"]) })).a, "en un navegador no hay GPS que cortar").toBe("/home");
  });
  it("Órdenes no se pierde: recargar, un enlace de la app, un marco, un ?order= o un navegador sin esas cabeceras", async () => {
    const datos = quien("admin", TODOS, "leads");
    for (const cabeceras of [
      { ...DE_FUERA, "cache-control": "max-age=0" }, { ...DE_FUERA, "cache-control": "no-cache" },
      { ...DE_FUERA, "sec-fetch-site": "same-origin" }, { ...DE_FUERA, "sec-fetch-site": "cross-site" },
      { ...DE_FUERA, "sec-fetch-dest": "iframe" }, { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty" }, {},
    ]) expect(await abre("/", { datos, cabeceras: cabeceras as Record<string, string> }), JSON.stringify(cabeceras)).toMatchObject({ a: "(se sirve)", leido: 0 });
    expect(await abre("/?order=1", { datos })).toMatchObject({ a: "(se sirve)", leido: 0 });
    expect((await abre("/", { datos: null })).a, "sin poder leer quién es, como siempre").toBe("(se sirve)");
  });
});

describe("el menú se puede abrir a mano, y el escritorio", () => {
  const datos = quien("admin", TODOS, "timetracker");
  it("/home es siempre el menú en la web y en el teléfono", async () => {
    for (const ua of [CHROME, APK]) expect(await abre("/home", { ua, datos })).toMatchObject({ a: "(se sirve)", leido: 0 });
  });
  it("el escritorio arranca en /home: la primera vez va a la app y queda marcado; después, /home es el menú", async () => {
    expect(await abre("/home", { ua: ESCRITORIO, datos })).toMatchObject({ a: "/timetracker", marca: true });
    expect(await abre("/home", { ua: ESCRITORIO, datos, cookie: COOKIE_YA_ENTRO + "=1" })).toMatchObject({ a: "(se sirve)", leido: 0 });
    expect(await abre("/home", { ua: ESCRITORIO, datos: quien("sales", TODOS) })).toMatchObject({ a: "(se sirve)", marca: true });
    expect(await abre("/entrar", { ua: ESCRITORIO, datos })).toMatchObject({ a: "/timetracker", marca: true });
  });
  it("una pestaña restaurada no se toca, ni la de Órdenes", async () => {
    for (const r of ["/", "/leads", "/timetracker/payroll"]) expect(await abre(r, { ua: ESCRITORIO, datos })).toMatchObject({ a: "(se sirve)", leido: 0 });
  });
  it("la app elegida que rebota a su gente a /home termina en el menú, no en un bucle", async () => {
    const uno = await abre("/home", { ua: ESCRITORIO, datos });
    expect(uno.a).toBe("/timetracker");
    expect((await abre("/home", { ua: ESCRITORIO, datos, cookie: COOKIE_YA_ENTRO + "=1" })).a).toBe("(se sirve)");
  });
});

describe("las puertas van antes", () => {
  const datos = quien("sales", TODOS, "leads");
  it("sin sesión, al login; con contraseña temporal, a cambiarla", async () => {
    expect((await abre("/entrar", { sesion: false, datos })).a).toBe("/login?next=%2Fentrar");
    expect((await abre("/", { sesion: false, datos })).a).toBe("/login?next=%2F");
    expect(await abre("/entrar", { debeCambiar: true, datos })).toMatchObject({ a: "/change-password?next=%2Fentrar", leido: 0 });
    expect(await abre("/", { debeCambiar: true, datos })).toMatchObject({ a: "/change-password?next=%2Fentrar", leido: 0 });
  });
  it("dispositivo sin aprobar: bloqueado; web cerrada para su rol: bloqueada", async () => {
    const r = await abre("/entrar", { datos, puerta: { enforced: true, role: "sales", device_status: "pending", device_kind: "browser" } as Partial<PuertaDeDispositivo> });
    expect(r.a).toContain("/device-blocked"); expect(r.leido).toBe(0);
    const w = await abre("/", { datos, puerta: { web_blocked: true, role: "sales" } as Partial<PuertaDeDispositivo> });
    expect(w.a).toContain("/web-blocked"); expect(w.leido).toBe(0);
  });
  it("en un teléfono que solo abre Time Tracker: la app elegida que no se puede abrir cae en el menú", async () => {
    const puerta = { enforced: true, role: "sales", device_status: "approved", device_kind: "phone", visit_open: false } as Partial<PuertaDeDispositivo>;
    for (const r of ["/entrar", "/"]) {
      expect((await abre(r, { ua: APK, puerta, datos })).a).toBe("/home");
      expect((await abre(r, { ua: APK, puerta, datos: quien("sales", TODOS, "timetracker") })).a).toBe("/timetracker");
    }
  });
});

describe("nunca se sirve / con la decisión tomada para /entrar", () => {
  const telefono = (role: UserRole, extra: Partial<PuertaDeDispositivo> = {}) => ({ enforced: true, role, device_status: "approved", device_kind: "phone", visit_open: false, ...extra }) as Partial<PuertaDeDispositivo>;
  const colgada = () => new Promise<null>(() => undefined);
  it("teléfono restringido y sin poder leer quién es (fallo o lectura colgada): rebota como antes, no ve Entregas", async () => {
    for (const puerta of [telefono("sales"), { web_blocked: true, role: "sales" } as Partial<PuertaDeDispositivo>]) {
      expect((await abre("/", { ua: APK, puerta, datos: null })).a).toBe("/timetracker?motivo=solo_telefono&de=%2F");
      expect((await abre("/", { ua: APK, puerta, entrada: colgada })).a).toBe("/timetracker?motivo=solo_telefono&de=%2F");
    }
  });
  it("navegador de computadora con la web bloqueada: a /web-blocked, con la lectura fallida o colgada", async () => {
    const puerta = { web_blocked: true, role: "sales" } as Partial<PuertaDeDispositivo>;
    for (const o of [{ datos: null }, { entrada: colgada }]) {
      expect((await abre("/", { puerta, ...o })).a).toBe("/web-blocked?motivo=solo_escritorio&de=%2F");
    }
  });
  it("y el rebote no da vueltas: su destino se sirve", async () => {
    expect((await abre("/timetracker?motivo=solo_telefono&de=%2F", { ua: APK, puerta: telefono("sales"), entrada: colgada })).a).toBe("(se sirve)");
  });
  it("con permiso sigue entrando: sin regla, o en un equipo aprobado de computadora", async () => {
    for (const o of [{ datos: null }, { entrada: colgada }]) {
      expect((await abre("/", { ua: APK, ...o })).a).toBe("(se sirve)");
      expect((await abre("/", { puerta: telefono("sales", { device_kind: "browser" }), ...o })).a).toBe("(se sirve)");
    }
  });
  it("el chofer con mala señal se queda en Entregas, con su GPS, aunque la regla esté encendida", async () => {
    for (const puerta of [undefined, telefono("driver"), telefono("driver", { device_status: "pending" })]) {
      for (const o of [{ datos: null }, { entrada: colgada }, { datos: quien("driver", ["deliveries"]) }]) {
        expect((await abre("/", { ua: APK, puerta, ...o })).a).toBe("(se sirve)");
      }
    }
  });
});

describe("solo rutas de una lista cerrada", () => {
  it("una URL guardada, o cualquier cosa rara, vale como «menú»", () => {
    for (const e of ["https://evil.example", "//evil.example", "/timetracker", "constructor", "", 3, null, ["leads"]]) expect(entradaDeValor({ entrada: e })).toBeNull();
    for (const v of [null, "leads", ["leads"], {}]) expect(entradaDeValor(v)).toBeNull();
    expect(entradaDeValor({ modules: ["a"], entrada: "leads" })).toBe("leads");
  });
  it("todo destino posible es una ruta interna y no es el login ni /entrar", () => {
    for (const role of ["admin", "sales", "driver", "warehouse", "logistics"] as const) for (const app of appsDelHub({ role, module_access: TODOS })) {
      const d = destinoDeEntrada({ role, module_access: TODOS }, app.key);
      expect(d, app.key).toMatch(/^\/(?!\/)/);
      expect(["/entrar", "/login"]).not.toContain(d);
    }
  });
  it("el Notification Center se ofrece a todos, y solo la tarjeta del admin habla de quién recibe qué (2026-12-28)", () => {
    for (const role of ["admin", "manager", "sales", "accounting", "logistics", "warehouse", "driver"] as const) {
      expect(destinoDeEntrada({ role, module_access: ["deliveries"] }, "notification-center"), role).toBe("/home/notificaciones");
      const tarjeta = appsDelHub({ role, module_access: ["deliveries"] }).find((a) => a.key === "notification-center")!;
      expect(/who gets what/.test(tarjeta.desc_en), role).toBe(role === "admin");
    }
  });
  it("tipoDeEntrada no mira nada que no sea la raíz, /home o /entrar", () => {
    expect(tipoDeEntrada("/leads", "", new Headers({ ...DE_FUERA, "user-agent": CHROME }), false)).toBeNull();
  });
});

describe("la fila hub_order guarda las dos mitades", () => {
  const base = (value: unknown, falla = false) => {
    const estado = { value };
    const cliente = { from: () => ({
      select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => (falla ? { data: null, error: { message: "red" } } : { data: estado.value ? { value: estado.value } : null, error: null }) }) }) }),
      upsert: (f: { value: unknown }) => { estado.value = f.value; return { select: async () => ({ data: [{ user_id: "u" }], error: null }) }; },
    }) } as unknown as ClienteDePrefs;
    return { estado, cliente };
  };
  it("elegir la app conserva el orden, y ordenar conserva la app", async () => {
    const { estado, cliente } = base({ modules: ["b", "a"] });
    expect(await guardaEntrada(cliente, "u", "leads")).toBe(true);
    expect(estado.value).toEqual({ modules: ["b", "a"], entrada: "leads" });
    expect(await guardaOrdenDelHub(cliente, "u", ["a", "b"], () => undefined)).toBe(true);
    expect(estado.value).toEqual({ modules: ["a", "b"], entrada: "leads" });
    expect(await guardaEntrada(cliente, "u", null)).toBe(true);
    expect(estado.value).toEqual({ modules: ["a", "b"] });
  });
  it("si no se pudo leer la fila no se escribe encima", async () => {
    const { estado, cliente } = base({ modules: ["b"] }, true);
    expect(await guardaEntrada(cliente, "u", "leads")).toBe(false);
    expect(await guardaOrdenDelHub(cliente, "u", ["z"], () => undefined)).toBe(false);
    expect(estado.value).toEqual({ modules: ["b"] });
  });
  it("una fila que solo tiene la app de entrada no tapa el orden que había en el navegador", async () => {
    expect(await leeOrdenDelHub(base({ entrada: "leads" }).cliente, "u", () => JSON.stringify({ modules: ["c"] }))).toEqual(["c"]);
  });
});
