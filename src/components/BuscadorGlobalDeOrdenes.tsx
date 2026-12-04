"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import type { Delivery } from "@/lib/types";
import { ESPERA_MS, LIMITE_DE_RESULTADOS, filtroOr, mezclaConVivas, textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";

/**
 * Debajo de la caja de «Órdenes sin asignar»: las órdenes de CUALQUIER fecha, etapa o chofer que coinciden con lo
 * escrito (ver `lib/busqueda-global-de-ordenes.ts`).
 *
 * Ayuda del dueño (2026-12-03): cambiaba una orden y el resultado se quedaba como estaba. Ahora va VIVO: cada fila se
 * pinta con la versión del proveedor si la tiene (`mezclaConVivas`) y, cuando `vivas` cambia (un cambio propio o el
 * realtime), la búsqueda se repite en silencio, sin el «Buscando…». Y las filas las pinta el padre (`pintar`) con la
 * MISMA fila de la tabla de «Órdenes sin asignar»: mismas columnas, aspecto y acciones.
 */
export function BuscadorGlobalDeOrdenes({ texto, teaching, deshabilitado, vivas, pintar }: {
  texto: string;
  teaching: boolean;
  deshabilitado?: boolean;
  /** Las órdenes del proveedor (`useData().deliveries`): mandan sobre lo leído y, al cambiar, se vuelve a buscar. */
  vivas: readonly Delivery[];
  pintar: (filas: Delivery[]) => ReactNode;
}) {
  const { t } = usePrefs();
  const s = deshabilitado ? null : textoParaBuscar(texto);
  const [estado, setEstado] = useState<{ q: string; filas: Delivery[] | null; error?: string } | null>(null);

  useEffect(() => {
    if (!s) return;
    let vivo = true;
    const id = setTimeout(async () => {
      // Con otro texto se enseña «Buscando…»; si solo cambiaron las vivas, se quedan las filas de antes mientras tanto.
      setEstado((e) => (e && e.q === s ? e : { q: s, filas: null }));
      const { data, error } = await createClient().from("deliveries").select("*")
        .or(filtroOr(s)).eq("is_training", teaching)
        .order("delivery_date", { ascending: false, nullsFirst: false })
        .limit(LIMITE_DE_RESULTADOS);
      if (!vivo) return;
      setEstado({ q: s, filas: (data as Delivery[] | null) ?? [], error: error?.message });
    }, ESPERA_MS);
    return () => { vivo = false; clearTimeout(id); };
  }, [s, teaching, vivas]);

  const listo = !!s && estado && estado.q === s && estado.filas;
  const filas = useMemo(() => (listo ? mezclaConVivas(estado!.filas!, vivas) : []), [listo, estado, vivas]);
  if (!s) return null;
  return (
    <div className="card" data-buscador-global style={{ margin: "0 0 10px", padding: 8 }}>
      <div className="hint" style={{ margin: "0 0 6px" }}>
        🔎 <b>{t("Search in all orders", "Búsqueda en todas las órdenes")}</b>
        {" — "}{t("any date, status or driver", "cualquier fecha, etapa o chofer")}
        {listo && estado!.filas!.length >= LIMITE_DE_RESULTADOS && <> · {t(`first ${LIMITE_DE_RESULTADOS}`, `primeras ${LIMITE_DE_RESULTADOS}`)}</>}
      </div>
      {!listo ? (
        <div className="hint" data-buscando>{t("Searching…", "Buscando…")}</div>
      ) : estado!.error ? (
        <div className="hint" data-error-de-busqueda>{t("Could not search: ", "No se pudo buscar: ")}{estado!.error}</div>
      ) : filas.length === 0 ? (
        <div className="hint" data-sin-resultados>{t("No order matches, on any date.", "Ninguna orden coincide, en ninguna fecha.")}</div>
      ) : pintar(filas)}
    </div>
  );
}
