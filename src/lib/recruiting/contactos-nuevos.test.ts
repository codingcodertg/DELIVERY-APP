import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SOLAPE_MS, creaContactosNuevos, fundeContactos } from "./contactos-nuevos";
import type { Contact } from "./types";

const T0 = Date.parse("2026-12-10T17:00:00Z");
const k = (id: string, min = 0) => ({ id, candidate_id: "c1", type: "Call", result: "", note: "", created_by: null, created_at: new Date(T0 + min * 60_000).toISOString() }) as Contact;

function monta(inicial: Contact[]) {
  const base = [...inicial];
  let pantalla = [...inicial];
  const op = { sesion: true, falla: false, freno: null as Promise<void> | null };
  const leeDesde = vi.fn(async (iso: string) => {
    if (op.falla) return null;
    const foto = base.filter((x) => x.created_at >= iso);
    if (op.freno) await op.freno;
    return foto;
  });
  const nuevos = creaContactosNuevos({ sesion: async () => op.sesion, leeDesde, cambia: (fn) => { pantalla = fn(pantalla); } });
  return { nuevos, base, op, leeDesde, ids: () => pantalla.map((x) => x.id), ve: () => pantalla, local: (x: Contact) => { base.push(x); pantalla = fundeContactos(pantalla, [x]); } };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const pasa = () => vi.advanceTimersByTimeAsync(300);

describe("fundeContactos", () => {
  it("añade sin repetir, el más nuevo arriba; sin novedades, el mismo arreglo", () => {
    const prev = [k("b", 2), k("a", 1)];
    expect(fundeContactos(prev, [k("c", 3), k("b", 2)]).map((x) => x.id)).toEqual(["c", "b", "a"]);
    expect(fundeContactos(prev, [k("a", 1)])).toBe(prev);
    expect(fundeContactos([], [k("a", 1), k("a", 1)])).toHaveLength(1);
  });
});

describe("contactos de otros", () => {
  it("lo que registró otra persona entra, y una ráfaga es una lectura solo desde lo último", async () => {
    const m = monta([k("a")]); m.nuevos.cargados([k("a")]);
    m.base.push(k("b", 5));
    m.nuevos.pide(); m.nuevos.pide(); await pasa();
    expect(m.ids()).toEqual(["b", "a"]);
    expect(m.leeDesde.mock.calls).toEqual([[new Date(T0 - SOLAPE_MS).toISOString()]]);
  });
  it("sin novedades no cambia el arreglo", async () => {
    const m = monta([k("a")]); m.nuevos.cargados([k("a")]);
    const antes = m.ve(); m.nuevos.pide(); await pasa();
    expect(m.ve()).toBe(antes);
  });
  it("un alta propia no tapa una ajena anterior que aún no se había leído", async () => {
    const m = monta([k("a")]); m.nuevos.cargados([k("a")]);
    m.base.push(k("ajeno", 5)); m.local(k("mio", 30));
    m.nuevos.pide(); await pasa();
    expect(m.ids()).toEqual(["mio", "ajeno", "a"]);
  });
  it("sin carga, sin sesión o con fallo no se pierde nada: lo recoge la siguiente", async () => {
    const m = monta([]);
    m.nuevos.pide(); await pasa();
    expect(m.leeDesde).not.toHaveBeenCalled();
    m.nuevos.cargados([]); m.base.push(k("b", 5));
    m.op.sesion = false; m.nuevos.pide(); await pasa();
    m.op.sesion = true; m.op.falla = true; m.nuevos.pide(); await pasa();
    expect(m.ids()).toEqual([]);
    m.op.falla = false; m.nuevos.pide(); await pasa();
    expect(m.ids()).toEqual(["b"]);
  });
  it("lo pedido durante una lectura se lee al terminar", async () => {
    const m = monta([k("a")]); m.nuevos.cargados([k("a")]);
    let suelta = () => {}; m.op.freno = new Promise<void>((s) => { suelta = s; });
    m.nuevos.pide(); await pasa();
    m.base.push(k("b", 5)); m.nuevos.pide(); await pasa();
    m.op.freno = null; suelta(); await pasa();
    expect(m.ids()).toEqual(["b", "a"]);
  });
});
