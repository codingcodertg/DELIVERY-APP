import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COLUMN_WIDTHS } from "./use-col-widths";
import { COLUMNAS_DEL_GESTOR, COLUMNAS_DEL_GESTOR_POR_DEFECTO, MARCA_V2, MARCA_V3, MARCA_V4, MARCA_V5, MARCA_V6, MARCA_V7, MARCA_V8, MARCA_V9, MARCA_V10, alternaColumna, anchoDePartida, columnaDeOrdenes, columnasDeLaTabla, columnasDelSelector, conColumnasNuevas } from "./routes-columns";
import { CLAVES_DE_PREFERENCIA, CLAVE_DE_COLUMNAS_DEL_GESTOR, guardaColumnas, leeColumnas, type ClienteDePrefs } from "./user-prefs";

/** La factura y el selector de columnas del Gestor de Rutas (D-331): el catálogo, la página y la 137. */

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");
const sinComentarios = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/^\s*\/\/.*$/, "")).join("\n");

const MARCAS = [MARCA_V2, MARCA_V3, MARCA_V4, MARCA_V5, MARCA_V6, MARCA_V7, MARCA_V8, MARCA_V9, MARCA_V10]; // + _v10
/** Las de Órdenes que la tabla del plan enseña por defecto (D-429): el juego de ventas en Órdenes, en su orden. */
// Las del plan por defecto desde D-434 (antes, desde D-429, las diez de ventas en Órdenes); D-435 sumó la ciudad de entrega.
const DEL_PLAN_POR_DEFECTO = ["pl_clase", "pl_ciudad_recogida", "pl_ciudad_entrega", "pl_invoice", "pl_address", "pl_windows"];
const NUEVAS_DE_ORDENES = ["type", "so", "po", "fee", "contact"];
const EXTRAS_DE_PARADAS = ["p_stage", "p_store", "p_account", "p_so", "p_po", "p_date", "p_fee", "p_contact", "p_priority"];
/** La prioridad (D-412) en «Sin asignar»: viene de Órdenes como las de D-376, pero NO sale por defecto ni llega a lo
 *  guardado (no tiene marca de tanda): se elige en ⚙. */
const PRIORIDAD_EN_SIN_ASIGNAR = ["priority"];
/** «Sin asignar» en el orden de Órdenes (D-402), escrito a mano para que se lea: `status` es la «Etapa» y va donde
 *  `stage`; la recogida, que Órdenes no tiene, delante de la dirección de entrega. */
const ORDEN_DE_VENTAS_EN_EL_GESTOR = ["po", "so", "invoice", "type", "account", "contact", "status", "store", "date", "pallets", "fee", "pickup", "address", "windows", "priority"];

describe("las columnas del Gestor", () => {
  it("la FACTURA está en «Sin asignar» y se ve por defecto — que es lo que el dueño pidió y no aparecía", () => {
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "invoice")).toMatchObject({ en: "Invoice #", es: "Factura #", tablas: ["sinAsignar"] });
    expect(COLUMNAS_DEL_GESTOR_POR_DEFECTO).toContain("invoice");
    // Hasta D-402 salía la primera (D-331); ahora, donde la pone Órdenes: tras PO y SO.
    expect(columnasDeLaTabla("sinAsignar", COLUMNAS_DEL_GESTOR_POR_DEFECTO).map((c) => c.key).slice(0, 3)).toEqual(["po", "so", "invoice"]);
  });
  it("por defecto «Sin asignar» enseña todas las suyas, en el orden de Órdenes vista por ventas (D-376, D-402)", () => {
    // Todas menos la prioridad (D-412), que nace escondida y se elige en ⚙.
    expect(columnasDeLaTabla("sinAsignar", COLUMNAS_DEL_GESTOR_POR_DEFECTO).map((c) => c.key)).toEqual(ORDEN_DE_VENTAS_EN_EL_GESTOR.filter((k) => k !== "priority"));
    // La de paradas, las cinco de siempre y ninguna de las nuevas: esas se eligen. D-445: más la ciudad de recogida, delante
    // de la de entrega.
    expect(columnasDeLaTabla("paradas", COLUMNAS_DEL_GESTOR_POR_DEFECTO).map((c) => c.key)).toEqual(["p_type", "p_ciudad_recogida", "p_address", "p_eta", "p_actual", "p_windows", "p_rep"]); // + p_rep (columna «Usuario» de paradas)
  });
  it("el orden es el de la tabla, no el de quien marca; una clave que ya no existe se ignora; y cada columna sale solo en SU tabla", () => {
    expect(columnasDeLaTabla("sinAsignar", ["pallets", "columna_retirada", "fee", "invoice", "p_eta"]).map((c) => c.key)).toEqual(["invoice", "pallets", "fee"]);
    // Desde D-408 la factura es FIJA: una lista sin ella —vacía, o guardada antes— la enseña igual.
    expect(columnasDeLaTabla("sinAsignar", []).map((c) => c.key)).toEqual(["invoice"]);
    expect(columnasDeLaTabla("sinAsignar", ["pallets", "address"]).map((c) => c.key)).toEqual(["invoice", "pallets", "address"]);
    expect(columnasDeLaTabla("paradas", [])).toEqual([]);
  });
  it("D-408 → D-410: la factura es fija —no se puede desmarcar—, pero el ⚙ la lista para poder MOVERLA, con la casilla apagada", () => {
    expect(COLUMNAS_DEL_GESTOR.filter((c) => c.fija).map((c) => c.key)).toEqual(["invoice"]);
    expect(columnasDelSelector("sinAsignar", null).map((c) => c.key)).toEqual(ORDEN_DE_VENTAS_EN_EL_GESTOR);
    expect(columnasDelSelector("paradas", null).map((c) => c.key)).toEqual(COLUMNAS_DEL_GESTOR.filter((c) => c.tablas.includes("paradas")).map((c) => c.key));
    const selector = plano(sinComentarios(leer("src/components/SelectorDeColumnas.tsx")));
    expect(selector).toContain('<input type="checkbox" checked={!!c.fija || elegidas.includes(c.key)} disabled={!!c.fija} onChange={() => onAlterna(c.key)} />');
  });
  it("D-408: la dirección de entrega se llama «Ciudad de entrega» en las dos tablas, con la MISMA clave guardada", () => {
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "address")).toMatchObject({ en: "Delivery City", es: "Ciudad de entrega" });
    // D-445: «Paradas: Ciudad» a secas pasó a «Ciudad de entrega», con la de recogida al lado. La clave no cambia.
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "p_address")).toMatchObject({ en: "Stops: Delivery city", es: "Paradas: Ciudad de entrega", indice: 4 });
    // Una lista o plantilla guardada con `address` sigue enseñando la columna, en su sitio de D-402 (tras la recogida).
    expect(columnasDeLaTabla("sinAsignar", ["address", "pickup", ...MARCAS]).map((c) => c.key)).toEqual(["invoice", "pickup", "address"]);
  });
  it("D-376: lo guardado cuando existía «Programadas» —chofer, carga, parada— se ignora sin romper, y al marcar se limpia", () => {
    for (const k of ["driver", "load", "stop"]) expect(COLUMNAS_DEL_GESTOR.some((c) => c.key === k), k).toBe(false);
    const guardada = ["invoice", "driver", "load", "stop", "pallets", MARCA_V2, MARCA_V3];
    expect(columnasDeLaTabla("sinAsignar", conColumnasNuevas(guardada)).map((c) => c.key)).toEqual(["po", "so", "invoice", "type", "contact", "pallets", "fee"]);
    expect(alternaColumna(guardada, "account")).toEqual(["invoice", "account", "pallets", ...MARCAS]);
  });
  it("todas las columnas del catálogo salen en alguna tabla, y toda la que sale en una tabla está en el catálogo", () => {
    const todas = COLUMNAS_DEL_GESTOR.map((c) => c.key);
    const enTablas = new Set((["sinAsignar", "paradas", "plan"] as const).flatMap((tb) => columnasDeLaTabla(tb, todas)).map((c) => c.key));
    expect([...enTablas].sort()).toEqual([...todas].sort());
    for (const c of COLUMNAS_DEL_GESTOR) for (const tabla of ["sinAsignar", "paradas", "plan"] as const) expect(columnasDeLaTabla(tabla, [c.key]).some((x) => x.key === c.key), `${c.key} en ${tabla}`).toBe(c.tablas.includes(tabla));
  });
  it("marcar y desmarcar: en orden canónico, sin repetidas y sin claves desconocidas — y con las tres marcas siempre", () => {
    expect(alternaColumna(["pallets", "invoice"], "account")).toEqual(["invoice", "account", "pallets", ...MARCAS]);
    expect(alternaColumna(["invoice", "account"], "invoice")).toEqual(["account", ...MARCAS]);
    expect(alternaColumna(["invoice", "invoice", "no_existe"], "fee")).toEqual(["invoice", "fee", ...MARCAS]);
    expect(alternaColumna([], "no_existe")).toEqual(MARCAS);
    expect(alternaColumna(["invoice", ...MARCAS], "account")).toEqual(["invoice", "account", ...MARCAS]);
  });
  it("la DIRECCIÓN de entrega está en «Sin asignar», que es lo que el dueño echó en falta (D-346)", () => {
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "address")).toMatchObject({ tablas: ["sinAsignar"] });
  });
  it("a quien guardó sus columnas ANTES de cada tanda le llegan las nuevas; a quien las quitó después, no le vuelven", () => {
    const deAntes = conColumnasNuevas(["invoice", "pallets"]);
    expect(deAntes).toEqual(["invoice", "pallets", "address", "p_type", "p_pallets", "p_address", "p_eta", "p_windows", MARCA_V2, "pickup", MARCA_V3, ...NUEVAS_DE_ORDENES, MARCA_V4, MARCA_V5, ...DEL_PLAN_POR_DEFECTO, MARCA_V6, MARCA_V7, "p_ciudad_recogida", MARCA_V8, "p_actual", MARCA_V9, "p_rep", MARCA_V10]); // + p_rep y _v10 (columna «Usuario» de paradas)
    expect(columnasDeLaTabla("sinAsignar", deAntes).map((c) => c.key)).toEqual(["po", "so", "invoice", "type", "contact", "pallets", "fee", "pickup", "address"]);
    // Ya conoce las de D-346 (lleva la v2) y quitó la dirección: se respeta; pero la recogida de D-353 sí le llega, una vez.
    expect(conColumnasNuevas(["invoice", MARCA_V2])).toEqual(["invoice", MARCA_V2, "pickup", MARCA_V3, ...NUEVAS_DE_ORDENES, MARCA_V4, MARCA_V5, ...DEL_PLAN_POR_DEFECTO, MARCA_V6, MARCA_V7, "p_ciudad_recogida", MARCA_V8, "p_actual", MARCA_V9, "p_rep", MARCA_V10]); // + p_rep y _v10 (columna «Usuario» de paradas)
    // Con la v3 y sin la v4 (guardó antes de D-376): le llegan las de Órdenes, una vez.
    expect(conColumnasNuevas(["invoice", MARCA_V2, MARCA_V3])).toEqual(["invoice", MARCA_V2, MARCA_V3, ...NUEVAS_DE_ORDENES, MARCA_V4, MARCA_V5, ...DEL_PLAN_POR_DEFECTO, MARCA_V6, MARCA_V7, "p_ciudad_recogida", MARCA_V8, "p_actual", MARCA_V9, "p_rep", MARCA_V10]); // + p_rep y _v10 (columna «Usuario» de paradas)
    // Con la v4 y sin la v5 (guardó antes de que el plan tuviera columnas, D-429): le llegan las del plan por defecto, una vez.
    expect(conColumnasNuevas(["invoice", MARCA_V2, MARCA_V3, MARCA_V4])).toEqual(["invoice", MARCA_V2, MARCA_V3, MARCA_V4, MARCA_V5, ...DEL_PLAN_POR_DEFECTO, MARCA_V6, MARCA_V7, "p_ciudad_recogida", MARCA_V8, "p_actual", MARCA_V9, "p_rep", MARCA_V10]); // + p_rep y _v10 (columna «Usuario» de paradas)
    // Con todas las marcas, ya nada se añade: quitó el costo y se respeta.
    expect(conColumnasNuevas(["invoice", ...MARCAS])).toEqual(["invoice", ...MARCAS]);
    // Una que ya la tenía no la gana dos veces.
    expect(conColumnasNuevas(["address", "fee"]).filter((k) => k === "address" || k === "fee")).toEqual(["address", "fee"]);
  });
  it("las de Órdenes en paradas NO llegan a lo guardado ni al defecto: se eligen", () => {
    for (const k of [...EXTRAS_DE_PARADAS, ...PRIORIDAD_EN_SIN_ASIGNAR]) {
      expect(COLUMNAS_DEL_GESTOR_POR_DEFECTO, k).not.toContain(k);
      expect(conColumnasNuevas(["invoice"]), k).not.toContain(k);
    }
  });
  it("la tabla de paradas: lo que se quita no se pinta; por defecto salen las cinco de siempre", () => {
    const paradas = (elegidas: readonly string[]) => columnasDeLaTabla("paradas", elegidas).map((c) => c.key);
    // D-445: con la ciudad de recogida delante de la de entrega.
    expect(paradas(COLUMNAS_DEL_GESTOR_POR_DEFECTO)).toEqual(["p_type", "p_ciudad_recogida", "p_address", "p_eta", "p_actual", "p_windows", "p_rep"]); // + p_rep (columna «Usuario» de paradas)
    expect(paradas(alternaColumna(COLUMNAS_DEL_GESTOR_POR_DEFECTO, "p_eta"))).toEqual(["p_type", "p_ciudad_recogida", "p_address", "p_actual", "p_windows", "p_rep"]); // + p_rep (columna «Usuario» de paradas)
    expect(paradas(["invoice", MARCA_V2])).toEqual([]);
    // Los puestos viejos (`indice`) ya no pintan: solo dicen de qué casilla de `rtg_routes_stops8` se hereda el ancho.
    const puestos = COLUMNAS_DEL_GESTOR.filter((c) => c.tablas.includes("paradas") && c.indice != null).map((c) => c.indice);
    expect(puestos).toEqual([2, 4, 5, 6]);   // el 3 era `p_pallets`, quitada en D-444
  });
  it("las columnas de Órdenes en paradas: solo las elegidas, de partida detrás de las cinco de siempre, y ninguna con puesto", () => {
    expect(columnasDeLaTabla("paradas", ["p_fee", "p_type", "p_stage", "fee"]).map((c) => c.key)).toEqual(["p_type", "p_stage", "p_fee"]);
    // D-445: la ciudad de recogida tampoco tiene puesto (nació con los anchos por clave), y va delante de las de Órdenes.
    expect(columnasDeLaTabla("paradas", COLUMNAS_DEL_GESTOR.map((c) => c.key)).filter((c) => c.indice == null).map((c) => c.key)).toEqual(["p_ciudad_recogida", "p_actual", ...EXTRAS_DE_PARADAS.slice(0, 3), "p_rep", ...EXTRAS_DE_PARADAS.slice(3)]);
  });
});

describe("D-376: las columnas de Órdenes, con el rótulo, la celda y el valor de Órdenes", () => {
  // Solo el catálogo `ORDER_COLUMNS`, para que un `key:` de otro sitio del fichero no conteste por él.
  const tabla = leer("src/components/OrdersTable.tsx").split("export const ORDER_COLUMNS: OrderColumn[] = [")[1].split("\n];")[0];
  // El rótulo de cada columna de `ORDER_COLUMNS`, leído de su fuente: el catálogo tiene JSX y no se importa aquí.
  const rotuloEnOrdenes = (key: string) => {
    const m = new RegExp(`key: "${key}", en: "([^"]+)", es: "([^"]+)"`).exec(tabla);
    expect(m, key).not.toBeNull();
    return { en: m![1], es: m![2] };
  };
  const quitaPrefijo = (s: string) => s.replace(/^[^:]+: /, "");

  it("en «Sin asignar» están tipo, SO, PO, costo y contacto; y en paradas, las ocho, todas elegibles en su ⚙", () => {
    for (const k of NUEVAS_DE_ORDENES) expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === k), k).toMatchObject({ tablas: ["sinAsignar"], deOrdenes: k });
    for (const k of PRIORIDAD_EN_SIN_ASIGNAR) expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === k), k).toMatchObject({ tablas: ["sinAsignar"], deOrdenes: k, oculta: true });
    for (const k of EXTRAS_DE_PARADAS) expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === k), k).toMatchObject({ tablas: ["paradas"], deOrdenes: k.slice(2), oculta: true });
  });
  it("el `status` del Gestor ES la etapa de Órdenes: se llama igual y se pinta con su celda, sin columna duplicada", () => {
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "status")).toMatchObject({ en: "Stage", es: "Etapa", deOrdenes: "stage" });
    expect(COLUMNAS_DEL_GESTOR.some((c) => c.key === "stage")).toBe(false);
  });
  it("cada columna que viene de Órdenes lleva EXACTAMENTE su rótulo en los dos idiomas", () => {
    const deOrdenes = COLUMNAS_DEL_GESTOR.filter((c) => c.deOrdenes);
    // Y las de la tabla del plan (D-429): todas las de Órdenes, cada una con su rótulo de Órdenes.
    expect(deOrdenes.length).toBe(1 + NUEVAS_DE_ORDENES.length + PRIORIDAD_EN_SIN_ASIGNAR.length + EXTRAS_DE_PARADAS.length + 17); // + p_rep (columna «Usuario» de paradas)   // 16 desde D-652 («rep»)
    for (const c of deOrdenes) {
      const r = rotuloEnOrdenes(c.deOrdenes!);
      expect({ en: quitaPrefijo(c.en), es: quitaPrefijo(c.es) }, c.key).toEqual(r);
    }
  });
  it("cada columna que viene de Órdenes nace con el ancho de Órdenes — la etapa, 108, para que no salga «Program…»", () => {
    expect(COLUMN_WIDTHS.stage).toBeGreaterThan(100);
    expect(anchoDePartida("status", COLUMN_WIDTHS)).toBe(COLUMN_WIDTHS.stage);
    for (const c of COLUMNAS_DEL_GESTOR.filter((x) => x.deOrdenes)) expect(anchoDePartida(c.key, COLUMN_WIDTHS), c.key).toBe(COLUMN_WIDTHS[c.deOrdenes!]);
    // Las que el Gestor pinta a su manera siguen con el ancho general de su tabla, aunque Órdenes tenga una con su clave.
    for (const k of ["invoice", "account", "address", "date", "no_existe"]) expect(anchoDePartida(k, COLUMN_WIDTHS), k).toBeUndefined();
  });
  it("`columnaDeOrdenes` devuelve la columna de Órdenes de cada clave, y nada para las que el Gestor pinta a su manera", () => {
    const catalogo = ["stage", "type", "store", "account", "so", "po", "invoice", "date", "fee", "contact"].map((key) => ({ key }));
    expect(columnaDeOrdenes("fee", catalogo)).toBe(catalogo.find((o) => o.key === "fee"));
    expect(columnaDeOrdenes("status", catalogo)).toBe(catalogo.find((o) => o.key === "stage"));
    expect(columnaDeOrdenes("p_date", catalogo)).toBe(catalogo.find((o) => o.key === "date"));
    for (const k of ["invoice", "account", "store", "date", "p_type", "no_existe"]) expect(columnaDeOrdenes(k, catalogo), k).toBeUndefined();
  });
});

describe("se guarda por persona, en su propia clave", () => {
  it("lee y guarda `routes_columns`, no `order_columns`", async () => {
    const llamadas: unknown[][] = [];
    const cliente: ClienteDePrefs = { from: () => ({
      select: () => ({ eq: (_c1, v1) => ({ eq: (_c2, v2) => ({ maybeSingle: async () => { llamadas.push(["lee", v1, v2]); return { data: { value: { logistics: ["invoice"] } }, error: null }; } }) }) }),
      upsert: (fila) => ({ select: async () => { llamadas.push(["guarda", fila.key, fila.value]); return { data: [{ user_id: fila.user_id }], error: null }; } }),
    }) };
    expect(await leeColumnas(cliente, "yo", CLAVE_DE_COLUMNAS_DEL_GESTOR)).toEqual({ leida: true, hayFila: true, columnas: { logistics: ["invoice"] }, orden: {}, anchos: {}, plantillas: [], filtros: [] });
    expect(await guardaColumnas(cliente, "yo", { logistics: ["invoice", "account"] }, CLAVE_DE_COLUMNAS_DEL_GESTOR)).toBe(true);
    expect(llamadas).toEqual([["lee", "yo", "routes_columns"], ["guarda", "routes_columns", { logistics: ["invoice", "account"] }]]);
  });
});

describe("la página del Gestor", () => {
  const pagina = plano(sinComentarios(leer("src/app/(app)/routes/page.tsx")));
  it("«Sin asignar» se pinta desde el catálogo, con la factura leída de la orden", () => {
    // Desde D-410, en el orden de la persona (`ordenGestor`; sin orden propio, el de ventas de D-402).
    // Nota D-548: desde el catálogo, sí, pero las columnas de PARADAS (`columnasDeLasOrdenes`), y la factura se pinta como
    // en paradas (`facturaConSuId`, con el ID al lado); `enlaceALaOrden` se quitó.
    expect(pagina).toContain('const colsSinAsignar = columnasDeLasOrdenes("sinAsignar", colsGestor, ordenGestor);');
    // Desde D-360 la factura es un enlace que abre la orden. Desde D-408 las cabeceras con menú son SOLO las del
    // catálogo: el ID fijo que iba delante ya no está.
    // Nota D-574: la celda de la factura se parte en varias líneas (lleva el 📅 de Reprogramar en línea).
    expect(pagina.split('if (c.key === "invoice") return (').length - 1).toBe(1);
    expect(pagina).toMatch(/<td key=\{c\.key\} className="ordno">\s*\{facturaConSuId\(d\)\}/);
    expect(pagina).toContain("const menuSinAsignar: ColumnaConMenu[] = colsSinAsignar.map(");
    // Puesto al día por D-462: las cabeceras las pinta `tablaDeOrdenes` desde `vista.menu` («Sin asignar» le pasa `menuSinAsignar`).
    expect(pagina).toContain("{menu.map((c) => <th key={c.key}>");
    expect(pagina).toContain("columnas: colsSinAsignar, menu: menuSinAsignar,");
    // La tabla de paradas enseñaba la factura en el puesto 1; D-444 puso el ID en su lugar; D-456 (2026-10-01, «Invoice number
    // is more important») devuelve la factura, que abre la orden, con el ID debajo (`facturaYId`).
    // D-592: detrás de la factura va el 📅 de «Reprogramar» (también en la D de otra carga).
    expect(pagina).toContain('<td className="ordno">{facturaDeLaParada(d)}{iconoDeReprogramar(d)}</td>');
    expect(pagina).toContain("const facturaConSuId = (d: Delivery) => { const n = facturaYId(d); const gesto = abreLaOrden(d);");
    // D-459: el ID va AL LADO de la factura, en la misma línea (`.factura-e-id`), no debajo.
    expect(pagina).toContain("{n.id && <span data-id-de-la-orden title={n.id}>{n.id}</span>}");
    expect(pagina).not.toContain("enlaceConElId");
  });
  it("D-408: sin columna del ID en «Sin asignar»; en paradas, el ID vuelve en el puesto de la factura (D-444)", () => {
    for (const muerto of ["COL_ID", "CLAVE_ID", 'poolCols.widthOf("__id")', 'poolCols.startResize("__id")', "#{orderLabel(d)}</td>", '<span className="parada-id">', 'className="parada-factura"'])
      expect(pagina, muerto).not.toContain(muerto);
    // Puesto al día por D-462: `columnas` son las de la vista (`colsSinAsignar` o `colsTodas`), en `tablaDeOrdenes`.
    expect(pagina).toContain("style={anchoDeTabla([28, ...columnas.map((c) => anchoEnSinAsignar(c.key)), vista.anchoDeAcciones])}");
    expect(pagina).toContain('cabeceraDeAcciones: t("Assign to", "Asignar a"), anchoDeAcciones: 116,');
    expect(pagina).toContain("<td colSpan={columnas.length + 2} className=\"empty\">");
    // El dueño, 2026-09-29: «en vez de facturas, pongas el ID»; y el 2026-10-01 (D-456): «Invoice number is more important».
    // La cabecera vuelve a decir «Factura #». La clave del ancho sigue siendo `_factura`.
    expect(pagina).toContain('{t("Invoice #", "Factura #")}<span className="col-resizer" onMouseDown={asaDeParada("_factura")} /></th>');
    expect(pagina).not.toContain('<th>{t("ID", "ID")}');
    expect(pagina).not.toContain('<th>{t("Invoice #", "Factura #")}<span className="col-resizer" onMouseDown={asaDeParada("_factura")} /></th>');
  });
  // Nota D-548: `enlaceALaOrden` se quitó —«Sin asignar» y «Todas» pintan la factura como paradas, con `facturaConSuId`—.
  // Lo que fijaba (abre con el gesto de siempre; gris sin factura) lo fija ahora la celda de paradas.
  it("D-408: el enlace abre con el gesto de siempre, y va gris sin factura (desde D-548, el de paradas en las tres tablas)", () => {
    expect(pagina).not.toContain("const enlaceALaOrden = (d: Delivery) => {");
    const i = pagina.indexOf("const facturaConSuId = (d: Delivery) => {");
    expect(i).toBeGreaterThan(-1);
    const cuerpo = pagina.slice(i, pagina.indexOf("};", i));
    expect(cuerpo).toContain("const gesto = abreLaOrden(d);");
    expect(cuerpo).toContain(': { ...gesto.style, color: "var(--gray)" }}>{n.principal}</span>');
  });
  it("D-408: la columna de la ciudad pinta `ciudadDeEntrega` (desde D-423, con las ciudades conocidas), con la dirección entera en el title, en las dos tablas", () => {
    // Nota D-548: la celda de la ciudad de «Sin asignar» (`address`) ya no se pinta —esa tabla pinta las de paradas—, y la
    // de paradas se pinta UNA vez, en `celdaDeParada`, para todas las tablas.
    expect(pagina).not.toContain('c.key === "address" ? <span');
    // En paradas, por su clave desde D-410; su rótulo es el del catálogo sin «Stops: » («City / Ciudad»; desde D-445,
    // «Delivery city / Ciudad de entrega»).
    expect(pagina.split('case "p_address": return <td key={c.key} title={d?.delivery_address || undefined}>{(d && ciudadDeEntrega(d.delivery_address, ciudadesQueSeConocen)) || "—"}{!como.sinAviso && <AvisoSoloCiudad orden={d} corto />}</td>;').length - 1).toBe(1);
    expect(COLUMNAS_DEL_GESTOR.find((c) => c.key === "p_address")).toMatchObject({ en: "Stops: Delivery city", es: "Paradas: Ciudad de entrega" });
    // El botón de abrir y cerrar la dirección se fue con ella.
    expect(pagina).not.toMatch(/addrWide|Expand address|Contraer dirección/);
    // Lo que no es la columna sigue con la dirección entera: el aviso de paradas sin pin la nombra.
    expect(pagina).toContain('t("no delivery address", "sin dirección de entrega")');
  });
  it("D-346: la dirección y la recogida se pintan en «Sin asignar», lo guardado de antes recibe las columnas nuevas, y la sugerencia de chofer ya no está", () => {
    // La dirección enseña solo la ciudad desde D-408: lo fija la prueba de la ciudad, más arriba.
    // Nota D-548: «Sin asignar» ya no pinta su «Recogida» (`pickup`): pinta la «Ciudad de recogida» de paradas.
    expect(pagina).not.toContain('c.key === "pickup" ? <span');
    expect(pagina.split('case "p_ciudad_recogida": return').length - 1).toBe(1);
    // Desde D-434 por `preferenciasDelGestorAlLeer`, que llama a `conColumnasNuevas` (lo prueba columnas-del-plan.test).
    expect(pagina).toContain("const al = preferenciasDelGestorAlLeer(leido.columnas[rol], leido.orden[rol]);");
    expect(pagina).toContain("if (al.columnas) setColsGestor(al.columnas);");
    expect(pagina).not.toContain("suggestDriverFor");
    expect(pagina).not.toContain("same store, has room");
  });
  it("D-346 → D-410: la tabla de paradas pinta SOLO las elegidas, en el orden de la persona — col, cabecera y celda por la misma lista", () => {
    // Hasta D-410: puestos fijos (`indicesOcultosDeParadas`) y las de Órdenes detrás (`extrasDeParadas`). Ahora, una lista.
    expect(pagina).toContain('const colsParadas = columnasDeLaTabla("paradas", colsGestor, ordenGestor);');
    for (const muerto of ["paradasOcultas", "paradasExtra", "indicesOcultosDeParadas", "extrasDeParadas", "stopExtraCols", "useColWidths(", "stopCols.widths"])
      expect(pagina, muerto).not.toContain(muerto);
    const col = pagina.indexOf("{colsParadas.map((c) => <col key={c.key} style={{ width: anchoDeParada(c.key) }} />)}");
    const th = pagina.indexOf("{colsParadas.map((c) => <th key={c.key}");
    // Nota D-548: la celda la pinta `celdaDeParada`, una para las filas P, D y hechas (y para «Sin asignar» y «Todas»).
    const td = pagina.indexOf('{colsParadas.map((c) => celdaDeParada(c, d, { tipo: "D",', th);
    expect(col).toBeGreaterThan(-1);
    expect(th).toBeGreaterThan(col);
    expect(td).toBeGreaterThan(th);
    // Número de parada y factura delante de las elegidas; las acciones, detrás.
    expect(pagina.indexOf('<col style={{ width: anchoDeParada("_factura") }} />')).toBeLessThan(col);
    expect(pagina.indexOf('<col style={{ width: anchoDeParada("_acciones") }} />')).toBeGreaterThan(col);
    const factura = pagina.indexOf('<td className="ordno">{facturaDeLaParada(d)}{iconoDeReprogramar(d)}{etiquetaDeLaCarga(d)}<PastillaDeRegreso d={d} lang={lang} /></td>', th);
    expect(factura).toBeGreaterThan(-1);
    expect(factura).toBeLessThan(td);
    // Las cinco de siempre, cada una por su clave, UNA vez (en `celdaDeParada`); y las de Órdenes con la celda de Órdenes.
    for (const k of ["p_type", "p_ciudad_recogida", "p_address", "p_eta", "p_windows"]) expect(pagina.split(`case "${k}": return`).length - 1, k).toBe(1);
    // La celda de siempre sigue; «Cambiar etapa» (solo admin) la envuelve con sus acciones cuando está activo.
    expect(pagina).toContain("if (accionesEtapa.length === 0) return <td key={c.key} className={clasePastillas(c.key)}>{celdaDeOrdenes(c.key, d)}</td>;");
    expect(pagina.split("{colsParadas.map((c) => celdaDeParada(").length - 1).toBe(3);
  });
  it("D-376 → D-410: los colSpan cuentan las fijas y las elegidas, y el ancho de la tabla suma las mismas", () => {
    // D-443: #, factura, la CUENTA de pallets (fija), las elegidas y las acciones.
    expect(pagina).toContain("const columnasDeParadas = 4 + colsParadas.length;");
    // Solo el aviso ocupa la tabla entera (la cabecera de cada viaje se fue con los viajes); las filas P, Base y «otra
    // carga» ocupan justo las elegidas, tras las tres fijas.
    expect(pagina.split("<td colSpan={columnasDeParadas}").length - 1).toBe(1);
    // Desde D-444 la fila P pinta sus columnas (una orden por fila): quedan las Base y «otra carga».
    expect(pagina.split("<td colSpan={colsParadas.length}").length - 1).toBe(3); // 367: + la fila R
    expect(pagina).toContain('width: anchoDelNumero(u.key) + ["_factura", "_cuenta", ...colsParadas.map((c) => c.key), "_acciones"].reduce((sum, k) => sum + anchoDeParada(k), 0)');
  });
  it("D-410: los anchos de paradas van por CLAVE, en la llave nueva, sembrada antes de que el hook la lea", () => {
    expect(pagina).toContain("const stopCols = useColWidthMap(LLAVE_DE_ANCHOS_DE_PARADAS, 100);");
    const siembra = pagina.indexOf('useState(() => { if (typeof window !== "undefined") siembraAnchosDeParadas(window.localStorage); return 0; });');
    expect(siembra).toBeGreaterThan(-1);
    expect(siembra).toBeLessThan(pagina.indexOf("const stopCols = useColWidthMap(LLAVE_DE_ANCHOS_DE_PARADAS"));
    // Puesto al día por D-485: el de `_n` no baja de su partida (`anchoDelNumeroDeParada`); los demás, igual que antes.
    expect(pagina).toContain("const anchoDeParada = (clave: string) => { const w = stopCols.widthOf(clave, anchoDePartidaDeParada(clave, COLUMN_WIDTHS)); return clave === \"_n\" ? anchoDelNumeroDeParada(w) : clave === \"_acciones\" ? anchoDeLasAcciones(w) : w; };");
    expect(pagina).toContain("const asaDeParada = (clave: string) => stopCols.startResize(clave, anchoDePartidaDeParada(clave, COLUMN_WIDTHS));");
    expect(pagina).toContain('<span className="col-resizer" onMouseDown={asaDeParada(c.key)} />');
  });
  it("D-376: «Sin asignar» pinta, ordena y filtra las de Órdenes con las funciones de Órdenes", () => {
    expect(pagina).toContain('import { ORDER_COLUMNS } from "@/components/OrdersTable";');
    // D-409: el contexto lleva además `recibidas`, para que la columna de Etapa pinte «Received» como en Órdenes.
    expect(pagina).toContain("const ctxDeOrdenes = useMemo(() => ({ lang, t, motivos: motivosDeAnulacion(settings), recibidas, marcas: marcasDeParada, nombreDe: nombresPorId(users), me, marcadoPor }), [lang, t, settings, recibidas, marcasDeParada, users, me, marcadoPor]);");
    expect(pagina).toContain("const recibidas = useMemo(() => idsRecibidasPorAlmacen(events), [events]);");
    expect(pagina).toContain("const deOrdenes = useMemo(() => ({ catalogo: columnasDeOrdenes, ctx: ctxDeOrdenes }), [columnasDeOrdenes, ctxDeOrdenes]);");
    // D-423: con las ciudades conocidas, las mismas que la celda.
    // Nota D-548: con las tiendas y la llegada de la orden, para las columnas de paradas que estas tablas pintan ahora.
    // D-782: y las reglas de los tipos, para que una recogida libre diga la ciudad de su dirección.
    expect(pagina).toContain("(clave: string, d: Delivery) => valorDelGestor(clave, d, deOrdenes, ciudadesQueSeConocen, { tiendas: settings.stores ?? [], reglas: settings.order_type_rules, llegada: llegadaDeLaOrden }),");
    expect(pagina).toContain("etiqueta: etiquetaDelGestor(c.key, deOrdenes)");
    expect(pagina).toContain("const celdaDeOrdenes = (clave: string, d: Delivery) => columnaDeOrdenes(clave, columnasDeOrdenes)?.cell(d, ctxDeOrdenes);");
    // D-NEXT: son las de Órdenes, con «Tipo» diciendo Stock u Orden de venta en vez de Intertienda.
    expect(pagina).toContain("columnasDeOrdenesEnElGestor(ORDER_COLUMNS, settings.order_type_rules, lang)");
    expect(pagina).toContain('const clasePastillas = (clave: string) => (clave === "type" || clave === "pl_clase" || columnaDeOrdenes(clave, ORDER_COLUMNS)?.pastillas ? "td-pastillas" : undefined);');
    // Nota D-548: las de Órdenes de estas tablas son ahora las de paradas (`p_stage`, `p_fee`…), por `celdaDeParada`, que
    // las pinta con la celda de Órdenes; las fijas que vienen de Órdenes (el chofer de «Todas»), aquí.
    expect(pagina).toContain("if (c.tablas.includes(TABLA_DE_LAS_ORDENES)) {");
    expect(pagina).toContain("return <td key={c.key} className={clasePastillas(c.key)}>{c.deOrdenes ? celdaDeOrdenes(c.key, d) : \"—\"}</td>;");
    // La pastilla de etapa que la página pintaba a mano se fue: la pinta la celda de Órdenes.
    expect(pagina).not.toContain("stageLabel(d.stage, lang)");
  });
  it("D-376: «Sin asignar» usa el ancho de Órdenes en la tabla, en cada col y en el asa; y el hook lo respeta por debajo de lo arrastrado", () => {
    expect(pagina).toContain("const anchoEnSinAsignar = (clave: string) => poolCols.widthOf(`g_${clave}`, anchoDePartida(clave, COLUMN_WIDTHS));");
    // Puesto al día por D-462: la tabla la pinta `tablaDeOrdenes` con `columnas` (las de la vista); «Todas» comparte los anchos.
    expect(pagina).toContain("...columnas.map((c) => anchoEnSinAsignar(c.key)), vista.anchoDeAcciones])");   // la de acciones: 116 en «Sin asignar», 136 en «Todas» (D-462)
    expect(pagina).toContain("{columnas.map((c) => <col key={c.key} style={{ width: anchoEnSinAsignar(c.key) }} />)}");
    expect(pagina).toContain("onMouseDown={poolCols.startResize(`g_${c.key}`, anchoDePartida(c.key, COLUMN_WIDTHS))}");
    expect(pagina).not.toContain("poolCols.widthOf(`g_${c.key}`)");
    const hook = plano(leer("src/lib/use-col-widths.ts"));
    expect(hook).toContain("const widthOf = (key: string, porDefecto?: number) => widths[key] ?? COLUMN_WIDTHS[key] ?? porDefecto ?? defaultWidth;");
    expect(hook).toContain("const base = widths[key] ?? COLUMN_WIDTHS[key] ?? porDefecto ?? defaultWidth;");
  });
  it("D-376: la pestaña «Programadas» ya no está, ni lo que colgaba de ella; su cuenta lleva a las rutas", () => {
    for (const muerto of ['"scheduled"', "setTab(\"scheduled\")", "colsProgramadas", "ordenProgramadas", "menuProgramadas", "schedCols", "rtg_routes_sched4", "const scheduled ="])
      expect(pagina, muerto).not.toContain(muerto);
    // D-462 suma «todas» (todas las del día, con chofer o sin él): no es «Programadas», que repetía lo de cada tarjeta.
    expect(pagina).toContain('const [tab, setTab] = useState<"routes" | "orders" | "todas" | "board" | "timeline">("routes");');
    // D-459: la franja de cuatro casillas de arriba se quitó; la cuenta de programadas va en la pestaña «Rutas».
    expect(pagina).toContain("<span data-cuenta-programadas>{t(`${scheduledCount} scheduled`, `${scheduledCount} programadas`)}</span>");
    expect(pagina).not.toContain('label: t("Scheduled", "Programadas")');
  });
  it("el selector marca y desmarca con la función probada, se cierra al hacer clic fuera, y nace con el defecto", () => {
    expect(pagina).toContain("const [colsGestor, setColsGestor] = useState<string[]>([...COLUMNAS_DEL_GESTOR_POR_DEFECTO]);");
    expect(pagina).toContain("const next = alternaColumna(colsGestor, key);");
    // Cada ⚙ ofrece las de SU tabla, nuevas incluidas, y marca con la función probada.
    // Desde D-408 con `columnasElegibles` (sin la factura); desde D-410 con `columnasDelSelector`: toda SU tabla, en el
    // orden de la persona, con la factura fija de casilla apagada.
    expect(pagina).toContain('columnas={columnasDelSelector("paradas", ordenGestor)} elegidas={colsGestor} onAlterna={alternaColumnaDelGestor}');
    // Puesto al día por D-462: el ⚙ de «Sin asignar» y el de «Todas» los pinta `tablaDeOrdenes` con el `selector` de su vista.
    expect(pagina).toContain("columnas={vista.selector} elegidas={colsGestor} onAlterna={alternaColumnaDelGestor}");
    // Nota D-548: el `selector` de las dos vistas es el de paradas.
    expect(pagina.split("selector: columnasDelSelectorDeLasOrdenes(ordenGestor)").length - 1).toBe(2);
  });
  it("D-379: el ⚙ de paradas se pinta UNA VEZ POR CHOFER, y cada uno tiene su estado y su caja — no uno de la página para todos", () => {
    // El fallo del dueño («no me deja seleccionar la columna»): un solo estado y una sola ref de la página, dentro del map de
    // choferes. Abría los cuatro a la vez y la ref era la caja del ÚLTIMO: la casilla de otro contaba como clic fuera.
    // Puesto al día por D-481: las tarjetas salen de `tarjetasDeRuta` (en «Cuadrícula», la compacta y la desplegada).
    const mapa = pagina.slice(pagina.indexOf("{tarjetasDeRuta.map(([u, modoDeTarjeta]) => {"));
    expect(mapa.indexOf("<SelectorDeColumnas")).toBeGreaterThan(-1);
    expect(pagina).not.toMatch(/verColsParadas|cajaDeColsParadas|verColsPool|cajaDeColsPool|useCierraAlSalir/);
    // Tres desde D-429: el del plan va UNO para todas las rutas (fuera del `map` de choferes de `RutaDelPlan`).
    expect(pagina.split("<SelectorDeColumnas").length - 1).toBe(3);
    const selector = plano(sinComentarios(leer("src/components/SelectorDeColumnas.tsx")));
    expect(selector).toContain("const [abierto, setAbierto] = useState(false);");
    expect(selector).toContain("const caja = useRef<HTMLDivElement>(null);");
    expect(selector).toContain("useCierraAlSalir(abierto, () => setAbierto(false), () => [caja.current]);");
    expect(selector).toContain("<div ref={caja}");
    expect(selector).toContain('<input type="checkbox" checked={elegidas.includes(c.key)} onChange={() => onAlterna(c.key)} />');
  });
  it("D-379: el ⚙ del Gestor usa el menú de Órdenes, que quita el estilo de formulario a sus rótulos y casillas", () => {
    // Un `label` suelto hereda el de formulario: MAYÚSCULAS, y la casilla con width: 100% (medido: 130 px) empujando el texto.
    const selector = plano(sinComentarios(leer("src/components/SelectorDeColumnas.tsx")));
    expect(selector).toContain('<div className="col-menu"');
    expect(selector).toContain('<label key={c.key} className="col-opt">');
    expect(selector).not.toMatch(/<label key=\{c\.key\} style=/);
    const css = leer("src/app/globals.css");
    expect(css).toMatch(/\.col-opt \{[^}]*text-transform: none;/);
    expect(css).toContain(".col-opt input { width: 14px; height: 14px; }");
  });
  it("D-379 → D-408: la celda de una parada ya no junta ID y factura; solo la factura, y sus clases de dos renglones se fueron", () => {
    const css = leer("src/app/globals.css");
    expect(css).not.toMatch(/\.parada-id \{/);
    expect(css).not.toMatch(/\.parada-factura \{/);
    // La celda no abre la orden por su cuenta: lo hace el enlace de dentro, que para el clic (no aísla la parada en el mapa).
    expect(pagina).not.toContain('className="ordno" onClick={(e) => { e.stopPropagation(); setOpenOrder(d); }}');
  });
  it("lee y guarda en `routes_columns`; guarda solo si antes se pudo leer, y sin pisar lo de otros roles; aquí no se siembra nada", () => {
    expect(pagina).toContain("leeColumnas(createClient() as unknown as ClienteDePrefs, me.id, CLAVE_DE_COLUMNAS_DEL_GESTOR)");
    expect(pagina).toContain("if (!me || SIN_BASE || prefsDelGestor.current === null) return;");
    expect(pagina).toContain("const todas: ColumnasPorRol = { ...prefsDelGestor.current, [me.role]: next };");
    // Desde D-394 la fila lleva también las plantillas: se escribe por UN sitio, con las leídas, y marcar una casilla va por él.
    expect(pagina).toContain("prefsDelGestor.current = todas; void escribeElGestor();");
    // Desde D-410 manda también el ORDEN leído (`ordenDelGestor`): mover y marcar van por el mismo escritor.
    expect(pagina).toContain("const escribeElGestor = () => guardaColumnas(createClient() as unknown as ClienteDePrefs, me!.id, prefsDelGestor.current ?? {}, CLAVE_DE_COLUMNAS_DEL_GESTOR, ordenDelGestor.current, {}, plantillasDelGestor.current);");
    expect(pagina.split("guardaColumnas(").length - 1).toBe(1);
    expect(pagina).not.toMatch(/hayQueSembrar|semillaDelNavegador|rtg_routes_columns/);
  });
});

describe("137: la lista cerrada de la base es la del código", () => {
  const sql = leer("supabase/migrations/137_user_prefs_routes_columns.sql");
  const e = plano(sql.split("\n").map((l) => l.replace(/--.*$/, "")).join("\n"));

  it("cambia UNA restricción y nada más: ni políticas, ni grants, ni tablas, ni funciones", () => {
    expect(e).toContain("alter table public.user_prefs drop constraint if exists user_prefs_key_permitida;");
    expect(e).toContain("alter table public.user_prefs add constraint user_prefs_key_permitida check (key in ('order_columns', 'routes_columns'));");
    expect(e.indexOf("drop constraint if exists user_prefs_key_permitida")).toBeGreaterThanOrEqual(0);
    expect(e.indexOf("drop constraint if exists user_prefs_key_permitida")).toBeLessThan(e.indexOf("add constraint user_prefs_key_permitida"));
    expect(e.slice(0, e.indexOf("do $comprueba$"))).not.toMatch(/create policy|drop policy|grant |revoke |create table|create or replace function|create trigger|delete from|update public/i);
  });
  // Esta prueba NO es de las columnas del Gestor: es la invariante COMPARTIDA de `user_prefs`, y
  // vive aquí porque aquí nació. Se actualiza cuando una migración nueva toca la restricción — la
  // 141 lo hizo, para RTG PROMOS; 214, para el orden del hub — en vez de copiarla al fichero del módulo nuevo: dos copias de
  // «cuál es la última» acabarían señalando a dos migraciones distintas.
  it("la ÚLTIMA migración que toca esa restricción lleva exactamente las claves que usa el código", () => {
    const migraciones = readdirSync(join(process.cwd(), "supabase/migrations")).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
    const queLaTocan = migraciones.filter((f) => /add constraint user_prefs_key_permitida|constraint user_prefs_key_permitida check/.test(leer(`supabase/migrations/${f}`)));
    const ultima = queLaTocan[queLaTocan.length - 1];
    expect(ultima).toBe("214_user_prefs_hub_order.sql");
    const ultimaPlana = plano(leer(`supabase/migrations/${ultima}`).split("\n").map((l) => l.replace(/--.*$/, "")).join("\n"));
    const lista = /constraint user_prefs_key_permitida check \(key in \(([^)]*)\)\)/.exec(ultimaPlana)![1].split(",").map((k) => k.trim().replace(/'/g, "")).sort();
    expect(lista).toEqual([...CLAVES_DE_PREFERENCIA].sort());
  });
  it("sin transacción propia, sin el marcador, con autocomprobación, ensayo y ledger", () => {
    expect(e).not.toMatch(/(^|[\s;])(begin|commit)\s*;/i);
    expect(sql).not.toContain("D-" + "NEXT");
    expect(sql).toContain("debe tener exactamente dos");
    expect(sql).toContain("debe seguir con 3 politicas");
    expect(sql).toContain("MENOS que el total");
    expect(sql).toMatch(/-- @ledger-below\ninsert into public\.schema_migrations \(name, checksum\)\n {2}values \('137_user_prefs_routes_columns\.sql', '[0-9a-f]{64}'\)/);
  });
});

describe("«Armar las rutas del día» nace cerrado tras su botón (D-346; desde D-459 el botón es el de la cabecera)", () => {
  const plan = plano(sinComentarios(leer("src/components/PlanDelDia.tsx")));
  const pagina = plano(sinComentarios(leer("src/app/(app)/routes/page.tsx")));
  it("cerrado por defecto, y cerrado sigue diciendo cuántas órdenes no tienen plan: en la pastilla de la cabecera", () => {
    // D-346 lo plegó tras un botón dentro de una tarjeta; D-459 quitó la tarjeta: cerrado no pinta nada, y lo que decía
    // plegado («N sin plan», «Borrador vN») lo cuenta a la página, que lo pinta junto a su botón.
    expect(pagina).toContain("const [planAbierto, setPlanAbierto] = useState(false);");
    expect(plan).toContain("if (!abierto) return null;");
    expect(plan).toContain("const estado = estadoDelPlan(borrador, sinPlan);");
    expect(plan).toContain("useEffect(() => { onEstado?.(estado); }, [firmaDelEstado]);");
    expect(pagina).toContain("const e = textoDelEstadoDelPlan(estadoPlan, lang === \"es\");");
    expect(pagina).toContain("<span className=\"sema\" data-estado-del-plan={estadoPlan.tipo} title={e.titulo}");
    // «Planificar el día» sigue dentro del panel, no fuera.
    expect(plan.slice(0, plan.indexOf("if (!abierto) return null;"))).not.toContain("onClick={() => void planifica()}");
  });
});

describe("«Sin asignar» tiene su propio ⚙ Columnas (D-349)", () => {
  const pagina = plano(sinComentarios(leer("src/app/(app)/routes/page.tsx")));
  it("el selector está junto al buscador, con las columnas de ESA tabla, y usa la misma función que los otros dos", () => {
    // Desde D-379 es un `SelectorDeColumnas`, con su propio estado (lo fija la prueba de «una vez por chofer»).
    // Puesto al día por D-462: lo pinta `tablaDeOrdenes` junto al buscador de la vista (`vista.busqueda`), para las dos tablas.
    const i = pagina.indexOf("<SelectorDeColumnas columnas={vista.selector}");
    expect(i).toBeGreaterThan(-1);
    expect(pagina.slice(i, i + 400)).toContain("onAlterna={alternaColumnaDelGestor}");
    // Nota D-546: el buscador es ahora `BuscadorConBorrar` (con su «✕»), y el valor entra por `valor=`.
    expect(pagina.slice(pagina.lastIndexOf("<BuscadorConBorrar", i), i)).toContain("valor={vista.busqueda}");
    // Nota D-548: «las columnas de ESA tabla» son, desde D-548, las de paradas: el mismo ⚙ que cada tarjeta de chofer.
    expect(pagina).toContain("selector: columnasDelSelectorDeLasOrdenes(ordenGestor)");
  });
});

describe("«Atrasada» en el Gestor lo decide la orden, no el día que se mira (D-354)", () => {
  it("la celda de fecha pregunta isOverdue y pinta la etiqueta solo si está vencida", () => {
    const pagina = leer("src/app/(app)/routes/page.tsx");
    const i = pagina.indexOf("function DateCell(");
    expect(i).toBeGreaterThan(-1);
    const celda = pagina.slice(i, i + 1500);
    expect(celda).toContain("const vencida = isOverdue(d);");
    expect(celda).toContain("if (d.delivery_date === date && !vencida) return <>{fmtDate(d.delivery_date)}</>;");
    expect(celda).toContain('{vencida && <span className="sema"');
  });
});

describe("la carga y lo libre del viaje van a la décima (D-355, generalizado en D-362)", () => {
  it("el Gestor ya no redondea a mano: usa las funciones compartidas, y ninguna suma de pallets queda cruda", () => {
    const pagina = leer("src/app/(app)/routes/page.tsx");
    // D-443: la carga de cada parada y lo libre salen de `cuentaDePallets` (lib/lista-unica), en centésimas.
    // 367: la cuenta lleva las R (cambio con regreso); la base sigue saliendo de `lectura.filas` y lo a bordo.
      expect(pagina).toContain("cuentaConRegresos(lectura.filas.map((f) => f.cambio), devueltoTrasCadaFila(lectura.filas, porId), capacity, aBordoDe(stops)");
      expect(pagina).toContain("const cuenta = { ...conR.cuenta, paradas: conR.deFila };");
    // D-362: la página no vuelve a sumar pallets por su cuenta, ni redondeando ni sin redondear.
    expect(pagina).not.toMatch(new RegExp("reduce" + String.fromCharCode(92) + "([^)]*actual_pallets"));
    // Lo que el dueño vio: 12 − (4 + 0.4 + 0.03) en coma flotante.
    expect(12 - (4 + 0.4 + 0.03)).not.toBe(7.57);
    expect(Math.round((12 - (4 + 0.4 + 0.03)) * 10) / 10).toBe(7.6);
  });
});
