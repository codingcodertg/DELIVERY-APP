"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createClient } from "@/lib/timetracker/supabase/client";
import { quitaAsignacion } from "@/lib/timetracker/quita-asignacion";
import { rowToCamel, toSnakeRow } from "@/lib/timetracker/supabase/rowcase";
import { isDesktop } from "@/lib/timetracker/desktop";
import { dateISO, APP_SETTINGS, type AppSettings, syncAppSettings } from "@/lib/timetracker/helpers";
import { initOfflineQueue } from "@/lib/timetracker/offlineQueue";
import { olvidarExencion } from "@/lib/use-cutoff-exempt";
import { olvidaTodosMisAparatos } from "@/lib/avisos-web/acciones";
import { cierraEnTodos } from "@/lib/avisos-web/dispositivo";
import { CUBO_DE_HANDOFFS, faltaElHandoff, seVeEnLaTarjeta } from "@/lib/timetracker/handoff";
import type { AuditEntry, Assignment, Employee, Handoff, LecturaDeHandoffs, Payroll, Project, RequestType, Screenshot, Session, TimeRequest } from "@/lib/timetracker/types";
import type { TiendaElegible } from "@/lib/timetracker/multitienda";
import { checkSession, SESSION_EXPIRED, isAuthDenied } from "@/lib/session-guard";
import { SessionExpired } from "@/components/SessionExpired";
import { useCapacitacion } from "@/components/timetracker/Capacitacion";
import { conPractica, funcionesDePractica } from "@/lib/timetracker/capacitacion-datos";
import { resolverTiendaYPuesto } from "@/lib/timetracker/tienda-y-puesto";
import { talonDeFila, type TalonDePago, type TarifaPorHora } from "@/lib/timetracker/talon-de-pago";

// ============================================================
// Etapa 2, pass 1 (D-066): foundation + the Track Time screen only. This
// DataState is deliberately narrower than the ~18-screen surface the full
// port eventually needs (projects/assignments/requests/payrolls/reports/
// live-monitor CRUD aren't here yet) — grown incrementally as each screen
// lands, same as recruiting-data-provider.tsx grew across D-050 through
// D-057 rather than arriving complete on day one.
//
// Row<->camel convention: every write/read here goes through
// toSnakeRow/rowToCamel (lib/timetracker/supabase/rowcase.ts), NOT the
// snake_case-everywhere shape recruiting-data-provider.tsx uses — see the
// comment on that module for why.
// ============================================================

export interface DataState {
  ready: boolean;
  me: Employee;
  /** Las tiendas de fichaje (`clockin.job_sites`, 316): el desplegable de quien trabaja en varias. */
  tiendas: TiendaElegible[];
  settings: AppSettings;
  projects: Project[];
  /** My own assignments, each with its `project` attached and archived
   * projects filtered out — mirrors the original's EmployeeDashboard
   * `myAssignments` computation exactly. */
  myAssignments: Assignment[];
  /** My own sessions, every one ever tracked (bounded by "one employee",
   * not company-wide — see the module comment on why this can be a plain
   * reloadAll() unlike the manager-facing screens still to come). */
  mySessions: Session[];
  /** Extend the loaded history of MY sessions and screenshots back to `dateISO` (G-17).
   * Idempotent: a no-op when that range is already loaded. */
  ensureSessionsSince: (dateISO: string) => Promise<void>;
  /** My own payroll batches (one per paid/unpaid week). */
  myPayrolls: Payroll[];
  /** My own add/adjust/delete requests, pending or resolved. */
  myRequests: TimeRequest[];
  addRequest: (type: RequestType, payload: Record<string, unknown>) => Promise<void>;
  toast: string;
  notify: (msg: string) => void;

  // ---- sessions (Track Time) ----
  /** This employee's own currently-live (is_live=true) sessions — used to
   * detect and resolve the "already running elsewhere" conflict before a
   * new one starts, and to close out abandoned ones on load. */
  listLiveSessions: () => Promise<Session[]>;
  /** One of MY sessions by id, live or closed, or null. For the reopen-after-cron check
   * (D-197): the screen needs to read a row that `listLiveSessions` no longer returns. */
  getSession: (id: string) => Promise<Session | null>;
  startSession: (payload: Partial<Session>) => Promise<Session>;
  updateSession: (id: string, patch: Partial<Session>) => Promise<void>;
  /** Same as updateSession but ONLY touches the row while it is still live (D-197). For the
   * tracker's ten-second tick: after a laptop wakes, or after the cron closed the row, a
   * blind tick write must not retouch end_ms/duration_seconds of a closed session. Stop, the
   * explicit reopen, manual edits and approvals keep using updateSession, which writes
   * closed rows on purpose. Una fila cerrada afecta a CERO filas y no es un error, así que
   * desde D-241 eso se devuelve en vez de callarse. */
  updateLiveSession: (id: string, patch: Partial<Session>) => Promise<boolean>;
  /** Refresca la sesión de Supabase y dice si hay con qué escribir (D-916). Rehace el cliente si no contesta. */
  refrescarSesion: () => Promise<boolean>;

  // ---- screenshots (desktop-captured) ----
  myScreenshots: Screenshot[];
  latestScreenshot: Screenshot | null;
  screenshotSignedUrl: (path: string, expiresIn?: number) => Promise<string>;
  /** Own-delete only (RLS: employee_uid = auth.uid()) — mirrors the
   * original's deleteWithFile(): best-effort storage removal, then the
   * metadata row (which is what actually matters to the diary/manager). */
  deleteScreenshot: (id: string, path: string | null) => Promise<void>;
  /** Employee deletes their own shot taken ≤10 min ago (desktop toast, migration 383): soft — the row
   * stays marked "deleted by employee" for the admin, the image is removed, and it is audited. */
  deleteMyRecentScreenshot: (id: string) => Promise<void>;
  /** Uploads the captured image, then inserts its metadata row (D-074, the
   * desktop bridge port) — mirrors the original's screenshots.upload(). */
  uploadScreenshot: (rec: { employeeUid: string; sessionId: string | null; blob: Blob; date: string | null; activityPercent: number }) => Promise<Screenshot>;
  /** Marker row for a segment with zero input — no image, so the diary shows
   * an empty tile instead of nothing. */
  insertBlankScreenshot: (rec: { employeeUid: string; sessionId: string | null; date: string | null }) => Promise<Screenshot>;

  // ---- account ----
  updateMyAccount: (patch: { fullName: string; city: string; payMethod: string; payDetails: string }) => Promise<void>;
  signOutEverywhere: () => Promise<void>;

  // ---- manager-only (D-070) ----
  // Empty arrays for a non-admin — never fetched for them, RLS would return
  // nothing anyway (is_timetracker_admin() gates every one of these), so
  // there's no wasted round trip. Reference data (who exists, what projects/
  // assignments/requests exist) via reloadAll()+realtime, same as everything
  // above. Sessions are NOT here: company-wide time entries are a genuinely
  // unbounded, ever-growing dataset — bulk-loading and realtime-subscribing
  // to ALL of them (the way `mySessions` safely does for ONE employee) would
  // not scale. Manager screens that need a time window call `sessionsSince`
  // on demand instead.
  allEmployees: Employee[];
  allProjects: Project[];
  allAssignments: Assignment[];
  allRequests: TimeRequest[];
  /** Latest 300, kept live — bounded the same way `myScreenshots`/audit
   * are, so a continuous subscription is fine here unlike raw sessions. */
  auditLog: AuditEntry[];
  logAudit: (action: string, detail: string) => Promise<void>;
  /** Currently-live (is_live=true) sessions, company-wide — kept live via
   * its own realtime channel. Bounded in practice (a handful of people
   * clocked in at once, not the full history), unlike `sessionsSince`. */
  liveSessions: Session[];
  /** On-demand, not part of reloadAll()/realtime — see the block comment
   * above. Every session (any employee) with date >= startISO, optionally
   * capped at endISO too (inclusive both ends). */
  sessionsSince: (startISO: string, endISO?: string) => Promise<Session[]>;
  sessionsByProject: (projectId: string) => Promise<Session[]>;
  insertSession: (payload: Partial<Session>) => Promise<Session>;
  removeSession: (id: string) => Promise<void>;
  payrollsForWeek: (weekOf: string) => Promise<Payroll[]>;
  insertPayroll: (payload: Partial<Payroll>) => Promise<Payroll>;
  updatePayroll: (id: string, patch: Partial<Payroll>) => Promise<void>;
  removePayroll: (id: string) => Promise<void>;
  // ---- talones de pago (D-538, migración 170). Solo admin: la RLS lo exige también. ----
  /** Las tarifas por hora de la cuadrilla presencial (`timetracker.pay_rates`). */
  payRates: () => Promise<(TarifaPorHora & { employeeUid: string })[]>;
  /** Crea o cambia la tarifa de una persona. */
  savePayRate: (employeeUid: string, tarifa: TarifaPorHora) => Promise<void>;
  /** Los talones guardados de un periodo (los dos tipos). */
  paystubsForPeriod: (periodStart: string) => Promise<TalonDePago[]>;
  /** Los talones de esas personas con inicio de periodo en ese año, para el acumulado. */
  paystubsForYear: (year: number, employeeUids: string[]) => Promise<TalonDePago[]>;
  /** Guarda talones nuevos. Uno que ya exista (misma persona y periodo, o mismo lote) se deja como
   * está: la base lo rechaza por su índice único y aquí ese rechazo no es un error (la foto ya está). */
  insertPaystubs: (stubs: TalonDePago[]) => Promise<void>;
  /** Borra el talón de un lote remoto que se reabre: nunca fue definitivo. */
  removePaystubOfPayroll: (payrollId: string) => Promise<void>;
  /** Handoffs (439) de un rango de días; sin `uid`, los que la base deje ver (el admin, todos). Lanza si la lectura falla. */
  handoffs: (desde: string, hasta: string, uid?: string) => Promise<LecturaDeHandoffs>;
  /** Guarda MI handoff de un día. `version` = la que se vio (null = no había). `archivo`: null = como está. */
  saveHandoff: (h: { day: string; body: string; version: number | null; archivo: null | "quitar" | { path: string; name: string }; anterior?: string | null }) => Promise<Handoff>;
  uploadHandoffFile: (path: string, blob: Blob) => Promise<string>;
  /** Enlace firmado de 5 minutos. */
  handoffFileUrl: (h: Pick<Handoff, "filePath" | "fileName" | "fileType">) => Promise<string>;
  insertProject: (payload: Partial<Project>) => Promise<void>;
  updateProject: (id: string, patch: Partial<Project>) => Promise<void>;
  insertAssignment: (payload: Partial<Assignment>) => Promise<void>;
  updateAssignment: (id: string, patch: Partial<Assignment>) => Promise<void>;
  removeAssignment: (id: string) => Promise<void>;
  /** Approve (updateIfPending) — atomically claims a still-pending request so
   * a double-click or two managers racing can only ever have one winner.
   * Returns the claimed row, or null if someone else already resolved it. */
  claimRequest: (id: string, patch: { status: "approved" | "rejected"; resolvedBy: string }) => Promise<TimeRequest | null>;
  resetRequestToPending: (id: string) => Promise<void>;
  /** Someone ELSE's module-specific settings — worker type/track mode/
   * breaks/active. Admin-only (RLS); mirrors updateMyAccount's upsert
   * shape but never touches full_name/pay info, which stay self-service.
   * No soft-delete/restore/purge here on purpose (D-071) — "remove from
   * timetracker" is already what unchecking the module in the hub's Users
   * dialog does (D-065); a second delete concept scoped to this module
   * would just be a confusing duplicate of that lifecycle. */
  updateEmployeeSettings: (employeeId: string, patch: { workerType?: string | null; trackMode?: string | null; breaksEnabled?: boolean | null; active?: boolean; multiStore?: boolean; hubClock?: boolean }) => Promise<void>;
  /** ¿Existe ya la columna `hub_clock` (351)? Sin ella, la pantalla de Time tracking setup no enseña el interruptor del hub. */
  hubDisponible: boolean;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

// Exportado para el proveedor del modo demo (`timetracker-demo-data-provider.tsx`), que monta el MISMO contexto
// con otros datos y asi `useData()` vale sin cambios en las pantallas; igual que `Ctx` en `data-provider.tsx`.
export const Ctx = createContext<DataState | null>(null);

export function useData(): DataState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useData must be used within DataProvider");
  return ctx;
}

/** True if an error looks like a Postgres RLS rejection — almost always a
 * stale/absent JWT (auth.uid() came back null), fixable by a token refresh.
 * Ported from the original's isRlsError(); same reasoning. */
function isRlsError(e: unknown): boolean {
  // Vive en session-guard porque le faltaba un caso entero: sin sesión la petición sale como
  // `anon`, y desde 081 anon no tiene ni USAGE sobre el esquema, así que Postgres corta antes
  // de mirar ninguna política — "permission denied for schema timetracker". Eso no dice "row-
  // level security" por ningún lado, así que aquí no se reconocía y no se reintentaba con un
  // token nuevo: se le enseñaba el error crudo a la persona, en un alert.
  return isAuthDenied(e);
}

/**
 * How far back the employee's OWN sessions and screenshots are held in memory, in days
 * (G-17, D-201). `sessions.select("*")` and `screenshots.select("*")` came down whole, for
 * every session ever, on every load; and the realtime channel re-ran that on every row
 * (every ~10 s while tracking). Why 60: the week screen pages back one week at a time, the
 * insights trend is 8 weeks, and a pay month is at most 31 days — 60 covers two pay months.
 * Older weeks are loaded on demand by the week screen (`ensureSessionsSince`). Payroll and the
 * "Period" header do NOT read this list: they use the SQL view `period_hours` and
 * `sessionsSince()` (admin, on demand), so the window cannot touch what is paid.
 */
export const SESSIONS_WINDOW_DAYS = 60;

const SIN_TIENDAS: TiendaElegible[] = [];

export function DataProvider({ children, me, tiendas = SIN_TIENDAS }: { children: React.ReactNode; me: Employee; tiendas?: TiendaElegible[] }) {
  // En estado y no en `useMemo` (D-916): la recuperación puede rehacer el cliente si el que hay se
  // queda atascado. Cambiarlo rehace los callbacks de abajo, que es justo lo que se quiere.
  const [supabase, setSupabase] = useState(() => createClient());
  const [ready, setReady] = useState(false);
  const [authGone, setAuthGone] = useState(false);
  const [settings, setSettings] = useState<AppSettings>(APP_SETTINGS);
  const [projects, setProjects] = useState<Project[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [payrolls, setPayrolls] = useState<Payroll[]>([]);
  const [requests, setRequests] = useState<TimeRequest[]>([]);
  const [screenshots, setScreenshots] = useState<Screenshot[]>([]);
  const [allEmployees, setAllEmployees] = useState<Employee[]>([]);
  const [hubDisponible, setHubDisponible] = useState(false);
  const [allProjects, setAllProjects] = useState<Project[]>([]);
  const [allAssignments, setAllAssignments] = useState<Assignment[]>([]);
  const [allRequests, setAllRequests] = useState<TimeRequest[]>([]);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [liveSessions, setLiveSessions] = useState<Session[]>([]);
  const isAdmin = me.role === "admin";
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // In-app toast (always) plus a best-effort real OS notification (D-074,
  // matching timetracker-clean's notify.js) — so a weekly-limit warning or
  // "tracking started" still reaches someone who's alt-tabbed away. Skipped
  // on desktop: the Electron shell draws its own floating toast for these
  // same events (main.js's showInfoToast), and firing an HTML5 Notification
  // there too would just duplicate it as a second, uglier Windows toast.
  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2400);
    try {
      if (!isDesktop() && typeof Notification !== "undefined" && Notification.permission === "granted") {
        new Notification(msg);
      }
    } catch { /* ignore */ }
  }, []);

  // Ask for OS notification permission once, web-only (desktop draws its own
  // toasts and never needs this; see the comment on notify() above).
  useEffect(() => {
    try {
      if (isDesktop()) return;
      if (typeof Notification === "undefined") return;
      if (Notification.permission === "default") Notification.requestPermission().catch(() => {});
    } catch { /* ignore */ }
  }, []);

  // Make sure we hold a live access token before an authenticated write.
  // Without this, a write can fire while the token is missing/expired —
  // Postgres sees auth.uid() = null and RLS rejects the row. Ported from
  // the original's auth.ensureSession()/forceRefresh().
  // Marcado cuando una carga se cae. El efecto de abajo lo mira para reintentar; sin él,
  // "no tener que refrescar" dependería de que el primer intento gane la carrera contra
  // la navegación que lo canceló.
  const loadFailedRef = useRef(false);
  // La sesión se murió del todo. En un ref además de en el estado porque el efecto de
  // recuperación se monta una sola vez y no vuelve a leer las props.
  const authGoneRef = useRef(false);
  // Intentos de la racha actual. Vuelve a cero al primer acierto.
  const retriesRef = useRef(0);
  const ensureSession = useCallback(async () => {
    // Devuelve si HAY sesión — ver el comentario largo en data-provider.tsx. Sin ella,
    // supabase-js manda la clave anónima y desde 081 eso es un 401, no unos datos.
    // Tres estados, no dos (ver session-guard.ts). El que faltaba es "gone": la sesión
    // caducó de verdad y reintentar no la va a resucitar. Antes ese caso se confundía con
    // un fallo pasajero, se reintentaba en vano y la pantalla se quedaba vacía y muda.
    const estado = await checkSession(supabase);
    if (estado === "gone") { authGoneRef.current = true; setAuthGone(true); }
    // Y se puede VOLVER de «gone» (D-229). Antes esto era un camino de ida: el ref se ponía a
    // `true` y no lo bajaba nadie, así que un aviso levantado por una carrera entre clientes
    // —dos refrescando el mismo token a la vez— se quedaba puesto aunque la sesión estuviera
    // viva, y solo se salía recargando la página.
    else if (estado === "ok" && authGoneRef.current) { authGoneRef.current = false; setAuthGone(false); }
    return estado === "ok";
  }, [supabase]);
  // Para ESCRIBIR no vale con intentarlo. Las lecturas pueden quedarse vacías y reintentar;
  // una escritura sin sesión sale como anónima, Postgres la rechaza por permisos y el mensaje
  // que llegaba a la pantalla era literalmente "permission denied for schema timetracker" —
  // un error de base de datos, en un alert, delante de alguien que solo quería fichar.
  const requireSession = useCallback(async () => {
    if (!(await ensureSession())) throw new Error(SESSION_EXPIRED);
  }, [ensureSession]);

  const forceRefresh = useCallback(async () => {
    await supabase.auth.refreshSession().catch(() => {});
  }, [supabase]);

  // Envuelto entero, y no solo ensureSession() (D-088). Aquel arreglo tapó UNA de las
  // formas de que reloadAll() muriera antes de setReady(true); las consultas de abajo
  // pueden hacer lo mismo. Un fetch cancelado a media navegación —y abrir la app o
  // cambiar de módulo ES una navegación— hace que Promise.all rechace, y la pantalla
  // se queda como estaba: vacía, sin error, hasta que alguien refresca a mano.
  //
  // Dos cosas, porque una sola no basta:
  //   · finally { setReady(true) } — nunca se queda colgada en "cargando";
  //   · un reintento marcado, que el efecto de recuperación dispara al volver el foco
  //     o la conexión. Sin eso, "no tener que refrescar" seguiría dependiendo de que
  //     el primer intento gane la carrera.
  // Floor (YYYY-MM-DD) of the session/screenshot history currently loaded for this employee.
  const sessionsFloorRef = useRef<string>(dateISO(Date.now() - SESSIONS_WINDOW_DAYS * 86400000));

  const reloadAll = useCallback(async () => {
    try {
      // Same reasoning as the write-side ensureSession above, extended to
      // reads (D-081): a stale token doesn't error a select, it just makes
      // RLS treat the request as anonymous and return an empty result —
      // which silently overwrites real state with nothing on the next
      // reload, no error anywhere. Hit this module for real the same day
      // (D-077/D-078/D-079's investigations all started from exactly this
      // symptom, though the timetracker cases turned out to have their own,
      // separate root causes too).
      // Sin sesión no se pregunta: desde 081 una consulta anónima ya no devuelve datos,
      // devuelve 401. Se marca como fallida y el efecto de recuperación reintenta en
      // cuanto la sesión aparezca — que es lo que pasa un instante después al hidratar.
      if (!(await ensureSession())) {
        loadFailedRef.current = true;
        return;
      }
      const [pr, asn, ss, py, rq, set] = await Promise.all([
        supabase.from("projects").select("*").eq("archived", false).order("created_at"),
        supabase.from("assignments").select("*").eq("employee_uid", me.id),
        // Windowed (G-17): see SESSIONS_WINDOW_DAYS; `sessionsFloorRef` honours what the week
        // screen already asked for, so a reload never narrows it back.
        supabase.from("sessions").select("*").eq("employee_uid", me.id).gte("date", sessionsFloorRef.current),
        supabase.from("payrolls").select("*").eq("employee_uid", me.id),
        supabase.from("requests").select("*").eq("employee_uid", me.id),
        supabase.from("settings").select("*").eq("id", "app").maybeSingle(),
      ]);
      const projectRows = ((pr.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Project>(r)!);
      setProjects(projectRows);
      const byId = new Map(projectRows.map((p) => [p.id, p]));
      const asnRows = ((asn.data as Record<string, unknown>[] | null) ?? [])
        .map((r) => rowToCamel<Omit<Assignment, "project">>(r)!)
        .map((a) => ({ ...a, project: byId.get(a.projectId) }))
        .filter((a): a is Assignment => !!a.project);
      setAssignments(asnRows);
      setSessions(((ss.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Session>(r)!));
      setPayrolls(((py.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Payroll>(r)!));
      setRequests(((rq.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<TimeRequest>(r)!));
      if (set.data) {
        const merged: AppSettings = { ...APP_SETTINGS, ...((set.data as { data: Partial<AppSettings> }).data) };
        syncAppSettings(merged);
        setSettings({ ...APP_SETTINGS });
      }
      setReady(true);

      // Un error DEVUELTO no es una excepción: supabase-js contesta { data: null, error }
      // sin lanzar nada, así que Promise.all resolvía tan tranquilo, los setters se
      // saltaban por `if (x.data)` y la pantalla quedaba vacía y "lista". Ese es el
      // camino exacto del 401 anónimo: ni un error visible, ni un reintento.
      const fallo = [pr, asn, ss, py, rq, set].some((r) => r && "error" in r && r.error);
      loadFailedRef.current = fallo;
      if (!fallo) retriesRef.current = 0;
    } catch {
      loadFailedRef.current = true;
    } finally {
      setReady(true);
    }
  }, [supabase, me.id, ensureSession]);

  // Recuperación de una carga fallida.
  //
  // El caso real es abrir la app o cambiar de módulo: el navegador cancela las peticiones
  // en vuelo, la carga se cae y la pantalla se queda vacía. Antes solo se salía de ahí
  // refrescando a mano.
  //
  // **Se monta UNA vez y cuenta los intentos**, y las dos cosas son el arreglo de un bucle
  // que metí yo: el efecto dependía de `reloadAll`, y cada reintento provocaba un render que
  // volvía a armar los temporizadores. Con la carga fallando, eso reintentaba cada 400 ms
  // indefinidamente y redibujaba el proveedor entero cada vez — en la app de escritorio se
  // sentía como si se quedara pegada al cambiar de pestaña.
  //
  // El tope es lo que separa "una segunda oportunidad" de "machacar al servidor": cinco
  // intentos por racha, y el contador vuelve a cero en cuanto una carga sale bien, para que
  // un fallo de dentro de una hora tenga sus cinco.
  const reloadRef = useRef(reloadAll);
  reloadRef.current = reloadAll;
  // Igual que `reloadRef`: el efecto de recuperación se monta una sola vez y no vuelve a leer
  // las props, así que la comprobación de sesión se alcanza por referencia.
  const ensureSessionRef = useRef(ensureSession);
  ensureSessionRef.current = ensureSession;
  useEffect(() => {
    if (typeof window === "undefined") return;
    let stop = false;
    const retry = () => {
      if (stop || !loadFailedRef.current || retriesRef.current >= 5) return;
      // Sin sesión no se reintenta: cada intento sale como anónimo y desde 081 eso es un
      // 401. Lo que desbloquea esto es volver a entrar, y para eso está el aviso.
      if (authGoneRef.current) return;
      retriesRef.current += 1;
      void reloadRef.current();
    };
    const timers = [400, 1500, 4000].map((ms) => setTimeout(retry, ms));
    // Late: para un fallo posterior al arranque, cuando los tres de arriba ya pasaron.
    const tick = setInterval(retry, 15_000);
    // Volver a la ventana o recuperar la conexión da intentos NUEVOS: el tope está para que
    // la app no machaque al servidor sola, no para castigar a quien vuelve una hora después
    // y se encuentra la pantalla vacía con los cinco ya gastados.
    const fresh = () => {
      retriesRef.current = 0;
      // Volver a la ventana vuelve a preguntar por la sesión **aunque se la haya dado por
      // muerta**. Es el momento exacto del fallo: el ordenador despierta, los temporizadores
      // de los cinco clientes disparan a la vez, uno gana la carrera del refresco y los demás
      // reciben «Already Used». Si para entonces la sesión está viva, el aviso se retira solo.
      //
      // Solo en este gesto y no en el latido de 15 s: con la sesión muerta de verdad, un
      // sondeo periódico sería una llamada de refresco cada quince segundos contra un token
      // que no va a revivir.
      if (authGoneRef.current) {
        // Con la pestaña ocultándose, no. `visibilitychange` dispara también AL IRSE, y
        // preguntar por la sesión de una ventana que deja de verse es una petición que nadie
        // va a aprovechar. La guarda va solo en esta rama: el reintento de abajo se comportaba
        // así desde antes y no es de esta decisión cambiarlo.
        if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
        void ensureSessionRef.current().then((ok) => { if (ok) void reloadRef.current(); });
        return;
      }
      retry();
    };
    window.addEventListener("focus", fresh);
    window.addEventListener("online", fresh);
    document.addEventListener("visibilitychange", fresh);
    return () => {
      stop = true;
      timers.forEach(clearTimeout);
      clearInterval(tick);
      window.removeEventListener("focus", fresh);
      window.removeEventListener("online", fresh);
      document.removeEventListener("visibilitychange", fresh);
    };
    // Sin dependencias A PROPÓSITO: ver arriba. reloadAll se lee de un ref.
  }, []);


  // Manager-only reference data (D-070) — gated to isAdmin so a non-admin
  // never even issues these queries (RLS would empty them anyway, but no
  // sense paying for round trips nobody can use).
  const reloadAdmin = useCallback(async () => {
    if (!isAdmin) return;
    await ensureSession();
    // Las dos últimas son la tienda y el puesto de FICHAJE de cada persona (D-493): el «proyecto»
    // del presencial, que sale donde al remoto le sale el proyecto. Misma regla que el layout para la
    // propia persona (`resolverTiendaYPuesto`), así que el gerente y el empleado leen lo mismo.
    const [pf, es, pr, asn, rq, au, fichas, sitios] = await Promise.all([
      // D-1134: la lista de gente sale de la vista pública (290); con la 291 la tabla solo deja leer la fila propia.
      supabase.schema("public").from("perfiles_publicos")
        .select("id, full_name, timetracker_role, store, left_at")
        .not("timetracker_role", "is", null)
        .order("full_name"),
      supabase.from("employee_settings").select("*"),
      supabase.from("projects").select("*").order("created_at"),
      supabase.from("assignments").select("*"),
      supabase.from("requests").select("*").order("created_at", { ascending: false }),
      supabase.from("audit").select("*").order("at", { ascending: false }).limit(300),
      supabase.schema("clockin").from("employee_settings").select("id, store_id, position"),
      supabase.schema("clockin").from("job_sites").select("id, name"),
    ]);
    const esById = new Map(
      ((es.data as Record<string, unknown>[] | null) ?? []).map((r) => [r.id as string, rowToCamel<Omit<Employee, "id" | "fullName" | "role" | "email">>(r)!]),
    );
    const fichaPorId = new Map(
      ((fichas.data as { id: string; store_id: string | null; position: string | null }[] | null) ?? []).map((f) => [f.id, f]),
    );
    const nombreDeTienda = new Map(((sitios.data as { id: string; name: string }[] | null) ?? []).map((s) => [s.id, s.name]));
    const employees = ((pf.data as { id: string; full_name: string | null; timetracker_role: string; store: string | null; left_at: string | null }[] | null) ?? []).map((p) => {
      const s = esById.get(p.id);
      const emp: Employee = {
        id: p.id, fullName: p.full_name ?? "—", email: null, role: p.timetracker_role as Employee["role"],
        city: s?.city ?? null, payMethod: s?.payMethod ?? null, payDetails: s?.payDetails ?? null,
        workerType: s?.workerType ?? null, trackMode: s?.trackMode ?? null, breaksEnabled: s?.breaksEnabled ?? null,
        active: s?.active ?? false, deletedAt: s?.deletedAt ?? null, left_at: p.left_at ?? null, multiStore: s?.multiStore ?? false,
        hubClock: s?.hubClock ?? false,
        ...resolverTiendaYPuesto({ fichaje: fichaPorId.get(p.id), tiendas: nombreDeTienda, tiendaDelHub: p.store }),
      };
      return emp;
    });
    // Live employees only — soft-deleted (deleted_at set) are filtered out
    // everywhere the app lists people, same as the original's subscribeAll().
    setAllEmployees(employees.filter((e) => !e.deletedAt));
    // 351: la columna existe si la lectura de employee_settings (select *) trae la clave `hub_clock`.
    setHubDisponible(((es.data as Record<string, unknown>[] | null) ?? []).some((r) => "hub_clock" in r));
    const projectRows = ((pr.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Project>(r)!);
    setAllProjects(projectRows);
    const byId = new Map(projectRows.map((p) => [p.id, p]));
    setAllAssignments(
      ((asn.data as Record<string, unknown>[] | null) ?? [])
        .map((r) => rowToCamel<Omit<Assignment, "project">>(r)!)
        .map((a) => ({ ...a, project: byId.get(a.projectId) }))
        .filter((a): a is Assignment => !!a.project),
    );
    setAllRequests(((rq.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<TimeRequest>(r)!));
    setAuditLog(((au.data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<AuditEntry>(r)!));
  }, [supabase, isAdmin, ensureSession]);

  useEffect(() => {
    reloadAll();
    // Narrow, filtered realtime — NOT a blunt "reload on any change to this
    // table" like recruiting-data-provider.tsx uses. sessions/screenshots
    // tick every ~10s while ANYONE is tracking; an unfiltered subscription
    // here would reload every employee's whole session history on every
    // other employee's tick. Filtered to `employee_uid=eq.<me>` so only
    // MY OWN writes (this tab, another tab, or the desktop app) trigger it.
    const channel = supabase
      .channel(`timetracker:${me.id}`)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "projects" }, reloadAll)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "assignments", filter: `employee_uid=eq.${me.id}` }, reloadAll)
      // G-17: a session row is applied in place (insert/update upsert, delete remove); every
      // other table here still reloads. Before, every tick of MY OWN clock (one UPDATE every
      // ~10 s while tracking) re-downloaded my entire session history.
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "sessions", filter: `employee_uid=eq.${me.id}` }, (payload) => {
        if (payload.eventType === "DELETE") {
          const gone = (payload.old as { id?: string } | null)?.id;
          if (gone) setSessions((prev) => prev.filter((x) => x.id !== gone));
          return;
        }
        const row = rowToCamel<Session>(payload.new as Record<string, unknown>);
        if (!row?.id) return;
        setSessions((prev) => (prev.some((x) => x.id === row.id) ? prev.map((x) => (x.id === row.id ? row : x)) : [row, ...prev]));
      })
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "payrolls", filter: `employee_uid=eq.${me.id}` }, reloadAll)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "requests", filter: `employee_uid=eq.${me.id}` }, reloadAll)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "settings" }, reloadAll)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, me.id, reloadAll]);

  // Manager-only reference data — its own effect/channel so a non-admin
  // never opens it at all (isAdmin is stable per session; role changes
  // require a re-login, same as every other role check in this app).
  useEffect(() => {
    if (!isAdmin) return;
    reloadAdmin();
    // Coalescencia de 250 ms: una ráfaga (p. ej. un alta con perfil, ajustes y asignación) es una sola recarga.
    let timerAdmin: ReturnType<typeof setTimeout> | null = null;
    const alCambiarAdmin = () => {
      if (timerAdmin) clearTimeout(timerAdmin);
      timerAdmin = setTimeout(() => { timerAdmin = null; void reloadAdmin(); }, 250);
    };
    const channel = supabase
      .channel(`timetracker-admin:${me.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, alCambiarAdmin)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "employee_settings" }, alCambiarAdmin)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "projects" }, alCambiarAdmin)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "assignments" }, alCambiarAdmin)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "requests" }, alCambiarAdmin)
      .on("postgres_changes", { event: "INSERT", schema: "timetracker", table: "audit" }, alCambiarAdmin)
      .subscribe();
    return () => {
      if (timerAdmin) clearTimeout(timerAdmin);
      supabase.removeChannel(channel);
    };
  }, [supabase, me.id, isAdmin, reloadAdmin]);

  // Company-wide "who's clocked in right now" — bounded in practice (a
  // handful of live rows at once), unlike the full session history, so a
  // continuous realtime subscription is fine here.
  useEffect(() => {
    if (!isAdmin) return;
    const load = async () => {
      const { data } = await supabase.from("sessions").select("*").eq("is_live", true);
      setLiveSessions(((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Session>(r)!));
    };
    load();
    // Por fila (como las sesiones propias): se aplica la sesión que cambió; sin volver a bajar todas las que están en vivo.
    const channel = supabase
      .channel(`timetracker-live:${me.id}`)
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "sessions", filter: "is_live=eq.true" }, (payload) => {
        if (payload.eventType === "DELETE") {
          const gone = (payload.old as { id?: string } | null)?.id;
          if (gone) setLiveSessions((prev) => prev.filter((x) => x.id !== gone));
          return;
        }
        const row = rowToCamel<Session>(payload.new as Record<string, unknown>);
        if (!row?.id) return;
        // Un evento de una sesión que ya no está en vivo la saca de la lista, igual que la consulta de arriba.
        setLiveSessions((prev) => {
          const sin = prev.filter((x) => x.id !== row.id);
          return row.isLive ? [row, ...sin] : sin;
        });
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [supabase, me.id, isAdmin]);

  const sessionsSince = useCallback<DataState["sessionsSince"]>(async (startISO, endISO) => {
    if (!isAdmin) return [];
    let q = supabase.from("sessions").select("*").gte("date", startISO);
    if (endISO) q = q.lte("date", endISO);
    const { data, error } = await q;
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Session>(r)!);
  }, [supabase, isAdmin]);

  const sessionsByProject = useCallback<DataState["sessionsByProject"]>(async (projectId) => {
    const { data, error } = await supabase.from("sessions").select("*").eq("project_id", projectId);
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Session>(r)!);
  }, [supabase]);

  // My own screenshots — desktop-captured, so this stays empty for anyone
  // tracking only from the web (there's no browser screenshot capture; see
  // ARCHITECTURE.md on why). Filtered realtime, same reasoning as sessions.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      // Windowed like the sessions (G-17): the diary looks at recent days; older shots come
      // with `ensureSessionsSince`.
      const { data } = await supabase
        .from("screenshots").select("*").eq("employee_uid", me.id)
        .gte("taken_at", new Date(sessionsFloorRef.current + "T00:00:00.000Z").toISOString())
        .order("taken_at", { ascending: false });
      if (!cancelled) setScreenshots(((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Screenshot>(r)!));
    };
    load();
    const channel = supabase
      .channel(`timetracker-shots:${me.id}`)
      // G-17: apply the row instead of reloading the whole list on every capture.
      .on("postgres_changes", { event: "*", schema: "timetracker", table: "screenshots", filter: `employee_uid=eq.${me.id}` }, (payload) => {
        if (cancelled) return;
        if (payload.eventType === "DELETE") {
          const gone = (payload.old as { id?: string } | null)?.id;
          if (gone) setScreenshots((prev) => prev.filter((x) => x.id !== gone));
          return;
        }
        const row = rowToCamel<Screenshot>(payload.new as Record<string, unknown>);
        if (!row?.id) return;
        setScreenshots((prev) => {
          const next = prev.some((x) => x.id === row.id) ? prev.map((x) => (x.id === row.id ? row : x)) : [row, ...prev];
          return next.sort((a, b) => String(b.takenAt ?? "").localeCompare(String(a.takenAt ?? "")));
        });
      })
      .subscribe();
    return () => {
      cancelled = true;
      supabase.removeChannel(channel);
    };
  }, [supabase, me.id]);

  const ensureSessionsSince = useCallback<DataState["ensureSessionsSince"]>(async (dateISO_) => {
    if (dateISO_ >= sessionsFloorRef.current) return; // already covered
    sessionsFloorRef.current = dateISO_;
    const [ss, sh] = await Promise.all([
      supabase.from("sessions").select("*").eq("employee_uid", me.id).gte("date", dateISO_),
      supabase.from("screenshots").select("*").eq("employee_uid", me.id)
        .gte("taken_at", new Date(dateISO_ + "T00:00:00.000Z").toISOString()).order("taken_at", { ascending: false }),
    ]);
    if (ss.data) setSessions(((ss.data as Record<string, unknown>[]) ?? []).map((r) => rowToCamel<Session>(r)!));
    if (sh.data) setScreenshots(((sh.data as Record<string, unknown>[]) ?? []).map((r) => rowToCamel<Screenshot>(r)!));
  }, [supabase, me.id]);

  const listLiveSessions = useCallback<DataState["listLiveSessions"]>(async () => {
    const { data, error } = await supabase
      .from("sessions").select("*").eq("employee_uid", me.id).eq("is_live", true);
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Session>(r)!);
  }, [supabase, me.id]);

  const getSession = useCallback<DataState["getSession"]>(async (id) => {
    const { data, error } = await supabase
      .from("sessions").select("*").eq("id", id).eq("employee_uid", me.id).maybeSingle();
    if (error) throw error;
    return data ? rowToCamel<Session>(data as Record<string, unknown>)! : null;
  }, [supabase, me.id]);

  const startSession = useCallback<DataState["startSession"]>(async (payload) => {
    await requireSession();
    const row = toSnakeRow(payload as Record<string, unknown>);
    try {
      const { data, error } = await supabase.from("sessions").insert(row).select().single();
      if (error) throw error;
      return rowToCamel<Session>(data as Record<string, unknown>)!;
    } catch (e) {
      if (!isRlsError(e)) throw e;
      // RLS rejection almost always means a stale JWT — force a fresh token
      // and retry once before giving up (ported from the original).
      await forceRefresh();
      const { data, error } = await supabase.from("sessions").insert(row).select().single();
      if (error) throw error;
      return rowToCamel<Session>(data as Record<string, unknown>)!;
    }
  }, [supabase, requireSession, forceRefresh]);

  const updateSession = useCallback<DataState["updateSession"]>(async (id, patch) => {
    const row = toSnakeRow(patch as Record<string, unknown>);
    const escribe = () => supabase.from("sessions").update(row).eq("id", id);
    let { error } = await escribe();
    // El mismo reintento con token fresco que ya tenían la vía viva y los insert (D-916). Sin él,
    // el cierre de la fila anterior al continuar en otra salía con el JWT caducado durante un corte
    // de red, volvía 401 y nadie lo repetía: la vieja seguía viva y la nueva chocaba (092) para
    // siempre (incidente del 2026-11-07, ver `recuperacion.ts`).
    if (error && isRlsError(error)) {
      await forceRefresh();
      ({ error } = await escribe());
    }
    if (error) throw error;
  }, [supabase, forceRefresh]);

  /**
   * Refrescar la sesión de Supabase a petición (D-916, la recuperación del cronómetro). Devuelve si
   * hay sesión utilizable. Si el propio cliente no contesta en diez segundos —un `fetch` colgado
   * tras cambiar de red, un candado de `navigator.locks` que nadie soltó— se rehace el cliente
   * entero: la cookie de sesión es la misma, lo que se tira es el estado atascado.
   */
  const refrescarSesion = useCallback<DataState["refrescarSesion"]>(async () => {
    try {
      const estado = await new Promise<Awaited<ReturnType<typeof checkSession>>>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("timeout")), 10_000);
        checkSession(supabase).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
      });
      if (estado === "gone") { authGoneRef.current = true; setAuthGone(true); return false; }
      if (estado === "ok" && authGoneRef.current) { authGoneRef.current = false; setAuthGone(false); }
      return estado === "ok";
    } catch {
      setSupabase(createClient());
      return false;
    }
  }, [supabase]);

  // Devuelve si el latido cayó en una fila VIVA (D-241). Antes no devolvía nada, y eso
  // escondía el caso que de verdad muerde: **un UPDATE que afecta a cero filas no es un error
  // para PostgREST**. Si la fila ya está cerrada —la cerró el cron, o la pantalla— o si la RLS
  // la filtra porque ya entró en nómina (`080_initplan_all_modules.sql:132`: la cláusula de
  // update exige `payroll_id IS NULL`), la petición vuelve limpia y sin filas. Quien llame
  // tiene que poder distinguir «guardado» de «no había dónde guardarlo».
  const updateLiveSession = useCallback<DataState["updateLiveSession"]>(async (id, patch) => {
    const row = toSnakeRow(patch as Record<string, unknown>);
    const escribe = () => supabase.from("sessions").update(row).eq("id", id).eq("is_live", true).select("id");
    let { data, error } = await escribe();
    // El mismo reintento con token fresco que ya tenían los insert (D-081). Sin él, el
    // rollover normal del JWT —cada hora— habría encendido el aviso de sesión caducada.
    if (error && isRlsError(error)) {
      await forceRefresh();
      ({ data, error } = await escribe());
    }
    if (error) throw error;
    return (data?.length ?? 0) > 0;
  }, [supabase, forceRefresh]);

  // Same insert-with-retry shape as startSession — a manager adding a
  // manual entry (or approving an "add time" request) for ANY employee is
  // just an insert; is_timetracker_admin() covers writing someone else's
  // employee_uid, same as every other admin write in this module.
  const insertSession = useCallback<DataState["insertSession"]>(async (payload) => {
    await requireSession();
    const row = toSnakeRow(payload as Record<string, unknown>);
    try {
      const { data, error } = await supabase.from("sessions").insert(row).select().single();
      if (error) throw error;
      return rowToCamel<Session>(data as Record<string, unknown>)!;
    } catch (e) {
      if (!isRlsError(e)) throw e;
      await forceRefresh();
      const { data, error } = await supabase.from("sessions").insert(row).select().single();
      if (error) throw error;
      return rowToCamel<Session>(data as Record<string, unknown>)!;
    }
  }, [supabase, requireSession, forceRefresh]);

  const removeSession = useCallback<DataState["removeSession"]>(async (id) => {
    const { error } = await supabase.from("sessions").delete().eq("id", id);
    if (error) throw error;
  }, [supabase]);

  const payrollsForWeek = useCallback<DataState["payrollsForWeek"]>(async (weekOf) => {
    const { data, error } = await supabase.from("payrolls").select("*").eq("week_of", weekOf);
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => rowToCamel<Payroll>(r)!);
  }, [supabase]);

  const insertPayroll = useCallback<DataState["insertPayroll"]>(async (payload) => {
    await requireSession();
    const row = toSnakeRow(payload as Record<string, unknown>);
    const { data, error } = await supabase.from("payrolls").insert(row).select().single();
    if (error) throw error;
    return rowToCamel<Payroll>(data as Record<string, unknown>)!;
  }, [supabase, requireSession]);

  const updatePayroll = useCallback<DataState["updatePayroll"]>(async (id, patch) => {
    await requireSession();
    const row = toSnakeRow(patch as Record<string, unknown>);
    const { error } = await supabase.from("payrolls").update(row).eq("id", id);
    if (error) throw error;
  }, [supabase, requireSession]);

  const removePayroll = useCallback<DataState["removePayroll"]>(async (id) => {
    const { error } = await supabase.from("payrolls").delete().eq("id", id);
    if (error) throw error;
  }, [supabase]);

  // ---- talones de pago (D-538) ----
  const payRates = useCallback<DataState["payRates"]>(async () => {
    const { data, error } = await supabase.from("pay_rates").select("employee_uid, hourly_rate, ot_multiplier, ot_weekly_hours");
    if (error) throw error;
    // numeric llega de PostgREST como número, pero un texto no rompe nada pasando por Number().
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => ({
      employeeUid: r.employee_uid as string,
      hourlyRate: Number(r.hourly_rate),
      otMultiplier: Number(r.ot_multiplier),
      otWeeklyHours: Number(r.ot_weekly_hours),
    }));
  }, [supabase]);

  const savePayRate = useCallback<DataState["savePayRate"]>(async (employeeUid, tarifa) => {
    await requireSession();
    const { error } = await supabase.from("pay_rates").upsert({
      employee_uid: employeeUid,
      hourly_rate: tarifa.hourlyRate,
      ot_multiplier: tarifa.otMultiplier,
      ot_weekly_hours: tarifa.otWeeklyHours,
      updated_at: new Date().toISOString(),
      updated_by: me.id,
    });
    if (error) throw error;
  }, [supabase, requireSession, me.id]);

  const paystubsForPeriod = useCallback<DataState["paystubsForPeriod"]>(async (periodStart) => {
    const { data, error } = await supabase.from("paystubs").select("*").eq("period_start", periodStart);
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => talonDeFila(rowToCamel(r)!));
  }, [supabase]);

  const paystubsForYear = useCallback<DataState["paystubsForYear"]>(async (year, employeeUids) => {
    if (!employeeUids.length) return [];
    const { data, error } = await supabase.from("paystubs").select("*")
      .in("employee_uid", employeeUids)
      .gte("period_start", `${year}-01-01`)
      .lte("period_start", `${year}-12-31`);
    if (error) throw error;
    return ((data as Record<string, unknown>[] | null) ?? []).map((r) => talonDeFila(rowToCamel(r)!));
  }, [supabase]);

  const insertPaystubs = useCallback<DataState["insertPaystubs"]>(async (stubs) => {
    if (!stubs.length) return;
    await requireSession();
    // Uno a uno: un talón que ya existe (23505, el índice único) no debe tumbar a los demás. Ese
    // choque es otro administrador que llegó antes con la misma foto, y la suya es la que vale.
    for (const s of stubs) {
      const { id: _id, createdAt: _c, ...resto } = s;
      void _id; void _c;
      const row = { ...toSnakeRow(resto as unknown as Record<string, unknown>), created_by: me.id };
      const { error } = await supabase.from("paystubs").insert(row);
      if (error && (error as { code?: string }).code !== "23505") throw error;
    }
  }, [supabase, requireSession, me.id]);

  const removePaystubOfPayroll = useCallback<DataState["removePaystubOfPayroll"]>(async (payrollId) => {
    const { error } = await supabase.from("paystubs").delete().eq("payroll_id", payrollId);
    // Sin la migración 170 la tabla no existe, y entonces no hay talón que borrar: reabrir un lote no
    // puede depender de eso. Cualquier otro error sí para, para no dejar un talón huérfano.
    if (error && !["42P01", "PGRST205"].includes((error as { code?: string }).code ?? "")) throw error;
  }, [supabase]);

  // ---- handoff del día (439). La persona solo escribe por la función: el autor y las fechas los pone la base ----
  const handoffs = useCallback<DataState["handoffs"]>(async (desde, hasta, uid) => {
    const regla = await supabase.from("handoff_rule").select("starts_on").maybeSingle();
    if (regla.error) {
      if (faltaElHandoff(regla.error)) return { estado: "sin-tabla" };
      throw regla.error;
    }
    if (!regla.data) return { estado: "sin-tabla" };
    const filas: Handoff[] = [];
    // De mil en mil: PostgREST corta ahí, y una fila que no llega se leería como «falta».
    for (let i = 0; ; i += 1000) {
      let q = supabase.from("day_handoffs").select("*").gte("day", desde).lte("day", hasta);
      if (uid) q = q.eq("employee_uid", uid);
      const { data, error } = await q.order("day").order("employee_uid").range(i, i + 999);
      if (error) throw error;
      const trozo = (data as Record<string, unknown>[] | null) ?? [];
      filas.push(...trozo.map((r) => rowToCamel<Handoff>(r)!));
      if (trozo.length < 1000) break;
    }
    return { estado: "ok", desde: (regla.data as { starts_on: string }).starts_on, filas };
  }, [supabase]);

  const saveHandoff = useCallback<DataState["saveHandoff"]>(async ({ day, body, version, archivo, anterior }) => {
    await requireSession();
    const nuevo = archivo && archivo !== "quitar" ? archivo : null;
    const { data, error } = await supabase.rpc("guardar_mi_handoff", {
      p_day: day, p_body: body, p_version: version, p_keep_file: archivo === null,
      p_file_path: nuevo?.path ?? null, p_file_name: nuevo?.name ?? null,
    });
    if (error) throw error;
    const fila = rowToCamel<Handoff>(data as Record<string, unknown>)!;
    // El archivo que ya no usa la fila se borra; si no se puede, solo sobra en el almacén.
    if (anterior && anterior !== fila.filePath) void supabase.storage.from(CUBO_DE_HANDOFFS).remove([anterior]).catch(() => {});
    return fila;
  }, [supabase, requireSession]);

  const uploadHandoffFile = useCallback<DataState["uploadHandoffFile"]>(async (path, blob) => {
    await requireSession();
    const { error } = await supabase.storage.from(CUBO_DE_HANDOFFS).upload(path, blob, { contentType: blob.type, upsert: false });
    if (error) throw error;
    return path;
  }, [supabase, requireSession]);

  const handoffFileUrl = useCallback<DataState["handoffFileUrl"]>(async (h) => {
    // Lo que el navegador no enseña (Word, Excel, HEIC) baja con su nombre; imágenes y PDF se abren.
    const abre = seVeEnLaTarjeta(h.fileType) || h.fileType === "application/pdf";
    const { data, error } = await supabase.storage.from(CUBO_DE_HANDOFFS)
      .createSignedUrl(h.filePath ?? "", 300, abre ? undefined : { download: h.fileName ?? true });
    if (error) throw error;
    return data.signedUrl;
  }, [supabase]);

  const insertProject = useCallback<DataState["insertProject"]>(async (payload) => {
    const row = toSnakeRow(payload as Record<string, unknown>);
    const { error } = await supabase.from("projects").insert(row);
    if (error) throw error;
  }, [supabase]);

  const updateProject = useCallback<DataState["updateProject"]>(async (id, patch) => {
    const row = toSnakeRow(patch as Record<string, unknown>);
    const { error } = await supabase.from("projects").update(row).eq("id", id);
    if (error) throw error;
  }, [supabase]);

  const insertAssignment = useCallback<DataState["insertAssignment"]>(async (payload) => {
    const row = toSnakeRow(payload as Record<string, unknown>);
    const { error } = await supabase.from("assignments").insert(row);
    if (error) throw error;
  }, [supabase]);

  const updateAssignment = useCallback<DataState["updateAssignment"]>(async (id, patch) => {
    const row = toSnakeRow(patch as Record<string, unknown>);
    const { error } = await supabase.from("assignments").update(row).eq("id", id);
    if (error) throw error;
  }, [supabase]);

  const removeAssignment = useCallback<DataState["removeAssignment"]>(async (id) => {
    await quitaAsignacion(supabase, id);
  }, [supabase]);

  const claimRequest = useCallback<DataState["claimRequest"]>(async (id, patch) => {
    const row = toSnakeRow({ ...patch, resolvedAt: new Date().toISOString() });
    const { data, error } = await supabase.from("requests").update(row).eq("id", id).eq("status", "pending").select().maybeSingle();
    if (error) throw error;
    return data ? rowToCamel<TimeRequest>(data as Record<string, unknown>) : null;
  }, [supabase]);

  const resetRequestToPending = useCallback<DataState["resetRequestToPending"]>(async (id) => {
    const { error } = await supabase.from("requests").update({ status: "pending", resolved_at: null, resolved_by: null }).eq("id", id);
    if (error) throw error;
  }, [supabase]);

  const updateEmployeeSettings = useCallback<DataState["updateEmployeeSettings"]>(async (employeeId, patch) => {
    const row = toSnakeRow({ id: employeeId, ...patch });
    const { error } = await supabase.from("employee_settings").upsert(row);
    if (error) throw error;
  }, [supabase]);

  const updateSettings = useCallback<DataState["updateSettings"]>(async (patch) => {
    const merged: AppSettings = { ...APP_SETTINGS, ...patch };
    await requireSession();
    const { error } = await supabase.from("settings").update({ data: merged }).eq("id", "app");
    if (error) throw error;
  }, [supabase, requireSession]);

  const logAudit = useCallback<DataState["logAudit"]>(async (action, detail) => {
    try { await supabase.from("audit").insert({ who: me.id, action, detail: detail || "" }); }
    catch { /* best-effort, matches the original's .catch(()=>{}) */ }
  }, [supabase, me.id]);

  const screenshotSignedUrl = useCallback<DataState["screenshotSignedUrl"]>(async (path, expiresIn = 3600) => {
    const { data, error } = await supabase.storage.from("timetracker-screenshots").createSignedUrl(path, expiresIn);
    if (error) throw error;
    return data.signedUrl;
  }, [supabase]);

  const addRequest = useCallback<DataState["addRequest"]>(async (type, payload) => {
    const row = toSnakeRow({ employeeUid: me.id, type, status: "pending", payload });
    const { error } = await supabase.from("requests").insert(row);
    if (error) throw error;
  }, [supabase, me.id]);

  const deleteScreenshot = useCallback<DataState["deleteScreenshot"]>(async (id, path) => {
    // La fila primero, pidiendo lo borrado: si RLS no deja, no hay error sino 0 filas, y eso es un fallo.
    const { data, error } = await supabase.from("screenshots").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!data || data.length === 0) throw new Error("no se borró la captura (sin permiso o ya no existe)");
    if (path) { try { await supabase.storage.from("timetracker-screenshots").remove([path]); } catch { /* best-effort */ } }
    // Fuera de la lista local ya: el DELETE de Realtime con filtro (employee_uid=eq…) nunca llega —la fila
    // vieja solo trae la llave—, así que esperar al canal dejaba la tarjeta en pantalla.
    setScreenshots((prev) => prev.filter((x) => x.id !== id));
  }, [supabase]);

  const deleteMyRecentScreenshot = useCallback<DataState["deleteMyRecentScreenshot"]>(async (id) => {
    const { data, error } = await supabase.rpc("borrar_mi_captura_reciente", { p_id: id });
    if (error) throw error;
    const path = typeof data === "string" ? data : null;
    if (path) { try { await supabase.storage.from("timetracker-screenshots").remove([path]); } catch { /* best-effort */ } }
    const at = new Date().toISOString();
    setScreenshots((prev) => prev.map((x) => (x.id === id ? { ...x, path: null, url: null, deletedByEmployeeAt: at } : x)));
  }, [supabase]);

  const uploadScreenshot = useCallback<DataState["uploadScreenshot"]>(async ({ employeeUid, sessionId, blob, date, activityPercent }) => {
    const path = `${employeeUid}/${sessionId || "misc"}/${Date.now()}.jpg`;
    const { error: upErr } = await supabase.storage
      .from("timetracker-screenshots")
      .upload(path, blob, { contentType: "image/jpeg" });
    if (upErr) throw upErr;
    const row = toSnakeRow({ employeeUid, sessionId: sessionId || null, path, date: date || null, activityPercent: activityPercent || 0 });
    const { data, error } = await supabase.from("screenshots").insert(row).select().single();
    if (error) throw error;
    return rowToCamel<Screenshot>(data as Record<string, unknown>)!;
  }, [supabase]);

  const insertBlankScreenshot = useCallback<DataState["insertBlankScreenshot"]>(async ({ employeeUid, sessionId, date }) => {
    const row = toSnakeRow({ employeeUid, sessionId: sessionId || null, path: null, date: date || null, activityPercent: 0, noActivity: true });
    const { data, error } = await supabase.from("screenshots").insert(row).select().single();
    if (error) throw error;
    return rowToCamel<Screenshot>(data as Record<string, unknown>)!;
  }, [supabase]);

  // profiles.full_name lives in `public` (shared identity); employee_settings
  // (city/pay info) lives in `timetracker` — two writes, same split D-066
  // already established for reads. employee_settings may not have a row yet
  // (nobody creates one on grant — see layout.tsx), so this upserts.
  const updateMyAccount = useCallback<DataState["updateMyAccount"]>(async (patch) => {
    const [p, es] = await Promise.all([
      supabase.schema("public").from("profiles").update({ full_name: patch.fullName.trim() }).eq("id", me.id),
      supabase.from("employee_settings").upsert({
        id: me.id, city: patch.city.trim(), pay_method: patch.payMethod || null, pay_details: patch.payDetails.trim(),
      }),
    ]);
    if (p.error) throw p.error;
    if (es.error) throw es.error;
  }, [supabase, me.id]);

  const signOutEverywhere = useCallback<DataState["signOutEverywhere"]>(async () => {
    // Los avisos de sus aparatos se quitan antes, con la sesión todavía viva; si no se puede, se cierra igual.
    const sinAvisos = await cierraEnTodos(olvidaTodosMisAparatos, async () => {
      const { error } = await supabase.auth.signOut({ scope: "global" });
      if (error) throw error;
    });
    // Igual que en el otro cierre: la exención del corte de las 20:00 es de la persona, y esto
    // no recarga la página (D-248).
    olvidarExencion();
    if (!sinAvisos) throw new Error("Signed out everywhere, but some devices may still show notifications. Sign in and try again. · Se cerró sesión en todos, pero algún dispositivo puede seguir mostrando notificaciones. Entra e inténtalo otra vez.");
  }, [supabase]);

  // Flush any session patches / screenshots buffered locally from a prior
  // dropped connection, and keep retrying on an interval + on reconnect
  // (D-074). Works on web too; most valuable on the desktop app, where a
  // field site's flaky wifi shouldn't lose tracked time.
  // La cola reenvía por la vía VIVA, no por `updateSession` (D-241). Un latido que se quedó
  // en la cola y sale media hora tarde no es un dato, es ruido tardío: aplicado sobre una fila
  // ya cerrada le pisaba `end_ms` y `live_note`, y con ello borraba la marca `closed:cron` de
  // la que depende reabrir en D-197. Con la guarda de `is_live`, ese parche no encuentra fila.
  //
  // En modo capacitación (D-490) la cola NO arranca: lo que haya en ella es trabajo REAL de antes, y
  // vaciarla por la vía de práctica lo tiraría (la práctica no tiene filas reales vivas, D-242 lo
  // contaría como «descartado»). Se queda guardada y sale al apagar la práctica, que vuelve a montar
  // este proveedor en real.
  const capacitacion = useCapacitacion();
  useEffect(() => {
    if (capacitacion.activa) return;
    initOfflineQueue({
      updateLiveSession, uploadScreenshot,
      quien: async () => (await supabase.auth.getSession()).data.session?.user.id ?? null,
      duenoDeLaSesion: async (id) => {
        const { data, error } = await supabase.from("sessions").select("employee_uid").eq("id", id).maybeSingle();
        if (error) throw error;
        return (data?.employee_uid as string | undefined) ?? null;
      },
    });
  }, [capacitacion.activa, updateLiveSession, uploadScreenshot, supabase]);

  const real: DataState = useMemo(() => ({
    ready, me, tiendas, settings, projects, myAssignments: assignments, mySessions: sessions, ensureSessionsSince, myPayrolls: payrolls,
    myRequests: requests, addRequest,
    toast, notify,
    listLiveSessions, getSession, startSession, updateSession, updateLiveSession, refrescarSesion,
    myScreenshots: screenshots, latestScreenshot: screenshots[0] ?? null, screenshotSignedUrl, deleteScreenshot, deleteMyRecentScreenshot,
    uploadScreenshot, insertBlankScreenshot,
    updateMyAccount, signOutEverywhere,
    allEmployees, hubDisponible, allProjects, allAssignments, allRequests, sessionsSince, sessionsByProject,
    auditLog, logAudit, liveSessions,
    insertSession, removeSession,
    payrollsForWeek, insertPayroll, updatePayroll, removePayroll,
    payRates, savePayRate, paystubsForPeriod, paystubsForYear, insertPaystubs, removePaystubOfPayroll,
    handoffs, saveHandoff, uploadHandoffFile, handoffFileUrl,
    insertProject, updateProject, insertAssignment, updateAssignment, removeAssignment,
    claimRequest, resetRequestToPending, updateEmployeeSettings, updateSettings,
  }), [tiendas, addRequest, allAssignments, allEmployees, hubDisponible, allProjects, allRequests, assignments, auditLog, claimRequest, deleteMyRecentScreenshot, deleteScreenshot, ensureSessionsSince, getSession, handoffFileUrl, handoffs, insertAssignment, insertBlankScreenshot, insertPayroll, insertPaystubs, insertProject, insertSession, listLiveSessions, liveSessions, logAudit, me, notify, payRates, payrolls, payrollsForWeek, paystubsForPeriod, paystubsForYear, projects, ready, refrescarSesion, removeAssignment, removePayroll, removePaystubOfPayroll, removeSession, requests, resetRequestToPending, saveHandoff, savePayRate, screenshotSignedUrl, screenshots, sessions, sessionsByProject, sessionsSince, settings, signOutEverywhere, startSession, toast, updateAssignment, updateEmployeeSettings, updateLiveSession, updateMyAccount, updatePayroll, updateProject, updateSession, updateSettings, uploadHandoffFile, uploadScreenshot]);
  // Modo capacitación (D-490): cada función clasificada en `capacitacion-datos.ts` —pasa, se practica
  // o se bloquea—. Ninguna escritura llega a la base desde aquí mientras dure. Las funciones se crean
  // UNA vez por práctica y leen el proveedor de cada momento por `realRef`: con identidades nuevas en
  // cada pintado, los efectos del cronómetro que dependen de ellas se volverían a montar sin parar.
  const realRef = useRef(real);
  realRef.current = real;
  const funcionesDeLaPractica = useMemo(
    () => (capacitacion.activa ? funcionesDePractica(() => realRef.current, capacitacion.libreta, capacitacion.activa) : null),
    [capacitacion.activa, capacitacion.libreta],
  );
  // Memoizado: `conPractica` devuelve un objeto nuevo en cada pintado; con esto solo cambia cuando cambia algo de verdad.
  const value: DataState = useMemo(
    () => (funcionesDeLaPractica ? conPractica(real, funcionesDeLaPractica, capacitacion.practica) : real),
    [real, funcionesDeLaPractica, capacitacion.practica],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {toast && <div className="toast">{toast}</div>}
      {authGone && <SessionExpired />}
    </Ctx.Provider>
  );
}
