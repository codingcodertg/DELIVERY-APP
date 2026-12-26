"use client";

import { useState } from "react";
import { NOMBRE_DEL_CHAT } from "@/lib/chat/contrato";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { codigoDe } from "./estado/useChat";

/** El aviso de la empresa. El MISMO texto en la entrada y siempre a la vista, al pie de la lista. */
export function AvisoDeLaEmpresa() {
  const { t } = usePrefs();
  return <>{t(
    `${NOMBRE_DEL_CHAT} belongs to the company. Administrators can read any conversation, including direct messages, private channels and messages sent before this notice.`,
    `${NOMBRE_DEL_CHAT} es de la empresa. Los administradores pueden leer cualquier conversación, incluidos los mensajes directos, los canales privados y los mensajes anteriores a este aviso.`,
  )}</>;
}

/** Lo primero que ve cada persona, una vez: sin aceptarlo no se monta el chat ni se pide nada. */
export function PantallaDelAviso({ alAceptar }: { alAceptar: () => void }) {
  const { t } = usePrefs();
  const [va, setVa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const acepta = async () => {
    setVa(true); setError(null);
    try { await fuenteDelChat().aceptarAviso(); alAceptar(); } catch (e) { setError(textoDeError(codigoDe(e), t)); setVa(false); }
  };
  return (
    <main className="chat-centro">
      <div className="card chat-tarjeta">
        <h2>{t("Before you start", "Antes de empezar")}</h2>
        <p><AvisoDeLaEmpresa /></p>
        {error && <p className="chat-fallo" role="alert">{error}</p>}
        <button type="button" className="btn btn-primary" disabled={va} onClick={() => void acepta()}>{t("Got it", "Entendido")}</button>
      </div>
    </main>
  );
}
