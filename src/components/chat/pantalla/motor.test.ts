import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CADUCA_MS, LATIDO_MS, type PedidoDePantalla, type SenalDePantalla } from "@/lib/chat/pantalla";
import { creaMotor } from "./motor";

// Dos o más páginas con una ruta de mentira en medio y conexiones de mentira. La conexión de verdad se prueba en navegadores.
const C = "c";
class Pc extends EventTarget {
  static todas: Pc[] = []; static cae = false;
  iceGatheringState = "complete"; connectionState = "new"; signalingState = "stable"; localDescription: { sdp: string } | null = null;
  constructor(readonly conf: RTCConfiguration) { super(); Pc.todas.push(this); }
  addTransceiver() { return { sender: { getParameters: () => ({ encodings: [{}] }), setParameters: async () => undefined } }; }
  createDataChannel() {} async addIceCandidate() {}
  async createOffer() { return { sdp: "v=0 o" }; } async createAnswer() { return { sdp: "v=0 r" }; }
  async setLocalDescription(d: { sdp: string }) { this.localDescription = d; if (d.sdp.endsWith("o")) this.signalingState = "have-local-offer"; else this.va(Pc.cae ? "failed" : "connected"); }
  async setRemoteDescription(d: { type: string }) { if (d.type === "answer") { this.signalingState = "stable"; this.va(Pc.cae ? "failed" : "connected"); } }
  va(e: string) { this.connectionState = e; this.dispatchEvent(new Event("connectionstatechange")); }
  close() { this.connectionState = "closed"; }
}
let n = 0, miembros: string[] = [], no: Record<string, string> = {}, sordos = new Set<string>(), relevo: RTCIceServer[] | null = null, inicio = 0;
const empezo = new Map<string, number>();
const casas = new Map<string, Set<(s: SenalDePantalla) => void>>();
const pedidos: (PedidoDePantalla & { yo: string })[] = [];
const manda = (yo: string, s: SenalDePantalla) => { if (!sordos.has(yo)) for (const f of casas.get(yo) ?? []) f(structuredClone(s)); };
function pagina(yo: string) {
  const pistas: { fin: () => void; parada: boolean }[] = [];
  const m = creaMotor({
    id: () => "id" + ++n, ahora: Date.now, conexion: (c) => new Pc(c) as unknown as RTCPeerConnection,
    captura: async () => {
      const p = Object.assign(new EventTarget(), { readyState: "live", contentHint: "", stop() { p.readyState = "ended"; reg.parada = true; } });
      const reg = { fin: () => { p.readyState = "ended"; p.dispatchEvent(new Event("ended")); }, parada: false };
      pistas.push(reg);
      return { getTracks: () => [p], getVideoTracks: () => [p], getAudioTracks: () => [] } as unknown as MediaStream;
    },
    fuente: { pantalla: {
      escucha: (f) => { const s = casas.get(yo) ?? new Set(); s.add(f); casas.set(yo, s); return () => { s.delete(f); }; },
      manda: async (x) => {
        pedidos.push({ ...x, yo });
        if (no[yo]) throw Object.assign(new Error(), { codigo: no[yo] });
        if (!miembros.includes(yo)) throw Object.assign(new Error(), { codigo: "sin-permiso" });
        if (x.accion === "relevo") return { iceServers: relevo };
        if (x.accion === "latido") {
          const s = x.pase?.slice(5) ?? "s" + ++n, d = inicio || empezo.get(s) || Date.now();
          empezo.set(s, d);
          for (const u of miembros) manda(u, { t: "abierta", c: x.c, s, q: yo, p: x.p, d, r: "relevo-" + s });
          return { miembros: [...miembros], s, d, pase: "pase-" + s, relevo: "relevo-" + s };
        }
        if (x.accion === "cierra") { for (const u of miembros) manda(u, { t: "cerrada", c: x.c, s: x.pase.slice(5), q: yo }); return {}; }
        manda(x.para, { t: "para-ti", c: x.c, s: x.s, q: yo, de: x.de, a: x.a, dato: x.dato });
        return {};
      },
    } },
  });
  return Object.assign(m, { pistas, deja: m.oye() });
}
const pasa = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const empieza = (m: ReturnType<typeof pagina>) => m.comparte(C, "#ventas", (u) => "N" + u);

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); vi.stubGlobal("MediaStream", class {}); casas.clear(); pedidos.length = 0; Pc.todas = []; Pc.cae = false; miembros = ["a", "b", "c", "d", "e", "f"]; no = {}; sordos = new Set(); relevo = null; inicio = 0; });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe("compartir y mirar", () => {
  it("quien comparte ve quién mira, y al dejar de compartir se acaba para todos", async () => {
    const a = pagina("a"), b = pagina("b");
    expect(await empieza(a)).toBeNull(); await pasa();
    expect(b.estado().abiertas.get(C)?.quien).toBe("a");
    expect(a.estado().abiertas.size).toBe(0);
    b.mira(C); await pasa();
    expect(b.estado().miro?.fase).toBe("viendo");
    expect(a.estado().presento?.miran.map((x) => x.nombre)).toEqual(["Nb"]);
    a.para(); await pasa();
    expect([a.estado().presento, a.pistas[0].parada, b.estado().miro?.fase, b.estado().abiertas.size]).toEqual([null, true, "termino", 0]);
  });
  it("«Dejar de ver» libera el sitio", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); b.mira(C); await pasa(); b.dejaDeMirar(); await pasa();
    expect([a.estado().presento?.miran, b.estado().miro]).toEqual([[], null]);
  });
  it("miran cuatro; el quinto lo sabe, y entra cuando se va uno", async () => {
    const a = pagina("a"), otros = ["b", "c", "d", "e", "f"].map(pagina);
    await empieza(a); await pasa();
    for (const o of otros) { o.mira(C); await pasa(); }
    expect(a.estado().presento?.miran).toHaveLength(4);
    expect(otros[4].estado().miro).toMatchObject({ fase: "fallo", por: "lleno" });
    otros[0].dejaDeMirar(); await pasa(); otros[4].mira(C); await pasa();
    expect(otros[4].estado().miro?.fase).toBe("viendo");
  });
  it("si cancela al elegir no se manda nada; si la ruta dice que no, no se comparte", async () => {
    const a = pagina("a"); no.a = "sin-permiso";
    expect(await empieza(a)).toBe("sin-permiso");
    expect([a.estado().presento, a.pistas[0].parada]).toEqual([null, true]);
  });
  it("el «Dejar de compartir» del navegador también lo cierra", async () => { const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); a.pistas[0].fin(); await pasa(); expect([a.estado().presento, a.estado().pare, b.estado().abiertas.size]).toEqual([null, "navegador", 0]); });
  it("uno a la vez: con alguien compartiendo no se empieza, y si coinciden sigue quien empezó antes", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa();
    expect(await empieza(b)).toBe("ya-hay");
    const d = pagina("d"); sordos.add("d"); await pasa(5); await empieza(d); sordos.clear(); await pasa(LATIDO_MS);
    expect([a.estado().presento !== null, d.estado().presento, d.estado().pare]).toEqual([true, null, "otro-empezo"]);
    expect(b.estado().abiertas.get(C)?.quien).toBe("a");
  });
});

describe("cuando algo se corta", () => {
  it("quien presenta desaparece sin avisar: el aviso caduca", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); no.a = "sin-conexion"; await pasa(CADUCA_MS + 5000);
    expect([b.estado().abiertas.size, a.estado().presento !== null]).toEqual([0, true]);
    delete no.a; await pasa(LATIDO_MS); expect(b.estado().abiertas.size).toBe(1);
  });
  it("lo sacan de la conversación: deja de ver en el siguiente latido; si es quien presenta, deja de compartir", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); b.mira(C); await pasa();
    miembros = ["a", "c"]; await pasa(LATIDO_MS); expect(a.estado().presento?.miran).toEqual([]);
    miembros = ["c"]; await pasa(LATIDO_MS); expect([a.estado().presento, a.estado().pare]).toEqual([null, "sin-permiso"]);
  });
  it("un corte de red de quien mira se recupera solo", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); b.mira(C); await pasa();
    Pc.todas.at(-1)!.va("disconnected"); expect(b.estado().miro?.fase).toBe("reconectando");
    await pasa(7000); expect([b.estado().miro?.fase, a.estado().presento?.miran.length]).toEqual(["viendo", 1]);
  });
  it("la red no deja: sin relevo se dice; con relevo se prueba con él en los dos lados", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); Pc.cae = true;
    b.mira(C); await pasa(); expect(b.estado().miro).toMatchObject({ fase: "fallo", por: "red" });
    relevo = [{ urls: "turn:x" }]; Pc.todas = []; b.mira(C); await pasa();
    expect(Pc.todas.filter((x) => JSON.stringify(x.conf).includes("turn:x"))).toHaveLength(2);
    expect(b.estado().miro).toMatchObject({ fase: "fallo", por: "red" });
  });
  it("si no contesta nadie, no se queda conectando para siempre", async () => { const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); sordos.add("a"); b.mira(C); await pasa(60_000); expect(b.estado().miro).toMatchObject({ fase: "fallo", por: "sin-respuesta" }); });
});

describe("nadie se hace pasar por otro", () => {
  it("cerrar, ofrecer o echar a alguien solo vale de quien toca", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); b.mira(C); await pasa();
    const { s } = a.estado().presento!, base = { c: C, s, q: "c" };
    manda("b", { t: "cerrada", ...base });
    manda("a", { t: "para-ti", ...base, de: b.pagina, a: a.pagina, dato: { k: "adios" } });
    manda("b", { t: "para-ti", ...base, de: a.pagina, a: b.pagina, dato: { k: "oferta", i: 1, sdp: "v=0 o" } });
    await pasa();
    expect([b.estado().abiertas.size, b.estado().miro?.fase, a.estado().presento?.miran.length]).toEqual([1, "viendo", 1]);
  });
  it("una «abierta» con la sesión de otro no le quita el turno ni cambia a quién se mira", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); b.mira(C); await pasa();
    const { s } = a.estado().presento!, falsa = { t: "abierta" as const, c: C, s, q: "c", p: "otra", d: 1, r: "relevo-falso" };
    manda("a", falsa); manda("b", falsa); manda("b", { t: "cerrada", c: C, s, q: "c" }); await pasa();
    expect([a.estado().presento?.s, b.estado().abiertas.get(C)?.quien, b.estado().miro?.fase]).toEqual([s, "a", "viendo"]);
    // Tampoco si a quien mira ya le caducó el aviso.
    no.a = "sin-conexion"; await pasa(CADUCA_MS + 5000); manda("b", falsa); await pasa();
    expect([b.estado().abiertas.size, b.estado().miro?.quien]).toEqual([0, "a"]);
  });
  it("cerrar con otra sesión suya no cierra esta", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa();
    manda("b", { t: "cerrada", c: C, s: "otra", q: "a" }); expect(b.estado().abiertas.size).toBe(1);
  });
});

describe("la hora y el relevo los da el servidor", () => {
  it("la sesión y la hora son las de su respuesta, y si cambia la hora se usa la nueva", async () => {
    const a = pagina("a"); inicio = 777; await empieza(a); expect(a.estado().presento?.d).toBe(777);
    inicio = 999; await pasa(LATIDO_MS); expect(a.estado().presento?.d).toBe(999);
    expect(pedidos.filter((x) => x.accion === "latido").map((x) => "pase" in x)).toEqual([false, true]);
  });
  it("cada uno pide el relevo con el pase del último latido, y lo reutiliza media hora", async () => {
    const a = pagina("a"), b = pagina("b"); await empieza(a); await pasa(); relevo = [{ urls: "turn:x" }];
    const pide = () => pedidos.filter((x) => x.accion === "relevo").map((x) => x.yo + ":" + (x as { pase: string }).pase);
    const s = a.estado().presento!.s, cae = async () => { Pc.cae = true; b.mira(C); await pasa(); Pc.cae = false; };
    await cae(); expect(pide()).toEqual(["b:relevo-" + s, "a:relevo-" + s]);
    await cae(); expect(pide()).toHaveLength(3);   // a quien mira le falló con relevo y pide otro; quien presenta reutiliza el suyo
  });
});
