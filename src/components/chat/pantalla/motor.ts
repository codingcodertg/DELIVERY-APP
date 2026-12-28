import type { FuenteDelChat } from "@/lib/chat/contrato";
import {
  BITS_POR_SEGUNDO, CADUCA_MS, CUADROS_POR_SEGUNDO, LATIDO_MS, MAXIMO_MIRANDO, RELEVO_SE_REUSA_MS, STUN, empezoAntes, type Dato, type SenalDePantalla,
} from "@/lib/chat/pantalla";

/**
 * Compartir pantalla: lo que presenta o mira ESTA página. Sin React. Uno por página, y vive fuera de la pantalla del chat a
 * propósito: quien comparte se va a Órdenes o a Clientes a enseñar algo, y tiene que seguir compartiendo y pudiendo parar.
 *
 * El vídeo es de solo ida, del que presenta a cada uno que mira. No hay canal de datos con el otro: nadie puede tocar nada.
 */
export interface QuienMira { uid: string; nombre: string; pagina: string }
export interface Presento { c: string; s: string; d: number; donde: string; miran: QuienMira[] }
export type FaseDeMirar = "conectando" | "viendo" | "reconectando" | "fallo" | "termino";
export type PorQueFallo = "red" | "sin-respuesta" | "lleno";
export interface Miro { c: string; s: string; quien: string; fase: FaseDeMirar; por?: PorQueFallo; video: MediaStream | null }
export interface Abierta { c: string; s: string; quien: string; pagina: string; d: number; visto: number; relevo: string }
export type PorQuePare = "yo" | "navegador" | "otro-empezo" | "sin-permiso";
export interface EstadoDePantalla {
  presento: Presento | null;
  miro: Miro | null;
  /** Quién comparte ahora, por conversación. */
  abiertas: ReadonlyMap<string, Abierta>;
  /** Por qué dejé de compartir, si no fue con el botón. */
  pare: PorQuePare | null;
}
export type FalloAlEmpezar = "cancelado" | "no-se-pudo" | "sin-permiso" | "sin-conexion" | "ya-hay";

const ESPERA_DIRECTO_MS = 12_000;
const ESPERA_RELEVO_MS = 20_000;
/** Un corte corto se recupera solo; pasado esto se vuelve a conectar. */
const ESPERA_AL_CORTE_MS = 6_000;
const ESPERA_CANDIDATOS_MS = 2_000;
const VUELTAS_SIN_RESPUESTA = 4;
const BARRER_MS = 5_000;

export interface Piezas {
  fuente: Pick<FuenteDelChat, "pantalla">;
  captura: () => Promise<MediaStream>;
  conexion: (c: RTCConfiguration) => RTCPeerConnection;
  id: () => string;
  ahora: () => number;
}
interface ConexionConUno extends QuienMira { i: number; pc: RTCPeerConnection; corte?: ReturnType<typeof setTimeout> }

/** Espera a tener las direcciones de este aparato: así todo viaja en un solo aviso, y no en uno por dirección. */
function candidatosListos(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((ok) => {
    const fin = () => { clearTimeout(reloj); pc.removeEventListener("icegatheringstatechange", mira); ok(); };
    const mira = () => { if (pc.iceGatheringState === "complete") fin(); };
    const reloj = setTimeout(fin, ESPERA_CANDIDATOS_MS);
    pc.addEventListener("icegatheringstatechange", mira);
  });
}

export type Motor = ReturnType<typeof creaMotor>;
export function creaMotor(z: Piezas) {
  const pagina = z.id();
  let estado: EstadoDePantalla = { presento: null, miro: null, abiertas: new Map(), pare: null };
  const oyentes = new Set<() => void>();
  const pon = (x: Partial<EstadoDePantalla>) => { estado = { ...estado, ...x }; for (const f of [...oyentes]) f(); };
  const { manda } = z.fuente.pantalla;
  const calla = () => undefined;

  // ---- Escuchar: mientras la pantalla del chat esté puesta, o esta página comparta ----
  let quienesOyen = 0;
  let deja: (() => void) | null = null;
  let barrido: ReturnType<typeof setInterval> | undefined;
  const oye = (): (() => void) => {
    if (++quienesOyen === 1) {
      deja = z.fuente.pantalla.escucha((s) => { void llega(s); });
      barrido = setInterval(caducan, BARRER_MS);
    }
    let puesto = true;
    return () => {
      if (!puesto) return;
      puesto = false;
      if (--quienesOyen) return;
      deja?.(); deja = null;
      clearInterval(barrido);
      pon({ abiertas: new Map() });
    };
  };
  const caducan = () => {
    const vivas = [...estado.abiertas].filter(([, a]) => z.ahora() - a.visto < CADUCA_MS);
    if (vivas.length !== estado.abiertas.size) pon({ abiertas: new Map(vivas) });
  };
  const quitaAbierta = (c: string, s: string) => {
    if (estado.abiertas.get(c)?.s !== s) return;
    const m = new Map(estado.abiertas); m.delete(c); pon({ abiertas: m });
  };

  // ---- Presentar -----------------------------------------------------------------------------------------------------
  let video: MediaStream | null = null;
  /** Lo que firmó el servidor en el último latido: que este turno es mío, y el que da derecho al relevo. */
  let turno = { pase: "", relevo: "" };
  let latido: ReturnType<typeof setInterval> | undefined;
  let dejaDeOir: (() => void) | null = null;
  let nombres: (uid: string) => string = () => "";
  let despierta: (() => void) | null = null;
  const conexiones = new Map<string, ConexionConUno>();   // por página de quien mira
  const pintaMiran = () => { if (estado.presento) pon({ presento: { ...estado.presento, miran: [...conexiones.values()].map(({ uid, nombre, pagina: p }) => ({ uid, nombre, pagina: p })) } }); };
  const suelta = (p: string) => {
    const x = conexiones.get(p);
    if (!x) return;
    conexiones.delete(p); clearTimeout(x.corte); x.pc.close(); pintaMiran();
  };

  const late = async (x: Presento) => {
    try {
      const { miembros, d, pase, relevo: r } = await manda({ accion: "latido", c: x.c, p: pagina, pase: turno.pase });
      if (estado.presento?.s !== x.s || !miembros) return;
      if (pase && r) turno = { pase, relevo: r };
      if (d && d !== estado.presento.d) pon({ presento: { ...estado.presento, d } });   // estuve sin latir y perdí la antigüedad
      for (const [p, q] of conexiones) if (!miembros.includes(q.uid)) suelta(p);   // ya no está en la conversación
    } catch (e) {
      const codigo = (e as { codigo?: string }).codigo;
      if (estado.presento?.s === x.s && (codigo === "sin-permiso" || codigo === "no-disponible")) para("sin-permiso");
    }
  };

  /** Pide a la persona que elija. Solo empieza si la ruta la deja: si no, no se llega a enviar ni un cuadro. */
  const comparte = async (c: string, donde: string, nombreDe: (uid: string) => string): Promise<FalloAlEmpezar | null> => {
    if (estado.presento || estado.abiertas.has(c)) return "ya-hay";
    let v: MediaStream;
    try { v = await z.captura(); } catch (e) { return ["NotAllowedError", "AbortError"].includes((e as Error).name) ? "cancelado" : "no-se-pudo"; }
    const pista = v.getVideoTracks()[0];
    const tira = () => v.getTracks().forEach((x) => x.stop());
    for (const a of v.getAudioTracks()) { a.stop(); v.removeTrack(a); }
    if (!pista || pista.readyState === "ended") { tira(); return "no-se-pudo"; }
    if (estado.presento || estado.abiertas.has(c)) { tira(); return "ya-hay"; }
    pista.contentHint = "detail";   // letra nítida antes que movimiento fluido
    let x: Presento, mio: typeof turno;
    try {
      const r = await manda({ accion: "latido", c, p: pagina });
      if (!r.s || !r.d || !r.pase || !r.relevo) { tira(); return "sin-conexion"; }
      x = { c, s: r.s, d: r.d, donde, miran: [] }; mio = { pase: r.pase, relevo: r.relevo };
    } catch (e) {
      tira();
      const codigo = (e as { codigo?: string }).codigo;
      return codigo === "sin-permiso" || codigo === "no-disponible" ? "sin-permiso" : "sin-conexion";
    }
    if (pista.readyState !== "live" || estado.presento) { tira(); void manda({ accion: "cierra", c, pase: mio.pase }).catch(calla); return "no-se-pudo"; }
    turno = mio; video = v; nombres = nombreDe;
    dejaDeOir = oye();
    pista.addEventListener("ended", () => { if (estado.presento?.s === x.s) para("navegador"); });
    latido = setInterval(() => { if (estado.presento) void late(estado.presento); }, LATIDO_MS);
    despierta = sigueDespierta(z.conexion);
    pon({ presento: x, pare: null });
    return null;
  };

  const para = (por: PorQuePare = "yo") => {
    const x = estado.presento;
    if (!x) return;
    clearInterval(latido);
    for (const q of conexiones.values()) { clearTimeout(q.corte); q.pc.close(); }
    conexiones.clear();
    video?.getTracks().forEach((t) => t.stop());
    video = null;
    despierta?.(); despierta = null;
    pon({ presento: null, pare: por === "yo" ? null : por });
    void manda({ accion: "cierra", c: x.c, pase: turno.pase }).catch(calla);
    dejaDeOir?.(); dejaDeOir = null;
  };

  /** Cada persona tiene pocos al mes: la página reutiliza el suyo mientras le quede tiempo. */
  let guardado: { hasta: number; servidores: RTCIceServer[] } | null = null;
  const relevo = async (c: string, pase: string | undefined): Promise<RTCIceServer[] | null> => {
    if (guardado && z.ahora() < guardado.hasta) return guardado.servidores;
    if (!pase) return null;
    try {
      const servidores = (await manda({ accion: "relevo", c, pase })).iceServers ?? null;
      guardado = servidores && { hasta: z.ahora() + RELEVO_SE_REUSA_MS, servidores };
      return servidores;
    } catch { return null; }
  };

  const atiende = async (x: Presento, uid: string, p: string, d: Extract<Dato, { k: "quiero" }>) => {
    const di = (dato: Dato) => manda({ accion: "senal", c: x.c, s: x.s, para: uid, de: pagina, a: p, dato });
    if (conexiones.has(p)) suelta(p);
    if (conexiones.size >= MAXIMO_MIRANDO) { await di({ k: "lleno", i: d.i }).catch(calla); return; }
    const extra = d.relevo ? await relevo(x.c, turno.relevo) : null;
    if (estado.presento?.s !== x.s || !video) return;
    if (conexiones.has(p)) suelta(p);
    if (conexiones.size >= MAXIMO_MIRANDO) { await di({ k: "lleno", i: d.i }).catch(calla); return; }
    const pc = z.conexion({ iceServers: extra ?? STUN });
    const q: ConexionConUno = { uid, nombre: nombres(uid), pagina: p, i: d.i, pc };
    conexiones.set(p, q);
    pc.addEventListener("connectionstatechange", () => {
      if (conexiones.get(p) !== q) return;
      clearTimeout(q.corte);
      if (pc.connectionState === "connected") pintaMiran();
      else if (pc.connectionState === "failed") suelta(p);
      else if (pc.connectionState === "disconnected") q.corte = setTimeout(() => { if (conexiones.get(p) === q) suelta(p); }, ESPERA_AL_CORTE_MS * 3);
    });
    try {
      const envia = pc.addTransceiver(video.getVideoTracks()[0], { direction: "sendonly", streams: [video] }).sender;
      await pc.setLocalDescription(await pc.createOffer());
      const ajuste = envia.getParameters();
      ajuste.degradationPreference = "maintain-resolution";
      for (const e of ajuste.encodings ?? []) { e.maxBitrate = BITS_POR_SEGUNDO; e.maxFramerate = CUADROS_POR_SEGUNDO; }
      await envia.setParameters(ajuste).catch(calla);
      await candidatosListos(pc);
      if (conexiones.get(p) !== q) return;
      await di({ k: "oferta", i: d.i, sdp: pc.localDescription!.sdp });
      // Quien pidió mirar y no llegó a contestar no se queda con el sitio.
      q.corte = setTimeout(() => { if (conexiones.get(p) === q && pc.connectionState !== "connected") suelta(p); }, ESPERA_RELEVO_MS);
    } catch { if (conexiones.get(p) === q) suelta(p); }
  };

  // ---- Mirar ---------------------------------------------------------------------------------------------------------
  let intento = 0;
  let vueltas = 0;
  let miRelevo: RTCIceServer[] | null = null;
  let mia: { i: number; pc: RTCPeerConnection | null; pagina: string; conRelevo: boolean; oferta: boolean; conecto: boolean; reloj?: ReturnType<typeof setTimeout> } | null = null;
  const sueltaMia = () => { if (mia) { clearTimeout(mia.reloj); mia.pc?.close(); mia = null; } };
  const acabaDeMirar = (fase: "fallo" | "termino", por?: PorQueFallo) => { sueltaMia(); if (estado.miro) pon({ miro: { ...estado.miro, fase, por, video: null } }); };

  const intenta = async (m: Miro, conRelevo: boolean, fase: FaseDeMirar) => {
    sueltaMia();
    const a = estado.abiertas.get(m.c);
    if (a?.s !== m.s) { acabaDeMirar("termino"); return; }
    const yo = mia = { i: ++intento, pc: null, pagina: a.pagina, conRelevo, oferta: false, conecto: false } as NonNullable<typeof mia>;
    pon({ miro: { ...m, fase, por: undefined, video: null } });
    yo.reloj = setTimeout(() => { if (mia === yo) void noConecto(yo); }, conRelevo ? ESPERA_RELEVO_MS : ESPERA_DIRECTO_MS);
    try { await manda({ accion: "senal", c: m.c, s: m.s, para: m.quien, de: pagina, a: a.pagina, dato: { k: "quiero", i: yo.i, ...(conRelevo ? { relevo: 1 as const } : {}) } }); } catch { /* el reloj lo reintenta */ }
  };
  /** Directo; si no, con relevo si lo hay; si no, se dice. Tras haber conectado, un corte empieza otra vez por el directo. */
  const noConecto = async (yo: NonNullable<typeof mia>) => {
    const m = estado.miro;
    if (!m || mia !== yo) return;
    clearTimeout(yo.reloj);
    if (yo.conecto) { await intenta(m, false, "reconectando"); return; }
    if (!yo.oferta) {
      // Ni contestó: un aviso perdido, o una de las dos sin red. Si quien presenta ya no late, `intenta` lo da por terminado.
      if (++vueltas >= VUELTAS_SIN_RESPUESTA) { acabaDeMirar("fallo", "sin-respuesta"); return; }
      await intenta(m, false, m.fase);
      return;
    }
    if (yo.conRelevo) { guardado = null; acabaDeMirar("fallo", "red"); return; }
    const hay = await relevo(m.c, estado.abiertas.get(m.c)?.relevo);
    if (mia !== yo) return;
    if (!hay) { acabaDeMirar("fallo", "red"); return; }
    miRelevo = hay;
    await intenta(m, true, m.fase);
  };

  const mira = (c: string) => {
    const a = estado.abiertas.get(c);
    if (!a || a.pagina === pagina) return;
    dejaDeMirar();
    vueltas = 0;
    const m: Miro = { c, s: a.s, quien: a.quien, fase: "conectando", video: null };
    void intenta(m, false, "conectando");
  };
  const dejaDeMirar = () => {
    const m = estado.miro;
    if (!m) return;
    const a = mia?.pagina;
    sueltaMia();
    pon({ miro: null });
    if (a) void manda({ accion: "senal", c: m.c, s: m.s, para: m.quien, de: pagina, a, dato: { k: "adios" } }).catch(calla);
  };

  const contesta = async (m: Miro, sdp: string) => {
    const yo = mia;
    if (!yo || yo.pc) return;
    yo.oferta = true;
    const pc = yo.pc = z.conexion({ iceServers: (yo.conRelevo && miRelevo) || STUN });
    pc.addEventListener("track", (e) => { if (mia === yo && estado.miro) pon({ miro: { ...estado.miro, video: e.streams[0] ?? new MediaStream([e.track]) } }); });
    pc.addEventListener("connectionstatechange", () => {
      if (mia !== yo || !estado.miro) return;
      const e = pc.connectionState;
      if (e === "connected") { clearTimeout(yo.reloj); yo.conecto = true; vueltas = 0; pon({ miro: { ...estado.miro, fase: "viendo" } }); }
      else if (e === "failed") void noConecto(yo);
      else if (e === "disconnected") {
        pon({ miro: { ...estado.miro, fase: "reconectando" } });
        clearTimeout(yo.reloj);
        yo.reloj = setTimeout(() => { if (mia === yo) void noConecto(yo); }, ESPERA_AL_CORTE_MS);
      }
    });
    try {
      await pc.setRemoteDescription({ type: "offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await candidatosListos(pc);
      if (mia !== yo) return;
      await manda({ accion: "senal", c: m.c, s: m.s, para: m.quien, de: pagina, a: yo.pagina, dato: { k: "respuesta", i: yo.i, sdp: pc.localDescription!.sdp } });
    } catch { /* el reloj lo reintenta */ }
  };

  // ---- Lo que llega --------------------------------------------------------------------------------------------------
  const llega = async (x: SenalDePantalla) => {
    if (x.t === "abierta") {
      if (x.p === pagina) return;
      const p = estado.presento;
      const ya = estado.abiertas.get(x.c), m = estado.miro;
      // Una sesión conocida no cambia de persona, y la mía solo la lato yo.
      if (p?.s === x.s || (ya?.s === x.s && ya.quien !== x.q) || (m?.s === x.s && m.quien !== x.q)) return;
      if (p && p.c === x.c) { if (empezoAntes(x, p)) para("otro-empezo"); else return; }
      if (ya && ya.s !== x.s && empezoAntes(ya, x) && z.ahora() - ya.visto < CADUCA_MS) return;
      pon({ abiertas: new Map(estado.abiertas).set(x.c, { c: x.c, s: x.s, quien: x.q, pagina: x.p, d: x.d, visto: z.ahora(), relevo: x.r }) });
      return;
    }
    if (x.t === "cerrada") {
      const a = estado.abiertas.get(x.c);
      if (a?.quien !== x.q || a.s !== x.s) return;   // solo la cierra quien la abrió, y solo esa
      quitaAbierta(x.c, x.s);
      if (estado.miro?.s === x.s) acabaDeMirar("termino");
      return;
    }
    if (x.a !== pagina) return;
    const d = x.dato, p = estado.presento, m = estado.miro;
    if (p && x.s === p.s && x.c === p.c) {
      if (d.k === "quiero") await atiende(p, x.q, x.de, d);
      else if (d.k === "adios") { if (conexiones.get(x.de)?.uid === x.q) suelta(x.de); }
      else if (d.k === "respuesta") {
        const q = conexiones.get(x.de);
        if (q?.uid === x.q && q.i === d.i && q.pc.signalingState === "have-local-offer") await q.pc.setRemoteDescription({ type: "answer", sdp: d.sdp }).catch(calla);
      }
      return;
    }
    if (m && mia && x.s === m.s && x.q === m.quien && x.de === mia.pagina) {
      if (d.k === "lleno" && d.i === mia.i) acabaDeMirar("fallo", "lleno");
      else if (d.k === "oferta" && d.i === mia.i) await contesta(m, d.sdp);
    }
  };

  /** La página se va: se dice a los demás, para que no esperen a que caduque. */
  const seVa = () => { para(); dejaDeMirar(); };

  return {
    pagina, oye, comparte, para, mira, dejaDeMirar, seVa,
    estado: () => estado,
    suscribe: (f: () => void) => { oyentes.add(f); return () => { oyentes.delete(f); }; },
    olvidaPorQuePare: () => { if (estado.pare) pon({ pare: null }); },
  };
}

/**
 * Quien comparte casi siempre tiene esta pestaña tapada, y a los 5 minutos el navegador deja a una pestaña oculta con un
 * temporizador por minuto: el tema se corta y quien quiera mirar no encuentra a nadie. Chrome no lo hace con una página que tiene
 * abierta una conexión WebRTC con canal de datos, así que mientras se comparte hay una, de la página consigo misma.
 */
export function sigueDespierta(conexion: Piezas["conexion"]): () => void {
  const a = conexion({}), b = conexion({});
  a.onicecandidate = (e) => { void b.addIceCandidate(e.candidate ?? undefined).catch(() => undefined); };
  b.onicecandidate = (e) => { void a.addIceCandidate(e.candidate ?? undefined).catch(() => undefined); };
  void (async () => {
    a.createDataChannel("despierta");
    await a.setLocalDescription(await a.createOffer());
    await b.setRemoteDescription(a.localDescription!);
    await b.setLocalDescription(await b.createAnswer());
    await a.setRemoteDescription(b.localDescription!);
  })().catch(() => undefined);
  return () => { a.close(); b.close(); };
}
