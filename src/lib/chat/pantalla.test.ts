import { describe, expect, it } from "vitest";
import { LARGO_MAXIMO_DE_SDP, empezoAntes, leePedido, leeSenalDePantalla, quePuedeEsteAparato } from "./pantalla";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const C = id(1), S = id(2), YO = id(3), P = id(4), Q = id(5), PASE = "carga-de-ejemplo.firma";

describe("lo que entra", () => {
  it("solo sus campos", () => {
    // Ni la sesión ni la hora que mande el navegador pasan de aquí.
    expect(leePedido({ accion: "latido", c: C, s: S, p: P, d: 5, q: YO, extra: 1 })).toEqual({ accion: "latido", c: C, p: P });
    expect(leePedido({ accion: "latido", c: C, p: P, pase: PASE })).toEqual({ accion: "latido", c: C, p: P, pase: PASE });
    expect(leePedido({ accion: "relevo", c: C, s: "x", pase: PASE })).toEqual({ accion: "relevo", c: C, pase: PASE });
    expect(leePedido({ accion: "senal", c: C, s: S, para: YO, de: P, a: null, dato: { k: "quiero", i: 1, sdp: "v=0" } }))
      .toEqual({ accion: "senal", c: C, s: S, para: YO, de: P, a: null, dato: { k: "quiero", i: 1 } });
  });
  it("sin forma, nada", () => {
    const senal = { accion: "senal", c: C, s: S, para: YO, de: P, a: Q };
    for (const x of [null, [], "x", {}, { accion: "latido", c: C }, { accion: "latido", c: "1", p: P }, { accion: "latido", c: C, p: P, pase: "x" }, { accion: "latido", c: C, p: P, pase: "x".repeat(901) },
      { accion: "relevo", c: C }, { accion: "cierra", c: C, s: S }, { accion: "otra", c: C, s: S },
      { ...senal, dato: null }, { ...senal, dato: { k: "oferta", i: 1, sdp: "hola" } }, { ...senal, dato: { k: "oferta", i: 1, sdp: "v=0" + "x".repeat(LARGO_MAXIMO_DE_SDP) } },
      { ...senal, dato: { k: "quiero" } }, { ...senal, a: undefined, dato: { k: "adios" } }]) expect(leePedido(x), JSON.stringify(x)?.slice(0, 80)).toBeNull();
    for (const x of [null, { t: "abierta", c: C, s: S, p: P, d: 1, r: PASE }, { t: "abierta", c: C, s: S, q: YO, p: P, d: 1 }, { t: "para-ti", c: C, s: S, q: YO, de: P, a: Q, dato: {} }]) expect(leeSenalDePantalla(x)).toBeNull();
  });
  it("dos a la vez: sigue quien empezó antes, y las dos páginas deciden lo mismo", () => {
    const a = { d: 1, s: id(9) }, b = { d: 2, s: id(8) }, c = { d: 1, s: id(7) };
    expect([empezoAntes(a, b), empezoAntes(b, a), empezoAntes(a, c), empezoAntes(c, a)]).toEqual([true, false, false, true]);
  });
});

describe("qué puede este aparato", () => {
  const base = { agente: "Mozilla/5.0 (Windows NT 10.0) Chrome/143", puntosDeToque: 0, hayCaptura: true, hayWebRTC: true, enUnMarco: false, enEnsenanza: false };
  const puede = (x: Partial<typeof base>) => quePuedeEsteAparato({ ...base, ...x });
  it("una computadora comparte; sin captura, solo mira", () => { expect([puede({}), puede({ puntosDeToque: 10 }), puede({ hayCaptura: false })]).toEqual(["compartir", "compartir", "mirar"]); });
  it("un teléfono o una tableta, nada", () => {
    for (const agente of ["Mozilla/5.0 (Linux; Android 15) Chrome/143 Mobile RDZDeliveries/20", "Mozilla/5.0 (iPhone; CPU iPhone OS 27_0)", "Mozilla/5.0 (Linux; Android 15; Tablet)"]) expect(puede({ agente })).toBe("nada");
    expect(puede({ agente: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", puntosDeToque: 5 })).toBe("nada");
    expect(puede({ agente: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" })).toBe("compartir");
  });
  it("modo enseñanza y vista móvil, nada", () => { expect([puede({ enEnsenanza: true }), puede({ enUnMarco: true }), puede({ hayWebRTC: false })]).toEqual(["nada", "nada", "nada"]); });
  it("la app de Windows sin selector pide actualizar; con él, comparte", () => {
    expect(puede({ agente: "Mozilla/5.0 Electron/33 RTGHub/1.7.6" })).toBe("actualizar");
    expect(puede({ agente: "Mozilla/5.0 Electron/33 RTGHub/1.7.7 IFloorPantalla/1" })).toBe("compartir");
  });
});
