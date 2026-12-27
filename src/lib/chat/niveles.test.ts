import { describe, expect, it } from "vitest";
import type { FilaDeResumen, MisAvisos } from "./contrato";
import { AVISOS_DE_FABRICA, NIVELES, comoAvisa, distintas, esDistinta, explicaElNivel, generalDe, hilosDe, hilosParaGuardar, nivelDe, nivelesPara, nivelParaGuardar, nombreCorto, nombreDelNivel, seSabe } from "./niveles";

// Que esto y la base dicen lo mismo se prueba en migracion-450.test.ts.
const fila = (mas: Partial<FilaDeResumen> = {}): FilaDeResumen => ({
  conversacion_id: "a", tipo: "canal", privado: false, nombre: "a", tema: null, es_general: false, archivado: false, miembros: null, avisos: "predeterminado", silenciado: false,
  destacado: false, seccion: null, oculto: false, leido_hasta: 0, ultimo_seq: null, ultimo_en: null, sin_leer: 0, menciones: 0, ...mas,
});
const mios = (mas: Partial<MisAvisos> = {}): MisAvisos => ({ ...AVISOS_DE_FABRICA, ...mas });

describe("qué vale en cada conversación", () => {
  it("el valor general es de los canales; un directo o un grupo avisa de todo", () => {
    const nada = mios({ canales: "nada" });
    expect([generalDe(fila(), nada), generalDe(fila({ tipo: "directo" }), nada), generalDe(fila({ tipo: "grupo" }), nada)]).toEqual(["nada", "todo", "todo"]);
  });
  it("lo elegido en la conversación gana al general, y silenciada gana a todo", () => {
    expect(nivelDe(fila({ avisos: "todo" }), mios({ canales: "nada" }))).toBe("todo");
    expect(comoAvisa(fila({ avisos: "todo", silenciado: true }), mios())).toBe("silenciada");
    expect([hilosDe(fila(), mios({ hilos: false })), hilosDe(fila(), mios({ hilos: false, hilos_en: { a: true } }))]).toEqual([false, true]);
  });
  it("elegir lo mismo que el general no deja un valor propio", () => {
    expect(NIVELES.map((n) => nivelParaGuardar(fila(), n, mios({ canales: "todo" })))).toEqual(["predeterminado", "menciones", "nada"]);
    expect(nivelParaGuardar(fila({ tipo: "grupo" }), "todo", mios({ canales: "nada" }))).toBe("predeterminado");
    expect([hilosParaGuardar(true, mios()), hilosParaGuardar(false, mios())]).toEqual([null, false]);
  });
  it("sin saber el valor general, solo se afirma lo que no depende de él; sin la 450 (null) sí se sabe", () => {
    expect(seSabe(fila(), undefined)).toBe(false);
    for (const f of [fila({ avisos: "nada" }), fila({ silenciado: true }), fila({ tipo: "directo" })]) expect(seSabe(f, undefined)).toBe(true);
    expect([seSabe(fila(), null), seSabe(fila(), mios())]).toEqual([true, true]);
  });
  it("en la lista de ajustes propios sale lo que avisa distinto, y nada archivado", () => {
    expect(esDistinta(fila(), mios({ canales: "nada" }))).toBe(false);
    expect(esDistinta(fila({ avisos: "menciones" }), mios())).toBe(false);
    const l = [fila({ conversacion_id: "1", silenciado: true }), fila({ conversacion_id: "2", avisos: "todo" }), fila({ conversacion_id: "3" }), fila({ conversacion_id: "4" }), fila({ conversacion_id: "5", avisos: "nada", archivado: true })];
    expect(distintas(l, mios({ hilos_en: { "4": false } })).map((f) => f.conversacion_id)).toEqual(["1", "2", "4"]);
  });
  it("un directo de dos solo se silencia; si ya tenía un nivel, se puede quitar", () => {
    expect(nivelesPara(fila({ tipo: "directo" }), mios())).toEqual([]);
    expect(nivelesPara(fila({ tipo: "directo", avisos: "nada" }), mios())).toEqual(NIVELES);
    expect(nivelesPara(fila({ tipo: "grupo" }), mios())).toEqual(NIVELES);
  });
  it("todo se dice en los dos idiomas", () => {
    const en = (x: string) => x, es = (_: string, x: string) => x;
    for (const n of [...NIVELES, "silenciada"] as const) { expect(nombreDelNivel(n, en)).not.toBe(nombreDelNivel(n, es)); expect(nombreCorto(n, en)).not.toBe(nombreCorto(n, es)); }
    for (const n of NIVELES) expect(explicaElNivel(n, en)).not.toBe(explicaElNivel(n, es));
  });
});
