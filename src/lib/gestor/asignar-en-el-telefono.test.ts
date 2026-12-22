import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** Asignar desde el teléfono (D-NEXT): la fila marcada abre debajo su «Asignar a…», en el flujo de la página. */
const lee = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n").replace(/\s+/g, " ");
const pagina = lee("src/app/(app)/routes/page.tsx");
const css = lee("src/app/globals.css");
const fila = pagina.slice(pagina.indexOf('<tr className="fila-de-telefono"'), pagina.indexOf("</Fragment>);", pagina.indexOf('<tr className="fila-de-telefono"')));

describe("asignar desde el teléfono", () => {
  it("solo bajo una orden marcada, sin chofer y fuera de solo lectura; con el MISMO selector que la columna", () => {
    // Con todas marcadas, una sola, bajo la primera: no una por fila.
    expect(pagina).toContain('{marcada && sinChofer && !soloLectura && (!todasMarcadas || d.id === marcables[0]?.id) && ( <tr className="fila-de-telefono"');
    expect(fila).toContain("{asignarA}");
    expect(pagina.split("data-asignar-a onChange").length - 1).toBe(1);
  });
  it("nada pegado ni flotando (D-1036), y en el escritorio no sale", () => {
    expect(fila).not.toMatch(/sticky|fixed|absolute/);
    const regla = css.slice(css.indexOf(".asignar-en-el-telefono {"), css.indexOf(".asignar-en-el-telefono .btn"));
    expect(regla).not.toMatch(/sticky|fixed|absolute/);
    expect(css).toContain(".orders tr.fila-de-telefono { display: none; }");
  });
  it("al marcar en el teléfono la página no salta al recuadro: se va con «Comparar ↓»", () => {
    expect(pagina).toContain('if (elegeAbierto && !window.matchMedia("(max-width: 640px)").matches) elegeRef.current?.scrollIntoView(');
    expect(fila).toContain('onClick={() => elegeRef.current?.scrollIntoView({ block: "start"');
  });
  it("la casilla, a tamaño de dedo (medía 4 px)", () => {
    expect(css).toContain('> input[type="checkbox"] { width: 22px; height: 22px;');
  });
});
