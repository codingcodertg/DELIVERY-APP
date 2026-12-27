import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { fuenteDeMemoria, type Papel } from "./fuente-memoria";
import { MENSAJE_CON, ORDEN, P, hoyDe } from "./muestra-de-registros";
import { claveDeRuta, esSoloRegistros, leeRegistros } from "./registros";
import { registrosDeMemoria } from "./registros-memoria";

const AHORA = Date.parse("2026-12-27T18:00:00Z"), HOY = hoyDe(AHORA), MANANA = "2026-12-28";
const PAPELES: Papel[] = ["admin", "ventas", "chofer", "almacen", "contabilidad"];
const mira = (como: Papel) => registrosDeMemoria({ como, ahora: () => AHORA });

describe("el demo", () => {
  it("se elige con la variable de compilación, como la del chat", () => {
    expect(readFileSync("src/lib/chat/fuente-de-registros.ts", "utf8")).toMatch(/process\.env\.NEXT_PUBLIC_LOCAL_MODE === "true"[\s\S]*LOCAL_MODE \? registrosDeMemoria\(\) : registrosDeSupabase\(\)/);
  });
  it.each(PAPELES)("%s: los mensajes de muestra están leídos y hablan de lo que hay en la fuente", async (como) => {
    const chat = fuenteDeMemoria({ como, ahora: () => AHORA }), f = mira(como);
    const canal = (await chat.resumen()).find((x) => x.nombre === "entregas-hoy")!;
    const ms = (await chat.mensajes(canal.conversacion_id)).filter((m) => leeRegistros(m.meta).length);
    expect(ms.map((m) => m.id)).toEqual(Object.values(MENSAJE_CON));
    expect(ms.every((m) => m.seq <= canal.leido_hasta)).toBe(true);
    expect(ms.map(esSoloRegistros)).toEqual([false, true, false, false, false, false, true]);
    const ordenes = await f.ordenes(ms.flatMap((m) => leeRegistros(m.meta)).flatMap((r) => (r.t === "orden" ? [r.id] : [])));
    // Un almacén no lee las anuladas; a ventas no le toca la ajena; la que no existe, nadie.
    expect([...ordenes].filter(([, v]) => !v.ve).map(([id]) => id)).toEqual([...(como === "ventas" ? [ORDEN.ajena] : []), ...(como === "almacen" ? [ORDEN.anulada] : []), ORDEN.inexistente]);
    const [ruta] = leeRegistros(ms[1].meta);
    expect(ruta).toEqual({ t: "ruta", chofer: P(3), dia: HOY });
    expect((await f.rutas([{ chofer: P(3), dia: HOY }])).get(claveDeRuta(P(3), HOY))).toMatchObject({ ve: true, resumen: { paradas: 6 } });
  });
  it("qué choferes y qué rutas ve cada uno", async () => {
    const de = async (como: Papel) => {
      const f = mira(como), rutas = await Promise.all(([[P(3), HOY], [P(3), MANANA], [P(9), HOY], [P(9), MANANA]] as const).map(([c, d]) => f.ruta(c, d)));
      return [(await f.choferes()).map((c) => c.id), ...rutas.map((r) => (r.ve ? r.paradas.length : null))];
    };
    expect(await de("admin")).toEqual([[P(3), P(9)], 6, 2, 4, 0]);
    expect(await de("ventas")).toEqual([[P(3)], 6, 2, 2, null]);
    for (const como of ["chofer", "almacen", "contabilidad"] as const) expect(await de(como)).toEqual([[P(3)], 6, 2, null, null]);
  });
  it("buscar: las que puedo abrir, la más nueva primero", async () => {
    expect((await mira("ventas").buscaOrdenes("")).map((o) => o.numero)).toEqual(["#DM108", "DEMO-1005", "PO 7001", "DEMO-1003", "DEMO-1001"]);
    expect((await mira("admin").buscaOrdenes("inventado dos")).map((o) => o.id)).toEqual([ORDEN.ajena]);
    expect(await mira("ventas").buscaOrdenes("inventado dos")).toEqual([]);
  });
});
