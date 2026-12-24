"use client";

import { Component, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useData } from "@/lib/timetracker-data-provider";
import { useT } from "@/lib/timetracker/i18n";
import { fmtClockSinSegundos, fmtDayLong } from "@/lib/timetracker/helpers";
import { avisoDeSistema } from "@/lib/timetracker/alarma";
import { hoyEnTexas } from "@/lib/almacen-ops/fecha-del-dano";
import { diaDeSesion } from "@/lib/timetracker/sesiones-por-dia";
import {
  avisoDelReloj, diasPendientes, estadoDelDia, primeraVez, primerDiaQueSeRecuerda, resumenDelDia, usaElCronometro, type SesionDelReloj,
} from "@/lib/timetracker/handoff";
import { almacen, TarjetaDeHandoff, useHandoffs } from "./Handoff";

/** Si el handoff falla al pintarse, desaparece él solo: el reloj que tiene al lado sigue montado y contando. */
class SinTocarElReloj extends Component<{ children: ReactNode }, { roto: boolean }> {
  state = { roto: false };
  static getDerivedStateFromError() { return { roto: true }; }
  componentDidCatch(e: unknown) { console.error("handoff", e); }
  render() { return this.state.roto ? null : this.props.children; }
}

export function HandoffDelCronometro(p: Parameters<typeof HandoffDelReloj>[0]) {
  return <SinTocarElReloj><HandoffDelReloj {...p} /></SinTocarElReloj>;
}

/**
 * El handoff en la pantalla del reloj: el aviso de las 9 h 30, «Subir handoff» y la petición al parar.
 *
 * Solo MIRA al cronómetro: recuerda lo último que contaba y, cuando deja de correr, pregunta. Parar ya ha pasado cuando
 * esto se entera, así que nada de aquí puede impedirlo ni retrasarlo.
 */
function HandoffDelReloj({ sesionRef, inicioRef, trabajado, corriendo, remoto, visible }: {
  sesionRef: RefObject<string | null>; inicioRef: RefObject<number>;
  trabajado: number; corriendo: boolean;
  /** La sesión la lleva el otro aparato: aquí solo se ve, y sus horas salen de la base. */
  remoto: boolean; visible: boolean;
}) {
  const { me, mySessions, notify } = useData();
  const t = useT();
  const hoy = hoyEnTexas();
  const desde = primerDiaQueSeRecuerda(hoy);
  const lectura = useHandoffs(desde, hoy, me.id, usaElCronometro(me));
  const [abierto, setAbierto] = useState<{ dia: string; intro?: string } | null>(null);

  // El día de su fila, que es el de Nómina; mientras no haya fila, el de Texas en que empezó.
  const id = sesionRef.current;
  const inicioMs = inicioRef.current;
  const fechaDeLaFila = id ? mySessions.find((s) => s.id === id)?.date ?? null : null;
  const dia = diaDeSesion({ date: fechaDeLaFila, startMs: inicioMs || null });
  // Lo último que contó el reloj de esta pantalla. Al parar se queda, porque la fila cerrada tarda en llegar (o no hay red).
  const ultimo = useRef<SesionDelReloj | null>(null);
  const [parado, setParado] = useState<SesionDelReloj | null>(null);
  const alParar = useRef<string | null>(null);
  useEffect(() => {
    if (corriendo) {
      ultimo.current = remoto || !inicioMs ? null : { id, dia, inicioMs, segundos: trabajado, corriendo: true };
      setParado(null);
    } else if (ultimo.current) {
      alParar.current = ultimo.current.dia;
      setParado({ ...ultimo.current, corriendo: false });
      ultimo.current = null;
    }
  }, [corriendo, remoto, trabajado, id, dia, inicioMs]);

  const reloj: SesionDelReloj | null = corriendo
    ? (remoto || !inicioMs ? null : { id, dia, inicioMs, segundos: trabajado, corriendo: true })
    : parado;
  const viva = mySessions.find((s) => s.isLive);
  const diaDelReloj = corriendo ? reloj?.dia ?? (viva ? diaDeSesion(viva) : null) : null;
  const resumen = diaDelReloj ? resumenDelDia(mySessions, diaDelReloj, reloj) : null;
  const filas = lectura.estado === "ok" ? lectura.filas : [];
  const delDia = (dia: string) => filas.find((h) => h.day === dia) ?? null;
  const conRegla = lectura.estado === "ok" && !!diaDelReloj && diaDelReloj >= lectura.desde;
  const aviso = conRegla && resumen ? avisoDelReloj(resumen.segundos) : "nada";
  const hecho = !!diaDelReloj && !!delDia(diaDelReloj);
  const pideAhora = !!diaDelReloj && estadoDelDia({ persona: me, dia: diaDelReloj, sesiones: mySessions, lectura, handoff: delDia(diaDelReloj), reloj }) === "en-curso";
  const pendientes = diasPendientes({ persona: me, sesiones: mySessions, lectura, hoy, reloj });

  // 9 h 30: una vez por día y aparato, también con la ventana minimizada.
  const cerca = aviso === "cerca" && !hecho;
  useEffect(() => {
    if (!cerca || !diaDelReloj || !primeraVez(almacen(), "cerca", me.id, diaDelReloj)) return;
    notify(t("handoff.nearTitle"));
    avisoDeSistema(t("handoff.nearTitle"), t("handoff.nearBody"));
  }, [cerca, diaDelReloj, me.id, notify, t]);

  // Al parar se pide siempre que falte; al volver (el reloj se cerró solo, o se cerró la app), una vez por día.
  const primero = pendientes[0] ?? null;
  const faltaElDeAhora = !!alParar.current && pendientes.includes(alParar.current);
  useEffect(() => {
    if (corriendo || abierto || !primero) return;
    const dia = faltaElDeAhora && alParar.current ? alParar.current : primero;
    const primeraPeticion = (faltaElDeAhora || visible) && primeraVez(almacen(), "pedido", me.id, dia);
    if (!faltaElDeAhora && !primeraPeticion) return;
    alParar.current = null;
    setAbierto({ dia, intro: t("handoff.askIntro") });
  }, [corriendo, abierto, primero, faltaElDeAhora, visible, me.id, t]);

  if (lectura.estado !== "ok" && !abierto) return null;
  const abre = (dia: string) => setAbierto({ dia });
  return (
    <>
      {visible && cerca && resumen && diaDelReloj && (
        <div className="banner info" role="status" data-handoff-aviso="cerca">
          <div className="between">
            <span>{t("handoff.near", { h: fmtClockSinSegundos(resumen.segundos) })}</span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => abre(diaDelReloj)}>{t("handoff.writeNow")}</button>
          </div>
        </div>
      )}
      {visible && pideAhora && resumen && diaDelReloj && (
        <div className="banner warn" role="status" data-handoff-aviso="pasado">
          <div className="between">
            <span>{t("handoff.over", { h: fmtClockSinSegundos(resumen.segundos) })}</span>
            <button type="button" className="btn-sm" onClick={() => abre(diaDelReloj)}>{t("handoff.upload")}</button>
          </div>
        </div>
      )}
      {visible && hecho && aviso === "pasado" && diaDelReloj && (
        <div className="banner ok" role="status" data-handoff-aviso="hecho">
          <div className="between">
            <span>{t("handoff.savedToday")}</span>
            <button type="button" className="btn-ghost btn-sm" onClick={() => abre(diaDelReloj)}>{t("handoff.view")}</button>
          </div>
        </div>
      )}
      {visible && pendientes.map((dia) => (
        <div key={dia} className="banner warn" role="status" data-handoff-aviso="falta">
          <div className="between">
            <span>{t("handoff.missingDay", { day: fmtDayLong(dia) })}</span>
            <button type="button" className="btn-sm" onClick={() => abre(dia)}>{t("handoff.upload")}</button>
          </div>
        </div>
      ))}
      {abierto && (
        <TarjetaDeHandoff key={abierto.dia} uid={me.id} dia={abierto.dia} intro={abierto.intro} inicial={delDia(abierto.dia)} onCerrar={() => setAbierto(null)} />
      )}
    </>
  );
}
