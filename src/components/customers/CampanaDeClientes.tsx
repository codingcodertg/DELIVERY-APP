"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { AppNotification } from "@/lib/notifications";
import { CampanaDeAvisos, cargarAvisosRrhh, marcarRrhhLeidos } from "@/components/NotificationBell";
import type { LugarDeLaCampana } from "@/lib/notificaciones-todas";

const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

/**
 * La campana 🔔 en Clientes (D-867). Clientes no monta el `DataProvider` de Entregas, así que lee sus avisos aquí: la
 * MISMA tabla (`public.notifications`, la RLS de la 001 deja leer y marcar solo los propios) y la MISMA campana
 * (`CampanaDeAvisos`). Enseña todos los avisos de quien mira, no solo los de Clientes: es su bandeja, y cada aviso lleva
 * a su sitio (`lib/destino-del-aviso.ts`).
 *
 * `select("*")`: con la 243 trae `link` y `message_es`; sin ella, las columnas de siempre, y funciona igual.
 */
export function CampanaDeClientes() {
  return <CampanaPropia appActual="clientes" />;
}

/** El demo (sin base): los avisos guardados por el demo de Entregas en este navegador, de quien mira. */
function avisosDelDemo(yo: string | undefined): AppNotification[] {
  if (typeof window === "undefined" || !yo) return [];
  try {
    const s = JSON.parse(window.localStorage.getItem("rtg_deliveries_local_v13") ?? "null") as { notifications?: AppNotification[] } | null;
    return (s?.notifications ?? []).filter((n) => n.user_id === yo);
  } catch { return []; }
}

/**
 * Los avisos de quien mira, de `public.notifications`, en vivo (canal + al volver a la pestaña). Lo usan la campana sin
 * `DataProvider` (`CampanaPropia`) y la pantalla grande del Notification Center (`limite` mayor). En el demo, los del
 * demo de Entregas para `demoYo`.
 */
export function useAvisosPropios({ canal, demoYo, limite = 50 }: { canal: string; demoYo?: string; limite?: number }) {
  const supabase = useMemo(() => (SIN_BASE ? null : createClient()), []);
  const [yo, setYo] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<AppNotification[]>([]);

  useEffect(() => {
    if (!supabase) return;
    let vivo = true;
    void supabase.auth.getUser().then(({ data }) => { if (vivo) setYo(data.user?.id ?? null); });
    return () => { vivo = false; };
  }, [supabase]);

  const carga = useCallback(async () => {
    if (!supabase || !yo) return;
    const r = await supabase.from("notifications").select("*").eq("user_id", yo).order("created_at", { ascending: false }).limit(limite);
    if (r.data) setAvisos(r.data as AppNotification[]);
  }, [supabase, yo, limite]);

  useEffect(() => {
    if (!supabase || !yo) return;
    void carga();
    // En vivo: un aviso nuevo (o leído en otra pestaña) se ve sin recargar. Y al volver a la pestaña, por si el canal se cayó.
    const ch = supabase
      .channel(`avisos-${canal}-${yo}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${yo}` }, () => { void carga(); })
      .subscribe();
    const alVolver = () => { if (document.visibilityState === "visible") void carga(); };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      document.removeEventListener("visibilitychange", alVolver);
      void supabase.removeChannel(ch);
    };
  }, [supabase, yo, carga, canal]);

  const marcaLeido = useCallback(async (id: string) => {
    setAvisos((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    if (!supabase) return;
    await supabase.from("notifications").update({ read: true }).eq("id", id);
  }, [supabase]);

  // «Marcar todo leído» de UNA sección (D-880): los ids que la campana le pasa, en una sola escritura.
  const marcaVarios = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    const set = new Set(ids);
    setAvisos((prev) => prev.map((n) => (set.has(n.id) ? { ...n, read: true } : n)));
    if (!supabase || !yo) return;
    await supabase.from("notifications").update({ read: true }).eq("user_id", yo).in("id", ids);
  }, [supabase, yo]);

  // El demo: sin base, los avisos del demo de Entregas (para ver la campana del hub en local).
  useEffect(() => { if (SIN_BASE) setAvisos(avisosDelDemo(demoYo)); }, [demoYo]);

  return { avisos, marcaLeido, marcaVarios, sinBase: !supabase };
}

/**
 * La campana para una pantalla SIN el `DataProvider` de Entregas (Clientes, y el hub desde D-NEXT): lee los avisos de
 * quien mira de `public.notifications` y los pinta con la misma `CampanaDeAvisos`. En el hub (`appActual="hub"`) todo
 * aviso es de otra app, así que al pulsarlo se abre en tarjeta. `demoYo`: en el demo, de quién son los avisos.
 */
export function CampanaPropia({ appActual, demoYo, esAdmin = false }: { appActual: LugarDeLaCampana; demoYo?: string; esAdmin?: boolean }) {
  const { avisos, marcaLeido, marcaVarios, sinBase } = useAvisosPropios({ canal: appActual, demoYo });
  if (sinBase && !demoYo) return null;
  return (
    <CampanaDeAvisos
      notifications={avisos}
      markNotifRead={marcaLeido}
      markManyRead={marcaVarios}
      appActual={appActual}
      cargarRrhh={cargarAvisosRrhh}
      marcaRrhhLeidos={marcarRrhhLeidos}
      esAdmin={esAdmin}
    />
  );
}
