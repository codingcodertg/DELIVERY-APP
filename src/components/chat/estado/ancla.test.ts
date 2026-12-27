import { describe, expect, it } from "vitest";
import { creaAncla } from "./ancla";

/** Una lista de mentira: renglones con su alto, en una pantalla de 400. */
function lista(altos: Record<string, number>, vista = 400) {
  const filas = Object.entries(altos).map(([id, alto]) => ({ id, alto }));
  const l = { filas, vista, rodado: 0 };
  const alto = () => l.filas.reduce((n, f) => n + f.alto, 0), tope = () => Math.max(0, alto() - l.vista);
  const desde = (id: string) => { const i = l.filas.findIndex((f) => f.id === id); return i < 0 ? null : l.filas.slice(0, i).reduce((n, f) => n + f.alto, 0); };
  const ancla = creaAncla<string>({
    rodado: () => l.rodado, rueda: (a) => { l.rodado = Math.min(tope(), Math.max(0, a)); }, alto, vista: () => l.vista,
    mensajes: () => l.filas.map((f) => f.id).filter((id) => id !== "raya"),
    sitio: (id) => { const d = desde(id); return d === null ? null : { desde: d, hasta: d + l.filas.find((f) => f.id === id)!.alto }; },
  });
  return {
    l, ancla, tope,
    /** A cuántos px del borde de arriba se ve. */
    enPantalla: (id: string) => desde(id)! - l.rodado,
    crece: (id: string, px: number) => { l.filas.find((f) => f.id === id)!.alto += px; },
    /** La persona rueda hasta aquí. */
    va: (a: number) => { l.rodado = a; ancla.alRodar(); },
  };
}
const diez = (alto = 100) => Object.fromEntries(Array.from({ length: 10 }, (_, i) => ["m" + i, alto]));

describe("la vista de una lista de mensajes no se mueve sola", () => {
  it("al final: sigue al final crezca lo que crezca, también si el eco de rodar llega antes que el aviso de tamaño", () => {
    const x = lista(diez());
    x.ancla.alFinal();
    x.crece("m2", 90); x.crece("m9", 40);
    x.ancla.alRodar();   // el navegador avisa de haber colocado la vista cuando el contenido ya creció
    x.ancla.coloca();
    expect(x.l.rodado).toBe(x.tope());
    expect(x.ancla.abajo()).toBe(true);
  });
  it("recién abierta en la raya, cerca del final: lo que crece por encima no la saca de la vista", () => {
    const x = lista({ ...diez(), raya: 20, n1: 60, n2: 60 });
    x.ancla.enLaRaya("raya");
    expect(x.l.rodado).toBe(x.tope());
    x.crece("m1", 80); x.crece("m9", 120); x.ancla.alRodar(); x.ancla.coloca();
    expect(x.l.rodado).toBe(x.tope());
    expect(x.enPantalla("raya")).toBe(260);
  });
  it("con mucho sin leer, la raya se queda a un cuarto de la pantalla", () => {
    const x = lista({ ...diez(), raya: 20, n1: 500, n2: 500 });
    x.ancla.enLaRaya("raya");
    expect(x.enPantalla("raya")).toBe(100);
    x.crece("m3", 77); x.crece("n1", 50); x.ancla.coloca();
    expect(x.enPantalla("raya")).toBe(100);
    expect(x.ancla.abajo()).toBe(false);
  });
  it("leyendo arriba: ni lo que crece encima, ni lo cortado por el borde, ni una página anterior mueven el texto", () => {
    const x = lista(diez());
    x.ancla.alFinal();
    x.va(250);   // m2 cortado, m3 es el primero entero
    x.crece("m0", 40); x.ancla.coloca();
    expect(x.enPantalla("m3")).toBe(50);
    x.crece("m2", 30); x.ancla.coloca();
    expect(x.enPantalla("m3")).toBe(50);
    x.l.filas.unshift({ id: "a0", alto: 700 }); x.ancla.coloca();
    expect(x.enPantalla("m3")).toBe(50);
    x.crece("m8", 200); x.ancla.coloca();
    expect(x.enPantalla("m3")).toBe(50);
  });
  it("un mensaje más alto que la pantalla también sirve; y si se borra el que sujetaba, no salta", () => {
    const x = lista({ m0: 100, m1: 2000, m2: 100, m3: 900 });
    x.ancla.alFinal(); x.va(600);
    x.crece("m0", 50); x.ancla.coloca();
    expect(x.l.rodado).toBe(650);
    x.va(2160);   // m3 es el primero que empieza a la vista
    x.l.filas = x.l.filas.filter((f) => f.id !== "m3"); x.l.filas.push({ id: "m4", alto: 900 }); x.ancla.coloca();
    expect(x.l.rodado).toBe(2160);
  });
  it("la persona manda: si sube, deja de seguir el final; si vuelve, lo sigue otra vez", () => {
    const x = lista(diez());
    x.ancla.alFinal(); x.va(100);
    expect(x.ancla.abajo()).toBe(false);
    x.crece("m9", 100); x.ancla.coloca();
    expect(x.l.rodado).toBe(100);
    x.va(x.tope() - 10); x.crece("m9", 100); x.ancla.coloca();
    expect(x.l.rodado).toBe(x.tope());
  });
  it("si algo encoge y el navegador recorta la vista, no cuenta como que la movió la persona", () => {
    const x = lista({ ...diez(), raya: 20, n1: 500, n2: 100 });
    x.ancla.enLaRaya("raya");
    x.crece("n1", -400); x.l.rodado = x.tope(); x.ancla.alRodar();
    x.crece("n1", 400); x.ancla.coloca();
    expect(x.enPantalla("raya")).toBe(100);
  });
  it("cambia el alto de la pantalla (el teclado): el final sigue a la vista", () => {
    const x = lista(diez());
    x.ancla.alFinal(); x.l.vista = 200; x.ancla.coloca();
    expect(x.l.rodado).toBe(800);
  });
});
