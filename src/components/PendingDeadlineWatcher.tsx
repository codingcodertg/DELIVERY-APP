"use client";

import { useEffect } from "react";
import { useData } from "@/lib/data-provider";
import { nowHHMM } from "@/lib/utils";
import { yaPasoAlgunCorte } from "@/lib/corte-de-pendientes";

const ULTIMO_KEY = "rtg_corte_pendientes_ultimo";
const ROLES_QUE_PIDEN = ["admin", "manager", "accounting"];

/**
 * La escalada de la hora de corte ya la hace el servidor (pg_cron cada minuto, migración 381: `escalaPendientes`),
 * con o sin pestañas abiertas, una vez por orden, paso y día. Este vigilante ya no inserta avisos: solo pide esa misma
 * escalada al servidor (como mucho una vez por minuto entre todas las pestañas del navegador), por si la 381 aún no
 * está aplicada. Pedirla de más no duplica nada.
 */
export function PendingDeadlineWatcher() {
  const { me, deliveries, settings, teaching } = useData();

  useEffect(() => {
    if (!me || teaching || !ROLES_QUE_PIDEN.includes(me.role)) return;

    const check = () => {
      if (!yaPasoAlgunCorte(nowHHMM(), settings.manager_pending_cutoff, settings.sales_pending_cutoff)) return;
      if (!deliveries.some((d) => d.stage === "pending")) return;
      try {
        const ultimo = Number(localStorage.getItem(ULTIMO_KEY) ?? 0);
        if (Date.now() - ultimo < 60_000) return;
        localStorage.setItem(ULTIMO_KEY, String(Date.now()));
      } catch { /* sin localStorage: se pide igual */ }
      void fetch("/api/avisos/corte-pendientes", { method: "POST" }).catch(() => undefined);
    };

    check();
    const id = setInterval(check, 60_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [me?.id, me?.role, teaching, deliveries, settings.manager_pending_cutoff, settings.sales_pending_cutoff]);

  return null;
}
