import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  accionesDeLaFicha, accionPrincipal, MOTIVO_OCUPADO, ORDEN_DE_PRINCIPAL, type EntradaDeAcciones, type IdDeAccion,
} from "./acciones-de-la-ficha";
import {
  canApprove, canCreate, canDeliver, ordersLikeOfficeManager, preparaEnLaFicha, puedeAnular, puedeAnularEntregada, puedeDeshacer, puedeEntregarYa,
  recogeEnLaFicha, STAGES,
} from "./constants";
import { puedeAgregarMaterial } from "./agregar-material";
import { esSuyaParaAnular } from "./ordenes-visibles";
import { puedeDejarEnTienda } from "./leave-at-store";
import { puedeEntregarSinRecoger, puedeRecogerSinListo } from "./recogida-del-chofer";
import type { AlcanceDeEdicion } from "./edicion-de-ventas";
import type { Stage, UserRole } from "./types";

// D-497 · Los botones de acción de la ficha en UN menú «Acciones ▾», con la principal fuera.
// El dueño (2026-10-07): «The action buttons will be a drop-down in the form view in the delivery app because is taking
// to many buttoms so now make it a dropdown».

const leer = (r: string) => readFileSync(join(process.cwd(), r), "utf8").split("\r\n").join("\n");
const plano = (s: string) => s.replace(/\s+/g, " ");

// Nota D-527: con `recogerSinListo`, el paso de «Recoger de todos modos» del chofer.
const CERRADO = { anular: false, rechazar: false, recoger: false, dejar: false, pod: false, motivoDeSalto: false, reentrega: false, recogerSinListo: false };

function entrada(role: UserRole, stage: Stage, cambios: Partial<EntradaDeAcciones> = {}): EntradaDeAcciones {
  return {
    yo: { id: "yo", role, full_name: "Yo Mismo", permissions: null },
    pedido: { stage, created_by: "yo", assigned_sales_rep: null, assigned_driver: "Yo Mismo", store: "Pharr" },
    edicion: "nada",
    etapaDeEnvio: "pending",
    puedeRecibirla: false,
    deshaceAqui: false,
    borraAqui: false,
    ocupado: false,
    salidaEn: null,
    llegadaEn: null,
    abierto: CERRADO,
    ...cambios,
  };
}
const principal = (e: EntradaDeAcciones) => accionesDeLaFicha(e).principal?.id ?? null;
const menu = (e: EntradaDeAcciones) => accionesDeLaFicha(e).menu.map((a) => a.id);

// ---------------------------------------------------------------------------------------------------------------
// 1 · La principal, por rol y etapa
// ---------------------------------------------------------------------------------------------------------------

describe("la principal: el paso que hace avanzar la orden para quien la mira", () => {
  it("ventas (su orden): enviar el borrador, reenviar la rechazada; en una pendiente no tiene ninguna", () => {
    expect(principal(entrada("sales", "draft", { edicion: "todo" }))).toBe("enviar");
    expect(principal(entrada("sales", "rejected", { edicion: "solo_fecha" }))).toBe("reenviar");
    expect(principal(entrada("sales", "pending", { edicion: "solo_fecha" }))).toBeNull();
    expect(principal(entrada("sales", "delivered"))).toBeNull();
  });

  it("gerente: aprobar, comenzar, marcar listo y recoger (D-397); en reparto y entregada, ninguna", () => {
    const g = (stage: Stage) => principal(entrada("manager", stage, { edicion: "todo" }));
    expect([g("pending"), g("approved"), g("fulfilling"), g("ready"), g("picked_up"), g("delivered"), g("canceled")])
      .toEqual(["aprobar", "comenzar", "marcar_listo", "recoger", null, null, null]);
  });

  it("almacén: comenzar, marcar listo, recoger, y en reparto marcar entregado — o RECIBIR la que llega a su tienda (D-409)", () => {
    const a = (stage: Stage, recibe = false) => principal(entrada("warehouse", stage, { puedeRecibirla: recibe }));
    expect([a("approved"), a("fulfilling"), a("ready"), a("picked_up")]).toEqual(["comenzar", "marcar_listo", "recoger", "marcar_entregado"]);
    expect(a("picked_up", true)).toBe("recibir");
    expect(a("pending")).toBeNull();
  });

  it("chofer: recoger y marcar entregado", () => {
    expect(principal(entrada("driver", "ready"))).toBe("recoger");
    expect(principal(entrada("driver", "picked_up"))).toBe("marcar_entregado");
    expect(principal(entrada("driver", "delivered"))).toBeNull();
  });

  it("logística y office aprueban la pendiente; office también envía su borrador", () => {
    expect(principal(entrada("logistics", "pending"))).toBe("aprobar");
    expect(principal(entrada("logistics", "approved"))).toBeNull();
    expect(principal(entrada("accounting", "pending"))).toBe("aprobar");
    expect(principal(entrada("accounting", "draft", { etapaDeEnvio: "approved" }))).toBe("enviar");
  });

  it("admin, en cada etapa", () => {
    const a = (stage: Stage) => principal(entrada("admin", stage, { edicion: "todo" }));
    expect(STAGES.map((s) => [s.key, a(s.key as Stage)])).toEqual([
      ["draft", "enviar"], ["pending_material", null], ["pending", "aprobar"], ["rejected", "reenviar"], ["approved", "comenzar"],
      ["fulfilling", "marcar_listo"], ["ready", "recoger"], ["picked_up", "marcar_entregado"], ["delivered", null], ["canceled", "restaurar"],
    ]);
  });

  it("`accionPrincipal`: la primera de su lista que esté, y ninguna con un paso abierto", () => {
    expect(accionPrincipal(["imprimir", "marcar_entregado", "editar"], [])).toBe("marcar_entregado");
    expect(accionPrincipal(["recibir", "marcar_entregado"], [])).toBe("recibir");
    // D-498: oficina tiene «Editar» afuera aunque tenga otro paso; los demás roles, como antes.
    expect(accionPrincipal(["imprimir", "editar"], [])).toBeNull();
    expect(accionPrincipal(["imprimir", "editar"], [], "accounting")).toBe("editar");
    expect(accionPrincipal(["comenzar", "editar"], [], "accounting")).toBe("editar");
    expect(accionPrincipal(["comenzar", "editar"], [], "manager")).toBe("comenzar");
    expect(accionPrincipal(["comenzar"], [], "accounting")).toBe("comenzar");
    expect(accionPrincipal(["editar"], ["anular"], "accounting")).toBeNull();
    expect(accionPrincipal(["aprobar"], ["anular"])).toBeNull();
    // Nota D-527: «Recoger de todos modos…» del chofer, justo detrás de «Recoger».
    expect(ORDEN_DE_PRINCIPAL).toEqual(["enviar", "reenviar", "aprobar", "comenzar", "marcar_listo", "recoger", "recoger_sin_listo", "recibir", "marcar_entregado", "cliente_recogio", "restaurar"]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 2 · Lo que lleva el menú, en casos que se reconocen
// ---------------------------------------------------------------------------------------------------------------

describe("el menú, en las fichas de todos los días", () => {
  it("gerente en una programada: «Comenzar preparación» fuera; siete opciones dentro y «Cancelar orden» la última", () => {
    const e = entrada("manager", "approved", { edicion: "todo", deshaceAqui: true });
    expect(principal(e)).toBe("comenzar");
    expect(menu(e)).toEqual(["editar", "desbloquear", "entregar_ya", "deshacer", "imprimir", "politica", "duplicar", "anular"]);
  });

  it("gerente en una pendiente: «Aprobar» fuera; «Rechazar…» y «Cancelar orden» al final, en rojo", () => {
    const fa = accionesDeLaFicha(entrada("manager", "pending", { edicion: "todo" }));
    expect(fa.principal?.id).toBe("aprobar");
    expect(fa.menu.map((a) => [a.id, a.peligro])).toEqual([
      ["editar", false], ["imprimir", false], ["politica", false], ["duplicar", false], ["rechazar", true], ["anular", true],
    ]);
  });

  it("ventas en su pendiente: sin principal, y «Editar fecha» (D-480) con «Agregar material» (D-339)", () => {
    const fa = accionesDeLaFicha(entrada("sales", "pending", { edicion: "solo_fecha" }));
    expect(fa.principal).toBeNull();
    // Nota D-656 (191): y «Cancelar orden», que es suya.
    expect(fa.menu.map((a) => a.id)).toEqual(["editar", "agregar_material", "imprimir", "politica", "duplicar", "anular"]);
    expect(fa.menu[0].texto).toEqual({ en: "Edit date", es: "Editar fecha" });
  });

  it("ventas cancela SU orden programada (el FV216 de Kevin, D-656); la de otro vendedor, no; y preparando, tampoco", () => {
    const kevin = { id: "kevin", role: "sales" as UserRole, full_name: "Leo Ejemplo", permissions: null };
    const ficha = (stage: Stage, created_by: string, assigned_sales_rep: string | null) => menu(entrada("sales", stage, {
      yo: kevin, pedido: { stage, created_by, assigned_sales_rep, assigned_driver: null, store: "Pharr" },
    }));
    expect(ficha("approved", "kevin", null)).toContain("anular");
    expect(ficha("approved", "oficina", "kevin")).toContain("anular");    // se la asignó la oficina
    expect(ficha("approved", "otro", "otro")).not.toContain("anular");     // de otro vendedor: no
    expect(ficha("pending", "otro", null)).not.toContain("anular");
    // D-663 (192): hasta «Listo» también; recogida ya no (se lo pide al chofer o a la oficina).
    expect(ficha("fulfilling", "kevin", null)).toContain("anular");
    expect(ficha("ready", "kevin", null)).toContain("anular");
    expect(ficha("ready", "otro", "otro")).not.toContain("anular");
    expect(ficha("picked_up", "kevin", null)).not.toContain("anular");
    expect(ficha("draft", "otro", null)).toContain("anular");              // como antes: borrador y rechazada
  });

  it("chofer en reparto: «Marcar entregado» fuera; «Llegué a la parada» y «Dejar en tienda» (D-224) dentro, sin comprobante", () => {
    const e = entrada("driver", "picked_up");
    expect(principal(e)).toBe("marcar_entregado");
    // D-676 (196): y «Cancelar orden», porque es SU orden (la lleva asignada); la de otro chofer, no.
    expect(menu(e)).toEqual(["llegue", "dejar_en_tienda", "anular"]);
    expect(menu(entrada("driver", "picked_up", { pedido: { stage: "picked_up", created_by: "yo", assigned_sales_rep: null, assigned_driver: "Otro Chofer", store: "Pharr" } }))).not.toContain("anular");
  });

  it("chofer con una lista: «Recoger» fuera; «Iniciar viaje» y «Entregado sin recoger» en el menú", () => {
    expect(menu(entrada("driver", "ready"))).toEqual(["iniciar_viaje", "entregar_sin_recoger"]);
  });

  it("almacén en una entregada de su tienda: «Deshacer etapa», «Registrar reentrega» y el comprobante", () => {
    const e = entrada("warehouse", "delivered", { deshaceAqui: true });
    expect(principal(e)).toBeNull();
    expect(menu(e)).toEqual(["deshacer", "reentrega", "imprimir", "politica"]);
  });

  it("admin en un borrador ajeno: «Eliminar» es la última, tras «Cancelar orden»", () => {
    const fa = accionesDeLaFicha(entrada("admin", "draft", { edicion: "todo", borraAqui: true }));
    expect(fa.principal?.id).toBe("enviar");
    expect(fa.menu.map((a) => a.id)).toEqual(["editar", "imprimir", "politica", "duplicar", "anular", "eliminar"]);
  });

  it("los textos son los de los botones de antes, en los dos idiomas", () => {
    const fa = accionesDeLaFicha(entrada("manager", "ready", { edicion: "todo", deshaceAqui: true }));
    const de = (id: IdDeAccion) => [...fa.menu, ...(fa.principal ? [fa.principal] : [])].find((a) => a.id === id)!;
    expect(de("recoger").texto).toEqual({ en: "🚚 Pick up", es: "🚚 Recoger" });
    expect(de("entregar_ya").texto).toEqual({ en: "✓ Mark delivered now", es: "✓ Marcar entregada ya" });
    expect(de("entregar_ya").titulo).toEqual({ en: "Close it as delivered, without a signature", es: "Cerrarla como entregada, sin firma" });
    // «Deshacer etapa» dice a dónde vuelve, como su `title` de antes.
    expect(de("deshacer").titulo).toEqual({ en: "Back to Preparing", es: "Volver a Preparando" });
    expect(de("duplicar").texto).toEqual({ en: "⧉ Duplicate", es: "⧉ Duplicar" });
    expect(de("imprimir").texto).toEqual({ en: "🖨 Slip", es: "🖨 Comprobante" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 3 · Lo abierto quita su botón, como antes; y con un paso a medio hacer no hay principal
// ---------------------------------------------------------------------------------------------------------------

describe("pasos abiertos: su Atrás y su Confirmar a la vista, y la principal al menú", () => {
  it("anulando: «Cancelar orden» sale del menú, y «Aprobar» pasa al menú mientras tanto", () => {
    const fa = accionesDeLaFicha(entrada("manager", "pending", { abierto: { ...CERRADO, anular: true } }));
    expect(fa.pasos).toEqual(["anular"]);
    expect(fa.principal).toBeNull();
    expect(fa.menu.map((a) => a.id)).toEqual(["aprobar", "imprimir", "politica", "duplicar", "rechazar"]);
  });

  it("rechazando: no queda ni «Rechazar…» ni «Aprobar» (antes los sustituían Atrás y Confirmar rechazo)", () => {
    const fa = accionesDeLaFicha(entrada("manager", "pending", { abierto: { ...CERRADO, rechazar: true } }));
    expect(fa.pasos).toEqual(["rechazar"]);
    expect(fa.menu.map((a) => a.id)).not.toContain("rechazar");
    expect(fa.menu.map((a) => a.id)).not.toContain("aprobar");
  });

  it("contando la carga (oficina): ni «Recoger» ni «Iniciar viaje»", () => {
    const fa = accionesDeLaFicha(entrada("warehouse", "ready", { abierto: { ...CERRADO, recoger: true } }));
    expect(fa.pasos).toEqual(["recoger"]);
    expect(fa.principal).toBeNull();
    expect(fa.menu.map((a) => a.id)).toEqual(["imprimir", "politica"]);
  });

  it("dejando en tienda: su formulario fuera, y «Marcar entregado» al menú mientras tanto", () => {
    const fa = accionesDeLaFicha(entrada("driver", "picked_up", { abierto: { ...CERRADO, dejar: true } }));
    expect(fa.pasos).toEqual(["dejar"]);
    expect(fa.principal).toBeNull();
    expect(fa.menu.map((a) => a.id)).toEqual(["marcar_entregado", "llegue", "anular"]);
  });

  it("con la firma (POD) abierta no hay botones de la parada", () => {
    const fa = accionesDeLaFicha(entrada("driver", "picked_up", { abierto: { ...CERRADO, pod: true } }));
    expect([fa.principal, fa.menu, fa.pasos]).toEqual([null, [], []]);
  });

  it("con el motivo de D-361 abierto salen sus dos opciones; con la reentrega abierta, la suya", () => {
    expect(menu(entrada("manager", "ready", { deshaceAqui: true }))).toEqual(expect.arrayContaining(["entregar_ya", "deshacer"]));
    const conMotivo = menu(entrada("manager", "ready", { deshaceAqui: true, abierto: { ...CERRADO, motivoDeSalto: true } }));
    expect(conMotivo).not.toContain("entregar_ya");
    expect(conMotivo).not.toContain("deshacer");
    expect(menu(entrada("manager", "delivered"))).toContain("reentrega");
    expect(menu(entrada("manager", "delivered", { abierto: { ...CERRADO, reentrega: true } }))).not.toContain("reentrega");
  });

  it("«En camino desde…» y «Llegó…» son avisos a la vista, no opciones", () => {
    const sale = accionesDeLaFicha(entrada("driver", "ready", { salidaEn: "2026-10-07T15:21:00Z" }));
    expect(sale.avisos).toEqual([{ id: "en_camino", desde: "2026-10-07T15:21:00Z" }]);
    expect(sale.menu.map((a) => a.id)).not.toContain("iniciar_viaje");
    const llega = accionesDeLaFicha(entrada("driver", "picked_up", { llegadaEn: "2026-10-07T16:05:00Z" }));
    expect(llega.avisos).toEqual([{ id: "llego", desde: "2026-10-07T16:05:00Z" }]);
    expect(llega.menu.map((a) => a.id)).toEqual(["dejar_en_tienda", "anular"]);
    // El gerente recoge pero no conduce: ni «Iniciar viaje» ni el aviso.
    expect(accionesDeLaFicha(entrada("manager", "ready", { salidaEn: "2026-10-07T15:21:00Z" })).avisos).toEqual([]);
  });
});

describe("guardando: todo apagado y diciendo por qué", () => {
  it("cada opción y la principal llevan el motivo; la reentrega, que nunca se apagaba, sigue encendida", () => {
    const fa = accionesDeLaFicha(entrada("admin", "delivered", { ocupado: true, edicion: "todo", deshaceAqui: true }));
    expect(fa.menu.map((a) => [a.id, a.deshabilitada])).toEqual([
      ["editar", MOTIVO_OCUPADO], ["deshacer", MOTIVO_OCUPADO], ["reentrega", null], ["imprimir", MOTIVO_OCUPADO], ["politica", MOTIVO_OCUPADO], ["duplicar", MOTIVO_OCUPADO],
      ["anular", MOTIVO_OCUPADO], // junta 2026-12-16: el admin anula una entregada
    ]);
    expect(accionesDeLaFicha(entrada("driver", "picked_up", { ocupado: true })).principal?.deshabilitada).toEqual(MOTIVO_OCUPADO);
    expect(accionesDeLaFicha(entrada("driver", "picked_up")).principal?.deshabilitada).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 4 · Las mismas condiciones que tenían los botones: la ficha de antes, reconstruida, contra la de ahora
// ---------------------------------------------------------------------------------------------------------------

/**
 * Qué botones pintaba la ficha ANTES de D-497, copiado de lo que se quitó: `StageActions` entero, el pie
 * («Eliminar», «Duplicar»), la fila de D-361 y el bloque de la reentrega. Es la referencia: si la función nueva
 * enseña algo que antes no se enseñaba, o se deja algo, esta comparación lo dice.
 */
function botonesDeAntes(e: EntradaDeAcciones): Set<string> {
  const me = e.yo; const stage = e.pedido.stage; const ab = e.abierto; const b = new Set<string>();
  if (me.role !== "driver") { b.add("imprimir"); b.add("politica"); }
  if (e.edicion !== "nada") b.add("editar");
  if (canCreate(me)) { if (stage === "draft") b.add("enviar"); if (stage === "rejected") b.add("reenviar"); }
  // D-656 (191) le dio a ventas su orden pendiente o programada: la referencia lleva la misma dueñez que la ficha. D-676
  // (196): y al chofer SU recogida (`esSuyaParaAnular`), salvo con la firma abierta, como los botones de su parada.
  // Junta 2026-12-16: y el admin, desde «Entregada» (`puedeAnularEntregada`).
  if ((puedeAnular(me.role, stage, esSuyaParaAnular(e.pedido, me)) && !(me.role === "driver" && stage === "picked_up" && ab.pod)) || puedeAnularEntregada(me.role, stage)) b.add(ab.anular ? "paso:anular" : "anular");
  if (canApprove(me) && stage === "pending") { if (!ab.rechazar) { b.add("rechazar"); b.add("aprobar"); } else b.add("paso:rechazar"); }
  if (canApprove(me) && stage === "approved") b.add("desbloquear");
  if (puedeAgregarMaterial(me, e.pedido)) b.add("agregar_material");
  if (preparaEnLaFicha(me)) { if (stage === "approved") b.add("comenzar"); if (stage === "fulfilling") b.add("marcar_listo"); }
  if (recogeEnLaFicha(me) && stage === "ready") {
    if (!ab.recoger) {
      if (canDeliver(me) && !e.salidaEn) b.add("iniciar_viaje"); else if (canDeliver(me) && e.salidaEn) b.add("aviso:en_camino");
      b.add("recoger");
    } else b.add("paso:recoger");
  }
  if (e.puedeRecibirla && stage === "picked_up" && !ab.pod) b.add("recibir");
  else if (canDeliver(me) && stage === "picked_up" && !ab.pod) {
    if (!e.llegadaEn) b.add("llegue"); else b.add("aviso:llego");
    // <LeaveAtStore>: se pintaba si `puedeDejarEnTienda`; abierto, su formulario en el sitio del botón.
    if (puedeDejarEnTienda(e.pedido, me, canDeliver(me))) b.add(ab.dejar ? "paso:dejar" : "dejar_en_tienda");
    b.add("marcar_entregado");
  }
  if (e.borraAqui) b.add("eliminar");
  if (canCreate(me)) b.add("duplicar");
  if ((puedeEntregarYa(me.role, stage) || e.deshaceAqui) && !ab.motivoDeSalto) {
    if (puedeEntregarYa(me.role, stage)) b.add("entregar_ya");
    if (e.deshaceAqui) b.add("deshacer");
  }
  if (stage === "delivered" && (["admin", "warehouse", "driver"].includes(me.role) || ordersLikeOfficeManager(me.role)) && !ab.reentrega) b.add("reentrega");
  // Nota D-527: lo que se sumó después de D-497, con su condición, para que la comparación siga midiendo todo lo demás:
  // «Recoger de todos modos…» (el chofer, en SU orden aprobada sin preparar) y «↩ Deshacer recogido».
  if (puedeRecogerSinListo(me, e.pedido)) b.add(ab.recogerSinListo ? "paso:recoger_sin_listo" : "recoger_sin_listo");
  // Y «Entregar sin recoger antes» (la entrega directa del chofer en SU orden aprobada, preparando o lista).
  if (puedeEntregarSinRecoger(me, e.pedido) && !ab.pod) b.add("entregar_sin_recoger");
  if (e.deshacerRecogida && stage === "picked_up" && !ab.pod) b.add("deshacer_recogida");
  // «↩ Restaurar orden» (2026-12-21): solo el admin, solo en una anulada.
  if (me.role === "admin" && stage === "canceled") b.add("restaurar");
  return b;
}

function botonesDeAhora(e: EntradaDeAcciones): Set<string> {
  const fa = accionesDeLaFicha(e);
  return new Set([
    ...(fa.principal ? [fa.principal.id] : []), ...fa.menu.map((a) => a.id),
    ...fa.pasos.map((p) => "paso:" + p), ...fa.avisos.map((a) => "aviso:" + a.id),
  ]);
}

/** Todas las fichas posibles que importan: cada rol (y ventas con permiso de aprobar), cada etapa, y lo que cambia. */
function* todas(): Generator<EntradaDeAcciones> {
  const quienes: { role: UserRole; permissions: string[] | null }[] = [
    ...(["admin", "manager", "sales", "warehouse", "driver", "logistics", "accounting"] as UserRole[]).map((role) => ({ role, permissions: null })),
    { role: "sales", permissions: ["approve"] },
  ];
  const abiertos = [CERRADO, ...Object.keys(CERRADO).map((k) => ({ ...CERRADO, [k]: true })), Object.fromEntries(Object.keys(CERRADO).map((k) => [k, true])) as typeof CERRADO];
  for (const q of quienes) for (const s of STAGES) for (const edicion of ["todo", "nada"] as AlcanceDeEdicion[]) for (const abierto of abiertos)
    for (const hora of [null, "2026-10-07T15:00:00Z"]) for (const recibe of [false, true]) for (const borra of [false, true])
      for (const suyo of [true, false]) {
        const stage = s.key as Stage;
        // `deshaceAqui` sale de `puedeDeshacer` en la ficha: nunca es cierto sin paso atrás.
        for (const deshace of [false, puedeDeshacer(q.role, stage, true)]) {
          yield {
            yo: { id: "yo", role: q.role, full_name: "Yo Mismo", permissions: q.permissions },
            pedido: { stage, created_by: suyo ? "yo" : "otro", assigned_sales_rep: null, assigned_driver: suyo ? "Yo Mismo" : "Otro", store: "Pharr" },
            edicion, etapaDeEnvio: "pending", puedeRecibirla: recibe, deshaceAqui: deshace, borraAqui: borra, ocupado: false,
            salidaEn: hora, llegadaEn: hora, abierto,
          };
        }
      }
}

describe("las mismas condiciones de antes, en todas las fichas posibles", () => {
  // Más de 30 000 fichas: los fallos se juntan y se comprueban al final (un `expect` por ficha no cabe en el tiempo de
  // una prueba cuando corre la suite entera).
  it("cada acción aparece exactamente cuando aparecía su botón (y cada paso abierto, cuando aparecía su Atrás/Confirmar)", () => {
    let vistas = 0;
    const distintas: unknown[] = [];
    for (const e of todas()) {
      const antes = [...botonesDeAntes(e)].sort().join();
      const ahora = [...botonesDeAhora(e)].sort().join();
      if (antes !== ahora && distintas.length < 5) distintas.push({ rol: e.yo.role, permisos: e.yo.permissions, etapa: e.pedido.stage, e, antes, ahora });
      vistas++;
    }
    expect(distintas).toEqual([]);
    expect(vistas).toBeGreaterThan(30000);
  }, 60000);

  it("y en todas: la principal no se repite en el menú, lo destructivo va al final, y la principal es la primera que toca", () => {
    const PELIGROSAS = ["rechazar", "anular", "eliminar"];
    const fallos: string[] = [];
    for (const e of todas()) {
      const fa = accionesDeLaFicha(e);
      const ids = fa.menu.map((a) => a.id);
      const donde = `${e.yo.role}/${e.pedido.stage}`;
      if (new Set(ids).size !== ids.length) fallos.push(donde + ": repetida");
      if (fa.principal) {
        if (ids.includes(fa.principal.id)) fallos.push(donde + ": la principal también en el menú");
        if (fa.pasos.length) fallos.push(donde + ": principal con un paso abierto");
        // D-498: oficina lleva «Editar» de principal cuando lo tiene; para el resto, la primera que toca.
        const esperada = e.yo.role === "accounting" && (fa.principal.id === "editar" || ids.includes("editar"))
          ? "editar"
          : ORDEN_DE_PRINCIPAL.find((id) => id === fa.principal!.id || ids.includes(id));
        if (esperada !== fa.principal.id) fallos.push(donde + ": no es la primera que toca");
      } else if (fa.pasos.length === 0 && ids.some((id) => ORDEN_DE_PRINCIPAL.includes(id))) {
        fallos.push(donde + ": sin principal habiendo una");
      }
      const primeraRoja = fa.menu.findIndex((a) => a.peligro);
      if (primeraRoja >= 0 && fa.menu.slice(primeraRoja).some((a) => !a.peligro)) fallos.push(donde + ": algo normal tras lo destructivo");
      if (fa.menu.some((a) => a.peligro !== PELIGROSAS.includes(a.id))) fallos.push(donde + ": rojo donde no toca");
    }
    expect(fallos.slice(0, 5)).toEqual([]);
  }, 60000);
});

// ---------------------------------------------------------------------------------------------------------------
// 5 · La ficha usa la función (y enchufa cada acción a lo que hacía su botón)
// ---------------------------------------------------------------------------------------------------------------

describe("la ficha (OrderModal) pinta lo que dice la función", () => {
  const ficha = plano(leer("src/components/OrderModal.tsx"));
  const acciones = ficha.slice(ficha.indexOf("function StageActions({"), ficha.indexOf("// Click-to-call the customer via RingCentral"));

  it("`StageActions` llama a `accionesDeLaFicha` con el estado real de la ficha", () => {
    expect(acciones).toContain("const fa = accionesDeLaFicha({");
    expect(acciones).toContain("yo: me, pedido: { ...pedido, stage }, edicion, etapaDeEnvio, puedeRecibirla, deshaceAqui, borraAqui, ocupado: busy,");
    expect(acciones).toContain("salidaEn: departedAt, llegadaEn: arrivedAt,");
    expect(acciones).toContain("anular: showCancel, rechazar: showReject, recoger: pickupConfirmOpen, dejar: dejarAbierto, pod: podOpen,");
    expect(acciones).toContain("motivoDeSalto: motivoDeSaltoAbierto, reentrega: reentregaAbierta,");
    // Y la ficha le pasa lo que solo ella sabe calcular (las tiendas).
    expect(ficha).toContain("deshaceAqui={deshaceAqui} borraAqui={borraAqui} motivoDeSaltoAbierto={showEntregarYa || showDeshacer}");
    expect(ficha).toContain("reentregaAbierta={showRedeliver}");
  });

  it("cada acción hace lo que hacía su botón", () => {
    for (const enchufe of [
      "enviar: () => onMove(etapaDeEnvio),", "reenviar: () => onMove(etapaDeEnvio),", 'aprobar: () => onMove("approved"),',
      "comenzar: onRequestStart,", "marcar_listo: onRequestReady,", 'recoger: me.role === "driver" ? onQuickPickup : onRequestPickup,',
      "recibir: onReceive,", "marcar_entregado: onRequestDeliver,", "editar: onEdit,", "agregar_material: onAddMaterial,",
      "iniciar_viaje: onDepart,", "llegue: onArrive,", "dejar_en_tienda: () => setDejarAbierto(true),", 'desbloquear: () => onMove("pending"),',
      "entregar_ya: onEntregarYa,", "deshacer: onDeshacer,", "reentrega: onReentrega,", "imprimir: onPrint,", "politica: onPrintPolicy,", "duplicar: onDuplicate,",
      "rechazar: () => setShowReject(true),", "anular: () => setShowCancel(true),", "eliminar: onDelete,",
    ]) expect(acciones, enchufe).toContain(enchufe);
    expect(ficha).toContain('onEntregarYa={() => { setMotivoDeSalto(""); setShowEntregarYa(true); }}');
    expect(ficha).toContain('onDeshacer={() => { setMotivoDeSalto(""); setShowDeshacer(true); }}');
    expect(ficha).toContain("onReentrega={() => setShowRedeliver(true)}");
    expect(ficha).toContain("onDuplicate={() => void duplicate()} onDelete={() => void remove()}");
  });

  it("pinta el menú con `fa.menu`, los pasos con su Atrás y su Confirmar, y la principal con `fa.principal`", () => {
    expect(acciones).toContain('<MenuDeAcciones rotulo={t("Actions", "Acciones")} opciones={opciones} />');
    expect(acciones).toContain('const opciones: OpcionDelMenu[] = [...deArriba, ...fa.menu.map((a) => ({');
    expect(acciones).toContain("deshabilitada: a.deshabilitada && tx(a.deshabilitada), alPulsar: alPulsar[a.id],");
    expect(acciones).toContain('{fa.pasos.includes("anular") && (');
    expect(acciones).toContain('disabled={busy || !cancelListo} onClick={() => onMove("canceled")}');
    expect(acciones).toContain('{fa.pasos.includes("rechazar") && (');
    expect(acciones).toContain('onClick={() => onMove("rejected", rejectReason.trim())}');
    expect(acciones).toContain('{fa.pasos.includes("recoger") && (');
    expect(acciones).toContain('<LeaveAtStore pedido={pedido} me={me} disabled={busy} abierto={dejarAbierto} onAbierto={setDejarAbierto} />');
    expect(acciones).toContain("const p = fa.principal;");
    expect(acciones).toContain('className={"btn " + p.estilo} onClick={alPulsar[p.id]} disabled={!!p.deshabilitada}');
    // Ya no queda la lista de botones a mano.
    expect(acciones).not.toContain("btns.push(");
  });

  it("«Dejar en tienda» (D-224): el mismo control compartido, abierto desde el menú; cerrado no pinta su propio botón", () => {
    const control = plano(leer("src/components/LeaveAtStore.tsx"));
    expect(control).toContain("const deFuera = abiertoDeFuera !== undefined;");
    expect(control).toContain("const setAbierto = (v: boolean) => { if (deFuera) onAbierto?.(v); else setAbiertoPropio(v); };");
    expect(control).toContain("if (!abierto) { if (deFuera) return null;");
    // Y la regla de quién lo ve es la misma en el menú que en el control.
    expect(leer("src/lib/acciones-de-la-ficha.ts")).toContain("if (puedeDejarEnTienda(pedido, yo, canDeliver(yo))) {");
    expect(control).toContain("if (!puedeDejarEnTienda(pedido, me, canDeliver(me))) return null;");
  });

  it("viendo la orden, el pie es solo `stageActions` (oficina) o «Cerrar» (chofer); Duplicar y Eliminar ya no están sueltos", () => {
    const pie = ficha.slice(ficha.indexOf('{paso === "completo" && ( <div className="modal-actions">'), ficha.indexOf("{viewSig && existing?.pod_signature"));
    expect(pie).toContain(') : existing && me.role === "driver" ? (');
    expect(pie).toContain(") : existing ? ( stageActions ) : null}");
    expect(pie).toContain("{editing && existing && borraAqui && (");
    expect(pie).not.toContain("onClick={duplicate}");
    // Las filas sueltas de D-361 y de la reentrega quedan solo con su formulario.
    expect(ficha).not.toContain('>✓ {t("Mark delivered now", "Marcar entregada ya")}</button>');
    expect(ficha).not.toContain('🔁 {t("Record re-delivery", "Registrar reentrega")}</button>');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// 6 · D-527: la recogida del chofer en su ficha — «Recoger de todos modos…» y «↩ Deshacer recogido»
// ---------------------------------------------------------------------------------------------------------------

describe("D-527 · el chofer recoge aunque no esté lista, y deshace su recogida", () => {
  const ficha = plano(leer("src/components/OrderModal.tsx"));
  const acciones = ficha.slice(ficha.indexOf("function StageActions({"), ficha.indexOf("// Click-to-call the customer via RingCentral"));

  it("SU orden en approved/fulfilling: «Recoger de todos modos…» es su principal; abierta, su paso", () => {
    for (const etapa of ["approved", "fulfilling"] as Stage[]) {
      const fa = accionesDeLaFicha(entrada("driver", etapa));
      expect(fa.principal?.id, etapa).toBe("recoger_sin_listo");
      expect(fa.principal?.texto).toEqual({ en: "🚚 Pick up anyway…", es: "🚚 Recoger de todos modos…" });
      const abierta = accionesDeLaFicha(entrada("driver", etapa, { abierto: { ...CERRADO, recogerSinListo: true } }));
      expect([abierta.principal, abierta.pasos]).toEqual([null, ["recoger_sin_listo"]]);
    }
  });
  it("no: la orden de otro chofer, una sin aprobar, una lista (la de siempre), ni otro rol", () => {
    const deOtro = entrada("driver", "approved");
    expect([...botonesDeAhora({ ...deOtro, pedido: { ...deOtro.pedido, assigned_driver: "Otro" } })]).not.toContain("recoger_sin_listo");
    expect([...botonesDeAhora({ ...deOtro, pedido: { ...deOtro.pedido, assigned_driver: null } })]).not.toContain("recoger_sin_listo");
    expect([...botonesDeAhora(entrada("driver", "pending"))]).not.toContain("recoger_sin_listo");
    expect(accionesDeLaFicha(entrada("driver", "ready")).principal?.id).toBe("recoger");
    for (const rol of ["admin", "manager", "warehouse", "logistics", "accounting", "sales"] as UserRole[]) {
      expect([...botonesDeAhora(entrada(rol, "approved"))], rol).not.toContain("recoger_sin_listo");
    }
  });
  it("«↩ Deshacer recogido» en el menú del chofer, en reparto; apagado con el motivo cuando es un lío", () => {
    const si = accionesDeLaFicha(entrada("driver", "picked_up", { deshacerRecogida: { bloqueo: null } }));
    expect(si.menu.find((a) => a.id === "deshacer_recogida")).toMatchObject({ texto: { en: "↩ Undo pickup", es: "↩ Deshacer recogido" }, deshabilitada: null });
    const lio = { en: "ask the office", es: "pídeselo a la oficina" };
    expect(accionesDeLaFicha(entrada("driver", "picked_up", { deshacerRecogida: { bloqueo: lio } })).menu.find((a) => a.id === "deshacer_recogida")?.deshabilitada).toEqual(lio);
    expect(menu(entrada("driver", "picked_up"))).not.toContain("deshacer_recogida");
    expect(menu(entrada("driver", "picked_up", { deshacerRecogida: { bloqueo: null }, abierto: { ...CERRADO, pod: true } }))).not.toContain("deshacer_recogida");
    expect(menu(entrada("driver", "delivered", { deshacerRecogida: { bloqueo: null } }))).not.toContain("deshacer_recogida");
  });
  it("la ficha lo enchufa: el paso con su nota opcional, la escritura de la recogida, el aviso, y el deshacer", () => {
    expect(acciones).toContain("recoger_sin_listo: sinListo.abrir,");
    expect(acciones).toContain("deshacer_recogida: onDeshacerRecogida,");
    expect(acciones).toContain("deshacerRecogida: deshacerLaRecogida,");
    expect(acciones).toContain("reentrega: reentregaAbierta, recogerSinListo: sinListo.abierto,");
    expect(acciones).toContain('{fa.pasos.includes("recoger_sin_listo") && (');
    // La nota es opcional: el botón de confirmar no se apaga por la nota (solo por `busy`).
    expect(acciones).toContain("onClick={sinListo.confirmar} disabled={busy}>");
    expect(acciones).not.toContain("notaValida");
    expect(ficha).toContain('const ok = await setStage(existing.id, "picked_up", notaDeRecogidaSinListo(nota, escritura.note, lang), escritura.extra);');
    expect(ficha).toContain("void pushNotifs(avisosDeRecogidaSinListo({");
    expect(ficha).toContain("deshacerRecogida={deshacerRecogida({ pedido: { ...existing, stage }, yo: me, eventos: events, rechazada: marcasDeParadas(events).has(existing.id) })}");
    expect(ficha).toContain('const ok = await setStage(existing.id, "ready", note, patch);');
    // Abierta desde «Recogido» de «Mi ruta» con la orden sin lista: nace con la nota abierta.
    expect(ficha).toContain('useState(abrirEn === "recoger" && !!existing && puedeRecogerSinListo(me, existing))');
  });
  // Nota D-637: «Marcar entregado» del chofer ya NO abre la cámara («no que se lo imponga»): abre la prueba de entrega,
  // con «📸 Varias fotos», «📷 Una foto» y «🖼 Galería».
  it("«Marcar entregado» del chofer abre la prueba de entrega, sin cámara, con las tres opciones de foto", () => {
    expect(ficha).toContain("if (entregaConCamara(me.role)) { setShowPod(true); return; }");
    expect(ficha).not.toContain("camara.abrir()");
    expect(ficha).toContain("<PhotoUpload photos={fotosDeLaEntrega} disabled={busy} onChange={setFotosDeLaEntrega} t={t} rafaga onOcupado={setFotosProcesando} />");
    expect(ficha).toContain('useState(abrirEn === "entregar" && !!existing && (existing.stage === "picked_up" || puedeEntregarSinRecoger(me, existing)))');
    // Las fotos de la entrega van en la escritura de la entrega, firmadas por quien entrega.
    // Lote 2: el autor de las fotos viene de la base leída justo antes (`enBase`), no de la pantalla.
    expect(ficha).toContain("...(fotos ? { photos: fotos, photo_meta: autoresDeFotos(fotos, enBase?.photo_meta ?? null, me.id, ahora) } : {}),");
    // Mientras se leen fotos, «Confirmar entregado» espera, en el botón y en la función.
    expect(ficha).toContain("disabled={busy || !!podBlocker || fotosProcesando}");
    const entrega = ficha.slice(ficha.indexOf("const deliverWithPod = async () => {"), ficha.indexOf("setBusy(true);", ficha.indexOf("const deliverWithPod = async () => {")));
    expect(entrega).toContain("if (fotosProcesando) return;");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// «Entregar sin recoger antes»: el chofer, en SU orden aprobada, preparando o lista, la da por entregada de un toque.
// ---------------------------------------------------------------------------------------------------------------

describe("entregar sin recoger antes: el chofer, en su orden aprobada, preparando o lista", () => {
  const SIN_RECOGER: Stage[] = ["approved", "fulfilling", "ready"];
  const ajena = (stage: Stage) => ({ stage, created_by: "yo", assigned_sales_rep: null, assigned_driver: "Otro", store: "Pharr" });

  it("sale en el menú del chofer en approved, fulfilling y ready, en su orden", () => {
    for (const s of SIN_RECOGER) expect(menu(entrada("driver", s))).toContain("entregar_sin_recoger");
  });

  it("no sale en borrador, pendiente, rechazada, anulada, en reparto ni entregada", () => {
    for (const s of ["draft", "pending", "rejected", "canceled", "picked_up", "delivered"] as Stage[]) {
      expect(menu(entrada("driver", s))).not.toContain("entregar_sin_recoger");
    }
  });

  it("no sale en una orden que no es suya, ni para otros roles, ni con la prueba de entrega abierta", () => {
    for (const s of SIN_RECOGER) expect(menu(entrada("driver", s, { pedido: ajena(s) }))).not.toContain("entregar_sin_recoger");
    for (const r of ["warehouse", "manager", "logistics", "sales", "accounting", "admin"] as UserRole[]) {
      expect(menu(entrada(r, "ready", { pedido: { ...ajena("ready"), assigned_driver: "Yo Mismo" } }))).not.toContain("entregar_sin_recoger");
    }
    expect(menu(entrada("driver", "ready", { abierto: { ...CERRADO, pod: true } }))).not.toContain("entregar_sin_recoger");
  });

  it("la principal no cambia: en ready sigue «Recoger»; en approved y fulfilling, «Recoger de todos modos»", () => {
    expect(principal(entrada("driver", "ready"))).toBe("recoger");
    expect(principal(entrada("driver", "approved"))).toBe("recoger_sin_listo");
    expect(principal(entrada("driver", "fulfilling"))).toBe("recoger_sin_listo");
  });

  it("la regla pura: solo chofer, su orden, y solo en esas tres etapas", () => {
    const yo = { role: "driver", full_name: "Yo Mismo" };
    expect(puedeEntregarSinRecoger(yo, { stage: "ready", assigned_driver: "Yo Mismo" })).toBe(true);
    expect(puedeEntregarSinRecoger(yo, { stage: "pending", assigned_driver: "Yo Mismo" })).toBe(false);
    expect(puedeEntregarSinRecoger(yo, { stage: "ready", assigned_driver: "Otro" })).toBe(false);
    expect(puedeEntregarSinRecoger({ role: "warehouse", full_name: "Yo Mismo" }, { stage: "ready", assigned_driver: "Yo Mismo" })).toBe(false);
  });
});
