import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { idDelDispositivo } from "./identidad";
import { dispositivoDeLaPeticion } from "./reglas";

/** Sin id no hay avisos (`dispositivoQueSeApunta`): todo teléfono bueno tiene que mandar uno que el servidor acepte. */
describe("el id de este dispositivo llega al servidor", () => {
  const ventana = (crypto: object, localStorage?: object) => ({ document: { cookie: "" }, crypto, localStorage }) as unknown as Window & { document: { cookie: string } };
  it.each([
    ["hoy", { randomUUID: () => crypto.randomUUID() }],
    ["un WebView viejo, sin randomUUID", { getRandomValues: (a: Uint8Array<ArrayBuffer>) => crypto.getRandomValues(a) }],
  ])("%s", (_n, c) => {
    const w = ventana(c), id = idDelDispositivo(w);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(dispositivoDeLaPeticion({ cabecera: null, cookie: w.document.cookie.split(";")[0] })).toEqual({ id, ligado: false });
    expect(idDelDispositivo(w)).toBe(id);
  });
  it("perdida la cookie, vuelve el mismo id desde el almacén: un revocado no estrena otro", () => {
    const m = new Map<string, string>(), almacen = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
    const w = ventana({ randomUUID: () => crypto.randomUUID() }, almacen), id = idDelDispositivo(w);
    w.document.cookie = "";
    expect(idDelDispositivo(w)).toBe(id);
  });
  it("en el layout, el id se asegura antes de apuntar el teléfono", () => {
    const s = readFileSync("src/app/layout.tsx", "utf8");
    expect(s.indexOf("<IdentidadDelDispositivo")).toBeGreaterThan(0);
    expect(s.indexOf("<IdentidadDelDispositivo")).toBeLessThan(s.indexOf("<PushRegistrar"));
  });
});
