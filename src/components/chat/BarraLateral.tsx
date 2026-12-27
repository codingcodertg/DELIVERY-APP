"use client";

import Link from "next/link";
import { RUTA_DE_ADMINISTRADOR, RUTA_DE_AJUSTES, RUTA_DEL_CHAT, urlDeConversacion, type FilaDeResumen } from "@/lib/chat/contrato";
import { hilosConNuevas } from "@/lib/chat/hilos";
import { conAlgoNuevo, cuandoCorto, numeroDe, ordenaBarra, textoDelNumero, tieneNuevo } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { AvisoDeLaEmpresa } from "./Aviso";
import { Icono, Menu, Signo, useCapacidades, useEntorno } from "./Comunes";

/** Un clic normal cambia de conversación aquí; con Ctrl, rueda, etc., el navegador abre la dirección como siempre. */
export const clicNormal = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** La lista: canales y directos, con lo nuevo en negrita y el número de lo que me toca a mí. */
export function BarraLateral({ abierta, enHilos = false }: { abierta: string | null; enHilos?: boolean }) {
  const { t } = usePrefs();
  const { chat, soyAdmin, vistaAdmin, telefono, nombreDeFila, abre } = useEntorno();
  const hay = useCapacidades();
  const { filas, resumen } = chat.estado;
  const { sinLeer, canales, directos } = ordenaBarra(filas, { nombre: nombreDeFila, abierta, noLeidosArriba: telefono });
  const fila = (f: FilaDeResumen) => <Fila key={f.conversacion_id} f={f} abierta={f.conversacion_id === abierta} />;

  return (
    <nav className="chat-lado" aria-label={t("Conversations", "Conversaciones")}>
      <div className="chat-lado-cabeza">
        <h2>{t("Conversations", "Conversaciones")}</h2>
        <Menu etiqueta={t("More options", "Más opciones")} icono="puntos">
          {(cierra) => (
            <>
              <button type="button" role="menuitem" disabled={conAlgoNuevo(filas) === 0} onClick={() => { chat.hace.todoLeido(); cierra(); }}>{t("Mark everything as read", "Marcar todo como leído")}</button>
              {soyAdmin && <Link role="menuitem" href={RUTA_DE_AJUSTES}>{t("Chat settings", "Ajustes del chat")}</Link>}
              {vistaAdmin && <Link role="menuitem" href={RUTA_DE_ADMINISTRADOR}>{t("Administrator view", "Vista de administrador")}</Link>}
            </>
          )}
        </Menu>
      </div>

      <div className="chat-lado-rollo">
        {resumen === "cargando" && filas.length === 0 && <Esqueleto renglones={8} />}
        {resumen === "error" && (
          <p className="chat-nota" role="alert">
            {t("Your conversations couldn't be loaded.", "No se pudieron cargar tus conversaciones.")}{" "}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void chat.hace.resumen()}>{t("Try again", "Reintentar")}</button>
          </p>
        )}
        {resumen === "listo" && (
          <>
            {hay.hilos && <FilaDeHilos aqui={enHilos} />}
            {sinLeer.length > 0 && <Seccion titulo={t("Unread", "Sin leer")}><ul>{sinLeer.map(fila)}</ul></Seccion>}
            <Seccion titulo={t("Channels", "Canales")} mas={soyAdmin ? { etiqueta: t("Create a channel", "Crear un canal"), hace: () => abre("crear") } : undefined}>
              <ul>{canales.map(fila)}</ul>
              <button type="button" className="chat-lado-explorar" onClick={() => abre("explorar")}><span className="chat-signo"><Icono de="buscar" tam={16} /></span>{t("Browse channels", "Explorar canales")}</button>
            </Seccion>
            <Seccion titulo={t("Direct messages", "Mensajes directos")} mas={{ etiqueta: t("New message", "Mensaje nuevo"), hace: () => abre("mensaje") }}>
              {directos.length > 0 ? <ul>{directos.map(fila)}</ul>
                : sinLeer.every((f) => f.tipo === "canal") && <p className="chat-nota">{t("Write to someone with the + button.", "Escríbele a alguien con el botón +.")}</p>}
            </Seccion>
          </>
        )}
      </div>
      <p className="chat-lado-pie"><AvisoDeLaEmpresa /></p>
    </nav>
  );
}

function Seccion({ titulo, mas, children }: { titulo: string; mas?: { etiqueta: string; hace: () => void }; children: React.ReactNode }) {
  return (
    <section className="chat-seccion">
      <div className="chat-seccion-cabeza">
        <h3>{titulo}</h3>
        {mas && <button type="button" className="chat-icono" aria-label={mas.etiqueta} title={mas.etiqueta} onClick={mas.hace}><Icono de="mas" /></button>}
      </div>
      {children}
    </section>
  );
}

/** La vista «Hilos», con cuántos de los que sigo tienen respuestas nuevas. */
function FilaDeHilos({ aqui }: { aqui: boolean }) {
  const { t } = usePrefs();
  const { chat, veHilos } = useEntorno();
  const n = hilosConNuevas(chat.estado.misHilos ?? []);
  return (
    <a href={RUTA_DEL_CHAT + "?v=hilos"} className={"chat-fila chat-fila-hilos" + (n > 0 ? " nueva" : "")} aria-current={aqui ? "page" : undefined}
      onClick={(e) => { if (clicNormal(e)) { e.preventDefault(); veHilos(true); } }}>
      <span className="chat-signo"><Icono de="hilo" tam={16} /></span>
      <span className="chat-fila-nombre">{t("Threads", "Hilos")}</span>
      {n > 0 && <span className="chat-num"><span aria-hidden>{textoDelNumero(n)}</span><span className="chat-oculto">{t(`${n} with new replies`, `${n} con respuestas nuevas`)}</span></span>}
    </a>
  );
}

function Fila({ f, abierta }: { f: FilaDeResumen; abierta: boolean }) {
  const { t, lang } = usePrefs();
  const { nombreDeFila, ve, telefono } = useEntorno();
  const n = numeroDe(f);
  const nuevo = tieneNuevo(f);
  const nombre = nombreDeFila(f);
  return (
    <li>
      <a href={urlDeConversacion(f.conversacion_id)} className={"chat-fila" + (nuevo ? " nueva" : "") + (f.silenciado && !nuevo ? " callada" : "")} aria-current={abierta ? "page" : undefined}
        title={nombre} onClick={(e) => { if (clicNormal(e)) { e.preventDefault(); ve(f.conversacion_id); } }}>
        <Signo de={f} />
        <span className="chat-fila-nombre">{nombre}</span>
        {f.silenciado && <span className="chat-fila-callada" title={t("Muted", "Silenciada")}><Icono de="callada" tam={14} /><span className="chat-oculto">{t("muted", "silenciada")}</span></span>}
        {telefono && f.ultimo_en && <time dateTime={f.ultimo_en}>{cuandoCorto(f.ultimo_en, isoInTZ(new Date()), lang)}</time>}
        {n > 0
          ? <span className="chat-num"><span aria-hidden>{textoDelNumero(n)}</span><span className="chat-oculto">{t(`${n} unread`, `${n} sin leer`)}</span></span>
          : nuevo && <span className="chat-oculto">{t("new messages", "mensajes nuevos")}</span>}
      </a>
    </li>
  );
}

/** Mientras llega la primera respuesta: la forma de lo que viene, sin texto. */
export function Esqueleto({ renglones, alto = false }: { renglones: number; alto?: boolean }) {
  const { t } = usePrefs();
  return (
    <div className={"chat-esqueleto" + (alto ? " alto" : "")} role="status">
      <span className="chat-oculto">{t("Loading…", "Cargando…")}</span>
      {Array.from({ length: renglones }, (_, i) => <span key={i} aria-hidden className={"chat-esqueleto-renglon ancho-" + (i % 3)} />)}
    </div>
  );
}
