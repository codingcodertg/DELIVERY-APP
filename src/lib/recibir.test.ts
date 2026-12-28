import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { idsRecibidasPorAlmacen, esRecibida, KIND_RECIBIDA, pastillaDeEtapa, puedeRecibir, RECIBIDO_COLOR, recibirOrden } from "./recibir";
import { canTransition, stageInfo } from "./constants";
import type { NamedLocation, Stage, UserRole } from "./types";

/**
 * «Recibir» de almacén (D-409). El dueño, el 2026-09-26: *«warehouse puede darle delivery a una carga que
 * vaya donde ellos, pero si ellos lo hacen no aparecerá como delivered sino como received; y received es
 * lo mismo que delivered, solo que esto es para diferenciar si fue el driver o el warehouse»*.
 *
 * Tres reglas, y cada una con la pantalla que la usa: quién ve «Recibir», qué escribe, y cómo se pinta.
 */

const leer = (r: string) => readFileSync(r, "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");

// Tiendas inventadas. A y B trabajan juntas (D-293); C y D van solas.
const TIENDAS: NamedLocation[] = [
  { name: "Tienda A", address: "1 A St", group: "NORTE" },
  { name: "Tienda B", address: "2 B St", group: "NORTE" },
  { name: "Tienda C", address: "3 C St" },
  { name: "Tienda D", address: "4 D St" },
] as NamedLocation[];
const INTERTIENDA = { storeToStore: true } as const;
const CLIENTE = { storeToStore: false } as const;

const almacenDe = (store: string | null) => ({ role: "warehouse" as UserRole, store });
/** Una Intertienda de `desde` a `hasta`, con la forma de D-312: «Vendido desde» (`store`) y la recogida son la
 *  tienda que manda; `delivery_name`, la que recibe. */
const carga = (desde: string, hasta: string, stage: Stage = "picked_up") => ({ store: desde, pickup_name: desde, delivery_name: hasta, stage });

describe("quién ve «Recibir»", () => {
  it("almacén de la tienda destino, en una Intertienda recogida que entra a su tienda", () => {
    expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda C", "Tienda A"), INTERTIENDA, TIENDAS)).toBe(true);
  });

  it("y en la de su grupo (D-293): Recepción es la suya y las que trabajan con ella", () => {
    expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda C", "Tienda B"), INTERTIENDA, TIENDAS)).toBe(true);
  });

  it("una que va a OTRA tienda no se la ofrece", () => {
    expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda C", "Tienda D"), INTERTIENDA, TIENDAS)).toBe(false);
  });

  it("la tienda de destino manda, no la que vende: una orden que SALE de la suya tampoco", () => {
    // La tienda A la manda a D: es trabajo de la Cola de A, no algo que A recibe.
    expect(puedeRecibir(almacenDe("Tienda A"), { store: "Tienda A", pickup_name: "Tienda A", delivery_name: "Tienda D", stage: "picked_up" }, INTERTIENDA, TIENDAS)).toBe(false);
  });

  it("entre dos tiendas del mismo grupo no: no está en Recepción, está en la Cola (D-374)", () => {
    expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda B", "Tienda A"), INTERTIENDA, TIENDAS)).toBe(false);
  });

  it("solo en picked_up: ni lista, ni preparando, ni ya entregada", () => {
    for (const stage of ["draft", "pending", "approved", "fulfilling", "ready", "delivered", "canceled"] as Stage[]) {
      expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda C", "Tienda A", stage), INTERTIENDA, TIENDAS), stage).toBe(false);
    }
  });

  it("solo almacén: chofer, office, gerente, ventas, logística y admin no", () => {
    for (const role of ["driver", "accounting", "manager", "sales", "logistics", "admin"] as UserRole[]) {
      expect(puedeRecibir({ role, store: "Tienda A" }, carga("Tienda C", "Tienda A"), INTERTIENDA, TIENDAS), role).toBe(false);
    }
  });

  it("almacén sin tienda no recibe nada", () => {
    expect(puedeRecibir(almacenDe(null), carga("Tienda C", "Tienda A"), INTERTIENDA, TIENDAS)).toBe(false);
    expect(puedeRecibir(null, carga("Tienda C", "Tienda A"), INTERTIENDA, TIENDAS)).toBe(false);
  });

  it("una orden de cliente no se recibe, aunque su destino se llame como la tienda", () => {
    expect(puedeRecibir(almacenDe("Tienda A"), carga("Tienda C", "Tienda A"), CLIENTE, TIENDAS)).toBe(false);
  });
});

describe("qué escribe «Recibir»", () => {
  it("la etapa `delivered` de siempre, con el evento `received`, y nada más", async () => {
    const setStage = vi.fn(async () => true);
    await expect(recibirOrden(setStage, "o1")).resolves.toBe(true);
    expect(setStage).toHaveBeenCalledWith("o1", "delivered", undefined, undefined, "received");
    expect(KIND_RECIBIDA).toBe("received");
  });

  it("el salto existe en la lista del cliente: los proveedores no lo paran antes de escribir", () => {
    expect(canTransition("picked_up", "delivered")).toBe(true);
  });

  it("y la base se lo deja a almacén (145): picked_up → delivered está en su rama, sin límite de tienda", () => {
    const sql = leer("supabase/migrations/145_gerente_hace_bodega.sql");
    const rama = sql.slice(sql.indexOf("elsif r = 'warehouse' then"), sql.indexOf("-- 142: DESHACER UN PASO, y solo en ordenes de sus tiendas"));
    expect(rama.length).toBeGreaterThan(0);
    expect(rama).toContain("(old_stage = 'picked_up'  and new_stage = 'delivered')");
    // Desde `ready` NO: por eso «Recibir» solo sale en picked_up. Abrirlo sería otra migración.
    expect(rama).not.toMatch(/old_stage = 'ready'\s+and new_stage = 'delivered'/);
  });

  // Nota D-527: la última es ahora la 168 (la 157 letra por letra con una cláusula más en la rama del CHOFER: recoger su
  // orden en approved/fulfilling). La rama de almacén que lee esta prueba no se tocó (lo compara `recogida-del-chofer.test.ts`).
  // Nota D-531 (2026-10-12): la última es ahora la 169 (la 168 letra por letra con un bloque más en el tramo de misma
  // etapa del CHOFER: fotos del material y salida/llegada en su orden; lo compara `fotos-del-chofer.test.ts`).
  it("la 169 es la última que define el guard; la 168 y la 157 las de antes, y la 157 es la 145 con una sola lista cambiada (si cambia, hay que releer lo de arriba)", () => {
    // Hasta D-452 la última era la 145. La 157 la copia letra por letra y solo deja nacer una carga partida también en
    // pending (lo compara `cargas-partidas.test.ts`); lo que esta prueba lee de la 145 sigue valiendo tal cual.
    const todos = readdirSync("supabase/migrations").filter((f) => /^\d+_.*\.sql$/.test(f))
      .filter((f) => leer(`supabase/migrations/${f}`).includes("function public.guard_delivery_stage()")).sort();
    // Esta cadena llega hasta la 173 (corte por número). La 321, la 322 y la 346 vuelven a escribir el guard: no se
    // quitan por nombre; la última del repo se mira abajo (tiene que ser la 349, y la 349 no puede perder nada de la 346).
    const define = todos.filter((f) => parseInt(f, 10) <= 173);
    // Nota D-549 (2026-10-14): la última es ahora la 173 (la 169 letra por letra con un bloque más en el tramo de misma
    // etapa, para `reprogramar_orden`; lo compara `juntar-y-reprogramar.test.ts`). La rama de almacén no se tocó. El
    // título de esta prueba dice «la 169»: se deja, la historia no se reescribe.
    expect(define[define.length - 1]).toBe("173_reprogramar_orden.sql");
    expect(define[define.length - 2]).toBe("169_fotos_del_chofer.sql");
    expect(define[define.length - 3]).toBe("168_chofer_recoge_sin_listo.sql");
    expect(define[define.length - 4]).toBe("157_partes_de_orden.sql");
    expect(define[define.length - 5]).toBe("145_gerente_hace_bodega.sql");
    // La última del repo es la 349 (la que recupera los permisos de la 321, 322 y 346); la 173 sigue en su bloque.
    expect(todos.at(-1)).toBe("349_guardia_recupera_permisos.sql");
  });
});

describe("cómo se pinta: «Received» es «Delivered» con otro nombre", () => {
  const ev = (delivery_id: string, kind: string, created_at: string) => ({ delivery_id, kind, created_at });

  it("la última entrega fue un «Recibir»: se pinta Received", () => {
    expect(idsRecibidasPorAlmacen([ev("o1", "received", "2026-09-26T10:00:00Z")]).has("o1")).toBe(true);
  });

  it("recibida, deshecha y entregada después por el chofer: Delivered", () => {
    const ids = idsRecibidasPorAlmacen([
      ev("o1", "delivered", "2026-09-26T12:00:00Z"),
      ev("o1", "picked_up", "2026-09-26T11:00:00Z"),
      ev("o1", "received", "2026-09-26T10:00:00Z"),
    ]);
    expect(ids.has("o1")).toBe(false);
  });

  it("y al revés: entregada, deshecha y recibida después por almacén: Received", () => {
    const ids = idsRecibidasPorAlmacen([
      ev("o1", "received", "2026-09-26T12:00:00Z"),
      ev("o1", "picked_up", "2026-09-26T11:00:00Z"),
      ev("o1", "delivered", "2026-09-26T10:00:00Z"),
    ]);
    expect(ids.has("o1")).toBe(true);
  });

  it("decide la HORA, no el orden en que llegan los eventos", () => {
    // El proveedor los trae del más nuevo al más viejo; aquí van al revés, para que un «me quedo con el
    // primero» o «con el último» no pase por casualidad.
    const alReves = [ev("o1", "received", "2026-09-26T10:00:00Z"), ev("o1", "delivered", "2026-09-26T12:00:00Z")];
    expect(idsRecibidasPorAlmacen(alReves).has("o1")).toBe(false);
    expect(idsRecibidasPorAlmacen([...alReves].reverse()).has("o1")).toBe(false);
    const alDerecho = [ev("o2", "delivered", "2026-09-26T10:00:00Z"), ev("o2", "received", "2026-09-26T12:00:00Z")];
    expect(idsRecibidasPorAlmacen(alDerecho).has("o2")).toBe(true);
    expect(idsRecibidasPorAlmacen([...alDerecho].reverse()).has("o2")).toBe(true);
  });

  it("los demás eventos no cuentan: una nota o una edición después de recibirla no la vuelve Delivered", () => {
    const ids = idsRecibidasPorAlmacen([
      ev("o1", "note", "2026-09-26T13:00:00Z"),
      ev("o1", "edited", "2026-09-26T12:30:00Z"),
      ev("o1", "received", "2026-09-26T12:00:00Z"),
    ]);
    expect(ids.has("o1")).toBe(true);
  });

  it("cada orden con lo suyo", () => {
    const ids = idsRecibidasPorAlmacen([ev("o1", "received", "2026-09-26T10:00:00Z"), ev("o2", "delivered", "2026-09-26T10:00:00Z")]);
    expect([...ids]).toEqual(["o1"]);
  });

  it("solo una entregada: si se deshizo el paso, se pinta su etapa", () => {
    const ids = new Set(["o1"]);
    expect(esRecibida({ id: "o1", stage: "delivered" }, ids)).toBe(true);
    expect(esRecibida({ id: "o1", stage: "picked_up" }, ids)).toBe(false);
    expect(esRecibida({ id: "o1", stage: "delivered" }, undefined)).toBe(false);
  });

  it("la pastilla: «Recibido / Received», en un verde que no es el de Entregado", () => {
    const ids = new Set(["o1"]);
    expect(pastillaDeEtapa({ id: "o1", stage: "delivered" }, ids, "es")).toEqual({ texto: "Recibido", color: RECIBIDO_COLOR });
    expect(pastillaDeEtapa({ id: "o1", stage: "delivered" }, ids, "en")).toEqual({ texto: "Received", color: RECIBIDO_COLOR });
    expect(RECIBIDO_COLOR).not.toBe(stageInfo("delivered").color);
  });

  it("y la del chofer (o office) sigue siendo la de siempre", () => {
    expect(pastillaDeEtapa({ id: "o2", stage: "delivered" }, new Set(["o1"]), "en")).toEqual({ texto: "Delivered", color: stageInfo("delivered").color });
    expect(pastillaDeEtapa({ id: "o2", stage: "ready" }, new Set(), "es")).toEqual({ texto: "Listo", color: stageInfo("ready").color });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Las pantallas usan lo probado arriba. Leen el fuente: una prueba de la función no dice nada de quien la llama.
// ---------------------------------------------------------------------------------------------------------------

describe("las pantallas", () => {
  const tabla = plano(leer("src/components/OrdersTable.tsx"));
  const almacen = plano(leer("src/app/(app)/warehouse/page.tsx"));
  const ficha = plano(leer("src/components/OrderModal.tsx"));

  it("Órdenes (y Recepción, la Cola y el Gestor, que usan su tabla): las dos pastillas de la fila salen de `pastillaDeEtapa`", () => {
    expect(tabla).toContain("const recibidas = useMemo(() => idsRecibidasPorAlmacen(events), [events]);");
    // Nota D-572: el ctx lleva también `accion` (la acción de la fila, en línea con la factura).
    // Nota D-573 (2026-10-16): y `celdaDeEtapa` (Almacén pinta la burbuja como selector, con la MISMA pastilla de
    // `pastillaDeEtapa`, que recibe).
    // Nota D-577 (2026-10-18): y `me`, quien mira, para la cámara de «Delivered 📷» (`fotos-en-la-etapa.test.ts`).
    expect(tabla).toContain("const ctx: Ctx = { lang, t, byInvoice, motivos: motivosDeAnulacion(settings), recibidas, marcas, accion: accionDeFila, celdaDeEtapa, me, nombreDe, marcadoPor, reglas: settings.order_type_rules };");
    // la columna Etapa (Nota D-NEXT, 2026-12-12: con quién marcó la etapa, `marcadoPor`)
    expect(tabla).toContain("cell: (d, { lang, motivos, recibidas, marcas, celdaDeEtapa, me, marcadoPor }) => { const p = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor?.(d));");
    // la cabecera de la fila (la tarjeta del teléfono)
    expect(tabla).toContain("cell: (d, { lang, byInvoice, recibidas, marcas, accion, me, marcadoPor, reglas }) => { const s = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor?.(d));");
    expect(tabla).not.toContain("stageInfo(d.stage)");
  });

  it("en el filtro por etapa va dentro de Entregado: el valor de la columna sigue siendo la etapa", () => {
    expect(tabla).toContain('{ key: "stage", en: "Stage", es: "Etapa", pastillas: true, value: (d, { lang }) => stageLabel(d.stage, lang),');
  });

  it("Recepción: «Recibir» en la fila, con `puedeRecibir` y la escritura de `recibirOrden`", () => {
    const recepcion = almacen.slice(almacen.indexOf('resizeKey="warehouse-recepcion"'), almacen.indexOf("La ruta del día, de SOLO LECTURA"));
    expect(recepcion.length).toBeGreaterThan(0);
    // D-534: la acción de fila de Recepción lleva «Recibir» y, al lado, «📅 Reprogramar» cuando toca.
    expect(recepcion).toContain("const recibe = puedeRecibir(me, d, orderTypeRule(d.order_type, settings.order_type_rules), settings.stores);");
    expect(recepcion).toContain('{recibe && <button className="btn btn-green btn-sm" disabled={recibiendo === d.id} onClick={() => void recibir(d)}>📥 {t("Receive", "Recibir")}</button>}');
    expect(almacen).toContain("const ok = await recibirOrden(setStage, d.id);");
    // «Recibir» solo en Recepción: la Cola tiene acción de fila (D-534, «Reprogramar»), pero sin «Recibir».
    expect((almacen.match(/accionDeFila=/g) ?? []).length).toBe(2);
    expect((almacen.match(/void recibir\(d\)/g) ?? []).length).toBe(1);
  });

  it("la tabla pinta la acción de la fila sin abrir la orden al pulsarla", () => {
    // Nota D-572: la acción ya no se añade debajo de la celda; va por `ctx.accion` y se pinta en línea junto a la factura.
    expect(tabla).toContain("accion: accionDeFila");
    expect(tabla).toContain('const accionEnLinea = accionFila ? <span className="accion-de-fila" onClick={(e) => e.stopPropagation()}>{accionFila}</span> : null;');
  });

  it("la ficha: «Recibir» con `puedeRecibir`, la escritura de `recibirOrden`, y en lugar de «Marcar entregado»", () => {
    expect(ficha).toContain("const puedeRecibirla = !!existing && puedeRecibir(me, { ...existing, stage }, orderTypeRule(existing.order_type, settings.order_type_rules), settings.stores);");
    expect(ficha).toContain("const ok = await recibirOrden(setStage, existing.id);");
    expect(ficha).toContain("puedeRecibirla={puedeRecibirla}");
    // Nota D-497: los botones de la ficha son la principal y un menú «Acciones ▾»; qué sale lo decide
    // `lib/acciones-de-la-ficha.ts` (la ficha le pasa `puedeRecibirla`). El bloque se busca allí, con la misma forma.
    const logica = plano(leer("src/lib/acciones-de-la-ficha.ts"));
    const i = logica.indexOf('if (e.puedeRecibirla && stage === "picked_up" && !abierto.pod) {');
    expect(i).toBeGreaterThan(-1);
    const bloque = logica.slice(i, logica.indexOf("// Entregar ya / deshacer un paso", i));
    expect(bloque).toContain('hay.push({ id: "recibir", texto: { en: "📥 Receive", es: "📥 Recibir" }, estilo: "btn-green" });');
    // «Marcar entregado» con POD va en el `else`: a almacén, en SU carga, no le sale.
    expect(bloque.indexOf('} else if (canDeliver(yo) && stage === "picked_up" && !abierto.pod) {')).toBeGreaterThan(bloque.indexOf('id: "recibir"'));
    expect(bloque.indexOf('id: "marcar_entregado"')).toBeGreaterThan(bloque.indexOf("} else if (canDeliver(yo)"));
    expect(ficha).toContain("recibir: onReceive,");
    expect(ficha).toContain("onReceive={() => void recibir()}");
  });

  it("la ficha: la pastilla de la cabecera y el historial («Recibida por almacén»)", () => {
    // Nota D-577 (2026-10-18): con el conteo de fotos y quien mira, para la cámara.
    expect(ficha).toContain("const info: Pastilla = existing ? pastillaDeEtapa({ id: existing.id, stage, photo_count: fotosQueCuentan.length }, idsRecibidasPorAlmacen(events), lang, me, marcaDeEtapa)");
    expect(ficha).toContain('<span className="sema" title={tituloDeEtapa(info)} style={{ background: info.color, color: "#fff" }}><TextoDeEtapa p={info} /></span>');
    expect(ficha).toContain('if (kind === KIND_RECIBIDA) return lang === "es" ? "📥 Recibida por almacén" : "📥 Received by warehouse";');
  });

  it("el demo guarda el `kind` que le pasan, como el proveedor real", () => {
    const local = plano(leer("src/lib/local-data-provider.tsx"));
    expect(local).toContain('const setStage = useCallback<DataState["setStage"]>(async (id, stage, note, extra, kind, opciones) => {');
    expect(local).toContain("events: addEvent(s, id, kind ?? (stage as Stage), note),");
    const real = plano(leer("src/lib/data-provider.tsx"));
    expect(real).toContain("void logEvent(id, kind ?? stage, note);");
  });

  it("Auditoría dice «Recibida por almacén», con el verde de Recibido", () => {
    const audit = plano(leer("src/app/(app)/audit/page.tsx"));
    expect(audit).toContain('if (kind === KIND_RECIBIDA) return lang === "es" ? "Recibida por almacén" : "Received by warehouse";');
    expect(audit).toContain("background: r.kind === KIND_RECIBIDA ? RECIBIDO_COLOR : stageInfo(r.kind).color");
  });

  it("el evento entra en la lista al escribirlo, sin esperar la recarga por tiempo real", () => {
    const real = plano(leer("src/lib/data-provider.tsx"));
    const i = real.indexOf("const logEvent = useCallback(");
    expect(i).toBeGreaterThan(-1);
    const cuerpo = real.slice(i, real.indexOf("[supabase, me],", i));
    expect(cuerpo).toContain("}).select().single();");
    expect(cuerpo).toContain("if (data) setEvents((prev) => (prev.some((e) => e.id === (data as OrderEvent).id) ? prev : [data as OrderEvent, ...prev]));");
  });

  it("y sin señal, la cola de salida también lo guarda: al reenviarse sigue siendo «received»", () => {
    const real = plano(leer("src/lib/data-provider.tsx"));
    expect(real).toContain("deliveryId: id, stage, patch, note, kind, at: new Date().toISOString(), tries: 0,");
    expect(real).toContain("void logEventRef.current?.(it.deliveryId, it.kind ?? it.stage, it.note);");
  });
});
