import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BotonDeNota } from "@/components/BotonDeNota";

const pinta = (ordenes: { id: string; rotulo: string; notas: string[] }[]) => renderToStaticMarkup(createElement(BotonDeNota, { ordenes, t: (en: string) => en }));

describe("el botón de nota de una parada", () => {
  it("es un botón que abre un cuadro, con su nombre", () => {
    const html = pinta([{ id: "o1", rotulo: "#DM1", notas: ["Call first"] }]);
    expect(html).toMatch(/<button[^>]*class="boton-de-nota"[^>]*aria-label="See note"[^>]*aria-haspopup="dialog"[^>]*aria-expanded="false"/);
  });
  it("sin notas no sale", () => expect(pinta([])).toBe(""));
});
