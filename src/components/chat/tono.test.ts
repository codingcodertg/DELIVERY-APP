import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { avatarColor } from "@/lib/utils";
import { TONOS, tonoDe } from "./tono";

const NOMBRES = Array.from({ length: 80 }, (_, i) => "Persona de Prueba " + i).concat(["", "A", "Ana Prueba", "Bruno Ejemplo", "Hugo Simulado"]);

describe("el tono de las iniciales", () => {
  it("reparte igual que el color de siempre del hub: mismas personas juntas, y salen los siete", () => {
    const porTono = new Map<number, Set<string>>();
    for (const n of NOMBRES) { const t = tonoDe(n); porTono.set(t, (porTono.get(t) ?? new Set()).add(avatarColor(n))); }
    expect([...porTono.keys()].sort()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const colores of porTono.values()) expect(colores.size).toBe(1);
    expect(new Set([...porTono.values()].map((s) => [...s][0])).size).toBe(TONOS);
  });
  it("chat.css pinta cada tono, y ninguno con un color a pelo", () => {
    const css = readFileSync("src/app/home/chat/chat.css", "utf8");
    for (let t = 0; t < TONOS; t++) {
      expect(css).toContain(`--chat-foto-${t}:`);
      expect(css).toContain(`.chat-foto[data-tono="${t}"] { background: var(--chat-foto-${t}); }`);
    }
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
