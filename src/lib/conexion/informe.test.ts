import { afterEach, describe, expect, it, vi } from "vitest";
import { queHacerCon, quienSoy } from "./envio";
import { huellaDelDiagnostico, limpiaDiagnostico, rutaSinFichas, textoDelDiagnostico, TOPES } from "./informe";

const AHORA = Date.parse("2027-01-01T18:00:00Z");
const crudo = (o: Record<string, unknown> = {}) => ({
  usuario: "u1", tipo: "app", ruta: "/timetracker", version: "1.54.0", componente: "error.tsx", mensaje: "x is not a function", pila: "TypeError: x\n at a (b.js:1:1)",
  sondas: [{ quien: "sitio", r: "ok", ms: 80, http: 200 }, { quien: "cloudflare", r: "fallo", ms: 12 }], intentos: 1, escritorio: true, cuando: "2027-01-01T17:59:00Z", ...o,
});

describe("el diagnóstico", () => {
  it("dice que es automático, a quién le pasó y qué contestó cada prueba", () => {
    const t = textoDelDiagnostico(limpiaDiagnostico(crudo(), AHORA)!, { nombre: "Ana Demo" });
    expect(t).toMatch(/^AUTOMATIC REPORT\./);
    expect(t).toContain("nadie lo escribió");
    expect(t).toContain("Happened to: Ana Demo");
    expect(t).toContain("Our server: answered (HTTP 200) in 80 ms");
    expect(t).toContain("Internet (Cloudflare): no answer in 12 ms");
    expect(t).toContain("desktop app");
    expect(textoDelDiagnostico(limpiaDiagnostico(crudo(), AHORA)!, { nombre: "Jefa", viendoComo: "Ana" })).toContain("Jefa (admin, viewing as Ana)");
  });
  it("sin correos, tokens, ids ni query strings; y nunca pasa del tope de la base", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const d = limpiaDiagnostico(crudo({ mensaje: "falló para ana@demo.example " + jwt, ruta: "/orders/12345/3f2b8c1e-1111-4222-8333-444455556666?q=secreto", pila: "z".repeat(20_000) }), AHORA)!;
    const t = textoDelDiagnostico(d, { nombre: "A".repeat(5000) });
    expect(t).not.toContain("ana@demo.example");
    expect(t).not.toContain(jwt);
    expect(t).not.toContain("secreto");
    expect(d.ruta).toBe("/orders/:id/:id");
    expect(t.length).toBeLessThanOrEqual(4_900);
  });
  it("lo que no cuadra no entra", () => {
    for (const malo of [null, 7, {}, crudo({ tipo: "otro" }), crudo({ cuando: "ayer" }), crudo({ cuando: "2027-01-02T18:00:00Z" }), crudo({ cuando: new Date(AHORA - TOPES.edadMs - 1).toISOString() }), crudo({ mensaje: "" })]) {
      expect(limpiaDiagnostico(malo, AHORA)).toBeNull();
    }
    expect(limpiaDiagnostico(crudo({ sondas: [{ quien: "otro", r: "ok" }, { quien: "sitio", r: "<b>" }, 3], version: "<script>" }), AHORA)).toMatchObject({ sondas: [], version: "?" });
  });
  it("la huella: la misma falla es la misma; un servidor caído es uno solo en toda la app", () => {
    const h = (o: object) => huellaDelDiagnostico({ tipo: "app", ruta: "/a", mensaje: "m", pila: "", ...o } as never);
    expect(h({})).toBe(h({}));
    expect(h({})).not.toBe(h({ mensaje: "otra cosa" }));
    expect(h({ tipo: "servidor" })).toBe(h({ tipo: "servidor", ruta: "/b", mensaje: "z" }));
    expect(rutaSinFichas("/timetracker/team")).toBe("/timetracker/team");
  });
});

describe("de quién es", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
  it("el mismo id que ve el servidor (el `sub` de la sesión), con la cookie en trozos como la deja Supabase", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abc.supabase.co");
    const id = "3f2b8c1e-1111-4222-8333-444455556666", b64 = (s: string) => Buffer.from(s).toString("base64url");
    const v = "base64-" + b64(JSON.stringify({ access_token: `x.${b64(JSON.stringify({ sub: id }))}.y` }));
    vi.stubGlobal("document", { cookie: `a=1; sb-abc-auth-token.0=${v.slice(0, 50)}; sb-abc-auth-token.1=${v.slice(50)}` });
    expect(quienSoy()).toBe(id);
    vi.stubGlobal("document", { cookie: "a=1" });
    expect(quienSoy()).toBeNull();
  });
});

describe("lo guardado en el equipo", () => {
  const p = { usuario: "u1", cuando: new Date(AHORA - 60_000).toISOString() };
  it("solo lo manda la misma persona; con otra dentro se tira, y sin sesión espera", () => {
    expect(queHacerCon(p, "u1", AHORA)).toBe("envia");
    expect(queHacerCon(p, "u2", AHORA)).toBe("tira");
    expect(queHacerCon(p, null, AHORA)).toBe("espera");
    expect(queHacerCon({ ...p, usuario: null }, "u1", AHORA)).toBe("tira");
    expect(queHacerCon(p, "u1", AHORA + TOPES.edadMs)).toBe("tira");
    expect(queHacerCon({ ...p, cuando: "x" }, "u1", AHORA)).toBe("tira");
  });
});
