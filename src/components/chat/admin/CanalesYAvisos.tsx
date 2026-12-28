"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/lib/confirm";
import { usePrefs } from "@/lib/prefs";
import type { ClaveDeBot } from "@/lib/chat/bot";
import type { CodigoDeError, Persona } from "@/lib/chat/contrato";
import { errorEnPalabras } from "@/lib/chat/entrada";
import { fuenteDelHub, pendiente, type BotDelHub, type CanalDelHub, type EstadoDelHub } from "@/lib/chat/hub";
import { Interruptor } from "./Interruptor";

/**
 * Los canales que lleva el hub y los avisos que publica iFloor (migración 455). Nada se crea ni se enciende solo: el admin ve antes
 * quién entra en cada canal y quién se queda fuera, y lo que acepta es exactamente eso. Sin la 455, no se pinta.
 */
type Dicho = { donde: "canales" | "avisos"; bien: boolean; texto: string };
const AVISOS: readonly ClaveDeBot[] = ["rechazada", "anulada", "no_salio", "manana", "cierre"];

export function CanalesYAvisos({ personas }: { personas: readonly Persona[] }) {
  const { t, lang } = usePrefs();
  const confirma = useConfirm();
  const [hub, setHub] = useState<EstadoDelHub | null>(null);
  const [fallo, setFallo] = useState<unknown>(null);
  const [ocupado, setOcupado] = useState(false);
  const [dicho, setDicho] = useState<Dicho | null>(null);

  const lee = useCallback(() => fuenteDelHub().estado().then((h) => { setHub(h); setFallo(null); }, setFallo), []);
  useEffect(() => { void lee(); }, [lee]);

  if (fallo) return <section className="card"><p className="chat-admin-error" role="alert">{t("The hub channels couldn't be loaded.", "No se pudieron cargar los canales del hub.")} <button type="button" className="btn btn-ghost btn-sm" onClick={() => void lee()}>{t("Try again", "Reintentar")}</button></p></section>;
  if (!hub) return null;

  const nombres = new Map(personas.map((p) => [p.id, p.full_name]));
  const lista = (ids: readonly string[]) => ids.map((id) => nombres.get(id) ?? "?").sort((a, b) => a.localeCompare(b, lang)).join(", ");
  const hace = async (donde: Dicho["donde"], f: () => Promise<void>, bien: string) => {
    setOcupado(true); setDicho(null);
    try { await f(); setDicho({ donde, bien: true, texto: bien }); }
    catch (e) {
      const cambio = donde === "canales" && (e as { codigo?: CodigoDeError }).codigo === "no-valido";
      setDicho({ donde, bien: false, texto: cambio ? t("The list changed while you were looking at it. Nothing was done: check it again.", "La lista cambió mientras la veías. No se hizo nada: revísala otra vez.")
        : (e as { codigo?: CodigoDeError }).codigo === "ya-existe" ? t("There is already a channel with one of those names. Rename it and try again.", "Ya hay un canal con uno de esos nombres. Cámbiale el nombre e inténtalo otra vez.") : errorEnPalabras(e, t) });
    }
    await lee(); setOcupado(false);
  };
  const dice = (donde: Dicho["donde"]) => <span className={"chat-admin-aviso" + (dicho?.bien ? " bien" : " mal")} role="status">{dicho?.donde === donde ? dicho.texto : ""}</span>;

  const p = pendiente(hub), hayCanales = hub.canales.some((c) => c.conversacion_id), nada = !p.crear && !p.entran && !p.salen;
  const cuantos = (n: number) => (n === 1 ? t("1 person", "1 persona") : t(`${n} people`, `${n} personas`));
  const canales = (n: number) => (n === 1 ? t("1 channel", "1 canal") : t(`${n} channels`, `${n} canales`));
  const accion = p.crear ? t(`Create ${canales(p.crear)}`, `Crear ${canales(p.crear)}`) : t("Update people", "Poner la gente al día");
  const aplica = async () => {
    const si = await confirma(
      (p.crear ? t(`Create ${canales(p.crear)} with the people on the list?`, `¿Crear ${canales(p.crear)} con la gente de la lista?`) : t("Update the people in these channels?", "¿Poner al día la gente de estos canales?"))
      + "\n\n" + t(`• Joining: ${p.entran}. Leaving: ${p.salen}.\n• Nobody gets a notification.\n• While the chat isn't on for everyone, only the people on the trial list will see them.`,
        `• Entradas: ${p.entran}. Salidas: ${p.salen}.\n• A nadie le llega un aviso.\n• Mientras el chat no esté encendido para todos, solo los ve quien está en la lista del ensayo.`), { confirmLabel: accion });
    if (si) await hace("canales", () => fuenteDelHub().aplicaCanales(hub.huella), t("Done", "Listo"));
  };
  const alterna = (b: BotDelHub) => hace(b.clave === "gente" ? "canales" : "avisos", () => fuenteDelHub().cambiaBots({ [b.clave]: !b.activo }), t("Saved", "Guardado"));
  const bot = (clave: ClaveDeBot) => hub.bots.find((b) => b.clave === clave)!;
  const encendidos = hub.bots.filter((b) => b.activo && b.clave !== "gente");

  const textos: Record<ClaveDeBot, [string, string]> = {
    rechazada: [t("Delivery refused", "Entrega rechazada"), t("The customer didn't accept it. In avisos-entregas.", "El cliente no la aceptó. En avisos-entregas.")],
    anulada: [t("Order canceled", "Orden anulada"), t("In avisos-entregas.", "En avisos-entregas.")],
    no_salio: [t("Missed its day", "No salió en su día"), t("It was rescheduled on its delivery day or later. Grouped every 15 minutes, in avisos-entregas.", "Se reprogramó el mismo día de la entrega o después. Se juntan cada 15 minutos, en avisos-entregas.")],
    manana: [t("How the store starts", "Cómo empieza la tienda"), t("At 8:00 a.m., only numbers, in each store's channel.", "A las 8:00 a.m., solo números, en el canal de cada tienda.")],
    cierre: [t("How the store closes", "Cómo cierra la tienda"), t("At 6:00 p.m., only numbers, in each store's channel.", "A las 6:00 p.m., solo números, en el canal de cada tienda.")],
    gente: [t("Keep people up to date automatically", "Mantener la gente al día sola"), t("When someone's store changes, they leave one channel and join the other. People added by hand stay.", "Si a alguien le cambian la tienda, sale de un canal y entra al otro. A quien se puso a mano no se le quita.")],
  };
  const cuando = (iso: string) => new Date(iso).toLocaleString(lang === "es" ? "es-MX" : "en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const fila = (b: BotDelHub) => (
    <li key={b.clave}>
      <span className="chat-admin-persona">
        <strong id={"chat-admin-bot-" + b.clave}>{textos[b.clave][0]}</strong>
        <small>{textos[b.clave][1]}</small>
        {b.ultimo_en && <small>{t("Last one:", "El último:")} {cuando(b.ultimo_en)}</small>}
        {b.error && <small className="chat-admin-fallo">{t(`Failed${b.error_en ? " on " + cuando(b.error_en) : ""} (${b.error}). It keeps trying.`, `Falló${b.error_en ? " el " + cuando(b.error_en) : ""} (${b.error}). Lo sigue intentando.`)}</small>}
      </span>
      <Interruptor puesto={b.activo} etiqueta={"chat-admin-bot-" + b.clave} disabled={ocupado || (!hayCanales && !b.activo)} onClick={() => void alterna(b)} />
    </li>
  );
  const canal = (c: CanalDelHub) => (
    <li key={c.clave}>
      <details>
        <summary><strong>{c.nombre}</strong> <small>{!c.conversacion_id ? t(`Not created · ${cuantos(c.entran.length)}`, `Sin crear · ${cuantos(c.entran.length)}`)
          : [cuantos(c.miembros), c.archivado && t("archived", "archivado"), c.entran.length > 0 && t(`${c.entran.length} joining`, `entran ${c.entran.length}`), c.salen.length > 0 && t(`${c.salen.length} leaving`, `salen ${c.salen.length}`)].filter(Boolean).join(" · ")}</small></summary>
        <p>{c.clave === "avisos" ? t("Managers, office and administrators. Only iFloor and administrators publish; anyone in it can reply in the threads.", "Gerentes, oficina y administradores. Solo publican iFloor y los administradores; los demás responden en los hilos.") : c.tiendas.join(", ")}</p>
        {c.entran.length > 0 && <p><b>{t("Joining:", "Entran:")}</b> {lista(c.entran)}</p>}
        {c.salen.length > 0 && <p><b>{t("Leaving:", "Salen:")}</b> {lista(c.salen)}</p>}
      </details>
    </li>
  );

  return (
    <>
      <section className="card" aria-labelledby="chat-admin-canales" data-hub="canales">
        <h3 id="chat-admin-canales">{t("Store channels and avisos-entregas", "Canales por tienda y avisos-entregas")}</h3>
        <p className="chat-admin-nota">{t("Private channels with their people already inside. Open each one to see who it includes before creating it.", "Canales privados con su gente ya adentro. Abre cada uno para ver a quién lleva antes de crearlo.")}</p>
        <ul className="chat-admin-canales">{hub.canales.map(canal)}</ul>
        {hub.sin_tienda.length > 0 && <p className="chat-admin-atencion"><b>{t("Without a store:", "Sin tienda:")}</b> {lista(hub.sin_tienda)}. {t("They stay out of the store channels until you add them by hand.", "Quedan fuera de los canales de tienda hasta que los pongas a mano.")}</p>}
        {hub.remotos.length > 0 && <p className="chat-admin-nota"><b>{t("Remote:", "Remoto:")}</b> {lista(hub.remotos)}. {t("Not in any store channel.", "No van a ningún canal de tienda.")}</p>}
        {hub.tiendas_sin_gente.length > 0 && <p className="chat-admin-nota"><b>{t("Stores without people:", "Tiendas sin gente:")}</b> {hub.tiendas_sin_gente.join(", ")}. {t("They don't get a channel.", "No se les crea canal.")}</p>}
        <div className="chat-admin-pie">
          {nada ? <span className="chat-admin-nota">{t("Everyone is in place.", "Todos están en su sitio.")}</span> : <button type="button" className="btn btn-primary" disabled={ocupado} onClick={() => void aplica()}>{accion}</button>}
          {dice("canales")}
        </div>
        <ul className="chat-admin-personas">{fila(bot("gente"))}</ul>
      </section>

      <section className="card" aria-labelledby="chat-admin-bots" data-hub="avisos">
        <h3 id="chat-admin-bots">{t("Order notices from iFloor", "Avisos de órdenes de iFloor")}</h3>
        <p className="chat-admin-nota">
          {hayCanales ? t("Monday to Saturday, 8 a.m. to 6 p.m. They don't ring. Turning one on doesn't publish anything from before.", "De lunes a sábado, de 8 a.m. a 6 p.m. No suenan. Al encender uno no se publica nada de antes.")
            : t("Create the channels first.", "Primero crea los canales.")}
        </p>
        <ul className="chat-admin-personas">{AVISOS.map((c) => fila(bot(c)))}</ul>
        <div className="chat-admin-pie">
          {encendidos.length > 1 && <button type="button" className="btn btn-ghost" disabled={ocupado} onClick={() => void hace("avisos", () => fuenteDelHub().cambiaBots(Object.fromEntries(encendidos.map((b) => [b.clave, false]))), t("All off", "Todos apagados"))}>{t("Turn all off", "Apagar todos")}</button>}
          {dice("avisos")}
        </div>
      </section>
    </>
  );
}
