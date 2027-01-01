import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimDelChofer, escrituraRecogida, extraRecogida } from "./one-tap-stop";
import { escrituraCambiarEtapaAdmin } from "./cambiar-etapa-admin";
import { fechaAlRecoger } from "./fecha-al-recoger";
import { loQueSeVacia } from "./dia-de-la-entrega";
import { COLUMNAS_DE_LA_COLA, COLUMNAS_DE_LA_COLA_SIN_CHOFER, loadOutbox, OUTBOX_KEY, vaciaOutbox, type OutboxItem } from "./outbox";
import type { Delivery } from "./types";

// Lo que sale de la cola se elige por una lista. Aquí se mira que la lista tenga TODO lo que las pantallas escriben al
// recoger y al entregar (si falta una columna, ese dato no llegaría en una entrega hecha sin señal), y nada más.

const ANA = { id: "u-ana", role: "driver", full_name: "Ana Chofer" };
const t = (en: string) => en;
const gps = { lat: 26.1, lng: -98.2, at: "2026-12-28T10:00:00.000Z" };
const pedido = { id: "d1", actual_pallets: 3, assigned_driver: null } as unknown as Delivery;
const claves = (o: object) => Object.keys(o);

/** Lo que escribe cada constructor que las pantallas pasan a `setStage`, corrido de verdad. */
const CONSTRUCTORES: Record<string, string[]> = {
  escrituraRecogida: claves(escrituraRecogida({ pedido, me: ANA, gps, t }).extra),
  extraRecogida: claves(extraRecogida(gps)),
  claimDelChofer: claves(claimDelChofer(ANA, null)),
  escrituraCambiarEtapaAdmin: (["recoger", "entregar"] as const).flatMap((accion) => claves(escrituraCambiarEtapaAdmin({ accion, pedido, me: ANA, t }).extra)),
  escrituraAlAnular: [],   // solo al anular, que no va a la cola
};

const EN_COLA = new Set(["picked_up", "delivered"]);
const quitaParentesis = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isAwaitExpression(e) ? quitaParentesis(e.expression) : e;

/** La declaración de `nombre` que ve `desde`, y lo que se le asigna después. */
function valoresDe(nombre: string, desde: ts.Node): ts.Expression[] | ts.ParameterDeclaration {
  for (let a: ts.Node | undefined = desde.parent; a; a = a.parent) {
    if (ts.isFunctionLike(a)) {
      const p = a.parameters.find((x) => ts.isIdentifier(x.name) && x.name.text === nombre);
      if (p) return p;
    }
    if (!ts.isBlock(a) && !ts.isSourceFile(a)) continue;
    const d = a.statements.filter(ts.isVariableStatement).flatMap((s) => [...s.declarationList.declarations])
      .find((x) => ts.isIdentifier(x.name) && x.name.text === nombre);
    if (!d) continue;
    const valores = d.initializer ? [d.initializer] : [];
    const busca = (n: ts.Node): void => {
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(n.left) && n.left.text === nombre) valores.push(n.right);
      ts.forEachChild(n, busca);
    };
    busca(a);
    return valores;
  }
  throw new Error(`no se encuentra «${nombre}»`);
}

/** Las columnas que puede llevar esta expresión. Lo que no se sepa leer es un error: hay que mirarlo a mano. */
function columnasDe(crudo: ts.Expression, vistos = new Set<string>()): string[] {
  const e = quitaParentesis(crudo);
  if (ts.isObjectLiteralExpression(e)) {
    return e.properties.flatMap((p) => (ts.isSpreadAssignment(p) ? columnasDe(p.expression, vistos) : [p.name!.getText()]));
  }
  if (ts.isConditionalExpression(e)) return [...columnasDe(e.whenTrue, vistos), ...columnasDe(e.whenFalse, vistos)];
  if (ts.isIdentifier(e)) {
    if (e.text === "undefined" || vistos.has(e.text)) return [];
    const valores = valoresDe(e.text, e);
    if (!Array.isArray(valores)) throw new Error(`«${e.text}» llega de fuera`);
    return valores.flatMap((v) => columnasDe(v, new Set([...vistos, e.text])));
  }
  if (ts.isPropertyAccessExpression(e) && e.name.text === "extra" && ts.isIdentifier(e.expression)) {
    const valores = valoresDe(e.expression.text, e);
    if (Array.isArray(valores)) return valores.flatMap((v) => columnasDe(v, vistos));
  }
  if (ts.isCallExpression(e) && e.expression.getText() in CONSTRUCTORES) return CONSTRUCTORES[e.expression.getText()];
  throw new Error(`no se sabe qué columnas lleva: ${e.getText().slice(0, 80)}`);
}

/** Las etapas que puede llevar el segundo argumento, o null si no se sabe (entonces cuentan las dos). */
function etapasDe(crudo: ts.Expression): string[] | null {
  const e = quitaParentesis(crudo);
  if (ts.isStringLiteral(e)) return [e.text];
  if (!ts.isIdentifier(e)) return null;
  let p: ReturnType<typeof valoresDe>;
  try { p = valoresDe(e.text, e); } catch { return null; }   // importada: no se sabe
  if (Array.isArray(p) || !p.type || !ts.isUnionTypeNode(p.type)) return null;
  const literales = p.type.types.map((x) => (ts.isLiteralTypeNode(x) && ts.isStringLiteral(x.literal) ? x.literal.text : null));
  return literales.includes(null) ? null : (literales as string[]);
}

const ficheros = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) =>
  f.isDirectory() ? ficheros(join(dir, f.name)) : /\.tsx?$/.test(f.name) && !/\.test\./.test(f.name) ? [join(dir, f.name)] : []);

function escriturasDeEtapa() {
  const fuera: { donde: string; etapas: string[]; columnas: string[] }[] = [];
  for (const f of ficheros("src")) {
    const texto = readFileSync(f, "utf8");
    if (!texto.includes("setStage(")) continue;
    const sf = ts.createSourceFile(f, texto, ts.ScriptTarget.Latest, true, f.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const mira = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && /(^|\.)setStage$/.test(n.expression.getText()) && n.arguments.length >= 2) {
        const etapas = (etapasDe(n.arguments[1]) ?? [...EN_COLA]).filter((x) => EN_COLA.has(x));
        const donde = `${f}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
        if (etapas.length) {
          try { fuera.push({ donde, etapas, columnas: n.arguments[3] ? columnasDe(n.arguments[3]) : [] }); }
          catch (e) { throw new Error(`${donde}: ${(e as Error).message}`); }
        }
      }
      ts.forEachChild(n, mira);
    };
    mira(sf);
  }
  return fuera;
}

describe("la lista tiene todo lo que se escribe al recoger y al entregar", () => {
  const permitidas = (etapas: string[]) => new Set<string>([
    ...etapas.flatMap((e) => COLUMNAS_DE_LA_COLA[e as keyof typeof COLUMNAS_DE_LA_COLA] ?? []),
    ...etapas.flatMap((e) => COLUMNAS_DE_LA_COLA_SIN_CHOFER[e as keyof typeof COLUMNAS_DE_LA_COLA_SIN_CHOFER] ?? []),
    ...(etapas.includes("picked_up") ? ["assigned_driver"] : []),
  ]);

  it("desde cada pantalla que llama a setStage", () => {
    const escrituras = escriturasDeEtapa();
    // Que de verdad encuentra las que importan.
    expect(escrituras.some((x) => x.columnas.includes("pod_signature") && x.columnas.includes("photos"))).toBe(true);
    expect(escrituras.some((x) => x.columnas.includes("order_suffix"))).toBe(true);
    for (const { donde, etapas, columnas } of escrituras) {
      expect(columnas.filter((c) => !permitidas(etapas).has(c)), donde).toEqual([]);
    }
  });

  it("y desde el propio setStage: la fecha al recoger y lo que se vacía", () => {
    const s = readFileSync("src/lib/data-provider.tsx", "utf8").split("\r\n").join("\n");
    const desde = s.indexOf('const setStage = useCallback<DataState["setStage"]>');
    const cuerpo = s.slice(desde, s.indexOf("const planDeRestaurarOrden", desde));
    expect(cuerpo).toContain("const patch: Partial<Delivery> = { stage, ...extra, ...fechaAuto, ...loQueSeVacia(current, stage, extra, realRole) };");
    const entregada = { stage: "delivered", pod_delivered_at: gps.at, delivered_address: "x", done_sort_at: gps.at, delivery_date: "2026-12-28", customer_pickup: true } as unknown as Delivery;
    for (const c of claves(loQueSeVacia(entregada, "picked_up", undefined, "admin"))) expect(permitidas(["picked_up"])).toContain(c);
    for (const c of claves(loQueSeVacia({ ...entregada, stage: "picked_up" }, "delivered", undefined, "admin"))) expect(permitidas(["delivered"])).toContain(c);
    // Las que se ponen aparte son de aprobar y rechazar, que no van a la cola, y el día que queda, que se lee ya con señal.
    expect([...cuerpo.matchAll(/patch\.(\w+) = /g)].map((m) => m[1]).sort()).toEqual(["approved_at", "approved_by", "delivery_date", "delivery_date", "rejected_reason"]);
    for (const c of claves(fechaAlRecoger({ delivery_date: null }, "picked_up", undefined)!)) expect(permitidas(["picked_up"])).toContain(c);
  });

  it("y no tiene de más: cada columna la escribe alguien", () => {
    const escritas = new Set([...escriturasDeEtapa().flatMap((x) => x.columnas), "delivery_date"]);
    for (const c of Object.values(COLUMNAS_DE_LA_COLA).flat()) expect(escritas, c).toContain(c);
    expect(escritas).toContain("invoice_num");
  });
});

describe("lo que sale de una cola", () => {
  beforeEach(() => {
    const datos: Record<string, string> = {};
    vi.stubGlobal("window", { localStorage: { getItem: (k: string) => datos[k] ?? null, setItem: (k: string, v: string) => { datos[k] = v; } } });
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  async function manda(item: Partial<OutboxItem>, orden: { assigned_driver: string | null } | null = null, yo = ANA) {
    window.localStorage.setItem(OUTBOX_KEY, JSON.stringify([{ id: "x", deliveryId: "d1", at: gps.at, tries: 0, userId: yo.id, ...item }]));
    const avisos = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const enviados: Record<string, unknown>[] = [];
    await vaciaOutbox({
      yo, quien: async () => yo.id, ordenDe: async () => orden, preguntados: new Map(),
      envia: async (it, parche) => { enviados.push({ ...(parche ?? it.patch), stage: it.stage }); return "ok"; },
    });
    return { enviados, avisos: avisos.mock.calls.map((c) => String(c[0])), quedan: loadOutbox().length };
  }

  const PRUEBA = {
    pod_received_by: "Juan", pod_signature: "data:image/png;base64,AA", pod_delivered_at: gps.at, pod_lat: 1, pod_lng: 2, pod_accuracy: 5,
    delivered_address: null, photos: ["ordenes/d1/a.jpg"], photo_meta: { a: 1 },
  } as unknown as Partial<Delivery>;

  it("una entrega real sale entera: fotos, firma, GPS y quién recibe", async () => {
    const r = await manda({ stage: "delivered", patch: { stage: "delivered", ...PRUEBA } });
    expect(r).toEqual({ enviados: [{ ...PRUEBA, stage: "delivered" }], avisos: [], quedan: 0 });
  });

  it("columnas que no son de la etapa se quitan y se apuntan; la entrega sale igual", async () => {
    const r = await manda({ stage: "delivered", patch: { ...PRUEBA, stage: "approved", delivery_fee: 0, assigned_driver: "Otro", created_by: "z" } as Partial<Delivery> });
    expect(r.enviados).toEqual([{ ...PRUEBA, stage: "delivered" }]);
    expect(r.quedan).toBe(0);
    expect(r.avisos).toHaveLength(1);
    for (const c of ["delivery_fee", "assigned_driver", "created_by"]) expect(r.avisos[0]).toContain(c);
  });

  it("la factura de la que recoge el cliente y lo que se vacía al deshacer salen de la oficina y de almacén, no de un chofer", async () => {
    const bodega = { id: "u-b", role: "warehouse", full_name: "Bodega Demo" };
    const deshace = { pod_delivered_at: null, delivered_address: null };
    expect((await manda({ stage: "delivered", patch: { invoice_num: "F-1" } }, null, bodega)).enviados).toEqual([{ invoice_num: "F-1", stage: "delivered" }]);
    expect((await manda({ stage: "picked_up", patch: deshace }, null, bodega)).enviados).toEqual([{ ...deshace, stage: "picked_up" }]);
    expect((await manda({ stage: "delivered", patch: { invoice_num: "F-1" } })).enviados).toEqual([{ stage: "delivered" }]);
  });

  it("al recoger, el chofer solo se apunta a sí mismo y solo si la orden no tenía chofer", async () => {
    const recoge = (nombre: string) => ({ stage: "picked_up" as const, patch: { pickup_gps_at: gps.at, actual_pallets: 3, assigned_driver: nombre } });
    const base = { pickup_gps_at: gps.at, actual_pallets: 3, stage: "picked_up" };
    expect((await manda(recoge(ANA.full_name), { assigned_driver: null })).enviados).toEqual([{ ...base, assigned_driver: ANA.full_name }]);
    expect((await manda(recoge(ANA.full_name), { assigned_driver: "Beto Chofer" })).enviados).toEqual([base]);
    expect((await manda(recoge("Beto Chofer"), { assigned_driver: null })).enviados).toEqual([base]);
    expect((await manda(recoge("Jefe Demo"), { assigned_driver: null }, { id: "u-j", role: "admin", full_name: "Jefe Demo" })).enviados).toEqual([base]);
  });
});
