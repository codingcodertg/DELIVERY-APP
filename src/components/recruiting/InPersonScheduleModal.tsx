"use client";

import { useEffect, useState } from "react";
import { entrevistaSinGuardar } from "@/lib/recruiting/borrador-de-entrevista";
import { useData } from "@/lib/recruiting-data-provider";
import { usePrefs } from "@/lib/prefs";
import { LOCATIONS } from "@/lib/recruiting/constants";
import { MODO_DEMO } from "@/lib/recruiting/modo-demo";
import { abrirSmsEnRingCentral, avisoTrasAbrir, navegadorReal } from "@/lib/recruiting/abrir-sms";
import {
  MARCADORES_DE_LA_CITA, type Tienda,
  contactoDeLaCita, contactoDeLaConfirmacion, etapaTrasAgendar, lugaresParaAgendar, plantillaDeAjustes, sedeDeLaUbicacion,
  prepararConfirmacionPresencial, textoConfirmacionPresencial, validarFechaPresencial,
} from "@/lib/recruiting/agendar-presencial";
import { paredDeInstante } from "@/lib/recruiting/hora-de-brownsville";
import { avisoDeChoque, choquesDeHorario } from "@/lib/recruiting/choque-de-horario";
import { terminalKeys } from "@/lib/recruiting/utils";
import { AvisoDeChoque } from "./AvisoDeChoque";

/**
 * «📅 Agendar entrevista presencial» (D-585, D-597). Fecha y hora (futura), lugar (sede o texto) y nota.
 * Mientras se rellena, el texto para el candidato se arma solo —fecha, hora, tienda y su DIRECCIÓN (de Datos → Tiendas,
 * por `/api/recruiting/stores`), o la plantilla de Ajustes si hay una «presencial»— y se puede editar en el mismo diálogo.
 * «Guardar y mandar texto» hace las dos cosas de un golpe: `inperson_date`, la etapa que toque (librería), el contacto
 * «In person / Scheduled», y abre RingCentral con el texto (mismo camino que D-581; contacto SMS marcado). Nada sale
 * hasta que se pulse enviar en RingCentral. «Guardar sin texto» agenda y ya. Permisos: los de la entrevista; ninguno extra.
 */
export function InPersonScheduleModal({ id, close, abrirEntrevista }: { id: string; close: () => void; abrirEntrevista?: (id: string) => void }) {
  const { candidates, stages, templates, updateCandidate, addContact, notify, me } = useData();
  const { t, lang } = usePrefs();
  const c = candidates.find((x) => x.id === id);
  const existing = c?.inperson_date ?? null;
  // En hora de Brownsville (D-632). Antes se cortaba el ISO guardado a 16 caracteres: la hora UTC tal cual, cinco o seis horas corrida.
  const [dt, setDt] = useState(existing ? paredDeInstante(existing) : "");
  const lugares = lugaresParaAgendar(c?.location ?? "");
  const sede = sedeDeLaUbicacion(c?.location);
  const [lugar, setLugar] = useState(sede && lugares.includes(sede) ? sede : lugares[0] ?? "");
  const [otro, setOtro] = useState(false);
  const [lugarLibre, setLugarLibre] = useState("");
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [tiendas, setTiendas] = useState<Tienda[]>([]);
  /** El texto tal como va a salir; `editado` = lo tocó quien manda y ya no se rearma solo. */
  const [texto, setTexto] = useState("");
  const [editado, setEditado] = useState(false);
  const [guardando, setGuardando] = useState(false);
  /** «Ya hay alguien a esa hora»: el texto y el guardado que se paró, para repetirlo con «Sí, agendar». */
  const [aviso, setAviso] = useState<{ texto: string; seguir: () => void } | null>(null);

  useEffect(() => {
    // D-932: en el demo las tiendas son las de la lista fija, sin dirección; no se llama a /api.
    if (MODO_DEMO) { setTiendas(LOCATIONS.filter((l) => l !== "TBD").map((name) => ({ name, address: "" }))); return; }
    let vivo = true;
    fetch("/api/recruiting/stores")
      .then((r) => (r.ok ? r.json() : { stores: [] }))
      .then((j) => { if (vivo && Array.isArray(j?.stores)) setTiendas(j.stores); })
      .catch(() => {});
    return () => { vivo = false; };
  }, []);

  const lugarElegido = (otro ? lugarLibre : lugar).trim();
  const fecha = validarFechaPresencial(dt);
  const recruiter = me?.full_name ?? "";
  const plantilla = plantillaDeAjustes(templates);
  const propuesto = c && fecha.ok ? textoConfirmacionPresencial(c, { iso: fecha.iso, lugar: lugarElegido }, recruiter, lang, tiendas, plantilla) : "";

  useEffect(() => {
    if (!editado) setTexto(propuesto);
  }, [propuesto, editado]);

  if (!c) return null;

  const validar = (): string | null => {
    const v = validarFechaPresencial(dt);
    if (v.ok) return v.iso;
    setError(
      v.motivo === "sin-fecha" ? t("Pick a date and time", "Elige fecha y hora")
      : v.motivo === "en-el-pasado" ? t("The date must be in the future", "La fecha tiene que ser futura")
      : t("Invalid date", "Fecha no válida"),
    );
    return null;
  };

  /** Si otra presencial empieza a menos de 30 min, se para y se pregunta (choque-de-horario.ts). true = se paró. */
  const pararPorChoque = (iso: string, seguir: () => void): boolean => {
    const choques = choquesDeHorario(candidates, { id: c.id, tipo: "presencial", iso }, terminalKeys(stages));
    if (!choques.length) return false;
    setAviso({ texto: avisoDeChoque(choques, "presencial", lang), seguir });
    return true;
  };

  /** false si la base no confirmó la cita: el diálogo se queda abierto con lo escrito. */
  const agendar = async (iso: string): Promise<boolean> => {
    if (!(await updateCandidate(c.id, { inperson_date: iso, status: etapaTrasAgendar(stages, c.status) }))) return false;
    await addContact(c.id, contactoDeLaCita(iso, lugarElegido, nota));
    return true;
  };

  /** Guardar la cita y abrir RingCentral con el texto, de un golpe. */
  const guardarYMandar = async (forzar = false) => {
    const iso = validar();
    if (!iso) return;
    const r = prepararConfirmacionPresencial(c, texto);
    if (!r.ok) {
      setError(r.motivo === "sin-telefono" ? t("No phone number", "Sin número de teléfono") : t("The text is empty", "El texto está vacío"));
      return;
    }
    if (!forzar && pararPorChoque(iso, () => guardarYMandar(true))) return;
    setError(null);
    setGuardando(true);
    // RingCentral se abre EN EL CLIC, antes de esperar a la base (D-599): el enlace rcsms es una app externa y el
    // navegador solo la abre con el gesto del usuario reciente; tras dos escrituras en Supabase el gesto puede haber
    // caducado y no se abre nada, sin error. Mismo orden que D-581 y que el D-585 original.
    // D-604: el texto va en el enlace Y en el portapapeles (el dueño: «se abre ring central pero no aparece nada»).
    const abierto = abrirSmsEnRingCentral(r.enlace, r.texto, navegadorReal());
    try {
      if (!(await agendar(iso))) return;
      await addContact(c.id, contactoDeLaConfirmacion(r.texto));
      notify(`${t("Scheduled ✓", "Agendada ✓")} · ${avisoTrasAbrir(abierto, lang)}`);
      close();
    } finally {
      setGuardando(false);
    }
  };

  const guardarSinTexto = async (forzar = false) => {
    const iso = validar();
    if (!iso) return;
    if (!forzar && pararPorChoque(iso, () => guardarSinTexto(true))) return;
    setError(null);
    setGuardando(true);
    try {
      if (!(await agendar(iso))) return;
      notify(t("In-person interview scheduled ✓", "Entrevista presencial programada ✓"));
      close();
    } finally {
      setGuardando(false);
    }
  };

  const quitar = async () => {
    await updateCandidate(c.id, { inperson_date: null });
    close();
  };

  const sinTelefono = !c.phone?.trim();
  // Una entrevista a medias de este candidato en este navegador: agendar desde aquí no la guarda (16-dic, el dueño perdió así sus notas).
  const entrevistaPendiente = entrevistaSinGuardar(c.id, c.interview?.date);
  const algoEscrito = nota.trim().length > 0 || editado || lugarLibre.trim().length > 0;
  const cerrarConAviso = () => {
    if (algoEscrito && !confirm(t("Close and lose what you typed?", "¿Cerrar y perder lo que escribiste?"))) return;
    close();
  };

  return (
    <div className="overlay" onClick={cerrarConAviso}>
      <div className="modal" onClick={(e) => e.stopPropagation()} data-agendar-presencial>
        <h3>📅 {t("Schedule in-person interview", "Agendar entrevista presencial")} — {c.name}</h3>
        {entrevistaPendiente && (
          <div className="q-block" data-entrevista-sin-guardar style={{ background: "var(--tint-warn)", border: "1px solid var(--tint-warn-line)" }}>
            <div style={{ fontSize: 13 }}>
              <b>📝 {t("This candidate has an interview that is NOT saved", "Este candidato tiene una entrevista SIN GUARDAR")}</b>{" "}
              {t("— its notes are only a draft on this device. Open it and press Save first.", "— sus notas son solo un borrador en este dispositivo. Ábrela y pulsa Guardar primero.")}
            </div>
            {abrirEntrevista && (
              <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} onClick={() => abrirEntrevista(c.id)}>
                🎤 {t("Open the interview", "Abrir la entrevista")}
              </button>
            )}
          </div>
        )}

        <label>{t("Interview date and time", "Fecha y hora de la entrevista")} <span className="hint" style={{ display: "inline", margin: 0 }}>· {t("Brownsville, TX time", "hora de Brownsville, TX")}</span></label>
        <input type="datetime-local" value={dt} onChange={(e) => { setDt(e.target.value); setAviso(null); }} />

        <label style={{ marginTop: 10 }}>{t("Place", "Lugar")}</label>
        <select value={otro ? "__otro__" : lugar} onChange={(e) => { if (e.target.value === "__otro__") setOtro(true); else { setOtro(false); setLugar(e.target.value); } }}>
          {lugares.map((l) => <option key={l} value={l}>{l}</option>)}
          <option value="__otro__">{t("Other…", "Otro…")}</option>
        </select>
        {otro && (
          <input placeholder={t("Address or place", "Dirección o lugar")} value={lugarLibre} onChange={(e) => setLugarLibre(e.target.value)} style={{ marginTop: 6 }} />
        )}

        <label style={{ marginTop: 10 }}>{t("Note (optional)", "Nota (opcional)")}</label>
        <input placeholder={t("e.g. bring ID", "p. ej. traer identificación")} value={nota} onChange={(e) => setNota(e.target.value)} />

        <label style={{ marginTop: 10 }}>
          {t("Text for the candidate (edit it if you like)", "Texto para el candidato (edítalo si quieres)")}
          {editado && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginLeft: 8 }} onClick={() => { setEditado(false); setTexto(propuesto); }}>
              ↺ {t("Rebuild", "Rearmar")}
            </button>
          )}
        </label>
        <textarea
          rows={6}
          value={texto}
          placeholder={fecha.ok ? "" : t("Pick the date and time and the text builds itself", "Pon la fecha y la hora y el texto se arma solo")}
          onChange={(e) => { setEditado(true); setTexto(e.target.value); }}
        />
        <div className="hint">
          {plantilla
            ? t("Using the «in person» template from Settings.", "Usa la plantilla «presencial» de Ajustes.")
            : t("To change the wording for good, add a template named «In person» in Settings → Templates.", "Para cambiar el texto de una vez, agrega en Ajustes → Plantillas una que se llame «Presencial».")}
          {" "}{t("Placeholders:", "Marcadores:")} {"{name} {role} {recruiter} " + MARCADORES_DE_LA_CITA}
        </div>

        {error && <div style={{ color: "var(--red, #c0392b)", fontSize: 12, marginTop: 8 }}>{error}</div>}
        {aviso && (
          <AvisoDeChoque texto={aviso.texto} onCancelar={() => setAviso(null)} onSi={() => { const seguir = aviso.seguir; setAviso(null); seguir(); }} />
        )}

        <div style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}>
          <button className="btn btn-primary" onClick={() => guardarYMandar()} disabled={guardando || sinTelefono || !!aviso}
            title={sinTelefono ? t("No phone number", "Sin número de teléfono") : t("Saves the interview and opens the text in RingCentral", "Guarda la cita y abre el texto en RingCentral")}>
            📱 {t("Save and send text", "Guardar y mandar texto")}
          </button>
          <button className="btn btn-ghost" onClick={() => guardarSinTexto()} disabled={guardando || !!aviso}>{t("Save without text", "Guardar sin texto")}</button>
          {existing && <button className="btn btn-danger" onClick={quitar}>{t("Remove date", "Quitar fecha")}</button>}
          <button className="btn btn-ghost" onClick={close}>{t("Cancel", "Cancelar")}</button>
        </div>
      </div>
    </div>
  );
}
