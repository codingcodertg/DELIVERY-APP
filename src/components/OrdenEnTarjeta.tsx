"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { createClient } from "@/lib/supabase/client";
import { DataProvider, useData } from "@/lib/data-provider";
import { LocalDataProvider } from "@/lib/local-data-provider";
import { OrderModal } from "@/components/OrderModalLazy";
import { ConfirmProvider } from "@/lib/confirm";
import { ordenDeLaTarjeta } from "@/lib/customers/abrir-trato";
import type { Delivery, Profile } from "@/lib/types";

const DEMO = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const ME_DEL_DEMO = "rtg_deliveries_local_me";
/** Las mismas columnas del perfil que lee el layout de Entregas (y TarjetaDeTrato): los permisos de la ficha corren contra `me`. */
const COLUMNAS_DEL_PERFIL = "id, full_name, username, role, store, permissions, avatar_url, recruiting_role, module_access, title, title_color";

/**
 * Una orden abierta EN SU SITIO, como tarjeta (regla del hub «abrir en tarjeta», D-879), desde fuera de Entregas: la ficha
 * de verdad (`OrderModal`) con el proveedor de Entregas ACOTADO a esa orden (`DataProvider soloOrden`), igual que la
 * tarjeta del historial de Clientes. Lo usan las faltas de ventas (tarjeta de «Sales KPIs» y fila del expediente).
 * El enlace a Entregas queda como acción secundaria dentro de la ficha. Los clics no salen de esta capa.
 */
export function OrdenEnTarjeta({ deliveryId, etiqueta, onCerrar }: { deliveryId: string; etiqueta: string | null; onCerrar: () => void }) {
  const { t } = usePrefs();
  const [me, setMe] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    if (DEMO) {
      let yo: Profile = { id: "u-admin", full_name: "You (Admin)", role: "admin" };
      try { const raw = localStorage.getItem(ME_DEL_DEMO); if (raw) yo = JSON.parse(raw) as Profile; } catch { /* el admin del demo */ }
      setMe(yo);
      return;
    }
    const supabase = createClient();
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!vivo) return;
      if (!user) { setError(t("Your session has ended. Sign in again.", "Tu sesión terminó. Vuelve a entrar.")); return; }
      const { data, error: e } = await supabase.from("profiles").select(COLUMNAS_DEL_PERFIL).eq("id", user.id).maybeSingle();
      if (!vivo) return;
      if (e || !data) setError(e?.message ?? t("Could not read your profile.", "No se pudo leer tu perfil."));
      else setMe(data as unknown as Profile);
    })();
    return () => { vivo = false; };
  }, [t]);

  const titulo = `${t("Order", "Orden")} #${(etiqueta ?? "").replace(/^#/, "")}`;
  let cuerpo: React.ReactNode;
  if (error) cuerpo = <Marco titulo={titulo} onCerrar={onCerrar}><p className="hint" role="status">{error}</p></Marco>;
  else if (!me) cuerpo = <Marco titulo={titulo} onCerrar={onCerrar}><p className="hint">{t("Loading…", "Cargando…")}</p></Marco>;
  else {
    const enlace = <a href={"/?order=" + encodeURIComponent(deliveryId)} data-abrir-en-entregas>{t("Open in Deliveries ↗", "Abrir en Entregas ↗")}</a>;
    const ficha = <Ficha id={deliveryId} titulo={titulo} me={me} enlace={enlace} onCerrar={onCerrar} />;
    // La ficha pide sus «¿seguro?» a un ConfirmProvider, que el shell de RR. HH. no monta: va aquí, con ella.
    cuerpo = (
      <ConfirmProvider>
        {DEMO ? <LocalDataProvider me={me}>{ficha}</LocalDataProvider> : <DataProvider me={me} soloOrden={deliveryId}>{ficha}</DataProvider>}
      </ConfirmProvider>
    );
  }
  // Un clic dentro de la ficha no debe llegar a la tarjeta o al expediente de debajo (que se cierran al pulsar fuera).
  return <div data-orden-en-tarjeta onClick={(e) => e.stopPropagation()}>{cuerpo}</div>;
}

function Ficha({ id, titulo, me, enlace, onCerrar }: { id: string; titulo: string; me: Profile; enlace: React.ReactNode; onCerrar: () => void }) {
  const { t } = usePrefs();
  const { ready, deliveries } = useData();
  const [abierta, setAbierta] = useState<Delivery | null>(null);
  useEffect(() => { if (ready && !abierta) setAbierta(ordenDeLaTarjeta(deliveries, id, DEMO)); }, [ready, deliveries, id, abierta]);
  if (!ready) return <Marco titulo={titulo} onCerrar={onCerrar}><p className="hint">{t("Loading…", "Cargando…")}</p></Marco>;
  if (!abierta) {
    return (
      <Marco titulo={titulo} onCerrar={onCerrar}>
        <p className="hint" role="status" data-orden-no-visible>{t("This order is not visible to you.", "Esta orden no está visible para ti.")}</p>
      </Marco>
    );
  }
  return <>{abierta && <OrderModal me={me} existing={abierta} startEditing={false} onClose={onCerrar} enlaceAparte={enlace} />}</>;
}

function Marco({ titulo, onCerrar, children }: { titulo: string; onCerrar: () => void; children: React.ReactNode }) {
  const { t } = usePrefs();
  return (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={titulo}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
          <h3 style={{ margin: 0 }}>{titulo}</h3>
          <button type="button" className="btn btn-ghost" onClick={onCerrar} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
