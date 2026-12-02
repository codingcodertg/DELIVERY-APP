"use client";

import { useEffect, useState } from "react";
import { TablaEstandar, type ColumnaEstandar } from "@/components/TablaEstandar";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import { stageLabel } from "@/lib/constants";
import { fmtDate, orderLabel } from "@/lib/utils";
import type { Delivery } from "@/lib/types";
import { ESPERA_MS, LIMITE_DE_RESULTADOS, filtroOr, textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";

/**
 * Debajo de la caja de «Órdenes sin asignar»: las órdenes de CUALQUIER fecha, etapa o chofer que coinciden con lo
 * escrito (ver `lib/busqueda-global-de-ordenes.ts`). Pulsar una la abre aquí mismo (`onAbrir` → la tarjeta del padre).
 */
const COLUMNAS: ColumnaEstandar<Delivery>[] = [
  { key: "orden", en: "Order", es: "Orden", ancho: 110, fija: true, valor: (d) => d.invoice_num || `#${orderLabel(d)}` },
  { key: "fecha", en: "Date", es: "Fecha", ancho: 110, valor: (d) => d.delivery_date, celda: (d) => (d.delivery_date ? fmtDate(d.delivery_date) : "—") },
  { key: "etapa", en: "Status", es: "Etapa", ancho: 120, valor: (d) => d.stage, celda: (d) => <EtapaDe d={d} /> },
  { key: "chofer", en: "Route / driver", es: "Ruta / chofer", ancho: 150, valor: (d) => d.assigned_driver, celda: (d) => d.assigned_driver || "—" },
  { key: "cliente", en: "Customer", es: "Cliente", ancho: 200, valor: (d) => d.account || d.delivery_name },
  { key: "direccion", en: "Address", es: "Dirección", ancho: 240, envuelve: true, valor: (d) => d.delivery_address },
];
function EtapaDe({ d }: { d: Delivery }) {
  const { lang } = usePrefs();
  return <span className="sema" data-etapa={d.stage}>{stageLabel(d.stage, lang)}</span>;
}

export function BuscadorGlobalDeOrdenes({ texto, teaching, deshabilitado, onAbrir }: {
  texto: string;
  teaching: boolean;
  deshabilitado?: boolean;
  onAbrir: (d: Delivery) => void;
}) {
  const { t } = usePrefs();
  const s = deshabilitado ? null : textoParaBuscar(texto);
  const [estado, setEstado] = useState<{ q: string; filas: Delivery[] | null; error?: string } | null>(null);

  useEffect(() => {
    if (!s) return;
    let vivo = true;
    const id = setTimeout(async () => {
      setEstado({ q: s, filas: null });
      const { data, error } = await createClient().from("deliveries").select("*")
        .or(filtroOr(s)).eq("is_training", teaching)
        .order("delivery_date", { ascending: false, nullsFirst: false })
        .limit(LIMITE_DE_RESULTADOS);
      if (!vivo) return;
      setEstado({ q: s, filas: (data as Delivery[] | null) ?? [], error: error?.message });
    }, ESPERA_MS);
    return () => { vivo = false; clearTimeout(id); };
  }, [s, teaching]);

  if (!s) return null;
  const listo = estado && estado.q === s && estado.filas;
  return (
    <div className="card" data-buscador-global style={{ margin: "0 0 10px", padding: 8 }}>
      <div className="hint" style={{ margin: "0 0 6px" }}>
        🔎 <b>{t("Search in all orders", "Búsqueda en todas las órdenes")}</b>
        {" — "}{t("any date, status or driver", "cualquier fecha, etapa o chofer")}
        {listo && estado.filas!.length >= LIMITE_DE_RESULTADOS && <> · {t(`first ${LIMITE_DE_RESULTADOS}`, `primeras ${LIMITE_DE_RESULTADOS}`)}</>}
      </div>
      {!listo ? (
        <div className="hint" data-buscando>{t("Searching…", "Buscando…")}</div>
      ) : estado.error ? (
        <div className="hint" data-error-de-busqueda>{t("Could not search: ", "No se pudo buscar: ")}{estado.error}</div>
      ) : estado.filas!.length === 0 ? (
        <div className="hint" data-sin-resultados>{t("No order matches, on any date.", "Ninguna orden coincide, en ninguna fecha.")}</div>
      ) : (
        <TablaEstandar
          id="gestor-busqueda-global"
          filas={estado.filas!}
          claveDe={(d) => d.id}
          onFila={onAbrir}
          vacio=""
          columnas={COLUMNAS}
        />
      )}
    </div>
  );
}
