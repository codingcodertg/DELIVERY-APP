"use client";

import "./elegir.css";
import { useEffect, useId, useRef, useState } from "react";
import type { CodigoDeError } from "@/lib/chat/contrato";
import { fuenteDeRegistros } from "@/lib/chat/fuente-de-registros";
import { claveDeRuta, type Registro } from "@/lib/chat/registros";
import type { ChoferBreve } from "@/lib/chat/registros-fuente";
import { textoDeError } from "@/lib/chat/vista";
import { usePrefs } from "@/lib/prefs";
import { shiftDateISO, todayISO } from "@/lib/utils";
import { Dialogo } from "../Comunes";
import { codigoDe } from "../estado/useChat";
import { etiquetaDeRuta, yaEsta, type RegistroElegido } from "./elegidos";

/** Con las flechas se pasa por varios choferes, y el año se escribe cifra a cifra: no se lee cada paso. */
const ESPERA_MS = 300;
/** Mientras se escribe el año, el campo da «0002-12-27». */
const esDia = (dia: string) => /^20\d\d-\d\d-\d\d$/.test(dia);

/** Elegir la ruta de un chofer y un día. Solo se añade si tiene paradas. */
export function ElegirRuta({ elegidos, onAnade, onCerrar }: { elegidos: readonly RegistroElegido[]; onAnade: (nuevos: RegistroElegido[]) => void; onCerrar: () => void }) {
  const { t, lang } = usePrefs();
  const hoy = todayISO(), manana = shiftDateISO(hoy, 1);
  const id = useId();
  const [choferes, setChoferes] = useState<readonly ChoferBreve[] | { codigo: CodigoDeError } | null>(null);
  const [tocado, setTocado] = useState("");
  const [dia, setDia] = useState(hoy);
  const [intento, setIntento] = useState(0);
  const cuentas = useRef(new Map<string, number>());
  const [cuenta, setCuenta] = useState<{ clave: string; paradas: number } | { clave: string; codigo: CodigoDeError } | null>(null);

  const lista = choferes && !("codigo" in choferes) ? choferes : null;
  const chofer = tocado || (lista?.length === 1 ? lista[0].id : "");
  const clave = chofer && esDia(dia) ? claveDeRuta(chofer, dia) : null;

  const faltanChoferes = !lista;
  useEffect(() => {
    if (!faltanChoferes) return;
    let vivo = true;
    fuenteDeRegistros().choferes().then((x) => { if (vivo) setChoferes(x); }, (e: unknown) => { if (vivo) setChoferes({ codigo: codigoDe(e) }); });
    return () => { vivo = false; };
  }, [faltanChoferes, intento]);
  useEffect(() => {
    if (!clave) return;
    const ya = cuentas.current.get(clave);
    if (ya !== undefined) { setCuenta({ clave, paradas: ya }); return; }
    let vivo = true;   // una respuesta vieja no pisa a una nueva
    const reloj = setTimeout(() => {
      fuenteDeRegistros().rutas([{ chofer, dia }]).then((m) => {
        const r = m.get(clave), paradas = r?.ve ? r.resumen.paradas : 0;   // «no disponible» y «sin paradas» se dicen igual
        cuentas.current.set(clave, paradas);
        if (vivo) setCuenta({ clave, paradas });
      }, (e: unknown) => { if (vivo) setCuenta({ clave, codigo: codigoDe(e) }); });
    }, ESPERA_MS);
    return () => { vivo = false; clearTimeout(reloj); };
  }, [clave, chofer, dia, intento]);

  const suya = cuenta?.clave === clave ? cuenta : null;
  const fallo = choferes && "codigo" in choferes ? choferes.codigo : suya && "codigo" in suya ? suya.codigo : null;
  const paradas = suya && "paradas" in suya ? suya.paradas : 0;
  const registro: Registro = { t: "ruta", chofer, dia };
  const repetida = !!clave && yaEsta(elegidos, registro);
  const nombre = lista?.find((x) => x.id === chofer)?.nombre ?? "";
  const reintenta = () => { if (!lista) setChoferes(null); setCuenta(null); setIntento((n) => n + 1); };
  const dice = !lista ? (choferes ? "" : t("Loading drivers…", "Cargando choferes…"))
    : !lista.length ? t("No drivers available to you", "No hay choferes disponibles para ti")
    : !clave ? t("Choose a driver and a day", "Elige un chofer y un día")
    : repetida ? t("This route is already in the message", "Esta ruta ya está en el mensaje")
    : !suya ? t("Looking for the route…", "Buscando la ruta…")
    : "codigo" in suya ? ""
    : paradas === 0 ? t("No route found for that driver and day", "No hay ruta de ese chofer ese día")
    : paradas === 1 ? t("1 stop", "1 parada") : t(`${paradas} stops`, `${paradas} paradas`);
  return (
    // La fecha que se cambia aquí no es trabajo que se pierda: el Atrás de Android cierra sin preguntar.
    <div data-atras-conserva="">
      <Dialogo titulo={t("Add a route", "Añadir una ruta")} onCerrar={onCerrar} clase="chat-elegir estrecho">
        <div data-elegir="ruta">
          <div className="chat-dato">
            <label htmlFor={id + "chofer"}>{t("Driver", "Chofer")}</label>
            <select id={id + "chofer"} data-foco="" data-chofer="" value={chofer} onChange={(e) => setTocado(e.target.value)}>
              {!chofer && <option value="">{t("Choose a driver", "Elige un chofer")}</option>}
              {lista?.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
            </select>
          </div>
          <div className="chat-dato">
            <label htmlFor={id + "dia"}>{t("Day", "Día")}</label>
            <div className="chat-elegir-dia">
              <input id={id + "dia"} type="date" data-dia="" value={dia} onChange={(e) => setDia(e.target.value)} />
              <button type="button" className={"btn btn-sm " + (dia === hoy ? "btn-primary" : "btn-ghost")} aria-pressed={dia === hoy} onClick={() => setDia(hoy)}>{t("Today", "Hoy")}</button>
              <button type="button" className={"btn btn-sm " + (dia === manana ? "btn-primary" : "btn-ghost")} aria-pressed={dia === manana} onClick={() => setDia(manana)}>{t("Tomorrow", "Mañana")}</button>
            </div>
          </div>
          <p className="chat-elegir-cuenta" role="status" data-cuenta="">{dice}</p>
          {fallo && <div className="chat-elegir-fallo" role="alert"><p>{textoDeError(fallo, t)}</p><button type="button" className="btn btn-ghost" onClick={reintenta}>{t("Retry", "Reintentar")}</button></div>}
          <div className="chat-dialogo-pie">
            <button type="button" className="btn btn-primary" data-anadir disabled={!clave || paradas === 0 || repetida} onClick={() => onAnade([{ registro, etiqueta: etiquetaDeRuta(nombre, dia, hoy, t, lang) }])}>{t("Add", "Añadir")}</button>
          </div>
        </div>
      </Dialogo>
    </div>
  );
}
