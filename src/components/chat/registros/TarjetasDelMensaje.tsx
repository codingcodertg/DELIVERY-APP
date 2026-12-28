"use client";

import "./tarjetas.css";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { claveDeRegistro, type Registro } from "@/lib/chat/registros";
import { usePrefs } from "@/lib/prefs";
import { todayISO } from "@/lib/utils";
import { Etapa } from "./RutaEnTarjeta";
import { useRegistros } from "./useRegistros";
import { fichaDe } from "./vista-de-registros";

/** Las órdenes y rutas de un mensaje, bajo su texto. Una ficha mide lo mismo cargando, a la vista o no disponible: la lista no salta. */
export function TarjetasDelMensaje({ registros, delBot = false, mas = null }: {
  registros: readonly Registro[];
  /** Un aviso de iFloor: lo que no se puede ver se cuenta en un renglón (bot/bot.css esconde su ficha). */
  delBot?: boolean; mas?: string | null;
}) {
  const { t } = usePrefs();
  const hay = useRegistros();
  if (!hay || !registros.length) return null;
  return (
    <>
      <div className={"chat-fichas" + (delBot ? " del-bot" : "")} role="group" aria-label={t("Shared orders and routes", "Órdenes y rutas compartidas")}>
        {registros.map((r) => <Ficha key={claveDeRegistro(r)} r={r} />)}
      </div>
      {delBot && <LasQueNoVeo registros={registros} />}
      {mas && <p className="chat-fichas-nota">{mas}</p>}
    </>
  );
}

function LasQueNoVeo({ registros }: { registros: readonly Registro[] }) {
  const { t } = usePrefs();
  const { libreta } = useRegistros()!;
  const cuenta = () => registros.filter((r) => { const x = libreta.mira(claveDeRegistro(r)); return (x.es === "orden" || x.es === "ruta") && !x.vista.ve; }).length;
  const n = useSyncExternalStore(libreta.oye, cuenta, cuenta);
  if (!n) return null;
  return <p className="chat-fichas-nota">{n === 1 ? t("1 order isn't available to you", "1 orden no está disponible para ti") : t(`${n} orders aren't available to you`, `${n} órdenes no están disponibles para ti`)}</p>;
}

function Ficha({ r }: { r: Registro }) {
  const { t, lang } = usePrefs();
  const { libreta, abre } = useRegistros()!;
  const clave = claveDeRegistro(r);
  const mira = useCallback(() => libreta.mira(clave), [libreta, clave]);
  const x = useSyncExternalStore(libreta.oye, mira, mira);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- «r» es otro objeto en cada pintado; la clave dice cuál es
  useEffect(() => { libreta.apunta(r); }, [libreta, clave]);

  const f = fichaDe(r, x, { t, lang, hoy: todayISO() });
  const datos = { "data-ficha": r.t, "data-estado": f.estado, "data-registro": clave };
  const dentro = (
    <>
      <IconoDeRegistro de={r.t} />
      <span className="chat-ficha-datos">
        <span className="chat-ficha-titulo"><strong>{f.titulo}</strong>{f.codigo && <small>{f.codigo}</small>}</span>
        {f.detalle && <span className="chat-ficha-detalle">{f.detalle}</span>}
      </span>
      {f.etapa && <Etapa de={f.etapa} />}
    </>
  );
  if (f.estado === "visible") return <button type="button" className="chat-ficha" {...datos} aria-haspopup="dialog" onClick={(e) => abre(r, e.currentTarget)}>{dentro}</button>;
  if (f.estado === "fallo") return (
    // Al reintentar deja de ser un botón: el foco se queda en su mensaje.
    <button type="button" className="chat-ficha" {...datos} onClick={(e) => { e.currentTarget.closest<HTMLElement>("[data-mensaje]")?.focus({ preventScroll: true }); libreta.reintenta(); }}>{dentro}</button>
  );
  return <div className="chat-ficha" {...datos} aria-busy={f.estado === "cargando"}>{dentro}</div>;
}

const TRAZO = { orden: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8", ruta: "M6 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM18 8a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 18h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7" };
const IconoDeRegistro = ({ de }: { de: Registro["t"] }) => (
  <svg className="chat-ficha-icono" width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden focusable="false"><path d={TRAZO[de]} /></svg>
);
