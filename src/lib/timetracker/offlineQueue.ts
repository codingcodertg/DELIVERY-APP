"use client";

// Offline buffering (D-074), ported from timetracker-clean's
// web/src/lib/offlineQueue.js: when the network drops, session updates and
// screenshots are stashed locally and flushed on reconnect, so no worked
// time or shots are lost on a flaky connection. Session patches are small
// JSON -> localStorage (keep only the latest patch per session). Screenshots
// are large binary -> IndexedDB.
//
// Unlike the original, this module doesn't import a singleton Supabase
// client directly — flush()/initOfflineQueue() take the actual
// updateSession/uploadScreenshot functions as arguments, supplied by
// timetracker-data-provider.tsx, so the schema-scoped client and the
// toSnakeRow/rowToCamel conversion stay in one place (the provider), not
// duplicated here.
//
// Limitation carried over from the original: a session must be STARTED
// while online (the initial insert needs the server to mint the row id).
// Dropping offline mid-session is fully covered — the tracker keeps
// counting locally and the buffered patches sync later.

//
// Cada cosa de la cola tiene DUEÑO (2026-12-27). La cola es del navegador, no de la persona: al cambiar de usuario, los
// parches del anterior se mandaban con la sesión del nuevo, la RLS no encontraba la fila, eso se leía como «ya no hay fila
// viva» y el parche se BORRABA: horas trabajadas perdidas. Ahora solo sale lo de quien tiene la sesión; lo de otra persona
// espera a que vuelva, sin contarse ni como pendiente ni como descartado.

import type { Screenshot, Session } from "@/lib/timetracker/types";

const LS_SESSIONS = "tt_offline_sessions";
/** De quién es cada parche: { sesión: persona }. Aparte, para que el parche siga siendo solo lo que va a la fila. */
const LS_DUENOS = "tt_offline_session_owners";
/**
 * Los parches que la cola tiró porque ya no había fila viva donde aplicarlos (D-242).
 *
 * Vive en `localStorage`, al lado de la propia cola y por la misma razón: un descarte que se
 * pierde al recargar es un descarte que nadie llega a ver. Es un contador, no una lista — lo
 * que hay que decir es «se perdieron N cambios», y guardar los parches enteros sería guardar
 * indefinidamente datos que ya no tienen dónde entrar.
 *
 * Uno por persona (`…:<id>`). El de antes, sin id, no dice de quién es: se sigue enseñando hasta que alguien lo reconozca.
 */
const LS_DISCARDED = "tt_offline_discarded";
const claveDeDescartados = (yo: string | null) => (yo ? `${LS_DISCARDED}:${yo}` : LS_DISCARDED);
const DB_NAME = "tt_offline";
const DB_VERSION = 1;
const STORE = "shots";

export type QueuedShotRec = {
  employeeUid: string;
  sessionId: string | null;
  blob: Blob;
  date: string | null;
  activityPercent: number;
};
type StoredShot = QueuedShotRec & { id: number };

export type OfflineOps = {
  /** La vía viva, con la guarda de `is_live`. `false` = ya no hay fila viva (D-241). */
  updateLiveSession: (id: string, patch: Partial<Session>) => Promise<boolean>;
  uploadScreenshot: (rec: QueuedShotRec) => Promise<Screenshot>;
  /** De quién es la sesión AHORA, no la persona con la que cargó la página. `null`: no hay nadie. */
  quien: () => Promise<string | null>;
  /** De quién es esa fila, o `null` si no se ve (es de otra persona, o ya no existe). Lanza si no se pudo preguntar. */
  duenoDeLaSesion: (id: string) => Promise<string | null>;
};

let quien: OfflineOps["quien"] | null = null;
/** El último que tuvo sesión: si caduca, lo suyo sigue pendiente y hay que seguir diciéndolo. */
let ultimo: string | null = null;
async function deQuien(): Promise<string | null> {
  // Sin red, con el token vencido, preguntar tarda lo que tarden los reintentos: el aviso saldría tarde.
  if (!navigator.onLine && ultimo) return ultimo;
  try { ultimo = (await quien?.()) ?? ultimo; } catch { /* se queda el último */ }
  return ultimo;
}

// --- session patches (localStorage) ---------------------------------------
function loadPatches(): Record<string, Partial<Session>> {
  try { return JSON.parse(localStorage.getItem(LS_SESSIONS) || "{}"); } catch { return {}; }
}
function savePatches(o: Record<string, Partial<Session>>) {
  try { localStorage.setItem(LS_SESSIONS, JSON.stringify(o)); } catch { /* quota — ignore */ }
}
function loadDuenos(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(LS_DUENOS) || "{}"); } catch { return {}; }
}
function ponDueno(id: string, dueno: string | null) {
  const o = loadDuenos();
  if (dueno) o[id] = dueno; else delete o[id];
  try { localStorage.setItem(LS_DUENOS, JSON.stringify(o)); } catch { /* quota — sin dueño se trata como los de antes: no se pierde */ }
}
/**
 * Quita el parche que ya se resolvió. Se relee la cola: mientras se enviaba pudo llegar otro de la misma sesión o de otra, y
 * guardar la copia de antes lo borraba. Si el de esta sesión cambió, se queda para la próxima vuelta.
 */
function quitaParche(id: string, enviado: string) {
  const o = loadPatches();
  if (JSON.stringify(o[id]) !== enviado) return;
  delete o[id];
  savePatches(o);
  ponDueno(id, null);
}
// Buffer the LATEST state for a session (merge over any prior buffered patch). `dueno`: de quién es la sesión.
export function queueSession(id: string, patch: Partial<Session>, dueno: string) {
  if (!id) return;
  ponDueno(id, dueno);
  const o = loadPatches();
  o[id] = { ...(o[id] || {}), ...patch };
  savePatches(o);
  emit();
}

// --- screenshots (IndexedDB) -----------------------------------------------
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id", autoIncrement: true });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
}

export async function queueShot(rec: QueuedShotRec): Promise<boolean> {
  try {
    const db = await openDB();
    const tx = db.transaction(STORE, "readwrite");
    await idbReq(tx.objectStore(STORE).add(rec));
    emit();
    return true;
  } catch { return false; }
}
async function countShots(yo: string | null): Promise<number> {
  try {
    const db = await openDB();
    const todas = await idbReq(db.transaction(STORE, "readonly").objectStore(STORE).count());
    return !todas || !yo ? todas : (await allShots()).filter((s) => s.employeeUid === yo).length;
  } catch { return 0; }
}
async function allShots(): Promise<StoredShot[]> {
  const db = await openDB();
  return idbReq(db.transaction(STORE, "readonly").objectStore(STORE).getAll() as IDBRequest<StoredShot[]>);
}
async function deleteShot(id: number) {
  const db = await openDB();
  const tx = db.transaction(STORE, "readwrite");
  await idbReq(tx.objectStore(STORE).delete(id));
}

// --- descartados (contador que sobrevive a la recarga) ----------------------
function loadDiscarded(clave: string): number {
  try { const n = Number(localStorage.getItem(clave)); return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0; }
  catch { return 0; }
}
function addDiscarded(yo: string, n: number) {
  const clave = claveDeDescartados(yo);
  try { localStorage.setItem(clave, String(loadDiscarded(clave) + n)); } catch { /* quota — ignore */ }
}

/**
 * Poner el contador a cero, cuando alguien ya lo ha visto.
 *
 * Lo llama quien enseña el aviso, DESPUÉS de enseñarlo, y por eso el contador se comporta como
 * un buzón y no como un total histórico: cada tanda de descartes avisa una vez, y la siguiente
 * vuelve a avisar. Si nadie lo reconoce —la pestaña estaba cerrada— el número espera.
 */
export function ackDiscarded() {
  try { localStorage.removeItem(LS_DISCARDED); localStorage.removeItem(claveDeDescartados(ultimo)); } catch { /* ignore */ }
  emit();
}

// --- flush (send everything buffered, oldest first; stop on first failure) -
let flushing = false;
/** Los parches sin dueño por los que ya se preguntó y no se ven, por persona: una pregunta por carga, no una cada 30 s. */
const noSeVen = new Set<string>();

/**
 * ¿Es de `yo`? Los de antes de tener dueño se preguntan a la base, que es la única que lo sabe: si la fila es suya, se
 * adopta; si es de otra persona, se apunta y espera; si no se ve, no se sabe de quién es, y espera sin atribuírselo a nadie.
 */
async function esSuyo(ops: OfflineOps, id: string, yo: string): Promise<boolean> {
  const dueno = loadDuenos()[id];
  if (dueno) return dueno === yo;
  if (noSeVen.has(`${yo} ${id}`)) return false;
  const visto = await ops.duenoDeLaSesion(id);
  if (visto) ponDueno(id, visto); else noSeVen.add(`${yo} ${id}`);
  return visto === yo;
}

export async function flush(ops: OfflineOps) {
  if (flushing || !navigator.onLine) return;
  flushing = true;
  quien = ops.quien;
  let descartados = 0;
  let yo: string | null = null;
  try {
    yo = await ops.quien();
    if (!yo) return;   // sin sesión no sale nada: la base no encontraría la fila y parecería cerrada
    ultimo = yo;
    // 1) session patches
    for (const id of Object.keys(loadPatches())) {
      try {
        if (!await esSuyo(ops, id, yo)) continue;
        const parche = loadPatches()[id];
        if (!parche) continue;   // lo envió otra pestaña
        const enviado = JSON.stringify(parche);
        // El valor que devuelve dice si había fila viva, y el parche se quita de la cola en
        // los dos casos (D-241). Si entró, porque ya está guardado. Si no había fila viva
        // —la sesión se cerró mientras esto esperaba, o entró en nómina y la RLS la filtra—
        // porque no hay dónde aplicarlo, y guardarlo para el próximo intento sería atascar la
        // cola entera detrás de un parche que no va a entrar nunca. Lo que NO puede pasar es
        // lo de antes: aplicarlo sobre la fila cerrada y pisarle el cierre.
        //
        // Pero los dos casos no son lo mismo, y desde D-242 dejan de contarse igual: uno se
        // guardó y el otro se perdió. El segundo se apunta, porque si el aviso del tick no
        // llegó —otra pestaña, otro dispositivo, la página cerrada— este contador es lo único
        // que queda de un cambio que desapareció.
        const viva = await ops.updateLiveSession(id, parche);
        // «No hay fila viva» solo vale si lo dijo la sesión de su dueño: pudo cambiar mientras se enviaba.
        if (!viva && await ops.quien() !== yo) break;
        if (!viva) descartados += 1;
        quitaParche(id, enviado);
      }
      catch { break; } // still offline / server error — retry next time
    }
    // 2) screenshots
    let shots: StoredShot[] = [];
    try { shots = await allShots(); } catch { shots = []; }
    for (const s of shots) {
      if (s.employeeUid !== yo) continue;
      try {
        await ops.uploadScreenshot({ employeeUid: s.employeeUid, sessionId: s.sessionId, blob: s.blob, date: s.date, activityPercent: s.activityPercent });
        await deleteShot(s.id);
      } catch { break; }
    }
  } finally {
    flushing = false;
    // Se suma una vez por tanda y antes del `emit`, para que quien escuche el estado vea el
    // número ya completo y no lo enseñe a trozos mientras la vuelta sigue en curso.
    if (yo && descartados > 0) addDiscarded(yo, descartados);
    emit();
  }
}

// --- status subscription (for the UI indicator) ----------------------------
export type OfflineStatus = {
  online: boolean;
  sessions: number;
  shots: number;
  total: number;
  /** Parches que la cola tiró por no encontrar fila viva, sin reconocer todavía (D-242). */
  discarded: number;
};
const listeners = new Set<(s: OfflineStatus) => void>();
export function subscribeOfflineStatus(cb: (s: OfflineStatus) => void): () => void {
  listeners.add(cb);
  status().then(cb);
  return () => listeners.delete(cb);
}
async function status(): Promise<OfflineStatus> {
  // Solo lo de esta persona: lo de otra no se va a sincronizar mientras no vuelva, y el aviso se quedaría puesto.
  const yo = await deQuien();
  const duenos = loadDuenos();
  const sessions = Object.keys(loadPatches()).filter((id) => !yo || duenos[id] === yo).length;
  const shots = await countShots(yo);
  // `total` sigue contando SOLO lo pendiente, que es lo que mide el indicador de la esquina.
  // Un descarte no está pendiente: ya no va a salir. Sumarlo ahí habría hecho que el indicador
  // dijera «sincronizando» para siempre por algo que no se puede sincronizar.
  return { online: navigator.onLine, sessions, shots, total: sessions + shots, discarded: loadDiscarded(LS_DISCARDED) + (yo ? loadDiscarded(claveDeDescartados(yo)) : 0) };
}
function emit() { status().then((s) => listeners.forEach((cb) => { try { cb(s); } catch { /* ignore */ } })); }

/**
 * ¿Hay algo que decirle a la persona? (D-242)
 *
 * La condición vive aquí y no dentro del componente porque es la pieza que un verify en verde
 * no echa en falta: el indicador se ocultaba con `online && total === 0`, y un descarte llega
 * **justo** cuando la cola ya se vació y `total` es cero. O sea que contar los descartes sin
 * tocar esta condición habría dado un contador perfecto que no se pinta nunca.
 *
 * Separada del JSX se puede probar de verdad, con los tres estados que importan: conectado y
 * sin nada (callar), conectado y sin cola pero con un descarte (hablar), y sin conexión.
 */
export function hayAlgoQueDecir(s: OfflineStatus): boolean {
  return !s.online || s.total > 0 || s.discarded > 0;
}

// --- init: flush on reconnect + periodic retry ------------------------------
let inited = false;
export function initOfflineQueue(ops: OfflineOps) {
  if (inited) return;
  inited = true;
  quien = ops.quien;
  window.addEventListener("online", () => { emit(); flush(ops); });
  window.addEventListener("offline", emit);
  setInterval(() => { if (navigator.onLine) flush(ops); }, 30000);
  if (navigator.onLine) flush(ops); else emit();
}
