"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { getMyDay, ClockInResult } from "@/app/timetracker/clock-in/actions/clock";
import { useAccionesDeFichar } from "@/components/timetracker/Capacitacion";
import {
  MOTIVOS_DE_SALIDA, VEHICULO_POR_DEFECTO, etiquetaDeFoto, filaDeSalida, planDeSalida, seCierraDeUnToque, vehiculoDeEmpresaPorDefecto,
  type MotivoDeSalida, type PlanDeSalida, type Vehiculo,
} from "@/lib/clockin/visitas";
import { APP_SETTINGS, dateISO, fmtClockSinSegundos } from "@/lib/timetracker/helpers";
import { claveDeAviso } from "@/lib/clockin/comida-abierta";
import { getLang, useT } from "@/lib/timetracker/i18n";
import { Modal } from "@/components/timetracker/Modal";
import { MySections } from "@/components/timetracker/MySections";
import { FichajesDeHoy } from "@/components/timetracker/FichajesDeHoy";
import { PreguntaDeVehiculo } from "@/components/timetracker/PreguntaDeVehiculo";
import { useData } from "@/lib/timetracker-data-provider";
import { esAdminDeTt, fichaConFoto, seccionesDeFichar } from "@/lib/timetracker/vista-empleado";
import { accionesEnMenu, accionesPersonales, estadoDelFichaje, textoDeAccion, type AccionPersonal } from "@/lib/timetracker/mis-acciones";
import { TripPanel, type Viaje } from "@/components/timetracker/TripPanel";
import { MenuDeAcciones, type OpcionDelMenu } from "@/components/MenuDeAcciones";
import { esMultiTienda, claveTiendaDelDia, tiendaDelDiaDesde, valorTiendaDelDia } from "@/lib/timetracker/multitienda";
import { tiendasParaCambiar, tiendasQueOfreceElFichaje } from "@/lib/timetracker/fichaje-en-tienda";

/**
 * Fichar, dentro de Registrar tiempo (D-125).
 *
 * Es la misma pregunta que el cronómetro —¿estoy trabajando y cuánto llevo?— así que va en la
 * misma plantilla y no en otra pantalla. Un paso antes mandaba al presencial a la app de
 * fichaje; eso funcionaba pero dejaba dos sitios donde trabajar, y el objetivo es retirar esa
 * app entera.
 *
 * **Lo que se conserva del original, porque no es adorno:**
 *
 *   · La ubicación es OBLIGATORIA y la manda el navegador en cada fichaje. El servidor decide
 *     si estás dentro del sitio, no el cliente: por eso se envían coordenadas y no un "sí".
 *   · La foto se sube al mismo bucket y con la misma forma de ruta que antes
 *     (`empresa/persona/hora.jpg`). Cambiarla habría dejado ciega a la vista de Fotos (D-109),
 *     que las busca justo ahí.
 *   · Se comprime antes de subir: una foto de móvil son 8–12 MB y con mala cobertura se queda
 *     colgada. Y la subida lleva su propio límite de 30 s, porque no trae ninguno de serie —
 *     ese fue el "hice la foto y no pasó nada" del original.
 *   · Si el servidor pide un motivo (fuera del sitio, sin turno, en otra tienda) se pregunta y
 *     se reenvía. Sin eso, un fichaje fuera de la geocerca fallaría sin explicar por qué.
 *
 * Trae también lo que la pantalla vieja enseñaba nada más entrar: el turno de hoy, la semana
 * programada, el almuerzo y las salidas del sitio. Los viajes de vehículo entraron después
 * (D-136, TripPanel, más abajo).
 *
 * D-206: pasa del idioma del hub (usePrefs) al de Time Tracker (useT, claves emp.punch.*), como el
 * resto de Registrar tiempo. Los motivos siguen siendo pares en/es (el `value` se guarda), elegidos
 * ahora por el idioma de Time Tracker.
 *
 * **D-455 — «Voy a salir» pregunta, y la visita lleva fotos.** El botón grababa una salida con
 * el motivo `customer_visit` SIEMPRE, sin preguntar nada y sin foto. Ahora abre una ventana:
 *
 *   · **¿Vas a visitar a un cliente? → Sí.** Empieza un viaje con ese motivo (personal si no
 *     tiene vehículo de la empresa asignado: nada que rellenar) y bajo el reloj queda, mientras
 *     dure, el botón **📷 Tomar foto**: de un toque, cuantas veces quiera. Cada foto es una
 *     parada (`logStop` con `photoPath`): hora del servidor, GPS, dirección. No hay almacén nuevo.
 *   · **→ No.** Se pregunta por qué sale —los demás motivos del enumerado— y se graba la salida
 *     de siempre (`startLeave`), ya con el motivo verdadero.
 *
 * Por eso el viaje se carga AQUÍ (`getMyTrip`) y se le pasa a TripPanel: el botón de foto y el
 * panel de viajes hablan del mismo viaje.
 *
 * **D-489 — la vista del empleado, y el vehículo.** (1) La ventana de «Voy a salir» pregunta
 * ANTES que nada «¿vehículo personal o de la empresa?» (PreguntaDeVehiculo), a todos; con el de la
 * empresa pide el cuentakilómetros, con el personal nada (`planDeSalida`). La pregunta de la
 * visita y el panel de viajes siguen. (2) Al empleado, debajo del reloj, solo le quedan «Mi
 * horario» y «Notas del día»: la tarjeta «Turno de hoy · Esta semana de pago» se va, y «Mi
 * boletín» y «Fichajes de hoy» se mudan a «Mi semana». El admin lo sigue viendo todo aquí
 * (`seccionesDeFichar`).
 *
 * **D-517 — el admin, con «Mis acciones ▾»; el empleado, sin el contador.** (1) El dueño: «in the clock
 * in the personal actions buttons for the admin goes into a dropdown». Para el admin, los botones de
 * esta tarjeta (entrada, salida, almuerzo, voy a salir, foto, ya volví) van en un solo desplegable, el
 * mismo `MenuDeAcciones` de la ficha de Entregas (D-497); QUÉ opciones hay lo decide
 * `accionesPersonales` con las mismas condiciones que los botones, y cada opción llama a la MISMA
 * función que su botón (`hacer`). La pastilla dice el estado que antes llevaban los botones
 * («Almorzando desde 12:00», `estadoDelFichaje`). El empleado y el gerente, con sus botones de siempre.
 * (2) El dueño, mirando la de un empleado: «quita el tiempo y solo deja clock in y not active, no
 * queremos que miren el tiempo». El contador grande («0:00:00») solo lo ve el admin
 * (`secciones.contador`). Es el número de ESTA tarjeta, no el cronómetro de D-470, que no se toca.
 */

/**
 * Los motivos que se ofrecen cuando el servidor pide uno (D-159 los traduce).
 *
 * El `value` es lo que se guarda y **no se traduce jamás**: es la clave con la que la
 * oficina agrupa y cuenta después. Lo que cambia de idioma es solo lo que se lee.
 *
 * Y esta es la lista que más falta hacía traducir de toda la app: se le pregunta a alguien
 * por qué está fichando fuera de su sitio, de pie, con el teléfono en la mano y con prisa.
 * Si no entiende las opciones, elige "Other" — y entonces el dato que la oficina quería no
 * existe.
 */
const MOTIVOS: Record<string, { value: string; en: string; es: string }[]> = {
  offsite: [
    { value: "customer_visit", en: "Visiting a customer", es: "Visitando a un cliente" },
    { value: "delivery", en: "On a delivery", es: "En una entrega" },
    { value: "moving_between_stores", en: "Moving between stores", es: "Yendo de una tienda a otra" },
    { value: "personal_emergency", en: "Personal emergency", es: "Emergencia personal" },
    { value: "other", en: "Other", es: "Otro" },
  ],
  unscheduled: [
    { value: "covering_shift", en: "Covering a shift", es: "Cubriendo un turno" },
    { value: "asked_to_come_in", en: "Asked to come in", es: "Me pidieron venir" },
    { value: "picking_up_extra", en: "Picking up extra hours", es: "Tomando horas extra" },
    { value: "forgot_on_schedule", en: "I should be on the schedule", es: "Yo debería estar en el horario" },
    { value: "other", en: "Other", es: "Otro" },
  ],
  other_site: [
    { value: "visiting_site", en: "Visiting another site", es: "Visitando otro sitio" },
    { value: "helping_store", en: "Helping another store", es: "Ayudando en otra tienda" },
    { value: "delivery_pickup", en: "Delivery or pickup", es: "Entrega o recolección" },
    { value: "covering_shift", en: "Covering a shift", es: "Cubriendo un turno" },
    { value: "other", en: "Other", es: "Otro" },
  ],
};

/** Los motivos de «voy a salir» cuando NO es una visita. Qué valores son lo decide visitas.ts. */
const MOTIVO_DE_SALIDA: Record<MotivoDeSalida, { en: string; es: string }> = {
  delivery: { en: "On a delivery", es: "En una entrega" },
  picking_up_supplies: { en: "Picking up supplies", es: "Recogiendo material" },
  moving_between_stores: { en: "Moving between stores", es: "Yendo de una tienda a otra" },
  personal_emergency: { en: "Personal emergency", es: "Emergencia personal" },
  other: { en: "Other", es: "Otro" },
};

type Dia = Extract<Awaited<ReturnType<typeof getMyDay>>, { ok: true }>;

const hhmm = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: APP_SETTINGS.timeZone /* G-25: la zona del ajuste, no America/Chicago a pelo */ });
const horas = (min: number) => `${Math.floor(min / 60)}h ${String(min % 60).padStart(2, "0")}m`;

export function PunchPanel() {
  const t = useT();
  const { me, tiendas } = useData();
  // Reales o de práctica (modo capacitación, D-490): la pantalla es la misma, cambia a quién se llama.
  // La foto, también: en práctica no sale del equipo (el nombre se queda, es el mismo paso de siempre).
  const {
    clockIn, clockOut, getMyDay, startLeave, endLeave, getMyTrip, startTrip, endTrip, logStop, finishStop,
    subirFoto: subirFotoDeFichaje,
  } = useAccionesDeFichar();
  const secciones = seccionesDeFichar({ esAdmin: esAdminDeTt(me.role) });
  // El admin, con sus acciones en «Mis acciones ▾»; el empleado y el gerente, con botones (D-517).
  const enMenu = accionesEnMenu(me.role);
  const lang = getLang(); // useT() ya fuerza el re-render al cambiar el idioma
  const [d, setD] = useState<Dia | null>(null);
  // El viaje abierto (o no) de quien mira. Lo comparten el botón de foto y TripPanel.
  const [viaje, setViaje] = useState<Viaje | null>(null);
  // La ventana de «voy a salir»: primero la pregunta, y si dice que no, el motivo.
  const [salida, setSalida] = useState<null | "pregunta" | "motivo">(null);
  // La respuesta a «¿vehículo personal o de la empresa?» (D-489). Desde D-524 nace en «personal», y vuelve a «personal» al
  // salir. El dueño, 2026-10-11: «in time tracker personal vehicle should be in default when chossing a car to go out».
  const [vehiculo, setVehiculo] = useState<Vehiculo | null>(VEHICULO_POR_DEFECTO);
  const [vehiculoId, setVehiculoId] = useState<string | null>(null);
  const [odoSalida, setOdoSalida] = useState("");
  const [motivoSalida, setMotivoSalida] = useState<MotivoDeSalida>(MOTIVOS_DE_SALIDA[0]);
  const [notaSalida, setNotaSalida] = useState("");
  const [notaFoto, setNotaFoto] = useState("");
  const fotoVisitaRef = useRef<HTMLInputElement>(null);
  const [cargando, setCargando] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<null | "in" | "out">(null);
  const [paso, setPaso] = useState<string>("");
  const [pideMotivo, setPideMotivo] = useState<null | "offsite" | "unscheduled" | "other_site">(null);
  // Varios motivos, no uno (D-163). Un Set no: el ORDEN importa —el primero es el que se
  // guarda en `reason` y el que sale en los informes viejos— y un Set no promete ninguno.
  const [motivos, setMotivos] = useState<string[]>([]);
  // La nota, solo cuando se marca "otro": es justo el caso en que la etiqueta no dice nada.
  const [notaMotivo, setNotaMotivo] = useState("");
  const [ahora, setAhora] = useState(Date.now());
  const fotoRef = useRef<HTMLInputElement>(null);
  const pendiente = useRef<"in" | "out" | null>(null);

  // --- La tienda del fichaje (350, 2026-11-25) --------------------------------------------------------------
  // Quien va en VARIAS tiendas elige en cuál ficha, arriba del botón de entrada. Se recuerda por persona y
  // fecha, igual que lo hacía el cronómetro (`claveTiendaDelDia`); otro día no se arrastra. Sin la columna en
  // la base (`d.tiendaDisponible`), no hay selector: se ficha como siempre.
  const multiTienda = esMultiTienda(me);
  const tiendasDeFichar = tiendasQueOfreceElFichaje(me, tiendas);
  const [tiendaElegida, setTiendaElegida] = useState<string>(() => {
    try { return tiendaDelDiaDesde(localStorage.getItem(claveTiendaDelDia(me.id)), dateISO(new Date())) ?? ""; } catch { return ""; }
  });
  // Solo cuenta una tienda que siga en la lista (una desactivada desde que se eligió no vale).
  const tiendaValida = tiendasDeFichar.some((s) => s.id === tiendaElegida) ? tiendaElegida : "";
  useEffect(() => {
    if (!tiendaValida) return;
    try { localStorage.setItem(claveTiendaDelDia(me.id), valorTiendaDelDia(dateISO(new Date()), tiendaValida)); } catch { /* sin almacén: vale mientras la pantalla esté abierta */ }
  }, [tiendaValida, me.id]);
  // «Cambiar tienda»: la ventana de confirmación, la tienda nueva y la que se pasará a elegir cuando salga el fichaje.
  const [cambiando, setCambiando] = useState(false);
  const [tiendaNueva, setTiendaNueva] = useState("");
  const tiendaPendienteDeCambio = useRef<string | null>(null);
  const [avisoDeCambio, setAvisoDeCambio] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [res, v] = await Promise.all([getMyDay(), getMyTrip()]);
    const aviso = res.ok ? null : claveDeAviso(res.message);
    if (!res.ok) setErr(aviso ? t(aviso) : res.message); else { setErr(null); setD(res); }
    // El viaje es accesorio: si no se pudo leer, se ficha igual y el panel de viajes no sale.
    setViaje(v.ok ? v : null);
    setCargando(false);
  }, [getMyDay, getMyTrip, t]);

  useEffect(() => { void load(); }, [load]);
  // El contador de "llevo trabajando" tiene que moverse solo; si no, parece parado. Solo hay contador
  // para el admin (D-517): sin él no hay nada que repintar cada segundo.
  const conContador = secciones.contador;
  useEffect(() => {
    if (!conContador) return;
    // Sin segundos en pantalla (D-755), basta con moverlo cada 15 s: el minuto nunca llega con más de 15 s de retraso
    // y el panel deja de repintarse 60 veces por minuto.
    const i = setInterval(() => setAhora(Date.now()), 15000);
    return () => clearInterval(i);
  }, [conContador]);

  /** Coordenadas del navegador. Sin ellas no se ficha: el servidor las exige. */
  function ubicacion(): Promise<{ lat: number; lng: number; accuracy?: number }> {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error(t("emp.punch.noGeo")));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => reject(new Error(t("emp.punch.geoRequired"))),
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
      );
    });
  }

  /**
   * La misma posición, pero sin exigirla: salir a comer y volver no fichan, así que un GPS que
   * falla o tarda no puede bloquearlos. Se apunta lo que haya (o nada) y la excepción se graba
   * igual; Auditoría → Fotos enseña "sin ubicación" cuando no hubo. Ocho segundos y no
   * quince: quien pulsa "salgo a comer" no espera como quien ficha.
   */
  async function ubicacionOpcional(): Promise<{ lat: number; lng: number } | undefined> {
    if (!navigator.geolocation) return undefined;
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
        () => resolve(undefined),
        { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
      );
    });
  }

  async function subeFoto(file: File): Promise<string | null> {
    if (!d) return null;
    setPaso(t("emp.punch.uploading"));
    const r = await subirFotoDeFichaje(file, { companyId: d.companyId, userId: d.userId });
    if (r.ok) return r.path;
    setErr(r.motivo === "timeout" ? t("emp.punch.photoTimeout") : r.message);
    return null;
  }

  async function ficha(accion: "in" | "out", photoPath?: string, razones?: string[], nota?: string) {
    setErr(null);
    setAvisoDeCambio(null);
    setOcupado(accion);
    try {
      setPaso(t("emp.punch.gettingLocation"));
      const geo = await ubicacion();
      setPaso(accion === "in" ? t("emp.punch.clockingIn") : t("emp.punch.clockingOut"));
      if (accion === "in") {
        // La tienda solo se manda si la base ya la tiene; si no, se ficha como siempre (el servidor la ignora).
        const storeId = multiTienda && d?.tiendaDisponible ? tiendaValida : undefined;
        const res: ClockInResult = await clockIn({ ...geo, photoPath, reasons: razones, note: nota || undefined, storeId });
        if (!res.ok) {
          if (res.code === "needs_reason") { setPideMotivo(res.context); setOcupado(null); setPaso(""); return; }
          if (res.code === "already_open") { await load(); setOcupado(null); setPaso(""); return; }
          if (res.code === "tienda_requerida") setErr(t("emp.punch.storeRequired"));
          else if (res.code === "tienda_no_permitida") setErr(t("emp.punch.storeNotAllowed"));
          else setErr(res.message);
        }
      } else {
        if (!d?.open) return;
        // Un «Cambiar tienda» es salida + entrada: la tienda nueva se elige al volver a fichar, con la salida ya hecha.
        const siguiente = tiendaPendienteDeCambio.current;
        tiendaPendienteDeCambio.current = null;
        const deDonde = d.open.tienda ?? "";
        const res = await clockOut(d.open.id, { ...geo, photoPath });
        if (!res.ok) setErr(res.message);
        else if (siguiente) {
          setTiendaElegida(siguiente);
          const aDonde = tiendas.find((s) => s.id === siguiente)?.name ?? "";
          setAvisoDeCambio(t("emp.punch.changeStoreDone", { from: deDonde, to: aDonde }));
        }
      }
      setPideMotivo(null);
      setMotivos([]);
      setNotaMotivo("");
      await load();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setOcupado(null);
      setPaso("");
    }
  }

  /** Acciones que no fichan (almuerzo, salidas): sin foto, y la ubicación si la hay (ubicacionOpcional). */
  async function corre(fn: () => Promise<{ ok: boolean; message?: string }>) {
    setErr(null);
    setOcupado("in");
    const res = await fn();
    setOcupado(null);
    if (!res.ok) { setErr(res.message ?? t("emp.punch.saveFail")); return; }
    await load();
  }

  /**
   * Una foto con su hora y su sitio. Es una PARADA del viaje abierto: `logStop` ya guarda foto,
   * hora del servidor, GPS, dirección y millas — no hay almacén nuevo. `cerrar` la deja cerrada
   * al momento: una foto suelta es un instante, no una estancia, y una parada abierta bloquearía
   * el almuerzo y el cierre del viaje. (`finishStop` cierra la ÚLTIMA abierta, que es esta.)
   *
   * Sin foto subida no se guarda nada: aquí la foto ES el registro, no un adjunto del fichaje.
   */
  async function guardaFoto(file: File, etiqueta: string, cerrar: boolean): Promise<{ ok: true } | { ok: false; message: string }> {
    if (!d) return { ok: false, message: t("emp.punch.saveFail") };
    setOcupado("in");
    try {
      setPaso(t("emp.punch.uploading"));
      const subida = await subirFotoDeFichaje(file, { companyId: d.companyId, userId: d.userId });
      if (!subida.ok) return { ok: false, message: subida.motivo === "timeout" ? t("emp.punch.photoTimeout") : subida.message };
      setPaso(t("emp.punch.gettingLocation"));
      const geo = await ubicacionOpcional();
      setPaso(t("emp.visit.saving"));
      const r = await logStop({ label: etiqueta, photoPath: subida.path, ...geo });
      if (!r.ok) return { ok: false, message: r.message };
      // La foto ya está guardada: si cerrar la parada falla, se dice, pero no se da por perdida.
      const cierre = cerrar ? await finishStop({ ...geo }) : null;
      await load();
      if (cierre && !cierre.ok) setErr(cierre.message);
      return { ok: true };
    } catch (e) {
      return { ok: false, message: (e as Error).message };
    } finally {
      setOcupado(null);
      setPaso("");
    }
  }

  /** El botón 📷 de la visita: la cámara ya se cerró. Sin fichero (canceló) no pasa nada. */
  async function alTomarFotoDeVisita(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErr(null);
    const r = await guardaFoto(file, etiquetaDeFoto(notaFoto, t("emp.visit.photoLabel")), true);
    if (r.ok) setNotaFoto(""); else setErr(r.message);
  }

  const flota = viaje?.vehicles ?? [];
  // El vehículo de la empresa que sale elegido si no ha tocado el selector: el asignado, o el primero.
  const vehiculoIdEfectivo = vehiculoId ?? vehiculoDeEmpresaPorDefecto(viaje?.currentVehicleId, flota);
  const planDe = (visita: boolean) => planDeSalida({
    vehiculo, vehicleId: vehiculoIdEfectivo, odometro: odoSalida, visita, motivo: motivoSalida, nota: notaSalida,
  });
  const planVisita = planDe(true);

  /** Graba lo que diga el plan: un viaje (visita, o cualquier salida en vehículo de la empresa) o la salida de siempre. */
  async function grabaSalida(plan: PlanDeSalida) {
    if (!plan.ok) return;
    setSalida(null);
    if (plan.accion === "viaje") {
      const v = plan.viaje;
      await corre(async () => startTrip({ kind: viaje?.mode ?? "sales", ...v, ...(await ubicacionOpcional()) }));
    } else {
      const { reason, note } = plan.salida;
      await corre(async () => startLeave({ reason, note, geo: await ubicacionOpcional() }));
    }
    setVehiculo(VEHICULO_POR_DEFECTO);
    setVehiculoId(null);
    setOdoSalida("");
    setNotaSalida("");
  }

  /** «¿Vas a visitar a un cliente?» → Sí. */
  async function empiezaVisita() {
    await grabaSalida(planDe(true));
  }

  /** → No: con el motivo que diga. En su vehículo, la salida de siempre (`startLeave`); en el de la empresa, un viaje. */
  async function saleSinVisita() {
    await grabaSalida(planDe(false));
  }

  /** La cámara se abre primero; el fichaje va después, con la foto ya subida. El admin, sin cámara (D-539). */
  function pide(accion: "in" | "out") {
    if (!fichaConFoto(me.role)) {
      void ficha(accion);
      return;
    }
    pendiente.current = accion;
    fotoRef.current?.click();
  }

  async function alElegirFoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    const accion = pendiente.current;
    pendiente.current = null;
    if (!accion) return;
    setOcupado(accion);
    // Sin foto se sigue fichando: la hora y el sitio son lo que se paga, y perder el fichaje
    // por una cámara que no abrió sería peor que quedarse sin la foto.
    const path = file ? await subeFoto(file) : undefined;
    await ficha(accion, path ?? undefined);
  }

  if (cargando) return <div className="card"><div className="hint">{t("emp.punch.loading")}</div></div>;
  if (!d) return <div className="card"><div className="banner err">{err ?? t("emp.punch.dayFail")}</div></div>;

  const dentro = !!d.open;
  // El selector de tienda y «Cambiar tienda»: solo quien va en varias, y solo si la base ya tiene la columna (350).
  const conTienda = multiTienda && d.tiendaDisponible;
  const fila = filaDeSalida({ descansoAbierto: !!d.leave, viajeAbierto: !!viaje?.trip });
  const llevo = d.open ? Math.max(0, Math.floor((ahora - Date.parse(d.open.clockInAt)) / 1000)) : 0;

  // Lo que hace cada acción, escrito UNA vez (D-517): lo llaman los botones del empleado y las
  // opciones de «Mis acciones ▾» del admin. Así el menú no puede hacer otra cosa que el botón.
  const hacer: Record<AccionPersonal, () => void> = {
    entrar: () => pide("in"),
    salir: () => pide("out"),
    terminarDescanso: () => void corre(async () => endLeave(d.leave!.id, await ubicacionOpcional())),
    foto: () => fotoVisitaRef.current?.click(),
    yaVolvi: () => void corre(async () => endTrip({ ...(await ubicacionOpcional()) })),
    almuerzo: () => void corre(async () => startLeave({ reason: "lunch", geo: await ubicacionOpcional() })),
    // Ya no graba nada al pulsarlo: abre la ventana que pregunta (D-455).
    voySalir: () => setSalida("pregunta"),
  };

  // El admin: qué acciones hay ahora (las mismas condiciones que los botones) y qué dice su pastilla.
  const jornada = { dentro, pideMotivo: !!pideMotivo, descanso: d.leave, viaje: viaje?.trip ?? null };
  const estado = estadoDelFichaje({ entrada: d.open?.clockInAt ?? null, descanso: d.leave, viaje: viaje?.trip ?? null });
  const misAcciones: OpcionDelMenu[] = accionesPersonales(jornada).map((a) => {
    const x = textoDeAccion(a, jornada);
    return {
      id: a,
      texto: (x.icono ? x.icono + " " : "") + t(x.clave) + (x.hora ? " · " + hhmm(x.hora) : ""),
      peligro: x.peligro,
      // Como los botones: mientras se guarda lo último, nada se pulsa (y el motivo sale en el title).
      // Entrar, con tienda que elegir y ninguna elegida, no se puede (350): el motivo sale en el title.
      deshabilitada: ocupado ? t("emp.menu.busy")
        : (a === "entrar" && conTienda && !tiendaValida) ? t("emp.punch.storeRequired")
        : null,
      alPulsar: hacer[a],
    };
  });

  return (
    <>
      <div className="card">
        <div className="between">
          <h2 style={{ margin: 0 }}>{dentro ? t("emp.punch.onClock") : t("emp.punch.clockIn")}</h2>
          {/* El admin: la pastilla dice lo que antes decían los botones que ahora van en el menú
              («Almorzando desde 12:00»). El empleado, la de siempre. */}
          {enMenu
            ? <span className={"pill " + estado.tono}>
                {estado.icono ? estado.icono + " " : ""}{estado.desde ? t(estado.clave, { time: hhmm(estado.desde) }) : t(estado.clave)}
              </span>
            : dentro
            ? <span className="pill on">{t("emp.punch.since")} {hhmm(d.open!.clockInAt)}</span>
            : <span className="pill wait">{t("emp.punch.notClockedIn")}</span>}
        </div>

        {/* El contador, solo el admin (D-517): al empleado el dueño no quiere enseñarle el tiempo. */}
        {secciones.contador && (
          <div style={{ fontSize: 40, fontWeight: 800, letterSpacing: 1, margin: "8px 0" }}>
            {dentro ? fmtClockSinSegundos(llevo) : "0:00"}
          </div>
        )}

        {err && <div className="banner err">{err}</div>}
        {paso && <div className="hint">{paso}</div>}

        {/* La tienda del fichaje (350): quien va en varias elige dónde ficha, antes de entrar; ya dentro, ve su
            tienda y puede cambiarla. El cambio es salida + entrada: no reescribe las horas ya trabajadas. */}
        {conTienda && !dentro && (
          <div style={{ marginTop: 10 }}>
            <label>{t("emp.punch.storeLabel")}</label>
            <select value={tiendaValida} disabled={!!ocupado} onChange={(e) => setTiendaElegida(e.target.value)}>
              <option value="">{t("emp.punch.pickStore")}</option>
              {tiendasDeFichar.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="hint">{t("emp.punch.storeHint")}</div>
          </div>
        )}
        {conTienda && dentro && (
          <div className="row" style={{ marginTop: 6, alignItems: "center" }}>
            {d.open?.tienda && <span className="small">{t("emp.punch.storeNow", { store: d.open.tienda })}</span>}
            {!cambiando && (
              <button className="btn-ghost btn-sm" disabled={!!ocupado}
                onClick={() => { setTiendaNueva(tiendasParaCambiar(me, tiendas, d.open?.tiendaId)[0]?.id ?? ""); setCambiando(true); }}>
                {t("emp.punch.changeStore")}
              </button>
            )}
          </div>
        )}
        {conTienda && dentro && cambiando && (
          <div className="box" style={{ marginTop: 10 }}>
            <label>{t("emp.punch.changeStoreTitle")}</label>
            <select value={tiendaNueva} onChange={(e) => setTiendaNueva(e.target.value)}>
              {tiendasParaCambiar(me, tiendas, d.open?.tiendaId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="hint">{t("emp.punch.changeStoreAsk", { from: d.open?.tienda ?? "" })}</div>
            <div className="row" style={{ marginTop: 10 }}>
              <button disabled={!tiendaNueva || !!ocupado}
                onClick={() => { tiendaPendienteDeCambio.current = tiendaNueva; setCambiando(false); pide("out"); }}>
                {t("emp.punch.changeStoreConfirm")}
              </button>
              <button className="btn-ghost" onClick={() => setCambiando(false)}>{t("common.cancel")}</button>
            </div>
          </div>
        )}
        {avisoDeCambio && <div className="banner info">{avisoDeCambio}</div>}

        {pideMotivo ? (
          <div className="box" style={{ marginTop: 10 }}>
            <label>
              {pideMotivo === "offsite" ? t("emp.punch.whyOffsite")
                : pideMotivo === "unscheduled" ? t("emp.punch.whyUnscheduled")
                : t("emp.punch.whyOtherSite")}
            </label>
            {/* Casillas y no un desplegable (D-163).
                ---------------------------------------------------------------
                Un <select> obliga a elegir UNO, y el 72 % de los fichajes fuera
                de radio acababan en "otro" — que es lo que se marca cuando sales
                por dos cosas a la vez y solo te dejan decir una. Marcando varias
                se puede decir lo que de verdad pasó: iba a una entrega Y de paso
                pasé por la otra tienda.

                Además una casilla se toca de pie y con guantes; una lista
                desplegable, en un móvil, es un menú del sistema encima de todo.

                Se puede marcar una sola: nada obliga a marcar más. */}
            <div className="motivos">
              {MOTIVOS[pideMotivo].map((m) => {
                const puesto = motivos.includes(m.value);
                return (
                  <label key={m.value} className={"motivo" + (puesto ? " on" : "")}>
                    <input
                      type="checkbox"
                      checked={puesto}
                      onChange={() => setMotivos((ms) =>
                        // Se quita donde estaba, o se añade AL FINAL: así el primero que se
                        // marcó sigue siendo el primero, y es el que va a `reason`.
                        puesto ? ms.filter((x) => x !== m.value) : [...ms, m.value])}
                    />
                    {lang === "es" ? m.es : m.en}
                  </label>
                );
              })}
            </div>

            {/* "Otro" sin explicación no es un dato, es un hueco con nombre. Si se marca,
                se pregunta — sin obligar: es mejor un fichaje con "otro" pelado que un
                fichaje que no ocurre porque alguien no sabía qué escribir. */}
            {motivos.includes("other") && (
              <input
                style={{ marginTop: 8 }}
                value={notaMotivo}
                onChange={(e) => setNotaMotivo(e.target.value)}
                placeholder={t("emp.punch.whatHappened")}
              />
            )}

            <div className="row" style={{ marginTop: 10 }}>
              <button disabled={!motivos.length || !!ocupado || (!!conTienda && !tiendaValida)}
                onClick={() => ficha("in", undefined, motivos, notaMotivo)}>
                {t("emp.punch.clockIn")}
              </button>
              <button className="btn-ghost" onClick={() => { setPideMotivo(null); setMotivos([]); setNotaMotivo(""); }}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : !enMenu && (
          // Sin el contador encima (el empleado), un poco más de aire bajo la pastilla.
          <div className="row" style={{ marginTop: secciones.contador ? 6 : 12 }}>
            {dentro
              ? <button className="btn-danger" disabled={!!ocupado} onClick={hacer.salir}>
                  {ocupado === "out" ? "…" : t("emp.punch.clockOut")}
                </button>
              : <button disabled={!!ocupado || (!!conTienda && !tiendaValida)} onClick={hacer.entrar}>
                  {ocupado === "in" ? "…" : t("emp.punch.clockIn")}
                </button>}
          </div>
        )}

        {/* El admin: todas sus acciones personales en un solo «Mis acciones ▾» (D-517), el menú de la
            ficha de Entregas (D-497). Las mismas que los botones de abajo, y cada una hace lo mismo. */}
        {enMenu && misAcciones.length > 0 && (
          // A la derecha: el menú se abre alineado con el borde derecho de su botón (D-497), y así cae
          // debajo de él, dentro de la tarjeta, y no asomando por la izquierda.
          <div className="row" style={{ marginTop: 6, justifyContent: "flex-end" }}>
            <MenuDeAcciones rotulo={t("emp.menu.mine")} opciones={misAcciones} className="btn" />
          </div>
        )}

        {/* Almuerzo y salidas del sitio: solo tienen sentido estando dentro, así que no se
            dibujan a quien no ha fichado — un botón que va a fallar es peor que no estar. */}
        {!enMenu && dentro && (
          <div className="row" style={{ marginTop: 10 }}>
            {fila === "descanso" && d.leave ? (
              <button className="btn-warn" disabled={!!ocupado} onClick={hacer.terminarDescanso}>
                {d.leave.reason === "lunch" ? t("emp.punch.endLunch") : t("emp.punch.imBack")} · {hhmm(d.leave.leftAt)}
              </button>
            ) : fila === "visita" && viaje?.trip ? (
              <>
                {/* El botón de foto, visible TODO el rato que dure la salida (D-455): se toca
                    cuando quiera y cuantas veces quiera; cada toque abre la cámara. */}
                <button disabled={!!ocupado} onClick={hacer.foto}>
                  📷 {t("emp.visit.takePhoto")}
                </button>
                {seCierraDeUnToque(viaje.trip) && (
                  <button className="btn-warn" disabled={!!ocupado} onClick={hacer.yaVolvi}>
                    {t("emp.punch.imBack")} · {hhmm(viaje.trip.startedAt)}
                  </button>
                )}
                <button className="btn-ghost" disabled={!!ocupado} onClick={hacer.almuerzo}>
                  🍽 {t("emp.punch.startLunch")}
                </button>
              </>
            ) : (
              <>
                <button className="btn-warn" disabled={!!ocupado} onClick={hacer.almuerzo}>
                  🍽 {t("emp.punch.startLunch")}
                </button>
                {/* Ya no graba nada al pulsarlo: abre la ventana que pregunta (D-455). */}
                <button className="btn-ghost" disabled={!!ocupado} onClick={hacer.voySalir}>
                  🚚 {t("emp.punch.goingOut")}
                </button>
              </>
            )}
          </div>
        )}

        {dentro && fila === "visita" && viaje?.trip && (
          <div style={{ marginTop: 8 }}>
            <input value={notaFoto} onChange={(e) => setNotaFoto(e.target.value)} placeholder={t("emp.visit.notePh")} />
            <div className="hint">
              {t("emp.visit.hint", { n: viaje.stops.length })}
              {!seCierraDeUnToque(viaje.trip) && <> {t("emp.visit.endBelow")}</>}
            </div>
            {/* D-811: con la visita abierta, Quote Builder desde aquí mismo. Es lo único de fuera del Time Tracker que
                un teléfono aprobado puede abrir, y solo mientras dura la visita; el dueño: «les va a dar acceso ahí
                mismo en el time tracker a abrir el quote builder para que puedan hacer cosas a los clientes». */}
            <a className="btn btn-sm" href="/estimator" data-accion="abrir-quote-builder" style={{ marginTop: 8, display: "inline-block" }}>
              🧮 Quote Builder
            </a>
          </div>
        )}

        {/* La cámara de las fotos de visita. Aparte de la del fichaje: aquella ficha al volver. */}
        <input ref={fotoVisitaRef} type="file" accept="image/*" capture="environment" hidden onChange={alTomarFotoDeVisita} />

        {/* capture="environment" abre la cámara trasera directamente en el móvil; en un
            ordenador es un selector de fichero normal. */}
        <input ref={fotoRef} type="file" accept="image/*" capture="environment" hidden onChange={alElegirFoto} />
      </div>

      {/* El turno de hoy y la semana programada. Es la pregunta que se hace cualquiera nada
          más entrar —¿a qué hora salgo y cuánto llevo de lo mío?— y estaba solo en la app de
          fichaje. */}
      {/* Solo el admin (D-489): al empleado el dueño le quitó «Esta semana de pago». */}
      {secciones.semanaDePago && (d.shift || d.scheduledMinutes > 0) && (
        <div className="card">
          <div className="between">
            <span className="muted">{t("emp.punch.todayShift")}</span>
            <strong>{d.shift ? `${d.shift.start.slice(0, 5)} – ${d.shift.end.slice(0, 5)}` : "—"}</strong>
          </div>
          {d.shift && (d.shift.lunch > 0 || d.shift.site) && (
            <div className="small muted" style={{ textAlign: "right" }}>
              {d.shift.lunch > 0 ? t("emp.punch.lunchMin", { m: d.shift.lunch }) : ""}
              {d.shift.lunch > 0 && d.shift.site ? " · " : ""}
              {d.shift.site ?? ""}
            </div>
          )}
          <div className="between" style={{ marginTop: 6 }}>
            <span className="muted">
              {t("emp.punch.payWeek")}
              <span className="small muted" style={{ display: "block", fontWeight: 400 }}>
                {d.periodStart} → {d.periodEnd} {t("emp.punch.friThu")}
              </span>
            </span>
            <strong>
              {horas(d.weekMinutes)} / {horas(d.scheduledMinutes)}
            </strong>
          </div>
          <div className="small muted" style={{ textAlign: "right" }}>
            {d.scheduledDays === 1 ? t("emp.punch.dayScheduled", { n: d.scheduledDays }) : t("emp.punch.daysScheduled", { n: d.scheduledDays })}
          </div>
        </div>
      )}

      <TripPanel
        d={viaje}
        recargar={load}
        ubicacion={ubicacionOpcional}
        fotoDeParada={(file, etiqueta) => guardaFoto(file, etiqueta, false)}
      />

      {salida && (
        <Modal title={`🚚 ${t("emp.punch.goingOut")}`} onClose={() => setSalida(null)} maxWidth={440}>
          {salida === "pregunta" ? (
            <>
              {/* Primero el vehículo (D-489), a todos: personal → nada más; empresa → vehículo y
                  cuentakilómetros. Sin contestar, ni «Sí» ni «No» siguen (planDeSalida). */}
              <PreguntaDeVehiculo
                nombre="vehiculo-salida"
                valor={vehiculo} onValor={setVehiculo}
                vehiculos={flota} vehiculoId={vehiculoIdEfectivo} onVehiculoId={setVehiculoId}
                odometro={odoSalida} onOdometro={setOdoSalida}
              />
              <div className="hr" />
              <p style={{ fontSize: 18, fontWeight: 700, margin: "6px 0" }}>{t("emp.visit.ask")}</p>
              <p className="hint">{t("emp.visit.askHint")}</p>
              <div className="modal-actions">
                <button className="btn-ghost" disabled={!planDe(false).ok} onClick={() => setSalida("motivo")}>{t("emp.visit.no")}</button>
                <button disabled={!planVisita.ok || !!ocupado} onClick={empiezaVisita}>{t("emp.visit.yes")}</button>
              </div>
            </>
          ) : (
            <>
              <label>{t("emp.visit.whyOut")}</label>
              <div className="motivos">
                {MOTIVOS_DE_SALIDA.map((m) => (
                  <label key={m} className={"motivo" + (motivoSalida === m ? " on" : "")}>
                    <input type="radio" name="motivo-salida" checked={motivoSalida === m} onChange={() => setMotivoSalida(m)} />
                    {lang === "es" ? MOTIVO_DE_SALIDA[m].es : MOTIVO_DE_SALIDA[m].en}
                  </label>
                ))}
              </div>
              {motivoSalida === "other" && (
                <input style={{ marginTop: 8 }} value={notaSalida} onChange={(e) => setNotaSalida(e.target.value)} placeholder={t("emp.punch.whatHappened")} />
              )}
              <div className="modal-actions">
                <button className="btn-ghost" onClick={() => setSalida("pregunta")}>{t("emp.visit.backToAsk")}</button>
                <button disabled={!planDe(false).ok || !!ocupado} onClick={saleSinVisita}>{t("emp.punch.goingOut")}</button>
              </div>
            </>
          )}
        </Modal>
      )}

      <MySections boletin={secciones.boletin} />

      {/* «Fichajes de hoy»: aquí solo para el admin; al empleado le sale en «Mi semana» (D-489). */}
      {secciones.fichajesDeHoy && <FichajesDeHoy d={d} cifras />}
    </>
  );
}
