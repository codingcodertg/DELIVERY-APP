"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CodigoDeError } from "@/lib/chat/contrato";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import type { ParadaBreve, RutaVista } from "@/lib/chat/registros-fuente";
import { textoDeError } from "@/lib/chat/vista";
import { stageInfo, stageLabel } from "@/lib/constants";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { Dialogo } from "../Comunes";
import { codigoDe } from "../estado/useChat";
import { diaEnClaro, horaDeLaTienda, horasDeParada, noDisponible, nombreDeRuta, palletsDeParada } from "./vista-de-registros";

/** La etapa de una orden, como en Entregas. */
export function Etapa({ de }: { de: string }) {
  const { lang } = usePrefs();
  return <span className="sema sema-etapa chat-ficha-etapa" style={{ background: stageInfo(de).color }}>{stageLabel(de, lang)}</span>;
}

/** Un botón que va a desaparecer al pulsarlo: el foco se queda en la tarjeta, que si no Esc no le llegaría. */
const enLaTarjeta = (e: React.MouseEvent) => e.currentTarget.closest<HTMLElement>('[role="dialog"]')?.focus();

/**
 * La ruta de un chofer en un día, de SOLO LECTURA, como está AHORA: se lee al abrir y con «Actualizar», nunca sola. Una parada
 * abre su orden encima (la monta el proveedor, como hermana).
 */
export function RutaEnTarjeta({ chofer, dia, nombre, onAbrir, onCerrar }: {
  chofer: string; dia: string;
  /** El del chofer, que ya dijo la ficha: para el título mientras se lee. */
  nombre: string;
  onAbrir: (p: ParadaBreve, quien: HTMLElement) => void; onCerrar: () => void;
}) {
  const { t, lang } = usePrefs();
  const [leida, setLeida] = useState<{ vista: RutaVista; en: string } | null>(null);
  const [ocupado, setOcupado] = useState(true);
  const [fallo, setFallo] = useState<CodigoDeError | null>(null);
  const turno = useRef(0);
  const lee = useCallback(async () => {
    const mio = ++turno.current;
    setOcupado(true); setFallo(null);
    try {
      const vista = await fuenteDeRegistros().ruta(chofer, dia);
      if (mio === turno.current) setLeida({ vista, en: new Date().toISOString() });
    } catch (e) {
      if (mio === turno.current) setFallo(codigoDe(e));
    }
    if (mio === turno.current) setOcupado(false);
  }, [chofer, dia]);
  useEffect(() => { const x = turno; void lee(); return () => { x.current++; }; }, [lee]);

  const vista = leida?.vista;
  const titulo = vista && !vista.ve ? t("Route", "Ruta") : nombreDeRuta(vista?.ve ? vista.chofer.nombre : nombre, t) + " · " + diaEnClaro(dia, todayISO(), lang);
  const estado = !vista ? (fallo ? "fallo" : "cargando") : !vista.ve ? "no-disponible" : vista.paradas.length ? "lista" : "no-encontrada";
  return (
    <Dialogo titulo={titulo} onCerrar={onCerrar} clase="chat-ruta">
      <div className="chat-ruta-cuerpo" data-ruta-en-tarjeta data-estado={estado} aria-busy={ocupado}>
        {estado !== "no-disponible" && (
          <div className="chat-ruta-nota">
            <p className="chat-nota">
              {t("This is the route as it stands now. It may have changed since it was shared.", "Esta es la ruta como está ahora. Puede haber cambiado desde que se compartió.")}
              {leida && <> <span className="chat-ruta-hora" data-hora-de-lectura>{t("Read at", "Leída:")} {horaDeLaTienda(leida.en)}</span></>}
            </p>
            {/* «aria-disabled» y no «disabled»: apagado soltaría el foco y Esc dejaría de llegar a la tarjeta. */}
            {leida && <button type="button" className="btn btn-ghost btn-sm" data-actualizar aria-disabled={ocupado} onClick={() => { if (!ocupado) void lee(); }}>{ocupado ? t("Refreshing…", "Actualizando…") : t("Refresh", "Actualizar")}</button>}
          </div>
        )}
        {fallo && (
          <p className="chat-fallo" role="alert">{textoDeError(fallo, t)}
            {!leida && <> <button type="button" className="btn btn-ghost btn-sm" data-reintentar onClick={(e) => { enLaTarjeta(e); void lee(); }}>{t("Retry", "Reintentar")}</button></>}
          </p>
        )}
        {estado === "cargando" && <p className="chat-nota" role="status">{t("Loading…", "Cargando…")}</p>}
        {estado === "no-disponible" && <p>{noDisponible("ruta", t)}</p>}
        {estado === "no-encontrada" && <p>{t("We couldn't find that route. It may have changed since it was shared.", "No se pudo encontrar esa ruta. Puede haber cambiado desde que se compartió.")}</p>}
        {vista?.ve && vista.paradas.length > 0 && (
          <ol className="chat-ruta-paradas" aria-label={t("Stops, in order", "Paradas, en orden")}>
            {vista.paradas.map((p, i) => <Parada key={p.clave} p={p} n={i + 1} onAbrir={onAbrir} />)}
          </ol>
        )}
      </div>
    </Dialogo>
  );
}

function Parada({ p, n, onAbrir }: { p: ParadaBreve; n: number; onAbrir: (p: ParadaBreve, quien: HTMLElement) => void }) {
  const { t } = usePrefs();
  const dentro = (
    <>
      <span className="chat-parada-n">{n}</span>
      <span className="chat-parada-datos">
        <span className="chat-parada-cabeza">
          <span className={"chat-parada-clase " + p.clase}>{p.clase === "entrega" ? t("Delivery", "Entrega") : t("Pickup", "Recogida")}</span>
          {p.puedo_abrir && <><strong>{p.numero}</strong>{p.codigo && <small>{p.codigo}</small>}</>}
          <Etapa de={p.etapa} />
        </span>
        {p.puedo_abrir && (p.cliente || p.lugar) && <span className="chat-parada-quien">{[p.cliente, p.lugar].filter(Boolean).join(" · ")}</span>}
        {/* De la que no puedo abrir: qué es y su etapa. Ni horas ni pallets. */}
        {p.puedo_abrir && (
          <span className="chat-parada-horas">
            {horasDeParada(p, t).map((h) => <span key={h.que} data-hora={h.que}>{h.que === "hecha" && <span aria-hidden>✓ </span>}{h.texto}</span>)}
            <span data-pallets>{palletsDeParada(p, t)}</span>
          </span>
        )}
        {!p.puedo_abrir && <span className="chat-parada-cerrada">{t("Order not available to you", "Orden no disponible para ti")}</span>}
      </span>
    </>
  );
  return (
    <li className={"chat-parada" + (p.hecha ? " hecha" : "")} data-parada={p.clave} data-clase={p.clase} data-hecha={p.hecha} data-abre={p.puedo_abrir}>
      {p.puedo_abrir
        ? <button type="button" aria-haspopup="dialog" onClick={(e) => onAbrir(p, e.currentTarget)}>{dentro}</button>
        : <div>{dentro}</div>}
    </li>
  );
}
