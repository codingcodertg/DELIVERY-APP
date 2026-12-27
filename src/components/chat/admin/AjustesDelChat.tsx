"use client";

import "./admin.css";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ConfirmProvider, useConfirm } from "@/lib/confirm";
import { ROLE_ORDER, roleLabel } from "@/lib/constants";
import { usePrefs } from "@/lib/prefs";
import { NOMBRE_DEL_CHAT, RUTA_DEL_CHAT, RUTA_DE_ADMINISTRADOR, type Ajustes, type CambioDeAjustes, type Persona } from "@/lib/chat/contrato";
import { conPersona, diasValidos, errorEnPalabras, mismaLista, paraElEnsayo, puedeCambiarElGeneral, sinPersona } from "@/lib/chat/entrada";
import { fuenteDelChat } from "@/lib/chat/fuente";
import { useAcceso } from "./useAcceso";

type Bloque = "piloto" | "activo" | "vista_admin" | "roles" | "dias";
type Aviso = { bloque: Bloque; bien: boolean; texto: string };

/** Los ajustes del chat, para un admin de verdad. La base lo comprueba en cada lectura y en cada cambio. */
/** Los ajustes de lo que llega en la parte 2 (avisar a todo un canal, días que se guardan los borrados). */
const CON_AJUSTES_DE_LA_PARTE_2: boolean = false;

export function AjustesDelChat() {
  const { t } = usePrefs();
  const acceso = useAcceso();
  if (!acceso) return <div className="chat-admin-pagina"><p className="chat-admin-nota">{t("Loading…", "Cargando…")}</p></div>;
  if (!acceso.soy_admin) {
    return (
      <div className="chat-admin-pagina">
        <div className="card chat-admin-cerrada">
          <h2>{t("Administrators only", "Solo administradores")}</h2>
          <p>{t("These settings can only be opened by an administrator, from their own account.", "Estos ajustes solo los abre un administrador, desde su propia cuenta.")}</p>
          <Link className="btn btn-ghost" href={acceso.puedo ? RUTA_DEL_CHAT : "/home"}>{acceso.puedo ? t("Back to the chat", "Volver al chat") : t("Back to the hub", "Volver al hub")}</Link>
        </div>
      </div>
    );
  }
  return <ConfirmProvider><Formulario /></ConfirmProvider>;
}

function Formulario() {
  const { t, lang } = usePrefs();
  const confirma = useConfirm();
  const [ajustes, setAjustes] = useState<Ajustes | null>(null);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [fallo, setFallo] = useState<string | null>(null);
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const [guardando, setGuardando] = useState<Bloque | null>(null);
  const [cambiado, setCambiado] = useState(false);
  /** ¿Se puede encender para todos? `null`: aún no se sabe, y hasta entonces no. */
  const [listo, setListo] = useState<boolean | null>(null);
  // Lo que se está editando; se iguala a lo guardado cada vez que se lee.
  const [piloto, setPiloto] = useState<string[]>([]);
  const [roles, setRoles] = useState<string[]>([]);
  const [dias, setDias] = useState("");
  const [busqueda, setBusqueda] = useState("");

  const lee = useCallback(async (solo?: Bloque) => {
    const a = await fuenteDelChat().admin.ajustes();
    if (!a) throw new Error("sin ajustes");
    setAjustes(a);
    // Guardar un bloque no borra lo que se tiene a medias en otro.
    if (!solo || solo === "piloto") setPiloto(a.piloto);
    if (!solo || solo === "roles") setRoles(a.mencion_masiva_roles);
    if (!solo || solo === "dias") setDias(String(a.borrados_dias));
  }, []);
  const carga = useCallback(() => {
    setFallo(null);
    fuenteDelChat().admin.listoParaTodos().then(setListo, () => setListo(false));
    // Primero las personas: sin sus nombres, la lista del ensayo no se entiende.
    fuenteDelChat().personas().then(setPersonas).then(() => lee()).catch((e) => setFallo(errorEnPalabras(e, t)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `t` cambia con el idioma; no hay que volver a pedir nada
  }, [lee]);
  useEffect(() => { carga(); }, [carga]);

  const guarda = async (bloque: Bloque, cambios: CambioDeAjustes) => {
    setGuardando(bloque);
    setAviso(null);
    try {
      await fuenteDelChat().admin.cambiarAjustes(cambios);
      setCambiado(true);
      setAviso(await lee(bloque).then(
        () => ({ bloque, bien: true, texto: t("Saved", "Guardado") }),
        () => ({ bloque, bien: false, texto: t("Saved, but the settings couldn't be read again. Reload the page.", "Guardado, pero no se pudieron volver a leer los ajustes. Recarga la página.") }),
      ));
    } catch (e) {
      setAviso({ bloque, bien: false, texto: errorEnPalabras(e, t) });
    } finally {
      setGuardando(null);
    }
  };

  if (!ajustes) {
    return (
      <div className="chat-admin-pagina">
        {fallo
          ? <p className="chat-admin-error" role="alert">{fallo} <button type="button" className="btn btn-ghost btn-sm" onClick={carga}>{t("Try again", "Reintentar")}</button></p>
          : <p className="chat-admin-nota">{t("Loading…", "Cargando…")}</p>}
      </div>
    );
  }

  const porId = new Map(personas.map((p) => [p.id, p]));
  const ocupado = guardando !== null;
  const dice = (b: Bloque) => (
    <span className={"chat-admin-aviso" + (aviso?.bien ? " bien" : " mal")} role="status">{guardando === b ? t("Saving…", "Guardando…") : aviso?.bloque === b ? aviso.texto : ""}</span>
  );
  const detalle = (p: Persona) => [p.title, p.store].filter(Boolean).join(" · ");
  const nDias = diasValidos(dias);

  const alternaActivo = async () => {
    if (!puedeCambiarElGeneral(ajustes.activo, listo)) return;
    const enciende = !ajustes.activo;
    const si = await confirma(enciende
      ? t(`Turn ${NOMBRE_DEL_CHAT} on for everyone?\n\n• Everyone in the company will see the new chat.\n• The chat bubble will show the new chat instead of the current one.\n• The existing direct messages are checked again and anything missing is copied.`,
          `¿Encender ${NOMBRE_DEL_CHAT} para todos?\n\n• Toda la empresa verá el chat nuevo.\n• La burbuja del chat enseñará el nuevo en vez del de ahora.\n• Se repasan los directos de siempre y se copia lo que falte.`)
      : t(`Turn ${NOMBRE_DEL_CHAT} off for everyone?\n\nOnly the people on the trial list will keep it. Everyone else goes back to the previous chat, which doesn't have the messages written in the new one. Nothing is deleted.`,
          `¿Apagar ${NOMBRE_DEL_CHAT} para todos?\n\nSolo lo conservará quien esté en la lista del ensayo. Los demás vuelven al chat anterior, que no tiene los mensajes escritos en el nuevo. No se borra nada.`),
      { confirmLabel: enciende ? t("Turn on for everyone", "Encender para todos") : t("Turn off", "Apagar"), danger: !enciende });
    if (si) await guarda("activo", { activo: enciende });
  };
  const alternaVista = async () => {
    const enciende = !ajustes.vista_admin;
    if (enciende && !(await confirma(
      t("Turn the administrator view on?\n\nAdministrators will be able to read any conversation, including old direct messages.", "¿Encender la vista de administrador?\n\nLos administradores podrán leer cualquier conversación, también los directos antiguos."),
      { confirmLabel: t("Turn on", "Encender") }))) return;
    await guarda("vista_admin", { vista_admin: enciende });
  };

  return (
    <div className="chat-admin-pagina">
      <div className="chat-admin-titulo">
        <h2>{t("Chat settings", "Ajustes del chat")}</h2>
        {/* Navegación completa a propósito: quién puede entrar se pregunta una vez por carga. */}
        <a className="btn btn-ghost btn-sm" href={RUTA_DEL_CHAT}>{t("Open the chat", "Abrir el chat")}</a>
      </div>
      {cambiado && <p className="chat-admin-nota">{t("Changes apply to each person the next time they load the hub.", "Los cambios le llegan a cada persona la próxima vez que cargue el hub.")}</p>}

      <section className="card" aria-labelledby="chat-admin-ensayo">
        <h3 id="chat-admin-ensayo">{t("Trial list", "Lista del ensayo")}</h3>
        <p className="chat-admin-nota">
          {t("While the chat isn't on for everyone, only the people on this list can use it. That includes administrators: if you aren't here, you can't use it either.",
            "Mientras el chat no esté encendido para todos, solo lo usa quien está en esta lista. También los administradores: si no estás aquí, tú tampoco entras.")}
        </p>
        {piloto.length === 0
          ? <p className="chat-admin-vacio">{t("Nobody is on the list.", "No hay nadie en la lista.")}</p>
          : (
            <ul className="chat-admin-personas">
              {piloto.map((id) => {
                const p = porId.get(id);
                const nombre = p?.full_name ?? t("Someone who left", "Alguien que ya no está");
                return (
                  <li key={id}>
                    <span className="chat-admin-persona"><strong>{nombre}</strong>{p && <small>{detalle(p)}</small>}</span>
                    <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} aria-label={t(`Remove ${nombre}`, `Quitar a ${nombre}`)} onClick={() => setPiloto((l) => sinPersona(l, id))}>{t("Remove", "Quitar")}</button>
                  </li>
                );
              })}
            </ul>
          )}
        <label htmlFor="chat-admin-buscar">{t("Add someone", "Añadir a alguien")}</label>
        <input id="chat-admin-buscar" type="search" autoComplete="off" value={busqueda} placeholder={t("Search by name", "Buscar por nombre")} onChange={(e) => setBusqueda(e.target.value)}
          // Enter añade a la primera persona que coincide: nombre, Enter, nombre, Enter, Guardar.
          onKeyDown={(e) => {
            if (e.key !== "Enter" || ocupado || !busqueda.trim()) return;
            const primera = paraElEnsayo(personas, piloto, busqueda)[0];
            if (!primera) return;
            e.preventDefault(); setPiloto((l) => conPersona(l, primera.id)); setBusqueda("");
          }} />
        {busqueda.trim() !== "" && (
          <ul className="chat-admin-personas">
            {paraElEnsayo(personas, piloto, busqueda).map((p) => (
              <li key={p.id}>
                <span className="chat-admin-persona"><strong>{p.full_name}</strong><small>{detalle(p)}</small></span>
                <button type="button" className="btn btn-ghost btn-sm" disabled={ocupado} aria-label={t(`Add ${p.full_name}`, `Añadir a ${p.full_name}`)} onClick={() => { setPiloto((l) => conPersona(l, p.id)); setBusqueda(""); }}>{t("Add", "Añadir")}</button>
              </li>
            ))}
            {paraElEnsayo(personas, piloto, busqueda).length === 0 && <li className="chat-admin-vacio">{t("Nobody else matches.", "Nadie más coincide.")}</li>}
          </ul>
        )}
        <div className="chat-admin-pie">
          <button type="button" className="btn btn-primary" disabled={ocupado || mismaLista(piloto, ajustes.piloto)} onClick={() => void guarda("piloto", { piloto })}>{t("Save list", "Guardar lista")}</button>
          {!mismaLista(piloto, ajustes.piloto) && guardando !== "piloto" && <span className="chat-admin-nota">{t("Unsaved changes", "Cambios sin guardar")}</span>}
          {dice("piloto")}
        </div>
      </section>

      <section className="card" aria-labelledby="chat-admin-activo">
        <div className="chat-admin-interruptor">
          <h3 id="chat-admin-activo">{t("On for everyone", "Encendido para todos")}</h3>
          <Interruptor puesto={ajustes.activo} etiqueta="chat-admin-activo" disabled={ocupado || !puedeCambiarElGeneral(ajustes.activo, listo)} onClick={() => void alternaActivo()} />
        </div>
        <p className="chat-admin-nota">
          {t("Everyone sees the new chat, the bubble changes to it, and the existing direct messages are checked and copied.",
            "Todos ven el chat nuevo, la burbuja cambia a él, y se repasa la copia de los directos de siempre.")}
        </p>
        {listo === false && !ajustes.activo && (
          <p className="chat-admin-atencion">
            {t(`Before turning ${NOMBRE_DEL_CHAT} on for everyone, the update that closes the old chat inside “Switch user” has to be applied. Ask whoever maintains the hub.`,
              `Antes de encender ${NOMBRE_DEL_CHAT} para todos hay que aplicar la actualización que cierra el chat de siempre dentro de “Cambiar usuario”. Pídesela a quien mantiene el hub.`)}
          </p>
        )}
        {dice("activo")}
      </section>

      <section className="card" aria-labelledby="chat-admin-vista">
        <div className="chat-admin-interruptor">
          <h3 id="chat-admin-vista">{t("Administrator view", "Vista de administrador")}</h3>
          <Interruptor puesto={ajustes.vista_admin} etiqueta="chat-admin-vista" disabled={ocupado} onClick={() => void alternaVista()} />
        </div>
        <p className="chat-admin-atencion">
          {t("When it's on, administrators can read any conversation, including old direct messages.",
            "Al encenderla, los administradores pueden leer cualquier conversación, también los directos antiguos.")}
        </p>
        <p className="chat-admin-nota">
          {t("To use it, the administrator must also have the chat: on the trial list, or on for everyone.", "Para usarla, el administrador también tiene que tener el chat: en la lista del ensayo, o encendido para todos.")}
        </p>
        {ajustes.vista_admin && <a className="btn btn-ghost btn-sm" href={RUTA_DE_ADMINISTRADOR}>{t("Open the administrator view", "Abrir la vista de administrador")}</a>}
        {dice("vista_admin")}
      </section>

      <ProbarAviso />

      {/* Parte 2: avisar a todo un canal (@canal) y la limpieza de borrados todavía no existen. Sus ajustes se guardan en
          la base desde ya, pero no se enseñan hasta que hagan algo. */}
      {CON_AJUSTES_DE_LA_PARTE_2 && (<>
      <section className="card">
        <fieldset className="chat-admin-roles">
          <legend>{t("Who can notify a whole channel", "Quién puede avisar a todo un canal")}</legend>
          {ROLE_ORDER.map((r) => (
            <label key={r}>
              <input type="checkbox" disabled={ocupado} checked={roles.includes(r)} onChange={() => setRoles((l) => (l.includes(r) ? sinPersona(l, r) : conPersona(l, r)))} />
              {roleLabel(r, lang)}
            </label>
          ))}
        </fieldset>
        <div className="chat-admin-pie">
          <button type="button" className="btn btn-primary" disabled={ocupado || mismaLista(roles, ajustes.mencion_masiva_roles)} onClick={() => void guarda("roles", { mencion_masiva_roles: roles })}>{t("Save", "Guardar")}</button>
          {dice("roles")}
        </div>
      </section>

      <section className="card">
        <label htmlFor="chat-admin-dias">{t("Days deleted messages are kept", "Días que se guardan los mensajes borrados")}</label>
        <input id="chat-admin-dias" className="chat-admin-dias" inputMode="numeric" value={dias} aria-invalid={nDias === null} onChange={(e) => setDias(e.target.value)} />
        <p className="chat-admin-nota">{nDias === null ? t("Enter a whole number from 0 to 3650.", "Escribe un número entero de 0 a 3650.") : t("During that time only the administrator view can show them.", "En ese tiempo solo se ven en la vista de administrador.")}</p>
        <div className="chat-admin-pie">
          <button type="button" className="btn btn-primary" disabled={ocupado || nDias === null || nDias === ajustes.borrados_dias} onClick={() => { if (nDias !== null) void guarda("dias", { borrados_dias: nDias }); }}>{t("Save", "Guardar")}</button>
          {dice("dias")}
        </div>
      </section>
      </>)}
    </div>
  );
}

/** Para comprobar los avisos sin pedirle a nadie que escriba: solo suena para quien toca el botón. */
function ProbarAviso() {
  const { t } = usePrefs();
  const [estado, setEstado] = useState<"quieto" | "va" | "fallo" | number>("quieto");
  const prueba = async () => {
    setEstado("va");
    try {
      const r = await fetch("/api/chat/probar-aviso", { method: "POST" });
      setEstado(r.ok ? Number(((await r.json()) as { enviados: number }).enviados) : "fallo");
    } catch { setEstado("fallo"); }
  };
  return (
    <section className="card" aria-labelledby="chat-admin-probar">
      <h3 id="chat-admin-probar">{t("Test the chat notification", "Probar el aviso del chat")}</h3>
      <p className="chat-admin-nota">
        {t("Sends you the same notification as a mention, on all your devices. Tapping it opens your most recent conversation. Nobody else gets it and nothing is written in the chat.",
          "Te manda el mismo aviso que una mención, a todos tus aparatos. Al tocarlo se abre tu conversación más reciente. No le llega a nadie más y no se escribe nada en el chat.")}
      </p>
      <div className="chat-admin-pie">
        <button type="button" className="btn btn-primary" disabled={estado === "va"} onClick={() => void prueba()}>{t("Send it to me", "Mándamelo")}</button>
        <span className={"chat-admin-aviso" + (estado === "fallo" || estado === 0 ? " mal" : " bien")} role="status">
          {estado === "va" ? t("It rings in about 8 seconds. You can leave the app now.", "Suena en unos 8 segundos. Ya puedes salir de la app.")
            : estado === "fallo" ? t("It couldn't be sent. Try again.", "No se pudo mandar. Inténtalo otra vez.")
            : estado === 0 ? t("None of your phones or browsers accepted it. Turn notifications on in Customize.", "Ningún teléfono ni navegador tuyo lo aceptó. Enciende las notificaciones en Personalizar.")
            : typeof estado === "number" ? t(`Sent. Phones and browsers: ${estado}.`, `Enviado. Teléfonos y navegadores: ${estado}.`)
            : ""}
        </span>
      </div>
    </section>
  );
}

function Interruptor({ puesto, etiqueta, disabled, onClick }: { puesto: boolean; etiqueta: string; disabled: boolean; onClick: () => void }) {
  const { t } = usePrefs();
  return (
    <button type="button" role="switch" aria-checked={puesto} aria-labelledby={etiqueta} className="chat-admin-switch" disabled={disabled} onClick={onClick}>
      <span aria-hidden className="chat-admin-switch-riel" />
      <span aria-hidden>{puesto ? t("On", "Encendido") : t("Off", "Apagado")}</span>
    </button>
  );
}
