import { readFileSync, readdirSync } from "node:fs";
import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PrefsConIdioma } from "@/lib/prefs";
import { Piezas } from "./Piezas";

vi.mock("next/navigation", () => ({ usePathname: () => "/home/chat/piezas" }));
const pinta = (lang: "es" | "en") => renderToStaticMarkup(createElement(PrefsConIdioma, { lang } as ComponentProps<typeof PrefsConIdioma>, createElement(Piezas)));

describe("las piezas del chat, pintadas en los dos idiomas", () => {
  it("el texto de un mensaje sale como texto, y solo una dirección http(s) es enlace", () => {
    const html = pinta("es");
    expect(html).toContain("&lt;b&gt;Esto se pinta tal cual&lt;/b&gt;");
    expect(html).toContain('<a href="https://ejemplo.test/lista" target="_blank" rel="noopener noreferrer">');
  });
  it("cada estado dice lo suyo; en una archivada no hay cuadro de escribir ni Borrar", () => {
    const html = pinta("es");
    for (const x of ["No se envió", "Deshacer", "Todavía no hay mensajes.", "Unirme al canal", "no existe o no tienes acceso", "En este canal solo escriben los administradores."]) expect(html).toContain(x);
    const trozo = (titulo: string) => html.split("<h3>" + titulo + "</h3>")[1].split("</section><section")[0];
    expect(trozo("Archivada")).not.toMatch(/<textarea|title="Borrar"|title="Editar"/);
    expect(trozo("Conversación: nuevos, mención, editado, enlaces")).toMatch(/title="Borrar"/);
    expect(trozo("Anuncios, sin ser administrador")).not.toMatch(/<textarea|title="Editar"/);
    expect(trozo("Anuncios, sin ser administrador")).toMatch(/title="Borrar"/);
  });
  it("el aviso de la empresa, con su texto exacto, también al pie de la lista", () => {
    const es = "iFloor Chat es de la empresa. Los administradores pueden leer cualquier conversación, incluidos los mensajes directos, los canales privados y los mensajes anteriores a este aviso.";
    const en = "iFloor Chat belongs to the company. Administrators can read any conversation, including direct messages, private channels and messages sent before this notice.";
    expect(pinta("es").split(es)).toHaveLength(5);   // las tres listas y la pantalla de entrada
    expect(pinta("en").split(en)).toHaveLength(5);
  });
  it("puerta: nada de HTML crudo ni de sondeo en las pantallas del chat", () => {
    const dir = "src/components/chat/";
    for (const f of [...readdirSync(dir), ...readdirSync(dir + "estado").map((x) => "estado/" + x)].filter((x) => /\.tsx?$/.test(x) && !x.includes(".test."))) {
      expect(readFileSync(dir + f, "utf8"), f).not.toMatch(/dangerouslySetInnerHTML|innerHTML|setInterval\(/);
    }
  });
});
