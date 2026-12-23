"use client";

import { useEffect, useState } from "react";
import { usePrefs } from "@/lib/prefs";
import { clienteDelHub } from "@/lib/home/cliente-del-hub";
import { appsDelHub, entradaDeValor, filaDelHub, guardaEntrada, type QuienEntra } from "@/lib/entrada-al-app";
import type { ClienteDePrefs } from "@/lib/user-prefs";

/**
 * «Al entrar» en Personalizar: el menú del hub (por defecto) o una de las apps de esta persona. Una sola elección, en la
 * cuenta (`entrada-al-app.ts`). La lista es la del hub SIN el límite del teléfono (D-811): la elección vale en todos los
 * equipos, y donde esa app no se pueda abrir se cae en el menú.
 */
export function EligeLaEntrada({ yo }: { yo: QuienEntra & { id: string } }) {
  const { t, lang } = usePrefs();
  const apps = appsDelHub(yo);
  // `undefined`: aún no se sabe. No se marca nada, para no enseñar «Menú principal» a quien eligió otra cosa.
  const [elegida, setElegida] = useState<string | null | undefined>(undefined);
  const [guardando, setGuardando] = useState(false);
  const [aviso, setAviso] = useState<"" | "guardado" | "no_guarda" | "no_lee">("");

  useEffect(() => {
    let vivo = true;
    void filaDelHub(clienteDelHub() as unknown as ClienteDePrefs, yo.id).then((fila) => {
      if (!vivo) return;
      if (fila) setElegida(entradaDeValor(fila)); else setAviso("no_lee");
    });
    return () => { vivo = false; };
  }, [yo.id]);

  // Una app que ya no tiene es, a todos los efectos, el menú: es donde va a caer.
  const puesta = elegida === undefined ? undefined : apps.some((a) => a.key === elegida) ? elegida : null;
  const elige = async (clave: string | null) => {
    if (guardando || clave === puesta) return;
    const antes = elegida;
    setElegida(clave); setAviso(""); setGuardando(true);
    const ok = await guardaEntrada(clienteDelHub() as unknown as ClienteDePrefs, yo.id, clave);
    if (!ok) setElegida(antes);
    setAviso(ok ? "guardado" : "no_guarda"); setGuardando(false);
  };

  const opciones = [
    { key: null, emoji: "🏠", label_en: "Main menu", label_es: "Menú principal" },
    ...apps.map((a) => ({ key: a.key as string | null, emoji: a.emoji, label_en: a.label_en, label_es: a.label_es })),
  ];
  return (
    <div className="card" data-personalizar="entrada">
      <h2>{t("When you sign in", "Al entrar")}</h2>
      <p className="hint" style={{ marginTop: 0, marginBottom: 10 }}>
        {/* El chofer: en la app de Android esto no manda (`choferEnLaApk`), y se le dice. Tampoco tiene la casita en la barra de
            Entregas (D-173): vuelve al menú por aquí. */}
        {yo.role === "driver"
          ? t(
            "On the Android app you always start on My route, so the GPS and your shift start on their own. What you choose here is for the web and desktop. To get to the main menu: your name → Customize → 🏠.",
            "En la app de Android siempre entras a Mi ruta, para que el GPS y el turno arranquen solos. Lo que elijas aquí vale para la web y el escritorio. Para ir al menú principal: tu nombre → Personalizar → 🏠.",
          )
          : t(
            "The first screen you see when you open the app: web, desktop or phone. 🏠 always takes you back to the main menu.",
            "La primera pantalla que ves al abrir la app: web, escritorio o celular. La 🏠 siempre te regresa al menú principal.",
          )}
      </p>
      <div className="pers-opciones" role="radiogroup" aria-label={t("When you sign in", "Al entrar")} aria-busy={guardando}>
        {opciones.map((o) => (
          <button key={o.key ?? "menu"} type="button" role="radio" aria-checked={puesta === o.key} disabled={guardando}
            className={"pers-opcion" + (puesta === o.key ? " on" : "")} data-entrada={o.key ?? "menu"} onClick={() => void elige(o.key)}>
            <span aria-hidden>{o.emoji}</span> {lang === "es" ? o.label_es : o.label_en}
          </button>
        ))}
      </div>
      <p className="hint" role="status" style={{ margin: "8px 0 0", minHeight: 18, color: aviso.startsWith("no_") ? "var(--red, #c8102e)" : undefined }}>
        {aviso === "guardado" && t("Saved.", "Guardado.")}
        {aviso === "no_guarda" && t("Could not save. Try again.", "No se pudo guardar. Inténtalo de nuevo.")}
        {aviso === "no_lee" && t("Could not read your choice.", "No se pudo leer tu elección.")}
      </p>
    </div>
  );
}
