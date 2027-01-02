import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AccionEnElMenu, RegistroDeAcciones } from "@/components/AccionEnElMenu";

const leer = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
const pieza = () => createElement(AccionEnElMenu, { id: "reprogramar", texto: "Reschedule", alPulsar: () => {}, children: createElement("button", null, "Reschedule") });

describe("los botones de la cabecera de la ficha, en un solo «Acciones ▾»", () => {
  it("dentro del registro el botón no se pinta; fuera (una fila, el Gestor), sí", () => {
    expect(renderToStaticMarkup(createElement(RegistroDeAcciones, { value: () => () => {}, children: pieza() }))).toBe("");
    expect(renderToStaticMarkup(pieza())).toBe("<button>Reschedule</button>");
  });
  it("cada pieza de la cabecera apunta su acción", () => {
    for (const [f, id] of [["EditarCargas", "editar_cargas"], ["RelevoDeLaOrden", "relevo"], ["ReprogramarOrden", "reprogramar"], ["PedirAsignacion", "pedir_asignacion"], ["CambioConRegreso", "cambio_regreso"], ["chat/hablar/HablarDeEsto", "hablar"]]) {
      expect(leer(`src/components/${f}.tsx`), f).toContain(`<AccionEnElMenu id="${id}"`);
    }
  });
  it("la ficha pinta la misma lista arriba y en el pie; el chofer conserva lo suyo", () => {
    const ficha = leer("src/components/OrderModal.tsx");
    expect(ficha).toContain("const opciones: OpcionDelMenu[] = [...deArriba, ...fa.menu.map((a) => ({");
    expect(ficha.split("opciones={opciones}").length - 1).toBe(2);
    expect(ficha).toContain('<RegistroDeAcciones value={me.role === "driver" ? null : deArriba.registra}>');
  });
});
