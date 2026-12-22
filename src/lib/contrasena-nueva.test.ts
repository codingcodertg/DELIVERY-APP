import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ContrasenaNueva, TarjetaDeContrasena } from "@/components/ContrasenaNueva";
import { contrasenaEscrita, leeRespuestaDeContrasena, mensajeDeRechazo } from "@/lib/contrasena-nueva";

// «Poner contraseña nueva»: el admin la escribe o la deja en blanco (el dueño, 2026-12-22). La ruta, en
// `cambio-obligatorio-rutas.test.ts`; aquí, lo que se decide sin red, lo que se pinta y quién monta el panel.

const idioma = vi.hoisted(() => ({ es: false }));
vi.mock("@/lib/prefs", () => ({ usePrefs: () => ({ t: (en: string, es: string) => (idioma.es ? es : en), lang: idioma.es ? "es" : "en" }) }));

const en = (a: string) => a;
const es = (_a: string, b: string) => b;
const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");

describe("lo que se decide sin red", () => {
  it("en blanco se genera; escrita, sin espacios en los extremos y con el mínimo de 8", () => {
    expect(contrasenaEscrita("")).toEqual({ escrita: null, fallo: null });
    expect(contrasenaEscrita("   ")).toEqual({ escrita: null, fallo: null });
    expect(contrasenaEscrita(" camion-azul ")).toEqual({ escrita: "camion-azul", fallo: null });
    expect(contrasenaEscrita(" camion7 ").fallo).toBe("corta");
  });

  it("lee las tres respuestas del servidor, y nada raro pasa por éxito", () => {
    expect(leeRespuestaDeContrasena(true, { ok: true, password: "Generada-1" })).toEqual({ ok: true, password: "Generada-1" });
    expect(leeRespuestaDeContrasena(true, { ok: true, typed: true })).toEqual({ ok: true, escrita: true });
    expect(leeRespuestaDeContrasena(false, { error: "x", codigo: "debil", motivos: ["pwned"] })).toEqual({ ok: false, error: "x", codigo: "debil", motivos: ["pwned"] });
    expect(leeRespuestaDeContrasena(true, {}).ok).toBe(false);
    expect(leeRespuestaDeContrasena(false, null).ok).toBe(false);
  });

  it("el rechazo se dice en los dos idiomas, con el motivo", () => {
    expect(mensajeDeRechazo({ codigo: "corta" }, es)).toBe("Usa al menos 8 caracteres.");
    expect(mensajeDeRechazo({ codigo: "debil", motivos: ["pwned"] }, en)).toBe("That password is too weak: it appears in a list of leaked passwords. Try another one.");
    expect(mensajeDeRechazo({ codigo: "debil", motivos: ["pwned"] }, es)).toBe("Esa contraseña es demasiado débil: aparece en una lista de contraseñas filtradas. Prueba con otra.");
    expect(mensajeDeRechazo({ error: "Only admins can reset passwords." }, es)).toBe("Only admins can reset passwords.");
    expect(mensajeDeRechazo({}, en)).toBe("The password could not be saved. Try again.");
  });
});

describe("lo que se pinta", () => {
  const nada = () => {};
  const panel = () => renderToStaticMarkup(createElement(ContrasenaNueva, { nombre: "Ana Prueba", guardar: async () => ({ ok: true as const, escrita: true as const }), onCerrar: nada }));

  it("el panel abierto: el campo con su ojo, la regla, en blanco se genera, y la consecuencia junto a los botones", () => {
    idioma.es = false;
    const h = panel();
    expect(h).toContain('type="password"');
    expect(h).toContain('autoComplete="new-password"');
    expect(h).toContain('aria-label="Show password"');
    expect(h).toContain("At least 8 characters. Leave blank to generate one. Spaces at the start or end are removed.");
    expect(h).toContain("current password stops working immediately.");
    expect(h).toContain("Save password");
    expect(h).toContain("Cancel");
    idioma.es = true;
    const e = panel();
    expect(e).toContain("En blanco se genera sola.");
    expect(e).toContain("deja de servir de inmediato.");
    idioma.es = false;
  });

  it("la generada se enseña con Copiar; la escrita solo se confirma", () => {
    const g = renderToStaticMarkup(createElement(TarjetaDeContrasena, { nombre: "Ana Prueba", resultado: { ok: true, password: "Generada-1" }, onCerrar: nada }));
    expect(g).toContain("Generada-1");
    expect(g).toContain("Shown once.");
    expect(g).toContain("Copy");
    const e = renderToStaticMarkup(createElement(TarjetaDeContrasena, { nombre: "Ana Prueba", resultado: { ok: true, escrita: true }, onCerrar: nada }));
    expect(e).toContain("The password you typed is set for Ana Prueba.");
    expect(e).toContain("choose their own the next time they sign in");
    expect(e).not.toContain("Copy");
  });
});

describe("las dos pantallas montan el mismo panel, con la persona como key", () => {
  const dialogo = leer("src/components/UserDialog.tsx");
  const expediente = leer("src/app/recruiting/(recruiting)/employees/page.tsx");
  const proveedor = leer("src/lib/data-provider.tsx");

  it("Usuarios y el expediente", () => {
    expect(dialogo).toContain("<ContrasenaNueva key={u.id}");
    expect(dialogo).toContain("guardar={(password) => resetUserPassword(u.id, password)}");
    expect(expediente).toContain("<ContrasenaNueva key={persona.id}");
    expect(expediente).toContain("JSON.stringify({ id: persona.profile_id, password })");
  });

  it("un rechazo con código no se informa como falla de la app", () => {
    expect(proveedor).toContain('if (!res.ok && !data.codigo) informarErrorDeEscritura("api /api/reset-password"');
  });
});
