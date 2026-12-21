import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { creaCandidatosEnVivo, fundeCandidatos, type PuertosDeCandidatos } from "./candidatos-en-vivo";
import type { Candidate } from "./types";

const cand = (id: string, extra: Partial<Candidate> = {}) =>
  ({ id, name: id, created_at: "2026-12-01T00:00:00+00:00", updated_at: "u1", resume_path: null, archived: false, ...extra }) as Candidate;

/** Una base de mentira y el estado de la pantalla. `frena()` deja la siguiente lectura de filas a medias. */
function monta(inicial: Candidate[]) {
  const base = new Map(inicial.map((c) => [c.id, c]));
  let pantalla = [...inicial];
  let suelta: (() => void) | null = null;
  let freno: Promise<void> | null = null;
  const op = { sesion: true, falla: false, completa: true };
  const leeFilas = vi.fn(async (ids: string[]) => {
    if (op.falla) return null;
    const foto = ids.flatMap((id) => base.get(id) ?? []);
    const f = freno; freno = null;
    if (f) await f;
    return foto;
  });
  const leeLigera = vi.fn(async () => ({ filas: [...base.values()].map(({ id, updated_at }) => ({ id, updated_at })), completa: op.completa }));
  const p: PuertosDeCandidatos = {
    sesion: async () => op.sesion, leeFilas, leeLigera, actuales: () => pantalla,
    cambia: (fn) => { pantalla = fn(pantalla); },
  };
  const vivo = creaCandidatosEnVivo(p);
  vivo.trasRecargar(0);
  return {
    vivo, base, op, leeFilas, leeLigera,
    ve: () => pantalla, ids: () => pantalla.map((c) => c.id),
    pinta: (fn: (prev: Candidate[]) => Candidate[]) => { pantalla = fn(pantalla); },
    frena: () => { freno = new Promise((r) => { suelta = r; }); return () => suelta?.(); },
  };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });
const pasa = (ms = 300) => vi.advanceTimersByTimeAsync(ms);

describe("eventos en vivo", () => {
  it("un alta entra arriba, y una ráfaga es UNA lectura", async () => {
    const m = monta([cand("a")]);
    m.base.set("b", cand("b", { created_at: "2026-12-02T00:00:00+00:00" }));
    m.base.set("c", cand("c", { created_at: "2026-12-03T00:00:00+00:00" }));
    m.vivo.evento("INSERT", "b"); m.vivo.evento("UPDATE", "b"); m.vivo.evento("INSERT", "c");
    await pasa();
    expect(m.ids()).toEqual(["c", "b", "a"]);
    expect(m.leeFilas).toHaveBeenCalledTimes(1);
  });
  it("el CV que llega después se ve en la misma ficha, sin duplicarla", async () => {
    const m = monta([cand("a"), cand("b")]);
    m.base.set("a", cand("a", { updated_at: "u2", resume_path: "a/cv.pdf" }));
    m.vivo.evento("UPDATE", "a");
    await pasa();
    expect(m.ve().map((c) => c.resume_path)).toEqual(["a/cv.pdf", null]);
  });
  it("DELETE quita sin leer; uno que no se veía no cambia nada", async () => {
    const m = monta([cand("a"), cand("b")]);
    m.vivo.evento("DELETE", "a");
    const antes = m.ve();
    m.vivo.evento("DELETE", "ajeno");
    await pasa();
    expect(m.ids()).toEqual(["b"]);
    expect(m.ve()).toBe(antes);
    expect(m.leeFilas).not.toHaveBeenCalled();
  });
  it("una fila que la RLS ya no deja leer se quita", async () => {
    const m = monta([cand("a"), cand("b")]);
    m.base.delete("a");
    m.vivo.evento("UPDATE", "a");
    await pasa();
    expect(m.ids()).toEqual(["b"]);
  });
  it("sin sesión, o si la lectura falla, no se quita nada; el fallo se reintenta y se rinde", async () => {
    const m = monta([cand("a")]);
    m.op.sesion = false;
    m.vivo.evento("UPDATE", "a");
    await pasa();
    expect(m.leeFilas).not.toHaveBeenCalled();
    m.op.sesion = true; m.op.falla = true;
    await pasa(60_000);
    expect(m.leeFilas).toHaveBeenCalledTimes(2);
    expect(m.ids()).toEqual(["a"]);
  });
  it("un borrado durante la lectura no resucita la fila", async () => {
    const m = monta([cand("a")]);
    const suelta = m.frena();
    m.vivo.evento("UPDATE", "a");
    await pasa();
    m.base.delete("a"); m.vivo.evento("DELETE", "a");
    suelta(); await pasa();
    expect(m.ids()).toEqual([]);
  });
});

describe("no pisa lo que la persona está guardando", () => {
  it("con una escritura en curso, la fila espera a que termine", async () => {
    const m = monta([cand("a")]);
    const termina = m.vivo.escribe("a");
    m.pinta((prev) => prev.map((c) => ({ ...c, name: "local" })));
    m.vivo.evento("UPDATE", "a");
    await pasa();
    expect(m.ve()[0].name).toBe("local");
    m.base.set("a", cand("a", { name: "local", updated_at: "u2" }));
    termina(); await pasa();
    expect(m.ve()[0]).toMatchObject({ name: "local", updated_at: "u2" });
  });
  it("una lectura empezada antes de la escritura no la pisa aunque acabe después", async () => {
    const m = monta([cand("a")]);
    const suelta = m.frena();
    m.vivo.evento("UPDATE", "a");
    await pasa();
    const termina = m.vivo.escribe("a");
    m.pinta((prev) => prev.map((c) => ({ ...c, name: "local" })));
    m.base.set("a", cand("a", { name: "local", updated_at: "u2" }));
    termina(); suelta(); await pasa(0);
    expect(m.ve()[0].name).toBe("local");
  });
  it("lo tocado mientras se bajaba la lista entera se vuelve a leer", async () => {
    const m = monta([cand("a")]);
    const marca = m.vivo.marca();
    m.vivo.evento("DELETE", "z");
    m.base.set("b", cand("b")); m.vivo.toca("b");
    m.pinta(() => [cand("a")]);
    m.vivo.trasRecargar(marca);
    await pasa();
    expect(m.ids().sort()).toEqual(["a", "b"]);
  });
});

describe("puesta al día", () => {
  it("una consulta ligera, y solo las filas que difieren", async () => {
    const m = monta([cand("a"), cand("b"), cand("c")]);
    m.base.delete("b");
    m.base.set("c", cand("c", { updated_at: "u2", name: "C2" }));
    m.vivo.ponteAlDia();
    await pasa();
    expect(m.ve().map((c) => c.name)).toEqual(["a", "C2"]);
    expect(m.leeFilas.mock.calls).toEqual([[["c"]]]);
  });
  it("si la lista ligera vino recortada, no se quita nada", async () => {
    const m = monta([cand("a"), cand("b")]);
    m.base.delete("b"); m.op.completa = false;
    m.vivo.ponteAlDia(); await pasa();
    expect(m.ids()).toEqual(["a", "b"]);
  });
  it("varias seguidas son como mucho una cada 10 s, sin perder la última", async () => {
    const m = monta([cand("a")]);
    m.vivo.ponteAlDia(); m.vivo.ponteAlDia(); m.vivo.ponteAlDia();
    await pasa(1_000);
    expect(m.leeLigera).toHaveBeenCalledTimes(1);
    await pasa(30_000);
    expect(m.leeLigera).toHaveBeenCalledTimes(2);
    expect(m.leeFilas).not.toHaveBeenCalled();
  });
});

describe("fundeCandidatos", () => {
  it("sin cambios devuelve el mismo arreglo (no repinta)", () => {
    const prev = [cand("a"), cand("b")];
    expect(fundeCandidatos(prev, [cand("a")], ["a"])).toBe(prev);
  });
});

describe("el proveedor", () => {
  const src = readFileSync("src/lib/recruiting-data-provider.tsx", "utf8").split("\r\n").join("\n");
  it("candidates va en su propio canal, no en el de profiles", () => {
    // Mutante: juntarlos → con la 431 sin aplicar, el rechazo tumbaría también `profiles`.
    const deProfiles = src.slice(src.indexOf('.channel("recruiting-realtime")'), src.indexOf("// Candidatos en vivo (D-NEXT, migración 431)"));
    expect(deProfiles).toContain('table: "profiles"');
    expect(deProfiles).not.toContain('table: "candidates"');
    expect(src).toContain('{ event: "*", schema: "recruiting", table: "candidates" }');
  });
});
