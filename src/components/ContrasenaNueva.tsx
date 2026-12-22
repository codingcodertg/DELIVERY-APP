"use client";

import { useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { PasswordInput } from "@/components/PasswordInput";
import { reglaTexto } from "@/lib/contrasena-regla";
import { contrasenaEscrita, mensajeDeRechazo, type ResultadoDeContrasena } from "@/lib/contrasena-nueva";

/**
 * «Poner contraseña nueva», en el sitio donde se pulsa: la ficha de Usuarios («Acceso») y el expediente de RR. HH.
 * («Cuenta del hub») abren este mismo panel debajo de su botón.
 *
 * Guardar ES la confirmación: la frase de que la actual deja de servir está siempre junto a los botones, así que no hay
 * un segundo diálogo. Quien lo monta le pone `key` con la persona: lo escrito para una no puede acabar en otra.
 */
export function ContrasenaNueva({ nombre, guardar, onCerrar }: {
  nombre: string;
  /** `undefined` = que la genere el servidor. */
  guardar: (password?: string) => Promise<ResultadoDeContrasena>;
  onCerrar: () => void;
}) {
  const { t } = usePrefs();
  const [texto, setTexto] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [rechazo, setRechazo] = useState<Extract<ResultadoDeContrasena, { ok: false }> | null>(null);
  const [hecho, setHecho] = useState<Extract<ResultadoDeContrasena, { ok: true }> | null>(null);

  const guarda = async () => {
    if (guardando) return;
    const { escrita, fallo } = contrasenaEscrita(texto);
    if (fallo) { setRechazo({ ok: false, codigo: fallo }); return; }
    setRechazo(null);
    setGuardando(true);
    try {
      const r = await guardar(escrita ?? undefined);
      if (r.ok) { setTexto(""); setHecho(r); } else setRechazo(r);
    } catch {
      setRechazo({ ok: false, codigo: "no_guardada" });
    } finally { setGuardando(false); }
  };

  if (hecho) return <TarjetaDeContrasena nombre={nombre} resultado={hecho} onCerrar={onCerrar} />;

  return (
    <div className="card" data-editor="contrasena-nueva" style={{ margin: "10px 0 0" }}>
      <div className="field">
        <label>{t("New password", "Contraseña nueva")}</label>
        {/* `new-password`: que el navegador no meta aquí la contraseña guardada del propio admin. */}
        <PasswordInput value={texto} autoFocus autoComplete="new-password"
          onChange={(v) => { setTexto(v); setRechazo(null); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void guarda(); } }} />
        <div className="hint">
          {reglaTexto(t)} {t("Leave blank to generate one. Spaces at the start or end are removed.",
            "En blanco se genera sola. Los espacios al principio o al final se quitan.")}
        </div>
        {rechazo && <div role="alert" className="hint" style={{ color: "var(--red)", fontWeight: 600 }}>{mensajeDeRechazo(rechazo, t)}</div>}
      </div>
      <div className="hint">
        {t(`When you save, ${nombre}'s current password stops working immediately.`,
           `Al guardar, la contraseña actual de ${nombre} deja de servir de inmediato.`)}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
        <button type="button" className="btn btn-primary btn-sm" data-accion="guardar-contrasena" disabled={guardando} onClick={() => void guarda()}>
          {t("Save password", "Guardar contraseña")}
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={guardando} onClick={onCerrar}>{t("Cancel", "Cancelar")}</button>
      </div>
    </div>
  );
}

/** Lo que queda después de guardar. La generada se enseña una sola vez; la escrita no se repite: el admin ya la sabe. */
export function TarjetaDeContrasena({ nombre, resultado, onCerrar }: {
  nombre: string; resultado: Extract<ResultadoDeContrasena, { ok: true }>; onCerrar: () => void;
}) {
  const { t } = usePrefs();
  const generada = "password" in resultado ? resultado.password : null;
  return (
    <div className="card" data-contrasena-nueva role="status" style={{ margin: "10px 0 0", background: "var(--accent-soft)", borderColor: "var(--accent)" }}>
      {generada ? (
        <>
          <div><b>{t("New password", "Contraseña nueva")}:</b> <span style={{ fontFamily: "monospace", fontSize: 17, overflowWrap: "anywhere" }}>{generada}</span></div>
          <div className="hint">
            {t("Shown once. Their old password no longer works. They'll be asked to choose their own the next time they sign in.",
               "Se muestra una sola vez. La anterior ya no sirve. Al entrar se le pedirá que elija una suya.")}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }}
            onClick={() => navigator.clipboard?.writeText(generada)}>📋 {t("Copy", "Copiar")}</button>
        </>
      ) : (
        <>
          <div><b>{t(`The password you typed is set for ${nombre}.`, `La contraseña que escribiste ya quedó para ${nombre}.`)}</b></div>
          <div className="hint">
            {t("Their old password no longer works. They'll be asked to choose their own the next time they sign in.",
               "La anterior ya no sirve. Al entrar se le pedirá que elija una suya.")}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={onCerrar}>{t("Close", "Cerrar")}</button>
        </>
      )}
    </div>
  );
}
