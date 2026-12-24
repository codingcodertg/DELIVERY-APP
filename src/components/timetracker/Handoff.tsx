"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useData } from "@/lib/timetracker-data-provider";
import { useT } from "@/lib/timetracker/i18n";
import { fmtDT, fmtDayLong } from "@/lib/timetracker/helpers";
import { conTope } from "@/lib/timetracker/recuperacion";
import {
  ACEPTA_DE_HANDOFF, estadoDelDia, falloAlGuardar, guardaBorrador, leeBorrador, MAX_BYTES_DE_HANDOFF, MAX_MB_DE_HANDOFF,
  MAX_TEXTO_DE_HANDOFF, rutaDelArchivo, seVeEnLaTarjeta, tipoDelArchivo, type EstadoDeHandoff, type LecturaEnPantalla,
} from "@/lib/timetracker/handoff";
import type { Handoff, Session } from "@/lib/timetracker/types";
import { tamanoLegible } from "@/lib/customers/archivos";
import { Modal } from "./Modal";

/** Lo lanza la tarjeta al guardar: el reloj, «Mi semana» y Nómina vuelven a leer. */
const GUARDADO = "tt-handoff-guardado";
export const almacen = () => { try { return window.localStorage; } catch { return null; } };

/** Los handoffs de un rango. Un fallo conserva lo último que se leyó y se reintenta solo; sin la tabla, «sin-tabla». */
export function useHandoffs(desde: string, hasta: string, uid: string | undefined, activo = true): LecturaEnPantalla {
  const { handoffs } = useData();
  const clave = `${desde}|${hasta}|${uid ?? ""}`;
  const [leido, setLeido] = useState<{ clave: string; lectura: LecturaEnPantalla } | null>(null);
  useEffect(() => {
    if (!activo || !desde) return;
    let vivo = true;
    let reintento: ReturnType<typeof setTimeout> | null = null;
    const lee = async () => {
      if (reintento) { clearTimeout(reintento); reintento = null; }
      try {
        const lectura = await conTope(handoffs(desde, hasta, uid), 20_000);
        if (vivo) setLeido({ clave, lectura });
      } catch {
        if (!vivo) return;
        setLeido((p) => (p?.clave === clave && p.lectura.estado === "ok" ? p : { clave, lectura: { estado: "error" } }));
        reintento = setTimeout(() => void lee(), 60_000);
      }
    };
    const otraVez = () => void lee();
    void lee();
    window.addEventListener(GUARDADO, otraVez);
    return () => { vivo = false; if (reintento) clearTimeout(reintento); window.removeEventListener(GUARDADO, otraVez); };
  }, [activo, clave, desde, hasta, uid, handoffs]);
  return activo && leido?.clave === clave ? leido.lectura : { estado: "cargando" };
}

/** El botón de un día con su marca: hecho, falta, o nada si no hacía falta. */
export function BotonDeHandoff({ estado, dia, onAbrir }: { estado: EstadoDeHandoff; dia: string; onAbrir: () => void }) {
  const t = useT();
  if (estado === "oculto") return null;
  return (
    <span className="nowrap" data-handoff={estado}>
      {/* El día y la fila que lo contienen también se abren con el clic: este se queda aquí. */}
      <button type="button" className="btn-ghost btn-sm" data-handoff-del-dia={dia} onClick={(e) => { e.stopPropagation(); onAbrir(); }}>{t("handoff.btn")}</button>
      {estado === "hecho" && <span className="pill on" style={{ marginLeft: 6 }}>{t("handoff.done")}</span>}
      {estado === "falta" && <span className="pill off" style={{ marginLeft: 6 }}>{t("handoff.missing")}</span>}
      {estado === "desconocido" && <span className="pill neutral" style={{ marginLeft: 6 }} title={t("handoff.unknownTip")}>?</span>}
    </span>
  );
}

function ArchivoDelHandoff({ h }: { h: Handoff }) {
  const { handoffFileUrl } = useData();
  const t = useT();
  const [url, setUrl] = useState<string | null>(null);
  const [fallo, setFallo] = useState(false);
  const { filePath, fileName, fileType, fileSize } = h;
  useEffect(() => {
    let vivo = true;
    // El enlace dura 5 minutos: se renueva mientras la tarjeta siga abierta.
    const pide = () => handoffFileUrl({ filePath, fileName, fileType })
      .then((u) => { if (vivo) { setUrl(u); setFallo(false); } }, () => { if (vivo) setFallo(true); });
    void pide();
    const id = setInterval(() => void pide(), 4 * 60_000);
    return () => { vivo = false; clearInterval(id); };
  }, [handoffFileUrl, filePath, fileName, fileType]);
  return (
    <div className="box" style={{ marginTop: 12 }} data-handoff-archivo>
      <div className="between">
        <span className="small" style={{ overflowWrap: "anywhere" }}>📎 {fileName} <span className="muted">{tamanoLegible(fileSize)}</span></span>
        {url && !fallo && <a className="btn btn-ghost btn-sm" href={url} target="_blank" rel="noopener noreferrer">{t("handoff.openFile")}</a>}
      </div>
      {fallo && <div className="small muted">{t("handoff.fileUnavailable")}</div>}
      {url && !fallo && seVeEnLaTarjeta(fileType) && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt={fileName ?? ""} style={{ display: "block", maxWidth: "100%", maxHeight: 360, marginTop: 10, borderRadius: 8 }} />
      )}
    </div>
  );
}

const cuando = (iso: string) => fmtDT(new Date(iso).getTime(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * El handoff de un día, en una ventana sobre la pantalla. El propio se escribe y se corrige; el de otra persona solo se lee.
 * El texto se guarda ANTES que el archivo, y lo escrito queda en este navegador hasta que la base lo confirma.
 */
export function TarjetaDeHandoff({ uid, nombre, dia, inicial = null, intro, onCerrar }: {
  uid: string; nombre?: string; dia: string; inicial?: Handoff | null; intro?: string; onCerrar: () => void;
}) {
  const { me, handoffs, saveHandoff, uploadHandoffFile } = useData();
  const t = useT();
  const mio = uid === me.id;
  const [borrador] = useState(() => (mio ? leeBorrador(almacen(), uid, dia) : null));
  const [fila, setFila] = useState<Handoff | null>(inicial);
  const [cargando, setCargando] = useState(true);
  const [sinLeer, setSinLeer] = useState(false);
  const [editando, setEditando] = useState(mio && (!inicial || borrador !== null));
  const [texto, setTexto] = useState(borrador ?? inicial?.body ?? "");
  const tocado = useRef(borrador !== null);
  // Lo guardado no es lo que esta ventana conocía: se enseña al lado de lo escrito antes de dejar guardar encima.
  const [choque, setChoque] = useState(false);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [quitar, setQuitar] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const lee = useCallback(async (): Promise<Handoff | null> => {
    const r = await conTope(handoffs(dia, dia, uid), 15_000);
    return r.estado === "ok" ? r.filas.find((h) => h.day === dia && h.employeeUid === uid) ?? null : null;
  }, [handoffs, dia, uid]);

  const versionInicial = inicial?.version ?? null;
  useEffect(() => {
    let vivo = true;
    lee().then((h) => {
      if (!vivo) return;
      setFila(h); setCargando(false);
      if (!h) return;
      if (!tocado.current) { setTexto(h.body); if (versionInicial === null) setEditando(false); }
      else if (h.version !== versionInicial) setChoque(true);
    }, () => { if (vivo) { setCargando(false); setSinLeer(true); } });
    return () => { vivo = false; };
  }, [lee, versionInicial]);

  function escribe(v: string) {
    tocado.current = true;
    setTexto(v);
    guardaBorrador(almacen(), uid, dia, v, fila?.body);
  }

  async function elige(f: File | undefined) {
    setError(null);
    if (!f) return;
    if (f.size > MAX_BYTES_DE_HANDOFF) { setError(t("handoff.fileTooBig", { mb: MAX_MB_DE_HANDOFF })); return; }
    try {
      const bytes = await f.arrayBuffer();
      const tipo = tipoDelArchivo(f.name, new Uint8Array(bytes.slice(0, 64)));
      if (!tipo) { setError(t("handoff.fileType")); return; }
      // Con el tipo de verdad, no el que diga el navegador: es el que se guarda y con el que se sirve.
      setArchivo(new File([bytes], f.name, { type: tipo.mime }));
      setQuitar(false);
    } catch { setError(t("handoff.fileUnreadable")); }
  }

  async function guarda() {
    const body = texto.trim();
    if (!body || guardando) return;
    setGuardando(true); setError(null);
    let f = fila;
    const manda = (a: null | "quitar" | { path: string; name: string }) =>
      conTope(saveHandoff({ day: dia, body, version: f?.version ?? null, archivo: a, anterior: f?.filePath }), 20_000);
    try {
      if (!f || f.body !== body || (quitar && !archivo)) {
        const borra = quitar && !archivo;
        try { f = await manda(borra ? "quitar" : null); }
        catch (e) {
          // Pudo entrar y perderse la respuesta: se mira antes de decir que no.
          const motivo = falloAlGuardar(e);
          const ahora = motivo === "version" || motivo === "red" ? await lee().catch(() => null) : null;
          if (ahora && ahora.body === body && (!borra || !ahora.filePath)) f = ahora;
          else {
            if (motivo === "version") { setFila(ahora); setChoque(!!ahora); }
            setError(t(motivo === "version" ? "handoff.errVersion" : motivo === "sesion" ? "handoff.errSession" : motivo === "texto" ? "handoff.errText" : "handoff.errNet"));
            return;
          }
        }
        setFila(f); setChoque(false); setQuitar(false);
        window.dispatchEvent(new Event(GUARDADO));
      }
      guardaBorrador(almacen(), uid, dia, "");
      tocado.current = false;
      if (archivo) {
        let path = "";
        try {
          const ext = tipoDelArchivo(archivo.name, new Uint8Array(await archivo.slice(0, 64).arrayBuffer()))?.ext ?? "bin";
          path = await conTope(uploadHandoffFile(rutaDelArchivo(uid, dia, crypto.randomUUID(), ext), archivo), 90_000);
          f = await manda({ path, name: archivo.name.slice(-200) });
        } catch {
          const ahora = path ? await lee().catch(() => null) : null;
          if (!ahora || ahora.filePath !== path) {
            // La versión de ahora, para que el siguiente intento no choque con la propia.
            if (ahora && ahora.body === body) setFila(ahora);
            setError(t("handoff.errFile"));
            return;
          }
          f = ahora;
        }
        setFila(f); setArchivo(null);
        window.dispatchEvent(new Event(GUARDADO));
      }
      setTexto(body); setSinLeer(false); setEditando(false);
    } finally { setGuardando(false); }
  }

  // Un título corto cabe junto a la ✕ en el teléfono: con nombre, el día va debajo.
  const titulo = `${t("handoff.btn")} · ${nombre ?? fmtDayLong(dia)}`;
  return (
    <Modal title={titulo} onClose={onCerrar} maxWidth={600}>
      <div data-tarjeta-de-handoff={dia}>
        {nombre && <div style={{ fontWeight: 700, marginBottom: 4 }}>{fmtDayLong(dia)}</div>}
        {!editando ? (
          <>
            {cargando && !fila && <p className="muted small">{t("handoff.loading")}</p>}
            {!cargando && !fila && <p className="muted">{sinLeer ? t("handoff.unknownTip") : t("handoff.none")}</p>}
            {fila && (
              <>
                <div className="small muted" style={{ marginBottom: 8 }}>
                  {t("handoff.leftAt", { when: cuando(fila.createdAt) })}
                  {fila.editedAt && <span className="pill wait" style={{ marginLeft: 8 }} data-handoff-editado>{t("handoff.editedAt", { when: cuando(fila.editedAt) })}</span>}
                </div>
                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} data-handoff-texto>{fila.body}</div>
                {fila.filePath && <ArchivoDelHandoff h={fila} />}
              </>
            )}
            <div className="modal-actions">
              {mio && <button type="button" className="btn-ghost btn-sm" onClick={() => setEditando(true)}>{t("common.edit")}</button>}
              <button type="button" className="btn-sm" onClick={onCerrar}>{t("common.close")}</button>
            </div>
          </>
        ) : (
          <>
            {intro && <div className="banner info">{intro}</div>}
            {choque && fila && (
              <div className="banner warn" data-handoff-choque>
                {t("handoff.conflict")}
                <div style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", marginTop: 6 }}>{fila.body}</div>
              </div>
            )}
            <label className="small" htmlFor="tt-handoff-texto">{t("handoff.textLabel")}</label>
            <textarea id="tt-handoff-texto" rows={7} maxLength={MAX_TEXTO_DE_HANDOFF} value={texto} disabled={guardando}
              placeholder={t("handoff.placeholder")} onChange={(e) => escribe(e.target.value)} style={{ marginTop: 6 }} />
            <div style={{ marginTop: 12 }}>
              <input ref={inputRef} type="file" accept={ACEPTA_DE_HANDOFF} hidden data-handoff-input
                onChange={(e) => { const f = e.target.files?.[0]; void elige(f); e.target.value = ""; }} />
              <div className="row" style={{ alignItems: "center" }}>
                <button type="button" className="btn-ghost btn-sm" disabled={guardando} onClick={() => inputRef.current?.click()}>📎 {t(archivo || (fila?.filePath && !quitar) ? "handoff.changeFile" : "handoff.addFile")}</button>
                {archivo ? (
                  <span className="small" style={{ overflowWrap: "anywhere" }}>{archivo.name} · {tamanoLegible(archivo.size)} <button type="button" className="btn-ghost btn-sm" disabled={guardando} aria-label={t("handoff.removeFile")} onClick={() => setArchivo(null)}>✕</button></span>
                ) : fila?.filePath && !quitar ? (
                  <span className="small" style={{ overflowWrap: "anywhere" }}>{fila.fileName} <button type="button" className="btn-ghost btn-sm" disabled={guardando} aria-label={t("handoff.removeFile")} onClick={() => setQuitar(true)}>✕</button></span>
                ) : null}
              </div>
              <div className="small muted" style={{ marginTop: 6 }}>{t("handoff.fileHint", { mb: MAX_MB_DE_HANDOFF })}</div>
            </div>
            {error && <div className="banner err" role="alert" style={{ marginTop: 12 }}>{error}</div>}
            <div className="modal-actions">
              <button type="button" className="btn-ghost btn-sm" onClick={onCerrar}>{t("handoff.later")}</button>
              <button type="button" className="btn-ok btn-sm" disabled={guardando || !texto.trim()} onClick={() => void guarda()}>{guardando ? t("handoff.saving") : t("common.save")}</button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Nómina: la celda de cada día y la tarjeta que abre. Solo el admin: a los demás la base no les da los de otros. */
export function useHandoffsDeNomina(desde: string, hasta: string, sesiones: readonly Session[]) {
  const { me, allEmployees } = useData();
  const lectura = useHandoffs(desde, hasta, undefined, me.role === "admin");
  const [abierto, setAbierto] = useState<{ uid: string; dia: string } | null>(null);
  const busca = (uid: string, dia: string) => (lectura.estado === "ok" ? lectura.filas.find((h) => h.employeeUid === uid && h.day === dia) ?? null : null);
  const estadoDe = (uid: string, dia: string): EstadoDeHandoff => estadoDelDia({
    persona: allEmployees.find((e) => e.id === uid), dia, lectura, handoff: busca(uid, dia),
    // Todas las de esa persona ese día, también las ya pagadas en otro lote.
    sesiones: sesiones.filter((s) => s.employeeUid === uid),
  });
  return {
    hay: lectura.estado === "ok" || lectura.estado === "error",
    celda: (uid: string, dia: string) => <BotonDeHandoff estado={estadoDe(uid, dia)} dia={dia} onAbrir={() => setAbierto({ uid, dia })} />,
    tarjeta: abierto && (
      <TarjetaDeHandoff key={`${abierto.uid}|${abierto.dia}`} uid={abierto.uid} dia={abierto.dia} inicial={busca(abierto.uid, abierto.dia)}
        nombre={allEmployees.find((e) => e.id === abierto.uid)?.fullName} onCerrar={() => setAbierto(null)} />
    ),
  };
}
