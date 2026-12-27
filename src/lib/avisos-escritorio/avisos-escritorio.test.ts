import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));
import { avisaAlEscritorio } from "@/lib/avisos-escritorio/servidor";
import { EVENTO_DE_AVISO, REPETIDO_MS, creaRepetidos, esIFloorDeEscritorio, leeAviso, puedePreguntarExencion, quienAbre, sePuedeEnsenar, sesionAbiertaEn, type Respuesta } from "@/lib/avisos-escritorio/oyente";

const O = "https://hub.test";
const token = (seg: number) => "x." + btoa(JSON.stringify({ amr: [{ method: "password", timestamp: seg }] })) + ".y";

describe("a quién le toca", () => {
  it("iFloor para Windows sí; un navegador, la de Android y el cliente de Time Tracker no", () => {
    const con = (userAgent: string, ttDesktop?: unknown) => esIFloorDeEscritorio({ navigator: { userAgent }, ttDesktop });
    expect(con("Mozilla/5.0 Chrome/130 RTGHub/1.7.6")).toBe(true);
    expect(con("Mozilla/5.0 Chrome/130 RDZHub/1.2.0")).toBe(true);
    expect(con("Mozilla/5.0 Chrome/130")).toBe(false);
    expect(con("Mozilla/5.0 Chrome/130 RTGHub/1.7.6", {})).toBe(false);
    expect(esIFloorDeEscritorio(undefined)).toBe(false);
  });
});

describe("lo que llega", () => {
  it("un mensaje del chat y una orden llevan su pantalla exacta", () => {
    expect(leeAviso({ t: "iFloor Chat", b: "x", u: "/home/chat?c=1&m=2", g: "chat:1" }, O)).toEqual({ titulo: "iFloor Chat", cuerpo: "x", ruta: "/home/chat?c=1&m=2", tag: "chat:1" });
    expect(leeAviso({ t: "a", b: "b", u: "/?order=9" }, O)?.ruta).toBe("/?order=9");
  });
  it("una dirección de fuera, de la API o rara acaba en el inicio", () => {
    for (const u of ["https://otro.com/x", "//otro.com", "/.//otro.com", "javascript:alert(1)", "/api/x", "/auth/signout", 5, null]) expect(leeAviso({ t: "a", b: "b", u }, O)?.ruta, String(u)).toBe("/");
  });
  it("sin texto o sin forma, nada; con saltos o largo, se limpia", () => {
    for (const x of [null, "a", {}, { t: "  ", b: "" }, { t: 1, b: {} }]) expect(leeAviso(x, O)).toBeNull();
    const a = leeAviso({ t: "a\n\tb", b: "z".repeat(900) }, O)!;
    expect(a.titulo).toBe("a b");
    expect(a.cuerpo).toHaveLength(180);
  });
  it("un envío repetido no suena dos veces; otro mensaje de la misma conversación sí, y lo mismo mucho después también", () => {
    let t = 0;
    const rep = creaRepetidos(() => t);
    const a = (m: string) => leeAviso({ t: "a", b: "b", u: "/home/chat?c=1&m=" + m, g: "chat:1" }, O)!;
    expect([rep(a("1")), rep(a("1")), rep(a("2"))]).toEqual([false, true, false]);
    t = REPETIDO_MS;
    expect(rep(a("1"))).toBe(false);
  });
});

describe("sin sesión no hay avisos, y a las 8 PM tampoco", () => {
  const tarde = new Date("2026-12-28T02:30:00Z"); // 20:30 en la tienda
  const manana = Date.parse("2026-12-27T14:00:00Z") / 1000;
  const puede = (s: { id: string; token: string } | null | undefined, exento: boolean | null, ahora: Date) => sePuedeEnsenar({ yo: "u", sesion: async () => s, exento: () => exento, ahora });
  it("sin sesión, sin saberlo, o con otra persona: no", async () => {
    const dia = new Date("2026-12-27T18:00:00Z");
    for (const s of [null, undefined, { id: "otra", token: token(manana) }]) expect(await puede(s, true, dia)).toBe(false);
    expect(await puede({ id: "u", token: token(manana) }, null, dia)).toBe(true);
  });
  it("pasado el corte solo quien está exento o quien entró después", async () => {
    const vieja = { id: "u", token: token(manana) };
    expect(await puede(vieja, false, tarde)).toBe(false);
    expect(await puede(vieja, null, tarde)).toBe(false);
    expect(await puede(vieja, true, tarde)).toBe(true);
    expect(await puede({ id: "u", token: token(Date.parse("2026-12-28T02:10:00Z") / 1000) }, false, tarde)).toBe(true);
  });
  it("nunca se pregunta la exención pasado el corte, salvo en una página que cargó después", () => {
    const vieja = token(manana), carga = (s: string) => Date.parse(s);
    expect(puedePreguntarExencion({ token: vieja, cargadaEn: carga("2026-12-27T15:00:00Z"), ahora: new Date("2026-12-27T18:00:00Z") })).toBe(true);
    expect(puedePreguntarExencion({ token: vieja, cargadaEn: carga("2026-12-27T15:00:00Z"), ahora: tarde })).toBe(false);
    expect(puedePreguntarExencion({ token: vieja, cargadaEn: carga("2026-12-28T02:20:00Z"), ahora: tarde })).toBe(true);
  });
  it("lee cuándo se abrió la sesión, y un token raro no lanza", () => {
    expect(sesionAbiertaEn(token(manana))?.getTime()).toBe(manana * 1000);
    for (const x of ["", "a.b.c", "x." + btoa("{}") + ".y"]) expect(sesionAbiertaEn(x)).toBeNull();
  });
});

describe("al tocarlo", () => {
  const r = (id: string, delante: boolean, puede: Respuesta["puede"]): Respuesta => ({ id, delante, puede });
  it("la página que está delante y puede; si está ocupada o minimizada, ventana aparte", () => {
    expect(quienAbre([r("a", true, "menu")])).toBe("a");
    expect(quienAbre([r("a", true, "no")])).toBeNull();
    expect(quienAbre([r("a", false, "exacta")])).toBeNull();
    expect(quienAbre([r("a", false, "exacta"), r("b", true, "menu"), r("c", true, "aqui")])).toBe("c");
  });
});

describe("el servidor", () => {
  const red = vi.fn(async (_u: string, _i?: RequestInit) => new Response("", { status: 202 }));
  beforeEach(() => { red.mockClear(); vi.stubGlobal("fetch", red); vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://base.test"); vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "llave"); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("emite al tema privado de esa persona, y nada más", async () => {
    await avisaAlEscritorio("u1", { title: "T", body: "b".repeat(900), url: "/home/chat?c=1&m=2", tag: "chat:1" });
    expect(red).toHaveBeenCalledTimes(1);
    expect(red.mock.calls[0][0]).toBe("http://base.test/realtime/v1/api/broadcast");
    const { messages } = JSON.parse(String(red.mock.calls[0][1]?.body));
    expect(messages).toEqual([{ topic: "chat:u:u1", event: EVENTO_DE_AVISO, private: true, payload: { t: "T", b: "b".repeat(180), u: "/home/chat?c=1&m=2", g: "chat:1" } }]);
  });
  it("sin red no lanza", async () => {
    const calla = vi.spyOn(console, "error").mockImplementation(() => undefined);
    red.mockRejectedValueOnce(new Error("red"));
    await expect(avisaAlEscritorio("u1", { title: "T", body: "b" })).resolves.toBeUndefined();
    calla.mockRestore();
  });
  it("la llaman los dos caminos que hacen sonar los teléfonos, después de mirar si la cuenta está apagada", () => {
    for (const f of ["src/lib/push-de-avisos-servidor.ts", "src/lib/clockin/notify.ts"]) {
      const s = readFileSync(f, "utf8");
      expect(s.indexOf("avisaAlEscritorio(userId"), f).toBeGreaterThan(s.indexOf("await cuentaApagada(userId)"));
    }
  });
});
