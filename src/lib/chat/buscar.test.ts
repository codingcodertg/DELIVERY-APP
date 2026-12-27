import { describe, expect, it } from "vitest";
import { claveDeBusqueda, LARGO_DEL_RECORTE, paraBuscar, recorteConMarcas } from "./buscar";

const c = String.fromCharCode;
const TILDE = c(0x301);   // la tilde suelta: «e» + tilde
const con = (cuerpo: string, q: string, largo?: number) => recorteConMarcas(cuerpo, q, largo).map((x) => (x.marca ? "[" + x.texto + "]" : x.texto)).join("");

describe("normalizar como la base (chat_para_buscar y chat_consulta)", () => {
  it.each([["Ñandú", "nandu"], ["SO-12345", "so 12345"], ["¿Dónde?", "¿donde "], ["Cafe" + TILDE, "cafe"], ["a_b (c)", "a b c "], ["Über", "uber"]])("%j → %j", (de, a) => expect(paraBuscar(de)).toBe(a));
  it.each([
    ["", ""], ["   ", ""], ["a", ""], ["a b", ""], ["--", ""], ["ab", "ab"], ["a la", "a la"], ["  Año  NUEVO ", "ano nuevo"], ["it's", "it s"], ["ñu", "nu"], ["😀", ""],
  ])("la clave de %j es %j", (de, a) => expect(claveDeBusqueda(de)).toBe(a));
  it("como mucho 10 palabras y 200 letras", () => {
    expect(claveDeBusqueda(Array.from({ length: 14 }, (_, i) => "p" + i).join(" ")).split(" ")).toHaveLength(10);
    expect(claveDeBusqueda("x".repeat(300))).toHaveLength(200);
  });
  it("mandar la clave es lo mismo que mandar el texto", () => {
    for (const s of ["Ñandú SO-12345", "¿Dónde está?", "a la 1:30"]) expect(claveDeBusqueda(claveDeBusqueda(s))).toBe(claveDeBusqueda(s));
  });
});

describe("el recorte y lo resaltado", () => {
  it.each([
    ["El Ñandú corre", "nan", "El [Ñandú] corre"],
    ["Orden SO-12345 lista", "so-123", "Orden [SO]-[12345] lista"],
    ["Un cafe" + TILDE + " solo", "café", "Un [cafe" + TILDE + "] solo"],
    ["😀😀 piso listo 📷", "piso", "😀😀 [piso] listo 📷"],
    ["reposición", "posi", "reposición"],
    ["Uno\n\n  dos   tres", "dos", "Uno [dos] tres"],
    ["PISO piso Pisos", "piso", "[PISO] [piso] [Pisos]"],
    ["<b>piso</b>", "piso", "<b>[piso]</b>"],
    ["sin nada", "", "sin nada"], ["", "piso", ""],
  ])("%j con %j", (cuerpo, q, sale) => expect(con(cuerpo, q)).toBe(sale));

  const largo = "palabra ".repeat(100) + "tesoro " + "relleno ".repeat(100);
  it("de un mensaje largo, el trozo de la primera palabra encontrada, con puntos a los lados", () => {
    const s = con(largo, "tesoro");
    expect(s).toContain("[tesoro]");
    expect(s).toMatch(/^…palabra .* relleno…$/);
    expect(s.length).toBeLessThanOrEqual(LARGO_DEL_RECORTE + 4);
  });
  it("al principio y al final no hay puntos de más", () => {
    expect(con("tesoro " + largo, "tesoro")).toMatch(/^\[tesoro\] /);
    expect(con("relleno ".repeat(100) + "final", "final")).toMatch(/\[final\]$/);
  });
  it("no parte un emoji por la mitad, ni con palabras sin espacios", () => {
    for (let n = 20; n < 60; n++) {
      const s = recorteConMarcas("😀".repeat(80) + "piso" + "📷".repeat(80), "piso", n).map((x) => x.texto).join("");
      expect(s.isWellFormed()).toBe(true);
      expect(s).toContain("piso");
    }
  });
  it("los trozos, juntos, son el texto: nada se pierde ni se repite", () => {
    const t = "Ñandú, ñandú: el ñandú (de Núñez) ya salió.";
    expect(recorteConMarcas(t, "nandu nunez salio").map((x) => x.texto).join("")).toBe(t);
  });
});
