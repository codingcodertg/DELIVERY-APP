"use client";

import { useEffect, useState } from "react";
import { useData } from "@/lib/recruiting-data-provider";
import { useUI } from "@/components/recruiting/ModalHost";
import { usePrefs } from "@/lib/prefs";
import { CALL_AGAIN_TAG, stageOf } from "@/lib/recruiting/constants";
import { fmtDateTime, rcCall, rcSms } from "@/lib/recruiting/utils";
import {
  contactoDeLaAccion,
  etiquetasTrasLaAccion,
  type AccionDeSeguimiento,
  type ItemDeSeguimiento,
  type MotivoFallido,
} from "@/lib/recruiting/seguimiento-de-llamadas";
import { botSinHoraFija } from "@/lib/recruiting/pendientes-de-contacto";
import { pestanasDeLlamadas, type Contactado } from "@/lib/recruiting/ya-contactados";
import { CLAVE_ORDEN, ORDEN_POR_DEFECTO, leerOrden, ordenar, siguienteOrden, type Orden } from "@/lib/recruiting/orden-de-llamadas";
import { RESULTADO_PUEDO_LLAMAR } from "@/lib/recruiting/texto-puedo-llamar";
import type { Candidate } from "@/lib/recruiting/types";

/** «📞 Llamadas pendientes» (D-629, 2026-10-21): los candidatos que dieron buzón de voz / sin respuesta / volver a
 * llamar, y las llamadas agendadas que aún no tienen desenlace. Se quedan aquí hasta que se pulsa «Ya le llamé»,
 * «Descartar» o se guarda la entrevista. Qué entra y qué saca lo decide `seguimiento-de-llamadas.ts`; esta página solo
 * pinta y escribe el contacto que la librería dice. Mismo armazón que «Hoy» (pastillas + tarjetas + mini-row). */
export default function CallsPage() {
  const { candidates, contacts, stages, ready, addContact, updateCandidate, notify } = useData();
  const ui = useUI();
  const { t, lang } = usePrefs();
  const [ocupado, setOcupado] = useState<string | null>(null);

  // «atrasada» cambia mientras la página sigue abierta
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  // 2026-12-15: dos pestañas. «Pendientes» = sin ningún intento desde que quedaron pendientes / agendados;
  // «Ya contactados» = buzón, sin respuesta, ya le llamé, volver a llamar… Reglas en ya-contactados.ts.
  const { porContactar, agendadas, contactados } = pestanasDeLlamadas(candidates, contacts, stages, now);
  const atrasadas = agendadas.filter((a) => a.atrasada).length;
  const [pestana, setPestana] = useState<"pendientes" | "contactados">("pendientes");
  // Orden (2026-12-15): por fecha de registro (cuando entró) o fecha agendada; cada botón alterna reciente / antiguo.
  // Por defecto registro, más reciente primero. Se recuerda en localStorage.
  const [orden, setOrden] = useState<Orden>(ORDEN_POR_DEFECTO);
  useEffect(() => setOrden(leerOrden(typeof window === "undefined" ? null : window.localStorage.getItem(CLAVE_ORDEN))), []);
  const pulsarOrden = (campo: Orden["campo"]) => {
    const n = siguienteOrden(orden, campo);
    setOrden(n);
    try { window.localStorage.setItem(CLAVE_ORDEN, JSON.stringify(n)); } catch {}
  };
  const porContactarO = ordenar(porContactar, (c) => c, orden);
  const agendadasO = ordenar(agendadas, (a) => a.c, orden);
  const contactadosO = ordenar(contactados, (x) => x.c, orden);
  const textoEnviado = (id: string) => contacts.some((k) => k.candidate_id === id && k.type === "SMS" && k.result === RESULTADO_PUEDO_LLAMAR);
  const resultado = (u: NonNullable<Contactado["ultimo"]>) =>
    u.resultado === "buzon" || u.resultado === "sin-respuesta" || u.resultado === "volver-a-llamar" ? motivo(u.resultado)
      : u.resultado === "ya-llamado" ? "✅ " + t("Called", "Ya le llamé")
        : u.resultado === "texto-seguimiento" ? "💬 " + t("Follow-up text sent", "Texto de seguimiento enviado")
          : u.resultado === "llamado-sin-resultado" ? "📞 " + t("Called, no outcome logged", "Llamado, sin resultado")
            : "📞 " + u.texto;

  const motivo = (m: MotivoFallido) =>
    m === "buzon" ? "📞 " + t("Voicemail", "Buzón de voz")
      : m === "sin-respuesta" ? "📵 " + t("No answer", "Sin respuesta")
        : "🔁 " + t("Call back later", "Volver a llamar");

  const hacer = async (it: ItemDeSeguimiento, accion: AccionDeSeguimiento) => {
    if (ocupado) return;
    setOcupado(it.c.id);
    try {
      if (!(await addContact(it.c.id, contactoDeLaAccion(accion, it, lang)))) return;
      const tags = etiquetasTrasLaAccion(accion, it.c.tags ?? [], CALL_AGAIN_TAG);
      if (tags) await updateCandidate(it.c.id, { tags });
      notify(
        accion === "ya-llamado" ? t("Marked as called ✓ — in “Already contacted”", "Marcado como llamado ✓ — en «Ya contactados»")
          : accion === "buzon" ? t("Voicemail logged — moved to “Already contacted”", "Buzón registrado — pasó a «Ya contactados»")
            : accion === "seguir" ? t("Kept on the list", "Sigue en la lista")
              : t("Removed from pending calls (the candidate is not discarded)", "Quitado de llamadas pendientes (el candidato no se descarta)"),
      );
    } finally {
      setOcupado(null);
    }
  };

  const nameBtn = (it: ItemDeSeguimiento) => (
    <button
      onClick={() => ui.openProfile(it.c.id)}
      title={t("Open profile", "Abrir perfil")}
      style={{ background: "none", border: "none", padding: 0, font: "inherit", fontWeight: 700, color: "inherit", cursor: "pointer", textDecoration: "underline dotted", textUnderlineOffset: 3 }}
    >
      {it.c.name}
    </button>
  );

  const contacto = (it: ItemDeSeguimiento) => (
    <>
      <a className="link-tel" href={rcCall(it.c.phone)} style={{ marginLeft: 10 }} onClick={() => addContact(it.c.id, { type: "Call", result: "", note: "" })}>📞 {it.c.phone}</a>
      <a className="link-tel" href={rcSms(it.c.phone)} style={{ marginLeft: 10 }} onClick={() => addContact(it.c.id, { type: "SMS", result: "sent", note: "" })}>💬 {t("Text", "Texto")}</a>
    </>
  );

  const botones = (it: ItemDeSeguimiento) => {
    const off = ocupado === it.c.id;
    return (
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        <button className="btn btn-primary btn-sm" disabled={off} onClick={() => ui.openInterview(it.c.id)}>🎤 {t("Interview", "Entrevista")}</button>
        <button className="btn btn-ghost btn-sm" disabled={off} onClick={() => hacer(it, "ya-llamado")}>✅ {t("Called", "Ya le llamé")}</button>
        <button className="btn btn-ghost btn-sm" disabled={off} onClick={() => hacer(it, "buzon")}>📞 {t("Voicemail", "Buzón de voz")}</button>
        {it.tipo === "fallida" && (
          <button className="btn btn-ghost btn-sm" disabled={off} onClick={() => hacer(it, "seguir")}>🔁 {t("Keep following up", "Seguir llamando")}</button>
        )}
        {descartar(it.c)}
      </div>
    );
  };

  // Andrés, 2026-12-13: «Descartar» descarta al candidato de verdad: el mismo modal de descarte (motivo + confirmar).
  const etapaPerdida = stages.find((s) => s.type === "lost")?.key ?? "discarded";
  const descartar = (c: Candidate) => (
    <button className="btn btn-ghost btn-sm" disabled={ocupado === c.id} onClick={() => ui.openDiscard(c.id, etapaPerdida)} title={t("Discard the candidate (asks for a reason)", "Descartar al candidato (pide motivo)")}>✖ {t("Discard", "Descartar")}</button>
  );
  const pendientes = agendadas.length + porContactar.length;
  const azul = (
    <span className="tag" style={{ background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 700, marginLeft: 6 }}>📞 {t("Call anytime", "Llamar cuando sea")}</span>
  );
  const comoFallida = (c: Candidate): Extract<ItemDeSeguimiento, { tipo: "fallida" }> =>
    ({ tipo: "fallida", c, motivo: "volver-a-llamar", ultima: c.created_at, intentos: 0, siguiendoDesde: null });

  return (
    <div>
      <div role="tablist" style={{ display: "flex", gap: 6, flexWrap: "nowrap", overflowX: "auto", scrollbarWidth: "none", marginBottom: 12 }}>
        {([
          ["pendientes", "📥 " + t("Pending", "Pendientes"), pendientes, atrasadas ? "var(--red)" : "var(--accent)"],
          ["contactados", "✅ " + t("Already contacted", "Ya contactados"), contactados.length, "var(--amber)"],
        ] as const).map(([k, label, n, color]) => (
          <button
            key={k}
            role="tab"
            aria-selected={pestana === k}
            data-pestana={k}
            className={"btn btn-sm " + (pestana === k ? "btn-primary" : "btn-ghost")}
            style={{ whiteSpace: "nowrap" }}
            onClick={() => setPestana(k)}
          >
            {label} <b style={{ marginLeft: 4, color: pestana === k ? undefined : n ? color : undefined }}>{n}</b>
          </button>
        ))}
        <span style={{ flex: 1 }} />
        {([
          ["registro", t("Registered", "Registro")],
          ["agendada", t("Scheduled", "Agendada")],
        ] as const).map(([campo, label]) => (
          <button
            key={campo}
            data-orden={campo}
            className={"btn btn-sm " + (orden.campo === campo ? "btn-primary" : "btn-ghost")}
            style={{ whiteSpace: "nowrap" }}
            title={t("Click again to flip newest / oldest", "Pulsa otra vez para alternar reciente / antiguo")}
            onClick={() => pulsarOrden(campo)}
          >
            {label} {orden.campo === campo ? (orden.dir === "desc" ? "↓" : "↑") : ""}
          </button>
        ))}
      </div>

      {ready && pestana === "pendientes" && pendientes === 0 && (
        <div className="card"><div className="empty">{t("🎉 Nobody pending to contact.", "🎉 No hay nadie pendiente de contactar.")}</div></div>
      )}
      {ready && pestana === "contactados" && contactados.length === 0 && (
        <div className="card"><div className="empty">{t("No contacted candidates waiting.", "No hay contactados en espera.")}</div></div>
      )}

      {pestana === "pendientes" && porContactar.length > 0 && (
        <div className="card today-sec" data-seccion="por-contactar">
          <h2>📥 {t("Pending to be contacted", "Pendiente de contactar")} <span className="cnt">{porContactar.length}</span></h2>
          <div style={{ fontSize: 12.5, color: "var(--gray)", margin: "-4px 0 8px" }}>
            {t("Came in from Indeed and you haven't called them yet.", "Entraron de Indeed y todavía no les has llamado.")}
          </div>
          {porContactarO.map((c) => {
            const it = comoFallida(c);
            return (
              <div key={c.id} className="mini-row">
                <div>
                  {nameBtn(it)} <span style={{ color: "var(--gray)", fontSize: 12.5 }}>· {c.role} · {stageOf(stages, c.status).label}</span>
                  {!c.phone_date && botSinHoraFija(c, contacts) && azul}
                  <div style={{ fontSize: 12.5, marginTop: 2 }}>
                    <span style={{ color: "var(--gray)" }}>{t("Came in", "Entró")} {fmtDateTime(c.created_at)}</span>
                    {c.phone_date && <span style={{ color: "var(--accent)", fontWeight: 600 }}> · ☎ {t("Call scheduled", "Llamada agendada")} {fmtDateTime(c.phone_date)}</span>}
                    {textoEnviado(c.id) && <span style={{ color: "var(--gray)" }}> · 💬 {t("“can I call?” text sent", "texto «¿te puedo llamar?» enviado")}</span>}
                    {contacto(it)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button className="btn btn-primary btn-sm" disabled={ocupado === c.id} onClick={() => ui.openInterview(c.id)}>🎤 {t("Start interview", "Iniciar entrevista")}</button>
                  {descartar(c)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {pestana === "pendientes" && agendadas.length > 0 && (
        <div className="card today-sec">
          <h2>📅 {t("Scheduled calls", "Llamadas agendadas")} <span className="cnt">{agendadas.length}</span></h2>
          {agendadasO.map((it) => (
            <div key={it.c.id} className={"mini-row" + (it.atrasada ? " warn" : "")}>
              <div>
                {nameBtn(it)} <span style={{ color: "var(--gray)", fontSize: 12.5 }}>· {it.c.role} · {stageOf(stages, it.c.status).label}</span>
                <div style={{ fontSize: 12.5, marginTop: 2 }}>
                  <span style={{ color: it.atrasada ? "var(--red)" : "var(--accent)", fontWeight: 700 }}>
                    {it.atrasada ? "⚠ " + t("Pending since", "Pendiente desde") : "☎ " + t("Scheduled for", "Agendada para")} {fmtDateTime(it.cuando)}
                  </span>
                  {it.intentos > 0 && <span style={{ color: "var(--gray)" }}> · {it.intentos} {t("failed before", "sin conectar antes")}</span>}
                  {contacto(it)}
                </div>
              </div>
              {botones(it)}
            </div>
          ))}
        </div>
      )}

      {pestana === "contactados" && contactados.length > 0 && (
        <div className="card today-sec" data-seccion="contactados">
          <h2>✅ {t("Already contacted", "Ya contactados")} <span className="cnt">{contactados.length}</span></h2>
          <div style={{ fontSize: 12.5, color: "var(--gray)", margin: "-4px 0 8px" }}>
            {t("You already tried them (voicemail, no answer, called, call back…). They stay here until the interview, discard or in-person.", "Ya los intentaste (buzón, sin respuesta, ya le llamé, volver a llamar…). Siguen aquí hasta la entrevista, el descarte o la presencial.")}
          </div>
          {contactadosO.map(({ c, item, ultimo }) => {
            const it = item ?? comoFallida(c);
            return (
              <div key={c.id} className="mini-row" data-contactado={c.id}>
                <div>
                  {nameBtn(it)} <span style={{ color: "var(--gray)", fontSize: 12.5 }}>· {c.role} · {stageOf(stages, c.status).label}</span>
                  <div style={{ fontSize: 12.5, marginTop: 2 }}>
                    <span style={{ color: "var(--amber)", fontWeight: 700 }}>
                      {ultimo ? resultado(ultimo) + " · " + fmtDateTime(ultimo.en) : "📞 " + t("Contacted", "Contactado")}
                    </span>
                    {item && item.intentos > 1 && <span style={{ color: "var(--gray)" }}> · {item.intentos} {t("tries", "intentos")}</span>}
                    {item?.tipo === "fallida" && item.siguiendoDesde && <span style={{ color: "var(--gray)" }}> · 🔁 {t("following up since", "siguiendo desde")} {fmtDateTime(item.siguiendoDesde)}</span>}
                    {contacto(it)}
                  </div>
                </div>
                {botones(it)}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
