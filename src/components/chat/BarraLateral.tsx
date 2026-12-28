"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { RUTA_DE_ADMINISTRADOR, RUTA_DE_AJUSTES, RUTA_DEL_CHAT, urlDeConversacion, type FilaDeResumen } from "@/lib/chat/contrato";
import { hilosConNuevas } from "@/lib/chat/hilos";
import { conAlgoNuevo, cuandoCorto, numeroDe, ordenaBarra, textoDelNumero, tieneNuevo } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { isoInTZ } from "@/lib/utils";
import { MenuDeFila, SenalDeAvisos, alPedirMenu, type Punto } from "./AvisosPorCanal";
import { Icono, Menu, Signo, useCapacidades, useEntorno } from "./Comunes";
import type { Dedo } from "./Mensaje";

/** Un clic normal cambia de conversación aquí; con Ctrl, rueda, etc., el navegador abre la dirección como siempre. */
export const clicNormal = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/** La lista: canales y directos, con lo nuevo en negrita y el número de lo que me toca a mí. */
export function BarraLateral({ abierta, enHilos = false, enNoLeidos = false }: { abierta: string | null; enHilos?: boolean; /** Fase 3: está abierta la vista «No leídos». */ enNoLeidos?: boolean }) {
  const { t } = usePrefs();
  const { chat, soyAdmin, vistaAdmin, telefono, nombreDeFila, abre } = useEntorno();
  const hay = useCapacidades();
  const { filas, resumen } = chat.estado;
  const { sinLeer, canales, directos } = ordenaBarra(filas, { nombre: nombreDeFila, abierta, noLeidosArriba: telefono });
  const [menu, setMenu] = useState<{ c: string; en: Punto } | null>(null);
  const fila = (f: FilaDeResumen) => <Fila key={f.conversacion_id} f={f} abierta={f.conversacion_id === abierta} alMenu={(en) => setMenu({ c: f.conversacion_id, en })} />;

  return (
    <nav className="chat-lado" aria-label={t("Conversations", "Conversaciones")}>
      <div className="chat-lado-cabeza">
        <h2>{t("Conversations", "Conversaciones")}</h2>
        <Menu etiqueta={t("More options", "Más opciones")} icono="puntos">
          {(cierra) => (
            <>
              <button type="button" role="menuitem" disabled={conAlgoNuevo(filas) === 0} onClick={() => { chat.hace.todoLeido(); cierra(); }}>{t("Mark everything as read", "Marcar todo como leído")}</button>
              <button type="button" role="menuitem" onClick={() => { cierra(); abre("avisos"); }}>{t("My notifications", "Mis notificaciones")}</button>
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
      {menu && <MenuDeFila key={menu.c + menu.en.x + "," + menu.en.y} c={menu.c} en={menu.en} onCerrar={() => setMenu(null)} />}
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

function Fila({ f, abierta, alMenu }: { f: FilaDeResumen; abierta: boolean; alMenu: (en: Punto) => void }) {
  const { t, lang } = usePrefs();
  const { nombreDeFila, ve, telefono } = useEntorno();
  const n = numeroDe(f);
  const nuevo = tieneNuevo(f);
  const nombre = nombreDeFila(f);
  const dedo = useRef<Dedo>({ x: 0, y: 0 });
  const opciones = t(`Options for ${nombre}`, `Opciones de ${nombre}`);
  return (
    <li className="chat-fila-caja">
      <a href={urlDeConversacion(f.conversacion_id)} className={"chat-fila" + (nuevo ? " nueva" : "") + (f.silenciado && !nuevo ? " callada" : "")} aria-current={abierta ? "page" : undefined}
        title={nombre} draggable={!telefono} {...alPedirMenu(dedo.current, alMenu)} onClick={(e) => { if (clicNormal(e)) { e.preventDefault(); ve(f.conversacion_id); } }}>
        <Signo de={f} />
        <span className="chat-fila-nombre">{nombre}</span>
        <SenalDeAvisos fila={f} />
        {telefono && f.ultimo_en && <time dateTime={f.ultimo_en}>{cuandoCorto(f.ultimo_en, isoInTZ(new Date()), lang)}</time>}
        {n > 0
          ? <span className="chat-num"><span aria-hidden>{textoDelNumero(n)}</span><span className="chat-oculto">{t(`${n} unread`, `${n} sin leer`)}</span></span>
          : nuevo && <span className="chat-oculto">{t("new messages", "mensajes nuevos")}</span>}
      </a>
      {!telefono && (
        <button type="button" className="chat-icono chat-fila-mas" aria-haspopup="dialog" aria-label={opciones} title={opciones}
          onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); alMenu({ x: r.left, y: r.bottom + 4 }); }}><Icono de="puntos" tam={16} /></button>
      )}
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
