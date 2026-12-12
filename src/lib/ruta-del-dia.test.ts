import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inicioDeVentana, rutaPorChofer, SIN_CHOFER, ETAPAS_DE_LA_HOJA_DE_CARGA, ETAPAS_DE_LA_RUTA_DEL_DIA } from "./ruta-del-dia";
import { htmlDeLasHojasDeCarga } from "./slip";
import { canTransition, etapaAnterior, puedeDeshacer } from "./constants";
import type { Delivery, Settings } from "./types";

// Las siete quejas de almacén (D-287). Datos inventados: ni tiendas, ni choferes, ni cifras del
// dueño.

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");

const parada = (extra: Partial<Delivery> = {}): Delivery => ({
  id: Math.random().toString(36).slice(2),
  order_no: 1,
  stage: "ready",
  delivery_date: "2026-09-18",
  assigned_driver: null,
  route_seq: null,
  delivery_windows: null,
  est_pallets: null,
  actual_pallets: null,
  account: "Cuenta",
  delivery_address: "1 Calle",
  ...extra,
} as unknown as Delivery);

describe("rutaPorChofer: una hoja por chofer, y «sin asignar» al final", () => {
  it("agrupa por chofer y deja los sin asignar de últimos", () => {
    const grupos = rutaPorChofer([
      parada({ assigned_driver: null }),
      parada({ assigned_driver: "Zoe" }),
      parada({ assigned_driver: "Ana" }),
      parada({ assigned_driver: "" }),
      parada({ assigned_driver: "   " }),
    ]);
    expect(grupos.map((g) => g.chofer)).toEqual(["Ana", "Zoe", SIN_CHOFER]);
    // Los tres sin chofer —null, vacío y espacios— caen en el mismo grupo.
    expect(grupos.at(-1)!.paradas).toHaveLength(3);
  });

  it("y ese «al final» no depende de cómo se llame el chofer", () => {
    // El fallo que esto fija: el centinela era un NUL y su comentario decía «sorts unassigned
    // last». Medido, `localeCompare` deja el NUL PRIMERO, así que la hoja sin chofer salía de
    // primera. Con un nombre que empieza por «A» —lo más favorable al orden alfabético— el grupo
    // sin asignar tiene que seguir siendo el último.
    expect(rutaPorChofer([parada({ assigned_driver: null }), parada({ assigned_driver: "Aaron" })])
      .map((g) => g.chofer)).toEqual(["Aaron", SIN_CHOFER]);
    // Y con un solo grupo sin chofer, sigue siendo el único.
    expect(rutaPorChofer([parada({ assigned_driver: null })]).map((g) => g.chofer)).toEqual([SIN_CHOFER]);
  });

  it("dentro de un chofer: por secuencia de ruta, y sin secuencia por ventana", () => {
    const grupos = rutaPorChofer([
      parada({ assigned_driver: "Ana", route_seq: 3, id: "tres" }),
      parada({ assigned_driver: "Ana", route_seq: 1, id: "uno" }),
      parada({ assigned_driver: "Ana", route_seq: 2, id: "dos" }),
    ]);
    expect(grupos[0].paradas.map((p) => p.id)).toEqual(["uno", "dos", "tres"]);

    const porVentana = rutaPorChofer([
      parada({ assigned_driver: "Ana", delivery_windows: "1300-1500", id: "tarde" }),
      parada({ assigned_driver: "Ana", delivery_windows: "0800-1000", id: "manana" }),
      parada({ assigned_driver: "Ana", delivery_windows: null, id: "sin-ventana" }),
    ]);
    expect(porVentana[0].paradas.map((p) => p.id)).toEqual(["manana", "tarde", "sin-ventana"]);
  });

  it("una parada con secuencia va antes que otra sin ella, aunque su ventana sea más tarde", () => {
    const grupos = rutaPorChofer([
      parada({ assigned_driver: "Ana", route_seq: null, delivery_windows: "0800-1000", id: "sin-seq" }),
      parada({ assigned_driver: "Ana", route_seq: 5, delivery_windows: "1600-1800", id: "con-seq" }),
    ]);
    expect(grupos[0].paradas.map((p) => p.id)).toEqual(["con-seq", "sin-seq"]);
  });

  it("los pallets del grupo son los reales, y el estimado solo cuando no hay real", () => {
    const grupos = rutaPorChofer([
      parada({ assigned_driver: "Ana", est_pallets: 4, actual_pallets: 6 }),
      parada({ assigned_driver: "Ana", est_pallets: 3, actual_pallets: null }),
      parada({ assigned_driver: "Ana", est_pallets: null, actual_pallets: null }),
    ]);
    expect(grupos[0].pallets).toBe(9); // 6 real + 3 estimado + 0
  });

  it("inicioDeVentana: el minuto de arranque, y sin ventana al final del día", () => {
    expect(inicioDeVentana(parada({ delivery_windows: "0800-1000" }))).toBe(8 * 60);
    expect(inicioDeVentana(parada({ delivery_windows: "1345-1500" }))).toBe(13 * 60 + 45);
    expect(inicioDeVentana(parada({ delivery_windows: null }))).toBe(9999);
    expect(inicioDeVentana(parada({ delivery_windows: "a saber" }))).toBe(9999);
  });
});

describe("las hojas de carga se imprimen sin abrir ventana", () => {
  const ajustes = { app_name: "Prueba", stores: [] } as unknown as Settings;
  const codigo = (() => {
    const src = leer("src/lib/slip.ts");
    // Sin comentarios: el de `imprimeDocumento` cita a propósito el `window.open` de antes.
    return src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*(\*|\/\/)/.test(l)).join("\n");
  })();

  it("ya no queda ningún window.open en el código", () => {
    // La causa medida de «no funciona en escritorio»: `desktop/main.js` deniega las ventanas que
    // no son de un origen propio, y `window.open("")` llega como `about:blank`. Devolvía null y el
    // botón no hacía nada.
    expect(codigo).not.toContain("window.open");
    expect(codigo).toContain("imprimeDocumento(");
    // Los dos botones pasan por ahí: el comprobante y las hojas de carga.
    expect(codigo).toContain("imprimeDocumento(htmlDelComprobante(");
    expect(codigo).toContain("imprimeDocumento(htmlDeLasHojasDeCarga(");
  });

  it("y el fichero no lleva bytes de control", () => {
    // El NUL del centinela hacía que `grep` lo tomara por binario.
    const raros = [...leer("src/lib/slip.ts")].filter((c) => {
      const n = c.codePointAt(0)!;
      return n < 32 && n !== 9 && n !== 10 && n !== 13;
    });
    expect(raros).toHaveLength(0);
    // Control del detector: con un NUL dentro, cuenta uno.
    expect([..."a" + String.fromCharCode(0)].filter((c) => c.codePointAt(0)! < 32)).toHaveLength(1);
  });

  it("la hoja sin chofer es la ÚLTIMA página, no la primera", () => {
    const html = htmlDeLasHojasDeCarga([
      parada({ assigned_driver: null, account: "Cliente sin chofer" }),
      parada({ assigned_driver: "Aaron", account: "Cliente de Aaron" }),
    ], ajustes, "es", "2026-09-18");
    expect(html.indexOf("Aaron")).toBeLessThan(html.indexOf("Sin asignar"));
  });

  it("una página por chofer, con sus paradas en orden", () => {
    const html = plano(htmlDeLasHojasDeCarga([
      parada({ assigned_driver: "Ana", route_seq: 2, account: "Segunda" }),
      parada({ assigned_driver: "Ana", route_seq: 1, account: "Primera" }),
      parada({ assigned_driver: "Beto", account: "De Beto" }),
    ], ajustes, "es", "2026-09-18"));
    expect((html.match(/class="sheet"/g) ?? [])).toHaveLength(2);
    expect(html.indexOf("Primera")).toBeLessThan(html.indexOf("Segunda"));
  });

  it("y sale de rutaPorChofer, no de un agrupado propio", () => {
    expect(codigo).toContain("rutaPorChofer(orders)");
    expect(codigo).not.toContain("localeCompare");
  });
});

describe("volver de listo a preparando (queja 2)", () => {
  it("la app ya permite la vuelta, que era lo que faltaba", () => {
    expect(canTransition("ready", "fulfilling")).toBe(true);
    // Y no se abre de más: lo que no era legal sigue sin serlo.
    expect(canTransition("ready", "approved")).toBe(false);
    expect(canTransition("delivered", "fulfilling")).toBe(false);
    expect(canTransition("ready", "picked_up")).toBe(true);
  });

  it("y la base la permitía ya: la última migración que toca el guard la tiene", () => {
    // Que la app y la base digan lo mismo. Se busca la ÚLTIMA migración que define el guard, no
    // una escrita a mano aquí: la lista crece.
    const dir = "supabase/migrations";
    const ficheros = readdirSync(join(process.cwd(), dir))
      .filter((f) => f.endsWith(".sql") && leer(`${dir}/${f}`).includes("function public.guard_delivery_stage"))
      .sort();
    expect(ficheros.length).toBeGreaterThan(0);
    const vigente = leer(`${dir}/${ficheros.at(-1)!}`);
    expect(plano(vigente)).toContain("(old_stage = 'ready' and new_stage = 'fulfilling')");
  });

  it("la vuelta de almacén es el «Deshacer etapa» general, con motivo y en su tienda (D-383)", () => {
    // Hasta D-383 era un botón propio, «↩ Volver a preparando», que preguntaba y escribía una nota fija.
    // Ahora almacén deshace `ready` (y `delivered`, y `fulfilling`) con el diálogo de office: motivo
    // obligatorio y solo en órdenes de sus tiendas. Lo que decide quién y dónde lo prueba
    // `entregar-ya-y-deshacer.test.ts` contra la 142; aquí solo que la vuelta de listo sigue existiendo.
    expect(puedeDeshacer("warehouse", "ready", true)).toBe(true);
    expect(etapaAnterior("ready")).toBe("fulfilling");
    const modal = plano(leer("src/components/OrderModal.tsx"));
    expect(modal).not.toContain("onClick={onBackToPreparing}");
    // El aviso que daba la pregunta de D-287 —puede haber un chofer en camino— lo lleva ahora el diálogo.
    expect(modal).toContain('showDeshacer && existing.stage === "ready"');
    expect(modal).toContain("puede haber un chofer ya en camino a recogerla");
  });
});

describe("el chofer y los dos números de pallets (quejas 3 y 6)", () => {
  const tarjeta = plano(leer("src/components/ChoferYPallets.tsx"));
  const modal = plano(leer("src/components/OrderModal.tsx"));

  it("cada número dice de quién es, y sin dato va un guion", () => {
    expect(tarjeta).toContain('t("Sales/office estimate", "Estimado de ventas u oficina")');
    expect(tarjeta).toContain('t("Warehouse real", "Real de almacén")');
    expect(tarjeta).toContain("{pedido.est_pallets ?? \"—\"}");
    expect(tarjeta).toContain("{pedido.actual_pallets ?? \"—\"}");
    // No calcula: ni suma, ni elige uno por el otro.
    expect(tarjeta).not.toMatch(/actual_pallets \?\? .*est_pallets/);
  });

  it("el chofer al que se carga sale en la tarjeta", () => {
    expect(tarjeta).toContain('t("Driver to load", "Chofer al que se carga")');
    expect(tarjeta).toContain('t("Unassigned", "Sin asignar")');
  });

  it("y la tarjeta está en los TRES diálogos del almacén: tarifa, listo y recoger", () => {
    // Eran tres. El de la tarifa desapareció con D-340 —el dueño se lo quitó al almacén— y se
    // quedaron dos. Nota D-450: vuelve el de la tarifa (confirmar el monto, sin bloqueo), y con él
    // la tarjeta: vuelven a ser tres.
    // Nota D-551 (2026-10-14): los diálogos de tarifa y de listo salieron de la ficha a `ConfirmarTarifaAlComenzar` y
    // `ConfirmarPallets` (los abre también la columna «Siguiente paso» de Almacén). Siguen siendo tres: uno en la ficha
    // (recoger) y uno en cada componente, que la ficha monta.
    const tarifa = plano(leer("src/components/ConfirmarTarifaAlComenzar.tsx"));
    const listo = plano(leer("src/components/ConfirmarPallets.tsx"));
    expect((modal.match(/<ChoferYPallets pedido=\{existing\} \/>/g) ?? [])).toHaveLength(1);
    expect((tarifa.match(/<ChoferYPallets pedido=\{pedido\} \/>/g) ?? [])).toHaveLength(1);
    expect((listo.match(/<ChoferYPallets pedido=\{pedido\} \/>/g) ?? [])).toHaveLength(1);
    expect(modal).toContain("<ConfirmarTarifaAlComenzar pedido={existing}");
    expect(modal).toContain("<ConfirmarPallets pedido={existing}");
  });

  it("marcar listo sigue escribiendo solo el real, así que el estimado no se pierde", () => {
    // Nota D-551: lo que escribe lo decide `escrituraAlMarcarListo` y lo escribe `escribeListo`; se EJECUTA en
    // `pasos-de-bodega.test.ts` («marcar listo escribe solo el real…»). Aquí, que la ficha pasa por ahí.
    const confirmar = modal.slice(modal.indexOf("const confirmReady"), modal.indexOf("const confirmPickup"));
    expect(confirmar.length).toBeGreaterThan(0);
    expect(confirmar).toContain("escribeListo(setStage, existing.id, escritura, t)");
    // Lo que no puede pasar: que el real pise el estimado de ventas.
    expect(confirmar).not.toContain("est_pallets:");
    expect(plano(leer("src/lib/pasos-de-bodega.ts"))).toContain("extra: { actual_pallets: n },");
  });
});

describe("comenzar a preparar sin tarifa (queja 4) — sobró con D-340 y vuelve con D-450", () => {
  const modal = plano(leer("src/components/OrderModal.tsx"));

  /**
   * Esta pareja medía la **salida** que D-287 abrió en el diálogo de tarifa: «Sin tarifa —
   * continuar igual», para que almacén no se quedara parado cuando ventas no había cobrado.
   *
   * Con D-340 no hay diálogo del que salir: el dueño le quitó al almacén la confirmación entera
   * (*«quítale el bloqueo a warehouse con lo de la tarifa»*), así que lo que D-287 arreglaba ya no
   * puede volver a pasar por la puerta de delante. **No se borran: se dan la vuelta**, porque lo
   * que hay que impedir ahora es que el bloqueo reaparezca.
   */
  /*
   * Nota D-450 (2026-09-29): estas dos se dan la vuelta OTRA vez. El dueño pidió que se confirme el
   * monto —«they just need to confirm the amount»— y, preguntado, «confirmar el monto, sin bloqueo».
   * Vuelve el diálogo, NO el bloqueo: lo que ahora hay que impedir es (a) que el botón vuelva a mover
   * la etapa sin preguntar, y (b) que la salida sin tarifa desaparezca. Las pruebas de la escritura
   * y de quién ve el diálogo están en `confirmar-tarifa.test.ts`.
   */
  it("el botón abre la confirmación del monto, no mueve la etapa por su cuenta (D-450)", () => {
    // Desde D-397 (145) el bloque se abre con `preparaEnLaFicha` (almacén, o el gerente que hace bodega).
    // Se afirma primero que está: un `indexOf` de -1 cortaría desde el final y la prueba mediría otra cosa.
    // Nota D-497: los botones de la ficha son la principal y un menú «Acciones ▾»; QUÉ acción sale lo decide
    // `lib/acciones-de-la-ficha.ts` y la ficha enchufa cada una en `alPulsar`. Se mira cada mitad en su sitio.
    const logica = plano(leer("src/lib/acciones-de-la-ficha.ts"));
    const inicio = logica.indexOf("if (preparaEnLaFicha(yo)) {");
    expect(inicio).toBeGreaterThan(-1);
    const bloque = logica.slice(inicio, logica.indexOf('if (stage === "fulfilling")', inicio));
    expect(bloque).toContain('if (stage === "approved") hay.push({ id: "comenzar"');
    expect(modal).toContain("comenzar: onRequestStart,");
    expect(modal).not.toContain('comenzar: () => onMove("fulfilling")');
    expect(modal).toContain("onRequestStart={comenzarPreparacion}");
  });

  it("y la salida de D-287 vuelve con el diálogo: sin tarifa se sigue igual", () => {
    // Nota D-551 (2026-10-14): el diálogo vive en `ConfirmarTarifaAlComenzar`; la salida devuelve la escritura «sin
    // tarifa» (`escrituraAlComenzar(…, true)`), que no escribe tarifa, y la ficha la escribe con `confirmarYComenzar`.
    const dialogo = plano(leer("src/components/ConfirmarTarifaAlComenzar.tsx"));
    expect(dialogo).toContain('t("No fee — continue anyway", "Sin tarifa — continuar igual")');
    // El botón de salida llama a la confirmación en modo «sin tarifa», que no escribe tarifa.
    expect(dialogo).toMatch(/onClick=\{\(\) => onConfirmar\(sinTarifa\)\} disabled=\{ocupado\}>\{t\("No fee — continue anyway"/);
  });

  it("nadie que no sea ventas escribe ya la tarifa al cambiar de etapa", () => {
    // Es la mitad que importa: se fue el bloqueo, pero también se fue la escritura. Se mira el
    // cuerpo ENTERO de `move` —el camino por el que pasan todos los cambios de etapa— y no solo
    // la llamada a `setStage`: reintroducir la tarifa en el `extra` de unas líneas antes no
    // tocaría esa llamada y pasaría desapercibido. Medido con ese mutante.
    // Nota D-450: sigue valiendo para `move`, el camino de TODOS los cambios de etapa. La tarifa se escribe
    // ahora solo desde `confirmarYComenzar`, el del diálogo, y solo si cambió (`confirmar-tarifa.test.ts`).
    const mover = modal.slice(modal.indexOf("const move = async (to: Stage"), modal.indexOf("const depart = async ()"));
    expect(mover).not.toContain("delivery_fee");
  });

  it("control: «Marcar listo» SIGUE preguntando los pallets, que eso no se tocó", () => {
    // Sin esto, «se quitó el diálogo» podría significar que se quitaron los dos. Se cita la
    // GUARDA además del botón: dejar el botón escrito pero inalcanzable —`if (false)`— pasaba
    // una prueba que solo buscara el `onClick`. Medido con ese mutante.
    // Nota D-497: la guarda está en `lib/acciones-de-la-ficha.ts`, y a qué se enchufa «Marcar listo», en la ficha.
    const logica = plano(leer("src/lib/acciones-de-la-ficha.ts"));
    expect(logica).toContain('if (stage === "fulfilling") hay.push({ id: "marcar_listo"');
    expect(modal).toContain("marcar_listo: onRequestReady,");
    // Nota D-551: el diálogo es `ConfirmarPallets` (la ficha lo monta con `showReadyConfirm`) y la escritura,
    // `escribeListo` (ejecutada en `pasos-de-bodega.test.ts`).
    expect(modal).toContain("onRequestReady={() => setShowReadyConfirm(true)}");
    expect(modal).toContain("{showReadyConfirm && existing && ( <ConfirmarPallets pedido={existing}");
    const confirmar = modal.slice(modal.indexOf("const confirmReady"), modal.indexOf("const confirmPickup"));
    expect(confirmar).toContain("escribeListo(setStage, existing.id, escritura, t)");
  });

  it("y la 🚩 SIN TARIFA sigue avisando donde avisaba (D-147, D-148)", () => {
    // Lo que queda después de quitar la revisión: la bandera de la tabla, la del modal y el
    // panel de «Requiere atención». Si esto cae, el cambio dejó la tarifa sin vigilar del todo.
    expect(modal).toContain('🚩 {existing?.delivery_fee == null ? t("NO FEE", "SIN TARIFA")');
    expect(plano(leer("src/components/OrdersTable.tsx"))).toContain('t("NO FEE", "SIN TARIFA")');
    expect(leer("src/lib/attention.ts")).toContain('"no_fee"');
  });
});

describe("la ruta del día en Almacén, de solo lectura (quejas 5 y 7)", () => {
  const pagina = plano(leer("src/app/(app)/warehouse/page.tsx"));

  it("hay dos vistas y la de ruta agrupa por chofer las paradas del día", () => {
    expect(pagina).toContain("Ruta del día");                 // la pestaña sigue estando
    expect(pagina).toContain("rutaPorChofer(paradasDelDia)");
  });

  it("la hoja impresa y la pantalla ya NO miran las mismas órdenes, y esa es la corrección", () => {
    // Esta prueba exigía lo contrario, y su razón —«el filtro vive una vez, si se escribiera dos
    // podrían discrepar»— era buena para el filtro y equivocada para la lista: compartirla hacía
    // que una entregada **desapareciera de la ruta al entregarla**. El filtro sigue viviendo una
    // sola vez (`delDia`); lo que cambia es la LISTA DE ETAPAS que se le pasa.
    expect(pagina).toContain("printLoadSheets(cargasDelDia, settings, lang, loadDate)");
    expect(pagina).toContain("const cargasDelDia = useMemo(() => delDia(ETAPAS_DE_LA_HOJA_DE_CARGA)");
    expect(pagina).toContain("const paradasDelDia = useMemo(() => delDia(ETAPAS_DE_LA_RUTA_DEL_DIA)");
    expect(pagina.match(/etapas\.includes\(d\.stage\)/g) ?? []).toHaveLength(1);
    expect(pagina).not.toContain("ACTIVAS");
  });

  it("y el mapa pinta el día entero, no solo lo que queda por cargar", () => {
    // Si el mapa se hubiera quedado con `cargasDelDia`, una parada entregada saldría en la tabla y
    // no en el mapa de al lado, que es peor que no estar en ninguno de los dos.
    expect(pagina).toContain("useMemo<MapPoint[]>(() => paradasDelDia.flatMap");
  });

  it("cada parada dice su etapa, con la pastilla de Órdenes", () => {
    const vista = pagina.slice(pagina.indexOf("ruta.map((g)"), pagina.indexOf("</tbody>"));
    expect(vista).toContain("Etapa");                            // la columna nueva
    // D-409: la pastilla sale de `pastillaDeEtapa` —la de Órdenes—, que dice «Received» si la recibió almacén.
    // Nota D-577 (2026-10-18): con quien mira, y la cámara dentro de la misma pastilla.
    // Nota D-NEXT (2026-12-12): con quién marcó la etapa (en rojo si no fue el chofer); texto y cámara en `TextoDeEtapa`.
    expect(vista).toContain("const p = pastillaDeEtapa(d, recibidas, lang, me, marcadoPor(d));");
    expect(vista).toContain("style={{ background: p.color, color: \"#fff\" }}><TextoDeEtapa p={p} /></span>");
  });

  it("y el vacío ya no habla de cargar: la ruta es el día entero", () => {
    expect(pagina).toContain("Nada en la ruta de este día.");
    expect(pagina).not.toContain("Nothing to load for this day");
  });

  it("es de solo lectura: abre la orden, pero no cambia nada desde ahí", () => {
    const vista = pagina.slice(pagina.indexOf("ruta.map((g)"), pagina.indexOf("</tbody>"));
    expect(vista).toContain("onFila={(d) => setOpen(d)}");
    expect(vista).not.toMatch(/setStage|updateDelivery|reorderStops/);
  });

  it("y desde D-289 sí promete las posiciones en vivo, porque ya puede leerlas", () => {
    // Esta prueba decía lo CONTRARIO hasta la migración 121: la vista no podía enseñar dónde va el
    // camión porque la política de `driver_locations` no dejaba leer a almacén, y prometerlo habría
    // sido pintar un mapa siempre vacío. Con la 121 aplicada, la promesa se puede cumplir, así que
    // el canario cambia de lado en vez de borrarse.
    // D-903: las posiciones llegan por `usePosicionesDeChoferes` (el teléfono, fundido con el rastreador del camión).
    expect(pagina).toContain("usePosicionesDeChoferes(");
    expect(pagina).toContain("choferesEnVivo(posicionesAhora");
  });
});

describe("qué etapas lleva cada lista (D-380)", () => {
  it("la hoja de carga es lo que queda por cargar: sin entregadas", () => {
    expect([...ETAPAS_DE_LA_HOJA_DE_CARGA]).toEqual(["approved", "fulfilling", "ready", "picked_up"]);
    expect(ETAPAS_DE_LA_HOJA_DE_CARGA).not.toContain("delivered");
  });
  it("la ruta del día es la hoja MÁS lo entregado, y lo hereda sola", () => {
    // Escrito como derivación y probado como derivación: si mañana alguien añade una etapa a la
    // hoja, la ruta la trae sin que nadie se acuerde. Es lo que faltó la primera vez.
    expect([...ETAPAS_DE_LA_RUTA_DEL_DIA]).toEqual([...ETAPAS_DE_LA_HOJA_DE_CARGA, "delivered"]);
    for (const e of ETAPAS_DE_LA_HOJA_DE_CARGA) expect(ETAPAS_DE_LA_RUTA_DEL_DIA, e).toContain(e);
    expect(ETAPAS_DE_LA_RUTA_DEL_DIA.length).toBe(ETAPAS_DE_LA_HOJA_DE_CARGA.length + 1);
  });
  it("y está ESCRITA como derivación, no copiada: eso es lo que la hace heredar", () => {
    // Una copia con las mismas cinco etapas pasa la prueba de arriba igual de bien —lo comprobé con
    // ese mutante, y no lo cazaba nadie—. Y sin embargo no es lo mismo: el día que alguien añada una
    // etapa a la hoja de carga, la derivada la trae y la copia se queda corta, que es exactamente
    // cómo nació este fallo. Como la diferencia está en el FUENTE y no en el valor, se mira el
    // fuente; es feo y es lo único que lo sostiene.
    const fuente = readFileSync(join(process.cwd(), "src/lib/ruta-del-dia.ts"), "utf8");
    expect(fuente).toContain("ETAPAS_DE_LA_RUTA_DEL_DIA: readonly string[] = [...ETAPAS_DE_LA_HOJA_DE_CARGA,");
  });

  it("y ninguna de las dos trae borradores, rechazadas ni anuladas", () => {
    for (const fuera of ["draft", "pending", "rejected", "canceled"]) {
      expect(ETAPAS_DE_LA_RUTA_DEL_DIA, fuera).not.toContain(fuera);
    }
  });
});
