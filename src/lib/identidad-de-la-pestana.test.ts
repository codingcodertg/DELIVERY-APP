import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aDondeTrasElCambio, comparaIdentidad, escribe, identidadDeLaCookie } from "@/lib/identidad-de-la-pestana";

const CLAVE = "sb-abc-auth-token";
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const sesion = (sub: string) => JSON.stringify({ access_token: `x.${b64(JSON.stringify({ sub }))}.y`, user: { full_name: "Ñandú 日本" } });
const cookie = (sub: string) => `${CLAVE}=base64-${b64(sesion(sub))}`;

describe("de quién es la sesión, según la cookie", () => {
  it("entera, en trozos desordenados y sin codificar", () => {
    expect(identidadDeLaCookie(`a=1; ${cookie("ana")}; b=2`, CLAVE)).toBe("ana");
    const v = "base64-" + b64(sesion("beto"));
    expect(identidadDeLaCookie(`${CLAVE}.1=${v.slice(40)}; ${CLAVE}.0=${v.slice(0, 40)}`, CLAVE)).toBe("beto");
    expect(identidadDeLaCookie(`${CLAVE}=${encodeURIComponent(sesion("ana"))}`, CLAVE)).toBe("ana");
  });
  it("sin cookie, o solo la de otro proyecto o la del verificador: nadie", () => {
    for (const c of ["", "a=1", cookie("ana").replace("abc", "otro"), `${CLAVE}-code-verifier=zzz`, `${CLAVE}=`]) expect(identidadDeLaCookie(c, CLAVE), c).toBeNull();
  });
  it("a medio escribir o rota: no se sabe, y no se decide nada", () => {
    for (const c of [`${CLAVE}=base64-%%%`, `${CLAVE}.1=${b64(sesion("ana")).slice(30)}`]) expect(identidadDeLaCookie(c, CLAVE), c).toBeUndefined();
    expect(comparaIdentidad({ nacio: "ana", ahora: undefined, publica: false })).toBe("igual");
  });
});

describe("qué se hace", () => {
  it("la misma persona, aunque se renueve su sesión: nada", () => {
    expect(comparaIdentidad({ nacio: "ana", ahora: "ana", publica: false })).toBe("igual");
  });
  it("otra persona, o nadie: se tapa", () => {
    expect(comparaIdentidad({ nacio: "ana", ahora: "beto", publica: false })).toBe("cambio");
    expect(comparaIdentidad({ nacio: "ana", ahora: null, publica: false })).toBe("cambio");
  });
  it("entrar, o una página pública: la página pasa a ser de quien esté, sin taparse", () => {
    expect(comparaIdentidad({ nacio: null, ahora: "ana", publica: true })).toBe("adopta");
    expect(comparaIdentidad({ nacio: "ana", ahora: null, publica: true })).toBe("adopta");
    expect(comparaIdentidad({ nacio: undefined, ahora: "ana", publica: false })).toBe("adopta");
  });
  it("con alguien, a la portada de la app y no a la ficha de antes; sin nadie, a entrar y luego donde estaba", () => {
    expect(aDondeTrasElCambio("beto", "/recruiting/candidates/9")).toBe("/recruiting");
    expect(aDondeTrasElCambio("beto", "/routes")).toBe("/");
    expect(aDondeTrasElCambio("beto", "/home/chat")).toBe("/home");
    expect(aDondeTrasElCambio(null, "/home/chat", "?c=1")).toBe("/login?next=%2Fhome%2Fchat%3Fc%3D1");
  });
  it("qué es escribir", () => {
    expect([undefined, "get", "HEAD", "POST", "patch", "DELETE", "PUT"].map(escribe)).toEqual([false, false, false, true, true, true, true]);
  });
});

describe("cómo está puesto", () => {
  const lib = readFileSync("src/lib/identidad-de-la-pestana.ts", "utf8");
  it("por el canal no viaja quién es, y no hay reloj ni peticiones propias", () => {
    expect(lib).toContain('type Mensaje = { t: "comprueba" | "pregunta" | "ocupada"; de: string };');
    expect(lib).toContain("de: YO }");
    expect(lib).not.toContain("setInterval");
    expect(lib).not.toMatch(/[^.\w]fetch\(/);
  });
  it("en el layout raíz; y las dos puertas de «Entrar como» avisan si otra pestaña tiene algo sin guardar", () => {
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("<VigilaLaIdentidad />");
    for (const f of ["SwitchUserPanel", "UserDialog"]) expect(readFileSync(`src/components/${f}.tsx`, "utf8")).toContain("await otraTieneAlgoSinGuardar()");
  });
});
