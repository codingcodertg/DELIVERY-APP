import { describe, expect, it } from "vitest";
import type { Mensaje, MiHilo, ResumenDeHilo } from "./contrato";
import {
  conHiloLeido, cuantasNuevas, cuantasRespuestas, enLineaPrincipal, esRespuestaSoloDeHilo, hiloNuevo, hilosConNuevas, miHiloTrasRespuesta, ordenaHilos, raizDe, recorte,
  resumeHilo, trasRespuesta,
} from "./hilos";

const t = (_en: string, es: string) => es;
const msj = (seq: number, mas: Partial<Mensaje> = {}): Mensaje => ({
  id: "m" + seq, seq, conversacion_id: "c", autor_id: "ana", autor_nombre: "Ana Prueba", cuerpo: "hola " + seq, hilo_de: "m1", tambien_al_canal: false,
  menciones: [], mencion_masiva: null, tipo: "normal", meta: {}, creado_en: `2026-12-26T18:00:${String(seq).padStart(2, "0")}Z`, editado_en: null, borrado_en: null, ...mas,
});
const RAIZ = msj(1, { hilo_de: null });
const pie = (mas: Partial<ResumenDeHilo> = {}): ResumenDeHilo => ({ ...hiloNuevo(RAIZ), respuestas: 2, ultimo_seq: 5, ultima_en: "x", autores: ["ana", "beto"], ...mas });
const mio = (id: string, mas: Partial<MiHilo> = {}): MiHilo => ({ ...pie(), raiz_id: id, sigo: true, leido_hasta: 5, nuevas: 0, ...mas });

describe("hilos", () => {
  it("la línea principal: lo que no es respuesta y lo que va también al canal", () => {
    expect([RAIZ, msj(2), msj(3, { tambien_al_canal: true })].map(enLineaPrincipal)).toEqual([true, false, true]);
    expect([raizDe(RAIZ), raizDe(msj(2))]).toEqual(["m1", "m1"]);
    const s = { t: "mensaje" as const, c: "c", m: "m2", s: 2, a: "ana" };
    expect([s, { ...s, h: "m1" }, { ...s, h: "m1", k: 1 as const }].map(esRespuestaSoloDeHilo)).toEqual([false, true, false]);
  });
  it("el pie se cuenta sin lo borrado, con hasta tres personas, la más reciente primero", () => {
    const rs = [msj(2), msj(3, { autor_id: "beto" }), msj(4, { autor_id: "caro" }), msj(5, { autor_id: "dani" }), msj(6), msj(7, { autor_id: "eva", borrado_en: "x" })];
    expect(resumeHilo(hiloNuevo(RAIZ), rs)).toMatchObject({ respuestas: 5, ultimo_seq: 6, ultima_en: rs[4].creado_en, autores: ["ana", "dani", "caro"] });
    expect(resumeHilo(hiloNuevo(RAIZ), [msj(2, { borrado_en: "x" })])).toBeNull();
    expect(resumeHilo(hiloNuevo(RAIZ), [msj(2, { autor_id: null })])).toMatchObject({ respuestas: 1, autores: [] });
  });
  it("una respuesta que llega suma uno y pone a su autor delante; repetida, no hace nada", () => {
    const h = trasRespuesta(pie(), { s: 6, a: "beto" }, "y");
    expect(h).toMatchObject({ respuestas: 3, ultimo_seq: 6, ultima_en: "y", autores: ["beto", "ana"] });
    expect(trasRespuesta(h, { s: 6, a: "beto" }, "z")).toBe(h);
    expect(trasRespuesta(pie({ autores: ["a", "b", "c"] }), { s: 6, a: "d" }, "y").autores).toEqual(["d", "a", "b"]);
  });
  it("en los que sigo: cuenta como nueva la de otra persona que no estoy mirando", () => {
    const a = { yo: "yo", mirando: false, cuando: "y" };
    expect(miHiloTrasRespuesta(mio("m1"), { s: 6, a: "ana" }, a)).toMatchObject({ nuevas: 1, respuestas: 3 });
    expect(miHiloTrasRespuesta(mio("m1"), { s: 6, a: "yo" }, a)).toMatchObject({ nuevas: 0, respuestas: 3 });
    expect(miHiloTrasRespuesta(mio("m1"), { s: 6, a: "ana" }, { ...a, mirando: true }).nuevas).toBe(0);
    expect(miHiloTrasRespuesta(mio("m1", { leido_hasta: 9 }), { s: 6, a: "ana" }, a).nuevas).toBe(0);
    const h = mio("m1");
    expect(miHiloTrasRespuesta(h, { s: 5, a: "ana" }, a)).toBe(h);
  });
  it("leer solo avanza; a medias se cuenta sobre las respuestas", () => {
    const h = mio("m1", { leido_hasta: 1, nuevas: 3, ultimo_seq: 5 });
    expect(conHiloLeido(h, 1, "yo")).toBe(h);
    expect(conHiloLeido(h, 5, "yo")).toMatchObject({ leido_hasta: 5, nuevas: 0 });
    expect(conHiloLeido(h, 3, "yo", [msj(2), msj(4), msj(5, { autor_id: "yo" })])).toMatchObject({ leido_hasta: 3, nuevas: 1 });
    expect(conHiloLeido(h, 3, "yo").nuevas).toBe(3);
  });
  it("la vista: primero los que traen algo nuevo, luego lo reciente; fuera los que no sigo o se quedaron vacíos", () => {
    const hs = [mio("a", { ultimo_seq: 9 }), mio("b", { ultimo_seq: 2, nuevas: 1 }), mio("c", { ultimo_seq: 4, nuevas: 7 }), mio("d", { sigo: false, nuevas: 1 }), mio("e", { respuestas: 0 })];
    expect(ordenaHilos(hs).map((h) => h.raiz_id)).toEqual(["c", "b", "a"]);
    expect(hilosConNuevas(ordenaHilos(hs))).toBe(2);
  });
  it("los textos: una y varias, y el recorte no parte un emoji ni deja saltos", () => {
    expect([cuantasRespuestas(1, t), cuantasRespuestas(4, t), cuantasNuevas(1, t), cuantasNuevas(2, t)]).toEqual(["1 respuesta", "4 respuestas", "1 nueva", "2 nuevas"]);
    expect(recorte("hola\n\n  tú")).toBe("hola tú");
    expect(recorte("👍👍👍👍", 3)).toBe("👍👍…");
  });
});
