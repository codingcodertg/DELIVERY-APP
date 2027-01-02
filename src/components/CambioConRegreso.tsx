"use client";

import { useContext, useState } from "react";
import { AccionEnElMenu, EnElMenuDeAcciones } from "@/components/AccionEnElMenu";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { numeroDePallets } from "@/lib/lista-unica";
import { createClient } from "@/lib/supabase/client";
import { argsDelTrasladoDeRegreso, palletsDelRegreso, patchDelRegreso, patchTiendaRealDelRegreso, regresoEnOtraTienda, tiendaDelRegreso, tiendaRealDelRegreso, tieneRegreso, trasladoDelRegreso, trasladoYaCreado } from "@/lib/cambio-con-regreso";
import { todayISO } from "@/lib/utils";
import { soloActivos } from "@/lib/baja";
import type { Delivery } from "@/lib/types";

/**
 * CAMBIO CON REGRESO (367; la regla en `lib/cambio-con-regreso`). Dos piezas:
 *   · `PastillaDeRegreso`: «🔁 Return» donde sale la orden (tabla, tarjeta, ficha).
 *   · `CambioConRegreso`: en la ficha, el interruptor + pallets que vuelven + tienda + nota. Lo ponen ventas, logística,
 *     gerente/office y admin (la base, 367, deja a ventas solo en SU orden).
 */

export const ROLES_QUE_PONEN_REGRESO: readonly string[] = ["admin", "sales", "logistics", "manager", "accounting"];

export function PastillaDeRegreso({ d, lang }: { d: Pick<Delivery, "has_return" | "return_pallets" | "return_store" | "return_dropped_at" | "store"> & { pickup_name?: string | null }; lang: "en" | "es" }) {
  if (!tieneRegreso(d)) return null;
  const n = palletsDelRegreso(d);
  const tienda = tiendaDelRegreso(d) ?? "";
  const hecho = !!d.return_dropped_at;
  return (
    <span className="sema" data-pastilla-regreso={hecho ? "hecho" : "pendiente"} style={{ background: hecho ? "var(--green-soft, #dcfce7)" : "var(--amber-soft)", color: hecho ? "var(--green, #15803d)" : "var(--amber)", whiteSpace: "nowrap", marginLeft: 4 }}
      title={lang === "es" ? `Cambio: recoger lo del cliente${n ? ` (${numeroDePallets(n)} pallets)` : ""} y dejarlo en ${tienda}${hecho ? " — ya dejado" : ""}` : `Exchange: pick up the customer's material${n ? ` (${numeroDePallets(n)} pallets)` : ""} and drop it at ${tienda}${hecho ? " — dropped" : ""}`}>
      🔁 {lang === "es" ? "Regreso" : "Return"}{hecho ? " ✓" : ""}
    </span>
  );
}

/** 371: quién dice en qué tienda se dejó de verdad lo devuelto y crea el Transfer de seguimiento desde la ficha. */
export const ROLES_DE_OTRA_TIENDA: readonly string[] = ["admin", "logistics", "manager", "accounting"];
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/** ¿La base ya tiene la 371? Sin ella la lista no baja `return_dropped_store` (columna opcional) y la fila no la trae. */
export const hayTiendaRealDelRegreso = (d: Partial<Delivery>): boolean => LOCAL_MODE || d.return_dropped_store !== undefined;

/**
 * 371 — REGRESO DEJADO EN OTRA TIENDA. En una orden con regreso: «Se dejó en» (la planeada por defecto) y, si es otra,
 * el botón que crea el Transfer de esa tienda a la planeada con los pallets puestos (sin chofer o eligiendo uno).
 */
export function RegresoEnOtraTienda({ pedido }: { pedido: Delivery }) {
  const { me, updateDelivery, addDelivery, settings, deliveries, users, notify } = useData();
  const { lang } = usePrefs();
  const t = (en: string, es: string) => (lang === "es" ? es : en);
  const planeada = tiendaDelRegreso(pedido) ?? "";
  const [tienda, setTienda] = useState(tiendaRealDelRegreso(pedido) ?? "");
  const [chofer, setChofer] = useState("");
  const [fecha, setFecha] = useState(todayISO());
  const [ocupado, setOcupado] = useState(false);
  if (!me || !ROLES_DE_OTRA_TIENDA.includes(me.role) || !tieneRegreso(pedido) || pedido.stage === "canceled" || pedido.stage === "rejected") return null;
  const tiendas = settings.stores ?? [];
  const hay = hayTiendaRealDelRegreso(pedido);
  const yaCreado = trasladoYaCreado(pedido, deliveries);
  const otra = regresoEnOtraTienda(pedido);
  const choferes = soloActivos(users).filter((u) => u.role === "driver" && u.full_name).map((u) => ({ id: u.id, name: u.full_name as string })).sort((x, y) => x.name.localeCompare(y.name));
  const propuesta = trasladoDelRegreso(pedido, tiendas, { fecha, chofer: choferes.find((x) => x.id === chofer)?.name ?? null });
  const cambiada = (tienda || planeada) !== (tiendaRealDelRegreso(pedido) ?? "");
  const guardaTienda = async () => {
    setOcupado(true);
    try { await updateDelivery(pedido.id, patchTiendaRealDelRegreso(pedido, tienda)); } finally { setOcupado(false); }
  };
  const creaTraslado = async () => {
    const payload = propuesta;
    if (!payload) return;
    setOcupado(true);
    try {
      // Demo local: sin base, la fila de siempre. En la base, el servidor (371) arma el Transfer desde la orden.
      if (LOCAL_MODE) { await addDelivery(payload as Partial<Delivery>, { motivo: String(payload.delivery_notes ?? "") }); return; }
      const supabase = createClient();
      for (let intento = 0; intento < 5; intento++) {
        const r = await fetch("/api/next-order-code", { cache: "no-store" });
        const codigo = r.ok ? ((await r.json()) as { code?: string }).code : null;
        if (!codigo) { notify(t("Could not get an order code.", "No se pudo obtener el código de orden.")); return; }
        const { error } = await supabase.rpc("crear_traslado_de_regreso", argsDelTrasladoDeRegreso(pedido.id, fecha, chofer || null, codigo));
        if (!error) { setChofer(""); notify(t(`Transfer #${codigo} created`, `Traslado #${codigo} creado`)); return; }
        if (error.code === "23505" && (error.message || "").includes("order_code")) continue;
        notify("Error: " + error.message); return;
      }
    } finally { setOcupado(false); }
  };
  return (
    <div data-regreso-otra-tienda style={{ marginTop: 8, paddingTop: 8, borderTop: "1px dashed var(--line)", display: "grid", gap: 6 }}>
      {!hay ? (
        <span className="hint" style={{ margin: 0 }}>{t("Dropped at a different store: needs database update 371.", "Dejado en otra tienda: falta la actualización 371 de la base.")}</span>
      ) : (
        <>
          <label style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {t("Actually dropped at", "Se dejó en")}
            <select data-tienda-real-regreso value={tienda || planeada} onChange={(e) => setTienda(e.target.value)} style={{ width: "auto" }}>
              {[planeada, ...tiendas.map((s) => s.name).filter((x) => x && x !== planeada)].filter(Boolean).map((x) => <option key={x} value={x}>{x}{x === planeada ? ` (${t("planned", "planeada")})` : ""}</option>)}
            </select>
            {cambiada && <button type="button" className="btn btn-sm" data-guarda-tienda-real disabled={ocupado} onClick={() => void guardaTienda()}>{t("Save", "Guardar")}</button>}
          </label>
          {otra && (yaCreado ? (
            <span className="hint" style={{ margin: 0 }} data-traslado-creado>✓ {t("Transfer", "Transfer")} #{yaCreado.order_code ?? yaCreado.order_no} {tiendaRealDelRegreso(pedido)} → {planeada}{yaCreado.assigned_driver ? ` · ${yaCreado.assigned_driver}` : ` · ${t("unassigned", "sin chofer")}`}</span>
          ) : !propuesta ? (
            <span className="hint" style={{ margin: 0 }}>⚠ {t(`The material is at ${tiendaRealDelRegreso(pedido)}, not ${planeada}; one of them is not a store in Settings, so create the transfer by hand.`, `El material está en ${tiendaRealDelRegreso(pedido)}, no en ${planeada}; una de las dos no es tienda en Ajustes: cree el traslado a mano.`)}</span>
          ) : (
            <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <span>⚠ {t(`The material is at ${tiendaRealDelRegreso(pedido)}, not ${planeada}.`, `El material está en ${tiendaRealDelRegreso(pedido)}, no en ${planeada}.`)}</span>
              <input type="date" data-fecha-traslado value={fecha} onChange={(e) => setFecha(e.target.value)} style={{ width: "auto" }} />
              <select data-chofer-traslado value={chofer} onChange={(e) => setChofer(e.target.value)} style={{ width: "auto" }}>
                <option value="">{t("Unassigned", "Sin chofer")}</option>
                {choferes.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <button type="button" className="btn btn-primary btn-sm" data-crea-traslado disabled={ocupado} onClick={() => void creaTraslado()}>
                🚚 {t(`Create transfer ${tiendaRealDelRegreso(pedido)} → ${planeada} (${numeroDePallets(palletsDelRegreso(pedido) || Number(pedido.actual_pallets ?? pedido.est_pallets ?? 0))} pallets)`, `Crear traslado ${tiendaRealDelRegreso(pedido)} → ${planeada} (${numeroDePallets(palletsDelRegreso(pedido) || Number(pedido.actual_pallets ?? pedido.est_pallets ?? 0))} pallets)`)}
              </button>
            </div>
          ))}
        </>
      )}
    </div>
  );
}

export function CambioConRegreso({ pedido }: { pedido: Delivery }) {
  const { me, updateDelivery, settings } = useData();
  const { lang } = usePrefs();
  const t = (en: string, es: string) => (lang === "es" ? es : en);
  const puede = !!me && ROLES_QUE_PONEN_REGRESO.includes(me.role) && pedido.stage !== "delivered" && pedido.stage !== "canceled";
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(tieneRegreso(pedido));
  const [pallets, setPallets] = useState(pedido.return_pallets != null ? String(pedido.return_pallets) : "");
  const [tienda, setTienda] = useState(pedido.return_store ?? "");
  const [nota, setNota] = useState(pedido.return_note ?? "");
  const [guardando, setGuardando] = useState(false);
  const porDefecto = tiendaDelRegreso({ ...pedido, return_store: null }) ?? "";
  const tiendas = (settings.stores ?? []).map((s) => s.name).filter(Boolean);

  // En la ficha con «Acciones ▾» (D-NEXT), apagado y cerrado no ocupa sitio: se abre desde el menú. Activo, su renglón sigue a la vista.
  const enElMenu = useContext(EnElMenuDeAcciones) !== null;

  if (!tieneRegreso(pedido) && !puede) return null;
  const accion = puede && !abierto && (
    <AccionEnElMenu id="cambio_regreso" texto={`🔁 ${t("Exchange / return to store", "Cambio / regreso a tienda")}`} alPulsar={() => setAbierto(true)}>
      <button type="button" className="btn btn-sm" data-editar-regreso onClick={() => setAbierto(true)}>{t("Edit", "Editar")}</button>
    </AccionEnElMenu>
  );
  if (enElMenu && !tieneRegreso(pedido) && !abierto) return <>{accion}</>;
  const guarda = async () => {
    setGuardando(true);
    try {
      await updateDelivery(pedido.id, patchDelRegreso({ activo, pallets: pallets.trim() ? Number(pallets) : null, tienda: tienda && tienda !== porDefecto ? tienda : null, nota }));
      setAbierto(false);
    } finally { setGuardando(false); }
  };
  return (
    <div data-cambio-con-regreso style={{ margin: "8px 0", padding: 8, border: "1px solid var(--line)", borderRadius: 8 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <b>🔁 {t("Exchange / return to store", "Cambio / regreso a tienda")}</b>
        {tieneRegreso(pedido)
          ? <span className="hint" style={{ margin: 0 }}>{t("On", "Activo")} · {numeroDePallets(palletsDelRegreso(pedido))} {t("pallets back to", "pallets de regreso a")} {tiendaDelRegreso(pedido) ?? "?"}{pedido.return_dropped_at ? ` · ✓ ${t("dropped", "dejado")}` : ""}</span>
          : <span className="hint" style={{ margin: 0 }}>{t("Off", "Apagado")}</span>}
        {accion}
      </div>
      {pedido.return_note && !abierto && <div className="hint" style={{ margin: "4px 0 0" }}>{pedido.return_note}</div>}
      {!abierto && <RegresoEnOtraTienda pedido={pedido} />}
      {abierto && (
        <div style={{ display: "grid", gap: 6, marginTop: 8 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" data-activa-regreso checked={activo} onChange={(e) => setActivo(e.target.checked)} />
            {t("The driver brings material back and stops at the store again after delivering", "El chofer trae material de regreso y para otra vez en la tienda después de entregar")}
          </label>
          {activo && (
            <>
              <label>{t("Returned pallets (estimate)", "Pallets que regresan (estimado)")}
                <input type="number" min={0} step={0.5} data-pallets-regreso value={pallets} onChange={(e) => setPallets(e.target.value)} style={{ width: 100, marginLeft: 6 }} />
              </label>
              <label>{t("Drop at", "Dejar en")}
                <select data-tienda-regreso value={tienda || porDefecto} onChange={(e) => setTienda(e.target.value)} style={{ marginLeft: 6, width: "auto" }}>
                  {[porDefecto, ...tiendas.filter((x) => x !== porDefecto)].filter(Boolean).map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              </label>
              <input type="text" data-nota-regreso placeholder={t("Note (optional)", "Nota (opcional)")} value={nota} onChange={(e) => setNota(e.target.value)} />
            </>
          )}
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-primary btn-sm" data-guarda-regreso disabled={guardando} onClick={() => void guarda()}>{t("Save", "Guardar")}</button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAbierto(false)}>{t("Cancel", "Cancelar")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
