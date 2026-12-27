import { describe, expect, it } from "vitest";
import { LARGO_MAXIMO_DE_REACCION, REACCIONES_RAPIDAS, type Reaccion } from "./contrato";
import { GRUPOS_DE_EMOJI, agrupaReacciones, alternaReaccion, cabeLaReaccion, esEmoji, nombreDeEmoji, quienReacciono } from "./reacciones";
import { leeAccionDeMensaje } from "./reglas";

const t = (_en: string, es: string) => es;
const r = (user_id: string, emoji: string, s = 0): Reaccion => ({ mensaje_id: "m", conversacion_id: "c", user_id, emoji, creado_en: new Date(Date.UTC(2026, 11, 26, 18, 0, s)).toISOString() });
const nombre = (id: string) => ({ ana: "Ana Prueba", beto: "Beto Ánimas" })[id] ?? id;

describe("reacciones", () => {
  it("se agrupan por emoji en el orden en que se pusieron, y se sabe cuáles son mías", () => {
    expect(agrupaReacciones([r("beto", "👀", 9), r("ana", "👍", 1), r("yo", "👀", 5), r("yo", "👀", 5)], "yo"))
      .toEqual([{ emoji: "👍", personas: ["ana"], mia: false }, { emoji: "👀", personas: ["yo", "beto"], mia: true }]);
    expect(agrupaReacciones([], "yo")).toEqual([]);
  });
  it("quién reaccionó: yo primero; si son muchos, cuántos más", () => {
    const g = (personas: string[]) => quienReacciono({ emoji: "👍", personas, mia: personas.includes("yo") }, "yo", nombre, t);
    expect(g(["ana"])).toBe("Ana Prueba");
    expect(g(["ana", "yo"])).toBe("Tú y Ana Prueba");
    expect(g(["ana", "beto", "yo"])).toBe("Tú, Ana Prueba y Beto Ánimas");
    expect(g(Array.from({ length: 15 }, (_, i) => "p" + i))).toMatch(/p11 y 3 más$/);
  });
  it("un toque pone y otro quita, sin tocar las de los demás", () => {
    const una = alternaReaccion([r("ana", "👍")], r("yo", "👍"));
    expect(una).toHaveLength(2);
    expect(alternaReaccion(una, r("yo", "👍", 30))).toEqual([r("ana", "👍")]);
  });
  it("con veinte distintas no cabe otra, pero sí una que ya está", () => {
    const veinte = GRUPOS_DE_EMOJI.flatMap((g) => g.emoji).slice(0, 20).map((e) => r("ana", e[0]));
    expect(cabeLaReaccion(veinte, "🌧️")).toBe(false);
    expect(cabeLaReaccion(veinte, veinte[3].emoji)).toBe(true);
    expect(cabeLaReaccion(veinte.slice(1), "🌧️")).toBe(true);
  });
  it("todo lo que ofrece el selector lo aceptan la fuente de memoria y la ruta del servidor, sin repetidos y con nombre en los dos idiomas", () => {
    const todos = GRUPOS_DE_EMOJI.flatMap((g) => g.emoji);
    expect(new Set(todos.map((e) => e[0])).size).toBe(todos.length);
    for (const e of [...todos.map((x) => x[0]), ...REACCIONES_RAPIDAS]) {
      expect(esEmoji(e), e).toBe(true);
      expect([...e].length).toBeLessThanOrEqual(LARGO_MAXIMO_DE_REACCION);
      expect(leeAccionDeMensaje({ accion: "reaccionar", id: "11111111-1111-4111-8111-111111111111", emoji: e }), e).not.toBeNull();
      expect(nombreDeEmoji(e, t), e).not.toBe(e);
    }
    expect(["hola", "", "a", "👍 ", "1", "👍👎"].map(esEmoji)).toEqual([false, false, false, false, false, false]);
  });
});
