"use client";

import { useCallback, useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { canOpenTab, roleHome } from "@/lib/constants";
import { BUSINESS_TZ, todayISO } from "@/lib/utils";
import { PUNTAJE_MAXIMO, type NivelDeScoring } from "@/lib/metas-de-choferes";
import { METROS_EN_TIEMPO_REAL, MINUTOS_EN_TIEMPO_REAL } from "@/lib/uso-de-la-app";
import { consejoDelDerby, posicionEnLaPista, ZONAS_DEL_DERBY, type CarrilDelDerby, type RangoDelDerby, type RespuestaDelDerby } from "@/lib/derby-de-choferes";
import { derbyDeDemo } from "@/lib/derby-demo";
import { AnimalDelDerby } from "@/components/derby/AnimalDelDerby";
import "./derby.css";

/**
 * 🏁 Driver Derby: el puntaje de «KPIs de choferes» como una carrera, para que lo vean los choferes. Todos ven el puesto y el
 * puntaje de todos; cada chofer abre SOLO su carril (el servidor no le manda las cifras de los demás) y admin y logística,
 * cualquiera. Solo se mira: no cambia las horas de nadie. Reglas: `lib/derby-de-choferes.ts`.
 */
const LOCAL = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
type T = (en: string, es: string) => string;

/** El color del nivel como variable. El negro no se ve en oscuro: `--derby-negro` (derby.css) lo aclara ahí. */
const conNivel = (n: NivelDeScoring | undefined): CSSProperties =>
  ({ "--nivel": !n ? "var(--gray)" : n.desde === 0 ? `var(--derby-negro, ${n.color})` : n.color }) as CSSProperties;
/** Las horas del nivel, como en la app: «45 h/wk»; el primero no tiene horas. */
const horasDe = (n: NivelDeScoring, t: T) => (n.horas == null ? t("Suspended", "Suspendido") : t(`${n.horas} h/wk`, `${n.horas} h/sem`));

export default function DerbyPage() {
  const { me } = useData();
  const { lang, t } = usePrefs();
  const es = lang === "es";
  const [rango, setRango] = useState<RangoDelDerby>("mes");
  const [r, setR] = useState<RespuestaDelDerby | null>(null);
  const [error, setError] = useState(false);
  const [abierto, setAbierto] = useState<number | null>(null);
  const puede = !!me && canOpenTab("derby", me);
  const id = me?.id, rol = me?.role;

  const pide = useCallback(async (cual: RangoDelDerby): Promise<RespuestaDelDerby | null> => {
    if (LOCAL) {
      const n = Number(new URLSearchParams(window.location.search).get("demo") ?? 4);
      return derbyDeDemo(Number.isFinite(n) ? n : 4, cual, todayISO(), { id: id ?? "", veTodos: rol !== "driver" });
    }
    const res = await fetch(`/api/driver-derby?range=${cual}`).catch(() => null);
    const j = res?.ok ? ((await res.json().catch(() => null)) as RespuestaDelDerby | null) : null;
    return j?.ok ? j : null;
  }, [id, rol]);

  useEffect(() => {
    if (!puede) return;
    let vivo = true, reloj = 0, vueltas = 0;
    setR(null); setError(false); setAbierto(null);
    // Si lo guardado ya caducó, se enseña al momento y se vuelve a pedir un par de veces hasta que llegue el nuevo.
    const lee = async () => {
      const x = await pide(rango);
      if (!vivo) return;
      if (x) setR(x); else if (!vueltas) setError(true);
      if (x?.actualizando && vueltas++ < 3) reloj = window.setTimeout(() => void lee(), 40_000);
    };
    void lee();
    return () => { vivo = false; window.clearTimeout(reloj); };
  }, [puede, rango, pide]);

  useEffect(() => {
    if (abierto == null) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setAbierto(null); };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [abierto]);

  if (!me) return null;
  if (!puede) {
    return <div className="page-head"><h2>Driver Derby</h2><Link href={roleHome(me.role)} className="btn btn-primary">← {t("Back", "Volver")}</Link></div>;
  }

  // Admin «viendo como» chofer ve lo que ve un chofer: el servidor le manda todo, la pantalla no lo abre.
  const seAbre = (c: CarrilDelDerby) => !!c.detalle && (c.propio || me.role !== "driver");
  const lideres = r?.carriles.filter((c) => c.puesto === 1) ?? [];
  const carril = abierto == null ? null : r?.carriles[abierto] ?? null;

  return (
    <div className="derby" data-derby>
      <div className="derby-barra" data-derby-barra>
        <h2>🏁 {t("Driver Derby", "Derby de choferes")}</h2>
        <select value={rango} aria-label={t("Period", "Periodo")} onChange={(e) => setRango(e.target.value as RangoDelDerby)}>
          <option value="mes">{t("This month", "Este mes")}</option>
          <option value="semana">{t("This week", "Esta semana")}</option>
          <option value="mesPasado">{t("Last month", "Mes pasado")}</option>
        </select>
        {canOpenTab("driver-kpis", me) && <Link href="/driver-kpis" className="btn btn-sm" aria-label={t("Driver KPIs", "KPIs de choferes")}>🚚 <span className="largo">{t("Driver KPIs", "KPIs de choferes")}</span></Link>}
      </div>

      <section className="derby-hoja">
        {!r && !error && <div className="derby-aviso" role="status">{t("Reading the scores… it can take half a minute.", "Leyendo los puntajes… puede tardar medio minuto.")}</div>}
        {error && (
          <div className="derby-aviso" role="alert">
            {t("The scores can't be read right now.", "Ahora no se pueden leer los puntajes.")}<br />
            <button type="button" className="btn btn-primary" onClick={() => { setError(false); void pide(rango).then((x) => { if (x) setR(x); else setError(true); }); }}>{t("Try again", "Intentar otra vez")}</button>
          </div>
        )}
        {r && (
          <>
            <div className="derby-cabeza">
              <div className="derby-periodo">
                <b>{tituloDelPeriodo(r, es, t)}</b>
                <span>{t(`Score from 0 to ${PUNTAJE_MAXIMO} for the whole period`, `Puntaje de 0 a ${PUNTAJE_MAXIMO} de todo el periodo`)}</span>
              </div>
              {lideres.length > 0 && (
                <div className="derby-lider" data-derby-lider>
                  <span className="copa" aria-hidden="true">🏆</span>
                  <div><small>{lideres.length > 1 ? t("Tied for the lead", "Empatados en el primer lugar") : t("In the lead", "Va en primer lugar")}</small>
                    <b>{lideres.map((c) => c.nombre).join(", ")} · {lideres[0].puntaje}</b></div>
                </div>
              )}
            </div>

            {r.carriles.length === 0 ? <div className="derby-aviso">{t("There are no active drivers.", "No hay choferes activos.")}</div> : (
              <>
                <div className="derby-rotulos" aria-hidden="true">
                  <span /><span>{t("Driver", "Chofer")}</span>
                  <div className="tramos">
                    {ZONAS_DEL_DERBY.map((z) => (
                      <span key={z.desde} style={{ left: `${z.izquierda}%`, width: `${z.ancho}%` }}>{z.nivel.horas == null ? t("Susp.", "Susp.") : `${z.nivel.horas} h`}</span>
                    ))}
                  </div>
                  <span style={{ textAlign: "right" }}>{t("Score", "Puntaje")}</span>
                </div>
                <ol className="derby-carriles">
                  {r.carriles.map((c, i) => <li key={`${rango}-${i}`}><Carril c={c} turno={i} t={t} onAbrir={seAbre(c) ? () => setAbierto(i) : undefined} /></li>)}
                </ol>
              </>
            )}

            <ul className="derby-leyenda" aria-label={t("Levels", "Niveles")}>
              {ZONAS_DEL_DERBY.map((z) => (
                <li key={z.desde} style={conNivel(z.nivel)}>
                  <AnimalDelDerby indice={z.indice} />
                  <b>{z.desde}–{z.indice === ZONAS_DEL_DERBY.length - 1 ? z.hasta : z.hasta - 1}</b>
                  <span>{t(z.nivel.en, z.nivel.es)}</span>
                </li>
              ))}
            </ul>
            <p className="derby-pie">
              {t("The hours are the ones each level stands for. This screen only shows the score: it doesn't change anyone's schedule.", "Las horas son las que corresponden a cada nivel. Esta pantalla solo enseña el puntaje: no cambia el horario de nadie.")}
              {" "}<span data-derby-hora>{t("Updated", "Actualizado")} {horaDe(r.calculado, es)}{r.actualizando ? t(" · updating…", " · actualizando…") : ""}</span>
              {r.parcial ? " · " + t("Some truck GPS is still coming in, so scores may move.", "Aún falta GPS de algún camión: los puntajes pueden moverse.") : ""}
            </p>
          </>
        )}
      </section>

      {carril?.detalle && <TarjetaDelCarril c={carril} d={carril.detalle} t={t} onCerrar={() => setAbierto(null)} />}
    </div>
  );
}

function horaDe(iso: string, es: boolean): string {
  const d = new Date(iso), loc = es ? "es-MX" : "en-US";
  const mismo = d.toLocaleDateString("en-CA", { timeZone: BUSINESS_TZ }) === todayISO();
  return d.toLocaleString(loc, { timeZone: BUSINESS_TZ, hour: "numeric", minute: "2-digit", ...(mismo ? {} : { month: "short", day: "numeric" }) });
}

function tituloDelPeriodo(r: RespuestaDelDerby, es: boolean, t: T): string {
  const loc = es ? "es-MX" : "en-US";
  const d = new Date(r.desde + "T12:00:00");
  if (r.rango === "semana") { const f = d.toLocaleDateString(loc, { month: "long", day: "numeric" }); return t(`Week of ${f}`, `Semana del ${f}`); }
  const mes = d.toLocaleDateString(loc, { month: "long", year: "numeric" });
  const titulo = mes.charAt(0).toUpperCase() + mes.slice(1);
  if (r.rango === "mesPasado") return titulo;
  const dia = Number(r.hasta.slice(8)), dias = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return t(`${titulo} · day ${dia} of ${dias}`, `${titulo} · día ${dia} de ${dias}`);
}

function Carril({ c, turno, t, onAbrir }: { c: CarrilDelDerby; turno: number; t: T; onAbrir?: () => void }) {
  const zona = ZONAS_DEL_DERBY.find((z) => z.desde === c.nivel);
  const p = posicionEnLaPista(c.puntaje);
  const dentro = (
    <>
      <span className={"derby-puesto" + (c.puesto == null ? " vacio" : "")}>{c.puesto ?? "–"}</span>
      <span className="derby-nombre">{c.nombre}{" "}{c.propio && <span className="derby-tu">{t("You", "Tú")}</span>}</span>
      <span className="derby-pista" aria-hidden="true">
        {/* Sin puntaje, la pista va sin zonas: en la salida no está «suspendido», solo espera. */}
        {c.puntaje != null && ZONAS_DEL_DERBY.map((z) => <span key={z.desde} className="derby-zona" style={{ left: `${z.izquierda}%`, width: `${z.ancho}%`, ...conNivel(z.nivel) }} />)}
        <span className="derby-meta" />
        {c.puntaje != null && <span className="derby-estela" style={{ width: `${p}%` }} />}
        {/* Centrado en su puntaje; en las puntas se sujeta para que se vea entero. */}
        <span className={"derby-animal" + (c.puntaje == null ? " sin" : "")} style={{ left: `clamp(39px, ${p}%, calc(100% - 44px))` }}><AnimalDelDerby indice={zona?.indice ?? 2} /></span>
      </span>
      <span className="derby-puntaje">
        {c.puntaje == null || !zona ? <span className="derby-sin">{t("No score yet", "Sin puntaje aún")}</span>
          : <><b>{c.puntaje}</b><span className="derby-pastilla">{horasDe(zona.nivel, t)}</span></>}
      </span>
      {onAbrir && <span className="derby-ir">{c.propio ? t("See my numbers", "Ver mis números") : t("See the numbers", "Ver los números")} ›</span>}
    </>
  );
  const estilo = { ...conNivel(zona?.nivel), "--turno": `${turno * 90}ms` } as CSSProperties;
  return onAbrir
    ? <button type="button" className="derby-carril" style={estilo} data-carril={c.puesto ?? "sin"} aria-haspopup="dialog" onClick={onAbrir}>{dentro}</button>
    : <div className="derby-carril" style={estilo} data-carril={c.puesto ?? "sin"}>{dentro}</div>;
}

function TarjetaDelCarril({ c, d, t, onCerrar }: { c: CarrilDelDerby; d: NonNullable<CarrilDelDerby["detalle"]>; t: T; onCerrar: () => void }) {
  const zona = ZONAS_DEL_DERBY.find((z) => z.desde === c.nivel);
  const cifra = (clave: string, rotulo: string, v: number | null, explica: string) => (
    <div className="derby-cifra" data-cifra={clave}>
      <div className="derby-cifra-linea"><span>{rotulo}</span><b>{v == null ? "—" : `${v}%`}</b></div>
      <div className="derby-cifra-barra" aria-hidden="true"><div style={{ width: `${v ?? 0}%` }} /></div>
      <p>{explica}</p>
    </div>
  );
  return (
    <div className="overlay" onClick={(e) => { if (e.target === e.currentTarget) onCerrar(); }}>
      <div className="modal derby-tarjeta" role="dialog" aria-modal="true" aria-label={c.nombre} data-derby-tarjeta style={conNivel(zona?.nivel)}>
        <div className="derby-tarjeta-cabeza">
          <h3>{c.nombre}</h3>
          {c.puntaje != null && zona && <span className="derby-puntaje"><b>{c.puntaje}</b><span className="derby-pastilla">{horasDe(zona.nivel, t)}</span></span>}
          <button type="button" className="btn btn-sm" autoFocus onClick={onCerrar} aria-label={t("Close", "Cerrar")}>✕</button>
        </div>
        <div className="derby-consejo" data-derby-consejo><b>{t("What would raise the score", "Qué subiría el puntaje")}</b>{textoDelConsejo(d, t)}</div>
        <div style={{ height: 12 }} />
        {cifra("uso", t("App use", "Uso de la app"), d.usoPct, t("Assigned orders the driver marked in the app himself.", "Órdenes asignadas que el propio chofer marcó en la app."))}
        {cifra("precision", t("Accuracy", "Precisión"), d.precisionPct, t(`Of those, the ones marked at the stop, or up to ${MINUTOS_EN_TIEMPO_REAL} minutes after leaving it.`, `De esas, las que marcó en la parada o hasta ${MINUTOS_EN_TIEMPO_REAL} minutos después de salir.`))}
        {cifra("eficiencia", t("Efficiency", "Eficiencia"), d.eficienciaPct, d.eficienciaPct == null
          ? t("No day with GPS yet, so it doesn't lower the score.", "Aún no hay ningún día con GPS, así que no baja el puntaje.")
          : t("Expected time for the route compared with the real time by GPS.", "Tiempo esperado de la ruta comparado con el real, según el GPS."))}
        {c.puntaje != null && (
          <div className="derby-cuenta">{t("Score", "Puntaje")}: ({d.usoPct} + {d.precisionPct}){d.eficienciaPct == null ? "" : ` × ${d.eficienciaPct}%`} = <b>{c.puntaje}</b> {t(`of ${PUNTAJE_MAXIMO}`, `de ${PUNTAJE_MAXIMO}`)}</div>
        )}
      </div>
    </div>
  );
}

function textoDelConsejo(d: NonNullable<CarrilDelDerby["detalle"]>, t: T): string {
  const c = consejoDelDerby(d);
  if (c.tipo === "sin_datos") return t("Mark each pickup and delivery in the app when you are at the stop. The score starts with the first ones.", "Marca cada recogida y entrega en la app cuando estés en la parada. El puntaje empieza con las primeras.");
  if (c.tipo === "maximo") return t("Nothing left to raise: this is the maximum. Great work.", "No queda nada por subir: es el máximo. Muy buen trabajo.");
  const x = c.puntaje;
  if (c.palanca === "uso") return t(`Mark every pickup and delivery in the app yourself. With App use at 100%, the score would be ${x}.`, `Marca tú mismo cada recogida y entrega en la app. Con el Uso de la app en 100 %, el puntaje sería ${x}.`);
  if (c.palanca === "precision") return t(`Mark each order while you are at the stop (within ${METROS_EN_TIEMPO_REAL} m), not later. With Accuracy at 100%, the score would be ${x}.`, `Marca cada orden mientras estás en la parada (a menos de ${METROS_EN_TIEMPO_REAL} m), no después. Con la Precisión en 100 %, el puntaje sería ${x}.`);
  return t(`When you finish a stop, head straight to the next one; never by speeding. With Efficiency at 100%, the score would be ${x}.`, `Al terminar una parada, ve directo a la siguiente; nunca corriendo. Con la Eficiencia en 100 %, el puntaje sería ${x}.`);
}
