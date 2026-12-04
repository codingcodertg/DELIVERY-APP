"use client";

import { useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { usePrefs } from "@/lib/prefs";
import type { Delivery } from "@/lib/types";
import { ESPERA_MS, LIMITE_DE_RESULTADOS, filtroOr, mezclaConVivas, textoParaBuscar } from "@/lib/busqueda-global-de-ordenes";

/**
 * El buscador global de la caja de «Órdenes sin asignar»: las órdenes de CUALQUIER fecha, etapa o chofer que coinciden
 * con lo escrito (ver `lib/busqueda-global-de-ordenes.ts`).
 *
 * Ayuda del dueño (2026-12-03): cambiaba una orden y el resultado se quedaba como estaba. Ahora va VIVO: cada fila se
 * pinta con la versión del proveedor si la tiene (`mezclaConVivas`) y, cuando `vivas` cambia (un cambio propio o el
 * realtime), la búsqueda se repite en silencio. Y las filas ya no van en una mini tabla aparte: el Gestor las mete en
 * la MISMA tabla de «Órdenes sin asignar», con su misma fila (columnas, aspecto y acciones).
 */
export interface BusquedaGlobal {
  /** Hay texto para buscar (3 letras o más). */
  activa: boolean;
  /** Ya llegó la respuesta para este texto. */
  lista: boolean;
  filas: Delivery[];
  error?: string;
}

export function useBusquedaGlobalDeOrdenes(texto: string, teaching: boolean, deshabilitado: boolean, vivas: readonly Delivery[]): BusquedaGlobal {
  const s = deshabilitado ? null : textoParaBuscar(texto);
  const [estado, setEstado] = useState<{ q: string; filas: Delivery[] | null; error?: string } | null>(null);

  useEffect(() => {
    if (!s) return;
    let vivo = true;
    const id = setTimeout(async () => {
      // Con otro texto, «Buscando…»; si solo cambiaron las vivas, se quedan las filas de antes mientras tanto.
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

  const lista = !!s && !!estado && estado.q === s && !!estado.filas;
  const filas = useMemo(() => (lista ? mezclaConVivas(estado!.filas!, vivas) : []), [lista, estado, vivas]);
  return { activa: !!s, lista, filas, error: lista ? estado!.error : undefined };
}

/** La línea de aviso de la búsqueda global (encima de la tabla): qué se busca, «Buscando…», el error o «nada». */
export function AvisoDeBusquedaGlobal({ b, extra }: { b: BusquedaGlobal; extra: number }) {
  const { t } = usePrefs();
  if (!b.activa) return null;
  return (
    <div className="hint" data-buscador-global style={{ margin: "0 0 6px" }}>
      🔎 <b>{t("Search in all orders", "Búsqueda en todas las órdenes")}</b>
      {" — "}{t("any date, status or driver", "cualquier fecha, etapa o chofer")}
      {!b.lista ? <span data-buscando> · {t("Searching…", "Buscando…")}</span>
        : b.error ? <span data-error-de-busqueda> · {t("Could not search: ", "No se pudo buscar: ")}{b.error}</span>
        : b.filas.length === 0 ? <span data-sin-resultados> · {t("No order matches, on any date.", "Ninguna orden coincide, en ninguna fecha.")}</span>
        : <> · {t(`${extra} more in the table, marked 🔎`, `${extra} más en la tabla, marcadas con 🔎`)}
          {b.filas.length >= LIMITE_DE_RESULTADOS && <> · {t(`first ${LIMITE_DE_RESULTADOS}`, `primeras ${LIMITE_DE_RESULTADOS}`)}</>}</>}
    </div>
  );
}
