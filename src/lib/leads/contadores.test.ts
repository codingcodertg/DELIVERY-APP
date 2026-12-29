import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { contadores, type FiltrosDeContadores } from "./contadores";
import { leadsDemo } from "./demo";
import { parecidosDe } from "./parecidos";
import { pasaSemanaSTXP } from "./pool-unico";
import { ETAPAS, filtrar, GRUPOS_DE_ETAPA, poolsDe, type Lead } from "./reglas";
import { semanasDelPool } from "./semanas";

/* Los números de los chips del Leads Pool respetan los demás filtros (ayuda: «only show the numbers that apply to the filter»). */
const leads = leadsDemo(new Date("2026-12-20T18:00:00Z"));
const { semanas, semanaDeLead } = semanasDelPool(leads);
const idsPosibles = new Set([...parecidosDe(leads)].filter(([, p]) => p.clase === "posible_duplicado").map(([id]) => id));

type F = Omit<FiltrosDeContadores, "pasaTienda"> & { tienda: string | null };
const base: F = {
  categoria: "todas", tipo: "", ciudad: "", busca: "", etapa: "", grupo: null, buena: false, coinciden: false, sinTelefono: false,
  quien: "", origen: "todas", soloPosibles: false, idsPosibles, semana: null, semanaDeLead, tienda: null,
};
const cuenta = (f: F, de: readonly Lead[] = leads) => contadores(de, { ...f, pasaTienda: (l) => f.tienda === null || l.pool === f.tienda });
/** Lo que enseña la lista con esos filtros: la misma `filtrar` de la pantalla. */
const lista = (f: F, de: readonly Lead[] = leads) =>
  filtrar(de.filter((l) => pasaSemanaSTXP(l, semanaDeLead, f.semana)), { ...f, pool: f.tienda, soloDeIds: f.soloPosibles ? idsPosibles : null });

describe("el caso de la ayuda: una persona elegida y «No sirve»", () => {
  // Todos los «No sirve» son de Ana; se filtra por Beto.
  const de = leads.map((l) => (l.follow_up_action === "bad_lead" || l.follow_up_action === "lost" ? { ...l, last_by: "demo-ana", last_by_name: "Ana Demo" } : l));
  const deBeto = de.filter((l) => l.last_by === "demo-beto" && l.status !== "archived");
  it("«No sirve» dice 0, como la lista, y no los de otra persona", () => {
    const f: F = { ...base, quien: "demo-beto", grupo: "no_sirve" };
    const c = cuenta(f, de);
    expect(lista(f, de)).toEqual([]);
    expect(cuenta(base, de).porGrupo.no_sirve).toBeGreaterThan(0);
    expect([c.porGrupo.no_sirve, c.porEtapa.lost, c.porEtapa.bad_lead]).toEqual([0, 0, 0]);
    expect(c.origen).toEqual({ todas: 0, stxp: 0, gov: 0 });
    expect([c.buenas, c.sinTelefono, c.coinciden, c.posibles, c.porTienda.size]).toEqual([0, 0, 0, 0, 0]);
  });
  it("y los otros grupos dicen los de esa persona, que es lo que saldría al tocarlos", () => {
    const c = cuenta({ ...base, quien: "demo-beto", grupo: "no_sirve" }, de);
    expect(c.porGrupo.pendiente + c.porGrupo.progreso + c.porGrupo.cerrado).toBe(deBeto.length);
    expect(c.porGrupo.progreso).toBe(lista({ ...base, quien: "demo-beto", grupo: "progreso" }, de).length);
    expect(c.todasLasEtapas).toBe(lista({ ...base, quien: "demo-beto" }, de).length);
  });
});

describe("cada chip dice lo que se vería al tocarlo con los demás filtros como están", () => {
  const casos: [string, Partial<F>][] = [
    ["persona y grupo", { quien: "demo-ana", grupo: "progreso" }],
    ["persona y etapa", { quien: "demo-beto", grupo: "progreso", etapa: "quote" }],
    ["grupo y origen", { grupo: "pendiente", origen: "stxp" }],
    ["grupo y búsqueda", { grupo: "pendiente", busca: "weslaco" }],
    ["grupo y categoría", { grupo: "pendiente", categoria: "utiles" }],
    ["grupo, tipo y ciudad", { grupo: "pendiente", tipo: leads[14]!.project_type!, ciudad: leads[14]!.site_city! }],
    ["grupo y semana", { grupo: "pendiente", semana: 1 }],
    ["grupo y tienda", { grupo: "pendiente", tienda: "RDZ Weslaco" }],
    ["chips sueltos", { grupo: "pendiente", buena: true, sinTelefono: true }],
    ["cruzados y posibles", { grupo: "progreso", coinciden: true, soloPosibles: true }],
  ];
  it.each(casos)("%s", (_n, cambio) => {
    const f: F = { ...base, ...cambio };
    const c = cuenta(f);
    const n = (x: Partial<F>) => lista({ ...f, ...x }).length;
    for (const o of ["todas", "stxp", "gov"] as const) expect(c.origen[o], o).toBe(n({ origen: o }));
    expect(c.todasLasEtapas).toBe(n({ grupo: null, etapa: "" }));
    for (const g of GRUPOS_DE_ETAPA) expect(c.porGrupo[g.clave], g.clave).toBe(n({ grupo: g.clave, etapa: "" }));
    for (const e of ETAPAS) expect(c.porEtapa[e], e).toBe(n({ grupo: null, etapa: e }));
    expect(c.buenas).toBe(n({ buena: true }));
    expect(c.sinTelefono).toBe(n({ sinTelefono: true }));
    expect(c.coinciden).toBe(n({ coinciden: true }));
    expect(c.posibles).toBe(n({ soloPosibles: true }));
    for (const p of poolsDe(leads)) expect(c.porTienda.get(p.pool) ?? 0, p.pool).toBe(n({ tienda: p.pool }));
    const stxp = (x: Partial<F>) => lista({ ...f, ...x }).filter((l) => l.source === "privado").length;
    expect(c.todasLasSemanas).toBe(stxp({ semana: null }));
    for (const s of semanas) expect(c.porSemana.get(s.numero) ?? 0).toBe(stxp({ semana: s.numero }));
  });
});

describe("sin filtros, los totales de siempre", () => {
  const vivos = leads.filter((l) => l.status !== "archived");
  it("«Todos», las tiendas y las semanas cuentan todo lo vigente; «Todas las etapas», lo que se lista", () => {
    const c = cuenta(base);
    expect(c.origen).toEqual({ todas: vivos.length, stxp: 10, gov: vivos.length - 10 });
    expect(Object.fromEntries(c.porTienda)).toEqual(Object.fromEntries(poolsDe(leads).map((p) => [p.pool, p.total])));
    expect([...c.porSemana].sort()).toEqual(semanas.map((s) => [s.numero, s.cuenta]));
    expect(c.todasLasEtapas).toBe(lista(base).length);
    expect(Object.values(c.porGrupo).reduce((a, b) => a + b)).toBe(vivos.length);
  });
});

it("la pantalla saca de aquí los números de todos sus chips", () => {
  const p = readFileSync("src/app/leads/Leads.tsx", "utf8");
  for (const x of ["{cuentas.origen[o]}", "{cuentas.todasLasEtapas}", "{porGrupo[g.clave]}", "{porEtapa[e]}", "{buenas}", "{cuentas.sinTelefono}", "{cuentas.coinciden}", "{posiblesCuenta}"]) expect(p).toContain(x);
});
