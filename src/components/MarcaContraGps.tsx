"use client";

import { useMemo, useState } from "react";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { useMarcasContraGps } from "@/lib/useMarcasContraGps";
import { marcasPorOrden, MINUTOS_DE_MARCA_TARDIA, type MarcaContraGps } from "@/lib/marca-contra-gps";
import { puedeVerReportesDeChoferes } from "@/lib/reportes-choferes/permiso";
import type { Delivery } from "@/lib/types";

/**
 * La hora del GPS junto a la del toque (junta del 4 dic: «those marks are not accurate»). La regla: `lib/marca-contra-gps.ts`.
 */
const hora = (ms: number, es: boolean) => new Date(ms).toLocaleTimeString(es ? "es-MX" : "en-US", { hour: "numeric", minute: "2-digit" });

/** En una lista de paradas, delante de la hora del toque: «📡 12:10–12:30 · toque», y «⚠ +35 min» en rojo si tocó tarde. */
export function MarcaJuntoAlToque({ m, es, t }: { m: MarcaContraGps | undefined; es: boolean; t: (en: string, es: string) => string }) {
  if (!m) return null;
  const fuente = m.fuente === "camion" ? t("truck", "camión") : t("phone", "teléfono");
  return (
    <span data-marca-gps={m.tardia ? "tardia" : "ok"}
      title={t(`GPS (${fuente}): at the stop ${hora(m.llegada, es)}–${hora(m.salida, es)}. Tapped ${hora(m.toque, es)}.`, `GPS (${fuente}): en la parada ${hora(m.llegada, es)}–${hora(m.salida, es)}. Tocó ${hora(m.toque, es)}.`)}>
      📡 {hora(m.llegada, es)}–{hora(m.salida, es)}{m.tardia && <b style={{ color: "var(--red)" }}> ⚠ +{m.retrasoMin} min</b>} · {t("tap", "toque")}{" "}
    </span>
  );
}

/**
 * En el historial de la orden (Actividad), para admin, logística y gerente: cuándo estuvo de verdad el chofer en la recogida y
 * en la entrega según el GPS, junto a cuándo tocó. Se pide SOLO al pulsar (lee el día entero del chofer en el servidor).
 */
export function MarcaContraGpsDeLaOrden({ orden }: { orden: Delivery }) {
  const { me, users } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const [pedido, setPedido] = useState(false);
  const chofer = useMemo(() => users.find((u) => u.full_name === orden.assigned_driver && u.role === "driver") ?? null, [users, orden.assigned_driver]);
  const hecha = !!(orden.pod_delivered_at || orden.pickup_gps_at);
  const puede = puedeVerReportesDeChoferes(me) && !!chofer && !!orden.delivery_date && hecha;
  const { estado, informes } = useMarcasContraGps(orden.delivery_date, orden.delivery_date, { choferId: chofer?.id ?? null, activo: puede && pedido });
  const suyas = useMemo(() => marcasPorOrden(informes).get(orden.id) ?? [], [informes, orden.id]);
  if (!puede) return null;
  const fila = (m: MarcaContraGps) => {
    const fuente = m.fuente === "camion" ? t("truck GPS", "GPS del camión") : t("phone GPS", "GPS del teléfono");
    return (
      <div className="log-row" key={m.clave} data-marca-gps-orden={m.tardia ? "tardia" : "ok"}>
        <span style={{ fontWeight: 700, minWidth: 90 }}>{m.tipo === "P" ? t("Pickup (GPS)", "Recogida (GPS)") : t("Delivery (GPS)", "Entrega (GPS)")}</span>
        <span style={{ color: "var(--gray)" }}>{fuente}</span>
        <span>{t("at the stop", "en la parada")} {hora(m.llegada, es)}–{hora(m.salida, es)}{m.salidaSinVer ? "+" : ""} · {t("tapped", "tocó")} {hora(m.toque, es)}</span>
        {m.tardia && <b style={{ color: "var(--red)" }}>⚠ {t(`tapped ${m.retrasoMin} min after leaving`, `tocó ${m.retrasoMin} min después de irse`)}</b>}
      </div>
    );
  };
  return (
    <div data-marca-gps-de-la-orden style={{ marginTop: 6 }}>
      {!pedido && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={() => setPedido(true)}
          title={t(`Compare the driver's taps with the truck/phone GPS (late = more than ${MINUTOS_DE_MARCA_TARDIA} min after leaving)`, `Comparar los toques del chofer con el GPS del camión o del teléfono (tarde = más de ${MINUTOS_DE_MARCA_TARDIA} min después de irse)`)}>
          📡 {t("Check taps against GPS", "Comparar toques con el GPS")}
        </button>
      )}
      {pedido && estado === "cargando" && <div className="hint">{t("Reading the GPS…", "Leyendo el GPS…")}</div>}
      {pedido && estado === "demo" && <div className="hint">{t("Demo: there is no GPS history here.", "Demo: aquí no hay historial de GPS.")}</div>}
      {pedido && estado === "error" && <div className="hint">{t("Couldn't read the GPS.", "No se pudo leer el GPS.")}</div>}
      {pedido && estado === "listo" && (suyas.length ? suyas.map(fila) : <div className="hint">{t("No GPS near this stop at the time of the tap (or someone else closed it).", "Sin GPS cerca de esta parada a la hora del toque (o la cerró otra persona).")}</div>)}
    </div>
  );
}
