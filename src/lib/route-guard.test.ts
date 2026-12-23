import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";
import { decide, isApiPath, isPublicPath, isStaticFile, skipsSession, tieneError } from "./route-guard";
import { updateSession } from "./supabase/middleware";

// G-29 (D-208). El guard de rutas se conecta por primera vez, así que aquí está la tabla que
// pidió el orquestador: ruta × sesión → sirve / rebota con `next` exacto / redirige desde el
// login. Y las rutas que NO deben rebotar nunca: ficheros de public/, rutas de datos (los crons
// de Vercel y el de GitHub entran por ahí con su secreto), /track del cliente, /auth, etc.

type Fila = [ruta: string, sinSesion: string, conSesion: string];
const sirve = "sirve";
const rebota = (a: string) => "rebota→/login?next=" + encodeURIComponent(a);

const tabla: Fila[] = [
  // ruta                                          sin sesión                                   con sesión
  ["/",                                             rebota("/"),                                 sirve],
  ["/home",                                         rebota("/home"),                             sirve],
  ["/erp",                                          rebota("/erp"),                              sirve],
  ["/erp/review?issue=BELOW%20COST",                rebota("/erp/review?issue=BELOW%20COST"),    sirve],
  ["/timetracker",                                  rebota("/timetracker"),                      sirve],
  ["/recruiting/board",                             rebota("/recruiting/board"),                 sirve],
  ["/users",                                        rebota("/users"),                            sirve],
  // públicas: se sirven tal cual, con o sin sesión
  ["/track/abc",                                    sirve,                                       sirve],
  ["/track",                                        sirve,                                       sirve],
  ["/unsubscribe/AbCdEfGh12345678",                sirve,                                       sirve],
  ["/api/avisos-cliente/baja",                      sirve,                                       sirve],
  ["/api/cron/avisos-noche-antes/23",               sirve,                                       sirve],
  ["/auth/callback?code=x",                         sirve,                                       sirve],
  ["/auth/signout",                                 sirve,                                       sirve],
  ["/reset-password",                               sirve,                                       sirve],
  ["/no-access",                                    sirve,                                       sirve],
  ["/privacidad",                                   sirve,                                       sirve],
  ["/privacy",                                      sirve,                                       sirve],
  ["/privacidad-x",                                 rebota("/privacidad-x"),                     sirve],
  // rutas de datos: nunca rebotan (se autentican solas; una llamada sin sesión debe dar 401)
  ["/api/notion-summary",                           sirve,                                       sirve],
  ["/api/version",                                  sirve,                                       sirve],
  ["/api/cron/reprogramar-intertiendas?ensayo=1",   sirve,                                       sirve],
  ["/api/track/abc",                                sirve,                                       sirve],
  ["/timetracker/api/close-orphan-sessions",        sirve,                                       sirve],
  ["/timetracker/clock-in/api/roll-schedules",      sirve,                                       sirve],
  ["/timetracker/clock-in/api/roll-schedules?verify=1", sirve,                                   sirve],
  ["/timetracker/clock-in/api/cron",                sirve,                                       sirve],
  // los 6 ficheros de public/ (las imágenes las excluye ya el matcher; la regla las cubre igual)
  ["/clockin-sw.js",                                sirve,                                       sirve],
  ["/manifest.webmanifest",                         sirve,                                       sirve],
  ["/clockin-icon-192.png",                         sirve,                                       sirve],
  ["/clockin-icon-512.png",                         sirve,                                       sirve],
  ["/icon-maskable.svg",                            sirve,                                       sirve],
  ["/icon.svg",                                     sirve,                                       sirve],
  ["/favicon.ico",                                  sirve,                                       sirve],
  ["/_next/static/chunks/x.js",                     sirve,                                       sirve],
  ["/monitoring",                                   sirve,                                       sirve],
];

function resultado(d: ReturnType<typeof decide>): string {
  return d.kind === "next" ? sirve : "rebota→" + d.to;
}

describe("tabla del guard: ruta × sesión", () => {
  for (const [ruta, sin, con] of tabla) {
    it(`${ruta} · sin sesión → ${sin}`, () => {
      expect(resultado(decide(ruta, null, false))).toBe(sin);
    });
    it(`${ruta} · con sesión → ${con}`, () => {
      expect(resultado(decide(ruta, null, true))).toBe(con);
    });
  }
});

describe("ya dentro y pisando el login: a su next, saneado por safeNext (D-193)", () => {
  const casos: [next: string | null, destino: string][] = [
    ["/erp/review?issue=X", "/erp/review?issue=X"],
    ["/timetracker", "/timetracker"],
    [null, "/entrar"],
    ["", "/entrar"],
    ["/login", "/entrar"],           // bucle
    ["/login?next=/x", "/entrar"],   // bucle
    ["//evil.com", "/entrar"],       // protocol-relative: el navegador la lee como externa
    ["/\\evil.com", "/entrar"],
    ["https://evil.com/", "/entrar"],
    ["/%09/evil.com", "/%09/evil.com"], // codificado no es control: safeNext lo deja (D-193 miró el descodificado)
    ["/\t/evil.com", "/entrar"],     // control real
  ];
  for (const [next, destino] of casos) {
    it(`next=${JSON.stringify(next)} → ${destino}`, () => {
      expect(decide("/login", next, true)).toEqual({ kind: "redirect", to: destino });
    });
  }
  it("sin sesión, /login se sirve aunque traiga next", () => {
    expect(decide("/login?next=//evil.com", "//evil.com", false)).toEqual({ kind: "next" });
  });
});

describe("las 31 rutas de datos del repo caen bajo isApiPath o /auth", () => {
  it("cada route.ts de src/app", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const out: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f === "route.ts") out.push(p);
      }
    };
    walk(join(process.cwd(), "src/app"));
    expect(out.length).toBeGreaterThanOrEqual(31);
    // Páginas públicas servidas como HTML crudo por un route handler (sin el layout del hub): no son datos, pero sí públicas.
    const PAGINAS_HTML = new Set(["/posada", "/posada/no-encontrada"]);
    for (const p of out) {
      const ruta = "/" + p.replace(/\\/g, "/").split("src/app/")[1].replace(/\/route\.ts$/, "").replace(/\[[^\]]+\]/g, "x");
      expect(isApiPath(ruta) || ruta.startsWith("/auth/") || PAGINAS_HTML.has(ruta), ruta).toBe(true);
      expect(isPublicPath(ruta), ruta).toBe(true);
    }
  });
});

describe("ficheros estáticos: regla de extensión", () => {
  it("public/ entero se sirve", () => {
    for (const f of ["/clockin-sw.js", "/clockin-icon-192.png", "/icon-maskable.svg", "/manifest.webmanifest", "/favicon.ico"]) {
      expect(isStaticFile(f), f).toBe(true);
      expect(skipsSession(f), f).toBe(true);
    }
  });
  it("y ninguna página de la app cae en la regla", () => {
    for (const p of ["/", "/erp/product/123", "/track/abc-def", "/recruiting/board", "/timetracker/clock-in", "/home/users", "/erp/review"]) {
      expect(isStaticFile(p), p).toBe(false);
    }
  });
});

describe("updateSession sobre NextRequest, con getUser stubbeado (sin red)", () => {
  const req = (url: string) => new NextRequest(new URL(url, "http://localhost"));
  it("sin sesión en /erp/review?issue=X: 307 a /login con next exacto (ruta y query)", async () => {
    const res = await updateSession(req("/erp/review?issue=X"), { getUser: async () => false });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/login?next=" + encodeURIComponent("/erp/review?issue=X"));
  });
  it("con sesión en /home: sirve (no redirige)", async () => {
    const res = await updateSession(req("/home"), { getUser: async () => true });
    expect(res.headers.get("location")).toBeNull();
  });
  it("con sesión pisando /login?next=//evil.com: a /entrar, nunca fuera", async () => {
    const res = await updateSession(req("/login?next=//evil.com"), { getUser: async () => true });
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe("http://localhost/entrar");
  });
  it("con sesión pisando /login?next=/timetracker: a /timetracker, sin arrastrar la query", async () => {
    const res = await updateSession(req("/login?next=%2Ftimetracker"), { getUser: async () => true });
    expect(res.headers.get("location")).toBe("http://localhost/timetracker");
  });
  it("las rutas de datos y los ficheros ni preguntan por la sesión", async () => {
    let preguntas = 0;
    const getUser = async () => { preguntas++; return false; };
    for (const u of ["/api/notion-summary", "/timetracker/clock-in/api/roll-schedules?verify=1", "/timetracker/clock-in/api/cron", "/clockin-sw.js"]) {
      const res = await updateSession(req(u), { getUser });
      expect(res.headers.get("location"), u).toBeNull();
    }
    expect(preguntas).toBe(0);
  });
  it("/track/abc sin sesión se sirve (el cliente no tiene cuenta)", async () => {
    const res = await updateSession(req("/track/abc"), { getUser: async () => false });
    expect(res.headers.get("location")).toBeNull();
  });
});

// El error de un enlace de correo no se lo traga el login (D-263). El síntoma del dueño:
// «me manda el correo pero al ingresar solo me lleva al RTG Hub lobby y nada más». Con sesión
// en ese navegador, `/login?error=…` redirigía al hub antes de que la pantalla pudiera decirlo.
describe("con sesión, un /login que trae un error se sirve para que lo enseñe", () => {
  it("con sesión y ?error=: sirve, no redirige", () => {
    expect(decide("/login?error=Link%20expired", null, true)).toEqual({ kind: "next" });
  });

  it("con sesión y sin error: sigue redirigiendo al hub, como siempre", () => {
    expect(decide("/login", null, true)).toEqual({ kind: "redirect", to: "/entrar" });
    expect(decide("/login?next=%2Ftimetracker", "/timetracker", true)).toEqual({ kind: "redirect", to: "/timetracker" });
  });

  it("un error vacío no cuenta: no abre el login a quien ya entró", () => {
    expect(decide("/login?error=", null, true)).toEqual({ kind: "redirect", to: "/entrar" });
    expect(tieneError("/login?error=%20%20")).toBe(false);
  });

  it("solo mira la query de verdad, no un «error» metido en otro parámetro", () => {
    expect(tieneError("/login?next=%2Fhome%3Ferror%3Dx")).toBe(false);
    expect(tieneError("/login")).toBe(false);
  });

  it("y por el middleware real, con la sesión simulada y sin red", async () => {
    const res = await updateSession(new NextRequest(new URL("/login?error=missing_code", "http://localhost")), { getUser: async () => true });
    expect(res.headers.get("location")).toBeNull();
  });
});
