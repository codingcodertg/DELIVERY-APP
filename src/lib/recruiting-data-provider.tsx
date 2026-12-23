"use client";

import { buscaDuplicado, patronNombre, patronTel } from "@/lib/recruiting/candidato-duplicado";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { VisorDeArchivo, type ArchivoEnVisor } from "@/components/VisorDeArchivo";
import { pdfFueraDelVisor, SEGUNDOS_DEL_ENLACE } from "@/lib/visor-de-archivos";
import { isNativeApp } from "@/lib/native-bridge";
import { createClient } from "@/lib/recruiting/supabase/client";
import { bumpSort, sortByIds } from "@/lib/recruiting/sort-plan";
import { creaCandidatosEnVivo } from "@/lib/recruiting/candidatos-en-vivo";
import type {
  Attachment,
  StageHistory,
  QuestionSet,
  Candidate,
  Contact,
  CustomField,
  Job,
  Profile,
  Question,
  Settings,
  Stage,
  Template,
} from "@/lib/recruiting/types";
import { DEFAULT_SETTINGS, DEFAULT_STAGES } from "@/lib/recruiting/constants";
import { etapasEnIdioma } from "@/lib/recruiting/etapas-idioma";
import { usePrefs } from "@/lib/prefs";
import type { Scorecard } from "@/lib/recruiting/scorecards";
import { checkSession } from "@/lib/session-guard";
import { SessionExpired } from "@/components/SessionExpired";
import { nombreDelCv, nombreSeguro } from "@/lib/recruiting/nombre-del-cv";
import type { Profile as PerfilDelHub } from "@/lib/types";
import { contactoDelGuardado, TIPOS_QUE_GUARDAN, yaGuardadoEnRingCentral } from "@/lib/recruiting/contacto-ringcentral";
import { notaDelGuardado } from "@/lib/recruiting/agendas-ringcentral";
import { estandarizaCandidato } from "@/lib/recruiting/formato";
import { LATIDO_DE_CONTACTOS_MS, creaContactosNuevos, fundeContactos } from "@/lib/recruiting/contactos-nuevos";
import { todasLasFilas } from "@/lib/puntualidad";

/** La interfaz que cumplen el proveedor real y el del demo (`recruiting-demo-data-provider.tsx`). */
export interface DataState {
  ready: boolean;
  me: Profile | null;
  /** El perfil DEL HUB de quien entra (D-720): `role` es el de Entregas (admin = puede dar permisos), no el de RR. HH. */
  hub: PerfilDelHub | null;
  settings: Settings;
  roles: string[];
  questions: Question[];
  templates: Template[];
  customFields: CustomField[];
  recruiters: Profile[];
  candidates: Candidate[];
  contacts: Contact[];
  jobs: Job[];
  questionSets: QuestionSet[];
  addQuestionSet: (name: string) => Promise<void>;
  updateQuestionSet: (id: string, patch: Partial<QuestionSet>) => Promise<void>;
  deleteQuestionSet: (id: string) => Promise<void>;
  importScorecard: (sc: Scorecard) => Promise<number>;
  /** Las etapas con el nombre en el idioma de la persona (D-687): lo que pinta cualquier pantalla. */
  stages: Stage[];
  /** Las etapas tal como están en la base, sin traducir: solo para editarlas en Ajustes. */
  stagesGuardadas: Stage[];
  attachments: Attachment[];
  toast: string;
  notify: (msg: string) => void;
  // candidate CRUD
  /** Crea al candidato; si la BASE ya tiene a esa persona (mismo teléfono o nombre), NO crea otro: devuelve el existente
   *  con `yaExistia: true` (reunión 11 nov, duplicados de Indeed). */
  addCandidate: (c: Partial<Candidate>) => Promise<(Candidate & { yaExistia?: boolean }) | null>;
  /** true cuando la base confirmó el cambio; un fallo ya se avisó con notify (la entrevista no borra su borrador si falla). */
  updateCandidate: (id: string, patch: Partial<Candidate>) => Promise<boolean>;
  deleteCandidate: (id: string) => Promise<void>;
  toggleFavorite: (id: string) => Promise<void>;
  /** true si el contacto quedó guardado; un fallo ya se avisó con notify (Llamadas pendientes no sigue si falla). */
  addContact: (candidateId: string, entry: Partial<Contact>) => Promise<boolean>;
  contactsFor: (candidateId: string) => Contact[];
  stageHistoryFor: (candidateId: string) => StageHistory[];
  // resume/CV attachments (Supabase Storage)
  /** Sube el CV y lo guarda como «<nombre del candidato> resume.<ext>» (D-590). `candidateName` lo pasa quien acaba de
   *  crear al candidato (aún no está en `candidates`); si no, se busca en la lista. */
  uploadResume: (candidateId: string, file: File, candidateName?: string) => Promise<void>;
  removeResume: (candidateId: string) => Promise<void>;
  openResumeFile: (candidateId: string) => Promise<void>;
  /** El enlace CORTO del CV para pegarlo en un mensaje (D-590 «Copiar para el gerente»; corto desde D-593:
   *  `/api/cv/<token>`, lo firma el servidor y vale 7 días): `null` sin CV o si falla. */
  resumeLink: (candidateId: string) => Promise<string | null>;
  // multiple attachments (#3)
  attachmentsFor: (candidateId: string) => Attachment[];
  addAttachment: (candidateId: string, file: File) => Promise<void>;
  removeAttachment: (attachmentId: string) => Promise<void>;
  openAttachment: (attachmentId: string) => Promise<void>;
  // settings CRUD
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  addQuestion: (q: Partial<Question>) => Promise<void>;
  updateQuestion: (id: string, patch: Partial<Question>) => Promise<void>;
  deleteQuestion: (id: string) => Promise<void>;
  duplicateQuestion: (id: string) => Promise<void>;
  reorderQuestions: (ids: string[]) => Promise<void>;
  addTemplate: (t: Partial<Template>) => Promise<void>;
  deleteTemplate: (id: string) => Promise<void>;
  addCustomField: (label: string) => Promise<void>;
  deleteCustomField: (id: string) => Promise<void>;
  // user management — role/avatar/delete retired D-053: user management for
  // recruiting now lives entirely in deliveries' own /users (see
  // updateUserRecruitingAccess in data-provider.tsx). updateUserName stays;
  // it has no other caller today either, but wasn't part of that unification.
  updateUserName: (userId: string, name: string) => Promise<void>;
  // jobs / requisitions
  addJob: (j: Partial<Job>) => Promise<void>;
  updateJob: (id: string, patch: Partial<Job>) => Promise<void>;
  deleteJob: (id: string) => Promise<void>;
  // pipeline stages
  addStage: (s: Partial<Stage>) => Promise<void>;
  updateStage: (id: string, patch: Partial<Stage>) => Promise<void>;
  deleteStage: (id: string) => Promise<void>;
}

/** Exportado para que el proveedor del modo demo monte el MISMO contexto: `useData()` no cambia en las pantallas. */
export const Ctx = createContext<DataState | null>(null);

export function useData(): DataState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useData must be used within DataProvider");
  return ctx;
}

// `DEFAULT_SETTINGS` vive en constants.ts desde D-932: la semilla del demo lo usa sin cargar este fichero.
export { DEFAULT_SETTINGS };

export function DataProvider({ children, me, hub = null }: { children: React.ReactNode; me: Profile | null; hub?: PerfilDelHub | null }) {
  const supabase = useMemo(() => createClient(), []);
  const [ready, setReady] = useState(false);
  const [authGone, setAuthGone] = useState(false);
  /**
   * Por qué se quedó vacía la pantalla (D-171).
   *
   * `loadFailedRef` ya existía, pero es un ref y solo lo miraba el reintento: si la carga
   * fallaba sin que la sesión estuviera muerta —un 401 de permisos, la red, un error que
   * devuelve la base— la persona veía **el módulo vacío y mudo**, y tras cinco reintentos
   * se rendía sin decir nada. Eso pasó, y diagnosticarlo costó ir a la base a comprobar
   * que los datos estaban ahí.
   *
   * Ahora el motivo se guarda y se enseña. Un módulo vacío que explica por qué está vacío
   * se arregla en un minuto; uno mudo se arregla preguntando.
   */
  const [fallo, setFallo] = useState<string | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [questions, setQuestions] = useState<Question[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [recruiters, setRecruiters] = useState<Profile[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [questionSets, setQuestionSets] = useState<QuestionSet[]>([]);
  const [stages, setStages] = useState<Stage[]>(DEFAULT_STAGES);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [stageHistory, setStageHistory] = useState<StageHistory[]>([]);
  const [toast, setToast] = useState("");
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // El idioma del hub (D-687). Los avisos de abajo hablaban solo inglés. `tr` va por ref para no tocar las
  // dependencias de cada useCallback: cambia el idioma, no la identidad de las acciones.
  const { lang, t } = usePrefs();
  const tRef = useRef(t);
  tRef.current = t;
  const tr = useCallback((en: string, es: string) => tRef.current(en, es), []);
  const stagesEnIdioma = useMemo(() => etapasEnIdioma(stages, lang), [stages, lang]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2400);
  }, []);

  // Refresh a near/already-expired token before reading — see the identical
  // comment in data-provider.tsx's reloadAll (D-081) for why: a stale token
  // doesn't error, it just makes every read look like it returned nothing.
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
    // Devuelve si HAY sesión, y eso es lo importante ahora. Antes solo refrescaba y se
    // encogía de hombros; reloadAll seguía y disparaba las consultas igual.
    //
    // Sin sesión, supabase-js manda la clave anónima como Authorization, así que las
    // consultas salían como `anon`. Eso venía "funcionando" porque anon tenía SELECT sobre
    // todo — es decir, la app servía datos sin autenticar y no se notaba. Al retirarle esos
    // permisos (081) el error salió a la luz: 401 "permission denied for table profiles".
    //
    // Se sigue tragando cualquier excepción, por la razón de D-088: un fetch cancelado a
    // media navegación no debe tumbar la carga. Pero ahora dice que no la tiene, y quien
    // llama decide en vez de preguntar a la base sin credenciales.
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

  // Candidatos en vivo (D-NEXT): eventos, puesta al día y escrituras locales pasan por aquí para no pisarse.
  const candidatesRef = useRef<Candidate[]>(candidates);
  candidatesRef.current = candidates;
  const vivo = useMemo(() => creaCandidatosEnVivo({
    sesion: ensureSession,
    leeFilas: async (ids) => {
      const { data, error } = await supabase.from("candidates").select("*").in("id", ids);
      return error ? null : ((data ?? []) as Candidate[]);
    },
    leeLigera: async () => {
      const { data, count, error } = await supabase.from("candidates")
        .select("id, updated_at", { count: "exact" }).order("created_at", { ascending: false });
      return error || !data ? null : { filas: data as { id: string; updated_at: string }[], completa: count === data.length };
    },
    actuales: () => candidatesRef.current,
    cambia: setCandidates,
  }), [supabase, ensureSession]);

  // Contactos de otras pestañas y personas: sin realtime, se piden los nuevos (contactos-nuevos.ts).
  const contactosNuevos = useMemo(() => creaContactosNuevos({
    sesion: ensureSession,
    leeDesde: async (iso) => {
      const r = await todasLasFilas<Contact>((a, b) => supabase.from("contacts").select("*")
        .gte("created_at", iso).order("created_at").order("id").range(a, b));
      return r.error ? null : r.filas;
    },
    cambia: setContacts,
  }), [supabase, ensureSession]);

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
  const reloadAll = useCallback(async () => {
    try {
      // Sin sesión no se pregunta: una consulta anónima ya no devuelve datos, devuelve
      // 401. Se marca como fallida y el efecto de recuperación reintenta en cuanto la
      // sesión aparezca — que es lo que pasa un instante después al hidratar.
      if (!(await ensureSession())) {
        loadFailedRef.current = true;
        setFallo("no-session");
        return;
      }
      const marca = vivo.marca();
      const [s, q, t, cf, p, c, co, j, st, at, sh, qs] = await Promise.all([
        supabase.from("settings").select("*").eq("id", 1).maybeSingle(),
        supabase.from("questions").select("*").order("sort"),
        supabase.from("templates").select("*").order("created_at"),
        supabase.from("custom_fields").select("*").order("sort"),
        // profiles lives in `public`, not `recruiting` — this client defaults
        // to `recruiting`, so this one call overrides it explicitly. Selects
        // recruiting_role (not the deliveries `role` column — same bug class
        // as updateUserRole) and filters to people who actually have
        // recruiting access, so a deliveries-only driver/sales/warehouse user
        // never shows up as a "recruiter" here. ROLE_INFO only has entries for
        // admin|manager|recruiter, so a deliveries role leaking through here
        // would crash the Users page, not just show wrong data.
        supabase.schema("public").from("profiles")
          .select("id, full_name, recruiting_role, avatar_url")
          .not("recruiting_role", "is", null)
          .order("full_name"),
        supabase.from("candidates").select("*").order("created_at", { ascending: false }),
        // Por tramos: PostgREST corta en 1000 y ya hay más. Sin los viejos, alguien ya llamado parece no llamado.
        todasLasFilas<Contact>((a, b) => supabase.from("contacts").select("*")
          .order("created_at", { ascending: false }).order("id").range(a, b))
          .then((r) => (r.error ? { data: null, error: { message: r.error } } : { data: r.filas, error: null })),
        supabase.from("jobs").select("*").order("created_at", { ascending: false }),
        supabase.from("stages").select("*").order("sort"),
        supabase.from("attachments").select("*").order("created_at", { ascending: false }),
        supabase.from("stage_history").select("*").order("entered_at", { ascending: true }),
        supabase.from("question_sets").select("*").order("created_at"),
      ]);
      if (s.data) setSettings(s.data as Settings);
      if (q.data) setQuestions(q.data as Question[]);
      if (t.data) setTemplates(t.data as Template[]);
      if (cf.data) setCustomFields(cf.data as CustomField[]);
      if (p.data) {
        // Map recruiting_role -> role: everything downstream (ROLE_INFO
        // lookups, the Users page role <select>, etc.) reads Profile.role and
        // means "role inside recruiting" when it does.
        setRecruiters(
          p.data.map((row: { id: string; full_name: string | null; recruiting_role: string; avatar_url: string | null }) => ({
            id: row.id,
            full_name: row.full_name,
            role: row.recruiting_role,
            avatar_url: row.avatar_url,
          })) as Profile[],
        );
      }
      if (c.data) { setCandidates(c.data as Candidate[]); vivo.trasRecargar(marca); }
      if (co.data) { setContacts(fundeContactos([], co.data)); contactosNuevos.cargados(co.data); }
      if (j.data) setJobs(j.data as Job[]);
      if (st.data && st.data.length) setStages(st.data as Stage[]);
      if (at.data) setAttachments(at.data as Attachment[]);
      if (sh.data) setStageHistory(sh.data as StageHistory[]);
      if (qs.data) setQuestionSets(qs.data as QuestionSet[]);
      setReady(true);

      // Un error DEVUELTO no es una excepción: supabase-js contesta { data: null, error }
      // sin lanzar nada, así que Promise.all resolvía tan tranquilo, los setters se
      // saltaban por `if (x.data)` y la pantalla quedaba vacía y "lista". Ese es el
      // camino exacto del 401 anónimo: ni un error visible, ni un reintento.
      // El PRIMER error, con su mensaje. Antes solo se sabía que "algo" falló, y el mensaje
      // —que es el que dice si fue permisos, red o esquema— se tiraba a la basura.
      const primero = [s, q, t, cf, p, c, co, j, st, at, sh, qs]
        .find((r) => r && "error" in r && r.error) as { error?: { message?: string } } | undefined;
      loadFailedRef.current = !!primero;
      setFallo(primero ? (primero.error?.message ?? "error") : null);
      if (!primero) retriesRef.current = 0;
    } catch (e) {
      loadFailedRef.current = true;
      setFallo((e as Error)?.message || "network");
    } finally {
      setReady(true);
    }
  }, [supabase, ensureSession, vivo, contactosNuevos]);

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


  useEffect(() => {
    reloadAll();
    // Coalescencia (250 ms, como data-provider): una ráfaga de eventos —una acción que escribe varias filas— es una
    // sola recarga, y se lee cuando la ráfaga ya terminó y no a medio escribir.
    let timerRecarga: ReturnType<typeof setTimeout> | null = null;
    const alCambiar = () => {
      if (timerRecarga) clearTimeout(timerRecarga);
      timerRecarga = setTimeout(() => { timerRecarga = null; void reloadAll(); }, 250);
    };
    // Aquí solo `public.profiles`; `recruiting.candidates` tiene su propio canal (efecto siguiente). Las demás tablas del
    // esquema `recruiting` NO están en la publicación `supabase_realtime` (comprobado el 2026-12-21): escucharlas no
    // recibe nada. Para otra en vivo: añadirla a la publicación Y su `.on()`.
    // postgres_changes always needs the real schema regardless of the client's default, unlike .from().
    const channel = supabase
      .channel("recruiting-realtime")
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, alCambiar)
      .subscribe();
    return () => {
      if (timerRecarga) clearTimeout(timerRecarga);
      supabase.removeChannel(channel);
    };
  }, [supabase, reloadAll]);

  // Candidatos en vivo (D-NEXT, migración 431). En su PROPIO canal: si la tabla no está en la publicación, el servidor
  // rechaza la suscripción del canal entero, y compartirlo dejaría sin eventos a `profiles`. Rechazado, se suelta y se
  // vuelve a intentar al volver a la ventana o a los 5 min; mientras, sigue la puesta al día al volver.
  useEffect(() => {
    let parado = false;
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let intento = 0;
    let otraVez: ReturnType<typeof setTimeout> | null = null;
    let fueraDesde: number | null = null;
    const alDia = () => { vivo.ponteAlDia(); contactosNuevos.pide(); };
    const conecta = () => {
      if (parado || canal) return;
      if (otraVez) { clearTimeout(otraVez); otraVez = null; }
      // Un nombre por intento: `channel()` devuelve el anterior si aún se está cerrando.
      const c = supabase.channel(`recruiting-candidates-${++intento}`);
      canal = c;
      c.on("postgres_changes", { event: "*", schema: "recruiting", table: "candidates" }, (e) => {
        vivo.evento(e.eventType, ((e.eventType === "DELETE" ? e.old : e.new) as { id?: unknown } | null)?.id);
        // Registrar una llamada suele tocar también al candidato (etiqueta, etapa): el contacto llegó justo antes.
        if (e.eventType !== "DELETE") contactosNuevos.pide();
      })
        // «ok» llega cuando la suscripción a Postgres ya está activa, también en cada reconexión: lo que cambió en el
        // hueco no lo trae ningún evento, así que se compara una vez.
        .on("system", {}, (m: { extension?: string; status?: string }) => {
          if (m.extension !== "postgres_changes" || canal !== c) return;
          if (m.status === "ok") { alDia(); return; }
          canal = null;
          void supabase.removeChannel(c);
          if (!parado) otraVez = setTimeout(conecta, 5 * 60_000);
        })
        .subscribe();
    };
    const seFue = () => { fueraDesde ??= Date.now(); };
    const volvio = (minimo: number) => {
      const fuera = fueraDesde === null ? 0 : Date.now() - fueraDesde;
      const estabaFuera = fueraDesde !== null;
      fueraDesde = null;
      if (!estabaFuera || fuera < minimo) return;
      conecta();
      alDia();
    };
    const alVer = () => { if (document.visibilityState === "hidden") seFue(); else volvio(0); };
    // En el escritorio una ventana tapada no siempre se marca como oculta: también cuenta un minuto sin foco.
    const alFoco = () => { if (document.visibilityState !== "hidden") volvio(60_000); };
    const alConectar = () => { conecta(); alDia(); };
    // Un «📞 Llamar» o un «Ya le llamé» de otra persona no toca al candidato, así que ningún evento lo trae.
    const latido = setInterval(() => { if (document.visibilityState !== "hidden") contactosNuevos.pide(); }, LATIDO_DE_CONTACTOS_MS);
    conecta();
    document.addEventListener("visibilitychange", alVer);
    window.addEventListener("blur", seFue);
    window.addEventListener("focus", alFoco);
    window.addEventListener("online", alConectar);
    return () => {
      parado = true;
      if (otraVez) clearTimeout(otraVez);
      document.removeEventListener("visibilitychange", alVer);
      window.removeEventListener("blur", seFue);
      window.removeEventListener("focus", alFoco);
      window.removeEventListener("online", alConectar);
      clearInterval(latido);
      vivo.para();
      contactosNuevos.para();
      if (canal) void supabase.removeChannel(canal);
    };
  }, [supabase, vivo, contactosNuevos]);

  // ---------------- Candidate CRUD ----------------
  const addCandidate = useCallback<DataState["addCandidate"]>(
    async (c) => {
      // D-610: nombre, teléfono y correo con el formato estándar, entre por donde entre.
      const payload = { ...estandarizaCandidato(c), created_by: me?.id ?? null };
      // Antes de crear, se pregunta a la BASE (no a la lista del navegador, que puede estar vieja) si ya está esa
      // persona: mismo teléfono en cualquier formato, o mismo nombre. Si está, se devuelve la existente.
      const pTel = patronTel(payload.phone ?? null);
      const pNom = patronNombre(payload.name ?? null);
      const [porTel, porNom] = await Promise.all([
        pTel ? supabase.from("candidates").select("*").ilike("phone", pTel).limit(25) : Promise.resolve({ data: [] as Candidate[] }),
        pNom ? supabase.from("candidates").select("*").ilike("name", pNom).limit(25) : Promise.resolve({ data: [] as Candidate[] }),
      ]);
      const existente = buscaDuplicado([...((porTel.data ?? []) as Candidate[]), ...((porNom.data ?? []) as Candidate[])], payload);
      if (existente) {
        setCandidates((prev) => (prev.some((x) => x.id === existente.id) ? prev : [existente, ...prev]));
        return { ...existente, yaExistia: true };
      }
      const { data, error } = await supabase.from("candidates").insert(payload).select().single();
      if (error) {
        notify("Error: " + error.message);
        return null;
      }
      // El evento en vivo de esta misma alta puede haberla puesto ya.
      const nueva = data as Candidate;
      vivo.toca(nueva.id);
      setCandidates((prev) => (prev.some((x) => x.id === nueva.id) ? prev : [nueva, ...prev]));
      return nueva;
    },
    [supabase, me, notify, vivo],
  );

  const updateCandidate = useCallback<DataState["updateCandidate"]>(
    async (id, patch) => {
      // stamp stage entry time whenever the status changes (for "days in stage")
      const finalPatch: Partial<Candidate> = estandarizaCandidato(
        patch.status !== undefined ? { ...patch, stage_changed_at: new Date().toISOString() } : patch,
      );
      const termina = vivo.escribe(id);
      setCandidates((prev) => prev.map((c) => (c.id === id ? { ...c, ...finalPatch } : c)));
      try {
        const { error } = await supabase.from("candidates").update(finalPatch).eq("id", id);
        if (error) { notify("Error: " + error.message); return false; }
        return true;
      } catch (e) {
        notify("Error: " + (e instanceof Error ? e.message : String(e)));
        return false;
      } finally {
        termina();
      }
    },
    [supabase, notify, vivo],
  );

  const deleteCandidate = useCallback<DataState["deleteCandidate"]>(
    async (id) => {
      const termina = vivo.escribe(id);
      setCandidates((prev) => prev.filter((c) => c.id !== id));
      try {
        const { error } = await supabase.from("candidates").delete().eq("id", id);
        if (error) notify("Error: " + error.message);
      } finally {
        termina();
      }
    },
    [supabase, notify, vivo],
  );

  const toggleFavorite = useCallback<DataState["toggleFavorite"]>(
    async (id) => {
      const c = candidates.find((x) => x.id === id);
      if (!c) return;
      await updateCandidate(id, { favorite: !c.favorite });
    },
    [candidates, updateCandidate],
  );

  const addContact = useCallback<DataState["addContact"]>(
    async (candidateId, entry) => {
      const payload = { candidate_id: candidateId, created_by: me?.id ?? null, ...entry };
      const { data, error } = await supabase.from("contacts").insert(payload).select().single();
      if (error) {
        notify("Error: " + error.message);
        return false;
      }
      setContacts((prev) => fundeContactos(prev, [data as Contact]));
      // D-591: al llamar o textear, el candidato se guarda en la agenda de RingCentral («Andres Ugarte WA BRO»), una
      // sola vez (su historial dice si ya está). Sin esperar: el toque ya abrió RingCentral.
      if (entry.type && TIPOS_QUE_GUARDAN.has(entry.type) && !yaGuardadoEnRingCentral(contacts.filter((k) => k.candidate_id === candidateId))) {
        void guardarEnRingCentral(candidateId);
      }
      return true;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [supabase, me, notify, contacts],
  );

  /** Pide al servidor que guarde al candidato en RingCentral y deja la traza en su historial. Un fallo se dice y no
   *  estorba: la llamada o el texto ya salieron. */
  const guardarEnRingCentral = async (candidateId: string) => {
    try {
      const res = await fetch("/api/recruiting/rc-contact", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ candidateId }),
      });
      const b = await res.json().catch(() => ({}));
      if (b.ok) {
        // D-594: la traza dice en qué agendas quedó («… · Careers, Andrés»); un fallo en alguna se avisa y no borra el resto.
        const agendas: string[] = Array.isArray(b.agendas) ? b.agendas : [];
        const traza = { candidate_id: candidateId, created_by: me?.id ?? null, ...contactoDelGuardado(notaDelGuardado(b.display ?? "", agendas)) };
        const { data } = await supabase.from("contacts").insert(traza).select().single();
        if (data) setContacts((prev) => fundeContactos(prev, [data as Contact]));
        if (b.created) notify(`RingCentral ✓ ${b.display ?? ""}${agendas.length ? ` (${agendas.join(", ")})` : ""}`);
        if (Array.isArray(b.fallos) && b.fallos.length) notify("RingCentral: " + b.fallos.join(" · "));
      } else if (b.error) {
        notify("RingCentral: " + b.error);
      }
    } catch (e) {
      notify("RingCentral: " + (e as Error).message);
    }
  };

  const contactsFor = useCallback(
    (candidateId: string) => contacts.filter((c) => c.candidate_id === candidateId),
    [contacts],
  );
  const stageHistoryFor = useCallback(
    (candidateId: string) =>
      stageHistory
        .filter((h) => h.candidate_id === candidateId)
        .sort((a, b) => a.entered_at.localeCompare(b.entered_at)),
    [stageHistory],
  );

  // ---------------- Resume / CV (Supabase Storage) ----------------
  const uploadResume = useCallback<DataState["uploadResume"]>(
    async (candidateId, file, candidateName) => {
      // D-590: el fichero se renombra al subirlo: «Ana Pérez resume.pdf». El dueño: «todos los resume que suba al cv
      // part upload ahi automaticamente se rename al nombre del candidato + resume».
      const nombre = nombreDelCv(candidateName ?? candidates.find((c) => c.id === candidateId)?.name, file.name);
      const path = `${candidateId}/${Date.now()}_${nombreSeguro(nombre)}`;
      const { error } = await supabase.storage.from("resumes").upload(path, file, { upsert: true });
      if (error) {
        notify(tr("Upload failed: ", "No se pudo subir: ") + error.message);
        return;
      }
      // remove any previous file to avoid orphans
      const prev = candidates.find((c) => c.id === candidateId)?.resume_path;
      if (prev && prev !== path) await supabase.storage.from("resumes").remove([prev]);
      // Attaching the CV *is* the proof we have their resume — flag it, instead of
      // making someone tick the box separately and forget.
      await updateCandidate(candidateId, { resume_path: path, resume_name: nombre, resume_passed: true });
      notify(tr("CV attached ✓", "CV adjuntado ✓"));
    },
    [supabase, candidates, updateCandidate, notify],
  );

  const removeResume = useCallback<DataState["removeResume"]>(
    async (candidateId) => {
      const c = candidates.find((x) => x.id === candidateId);
      if (c?.resume_path) await supabase.storage.from("resumes").remove([c.resume_path]);
      await updateCandidate(candidateId, { resume_path: null, resume_name: null });
      notify(tr("CV removed", "CV quitado"));
    },
    [supabase, candidates, updateCandidate, notify],
  );

  // Visor dentro de la app para CV y adjuntos (antes window.open). En Android nativo el PDF sigue afuera.
  const [visor, setVisor] = useState<ArchivoEnVisor | null>(null);
  // `ruta`: la del cubo «resumes», para volver a firmar el enlace (dura poco) mientras el visor siga abierto.
  const muestra = useCallback((url: string, nombre: string, ruta: string) => {
    if (pdfFueraDelVisor(nombre, isNativeApp(), navigator.userAgent)) { window.open(url, "_blank"); return; }
    const refirmar = async () => (await supabase.storage.from("resumes").createSignedUrl(ruta, SEGUNDOS_DEL_ENLACE)).data?.signedUrl ?? null;
    setVisor({ url, nombre, refirmar });
  }, [supabase]);

  const openResumeFile = useCallback<DataState["openResumeFile"]>(
    async (candidateId) => {
      const c = candidates.find((x) => x.id === candidateId);
      if (!c?.resume_path) return;
      const { data, error } = await supabase.storage
        .from("resumes")
        .createSignedUrl(c.resume_path, SEGUNDOS_DEL_ENLACE);
      if (error || !data) {
        notify(tr("Could not open CV: ", "No se pudo abrir el CV: ") + (error?.message ?? tr("unknown", "desconocido")));
        return;
      }
      muestra(data.signedUrl, c.resume_name ?? c.resume_path.split("/").pop() ?? "CV", c.resume_path);
    },
    [supabase, candidates, notify, muestra],
  );

  const resumeLink = useCallback<DataState["resumeLink"]>(
    async (candidateId) => {
      try {
        const res = await fetch("/api/recruiting/cv-link", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ candidateId }),
        });
        const b = await res.json().catch(() => ({}));
        if (!res.ok || b.error) { notify(tr("Could not link CV: ", "No se pudo enlazar el CV: ") + (b.error ?? res.status)); return null; }
        return (b.url as string | null) ?? null;
      } catch (e) {
        notify(tr("Could not link CV: ", "No se pudo enlazar el CV: ") + (e as Error).message);
        return null;
      }
    },
    [notify],
  );

  // ---------------- Multiple attachments (#3) ----------------
  const attachmentsFor = useCallback(
    (candidateId: string) => attachments.filter((a) => a.candidate_id === candidateId),
    [attachments],
  );

  const addAttachment = useCallback<DataState["addAttachment"]>(
    async (candidateId, file) => {
      const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, "_");
      const path = `${candidateId}/att_${Math.random().toString(36).slice(2, 8)}_${safe}`;
      const { error: upErr } = await supabase.storage.from("resumes").upload(path, file, { upsert: true });
      if (upErr) { notify(tr("Upload failed: ", "No se pudo subir: ") + upErr.message); return; }
      const { error } = await supabase.from("attachments").insert({
        candidate_id: candidateId, path, name: file.name, created_by: me?.id ?? null,
      });
      if (error) { notify("Error: " + error.message); return; }
      reloadAll();
      notify(tr("File attached ✓", "Archivo adjuntado ✓"));
    },
    [supabase, me, notify, reloadAll],
  );

  const removeAttachment = useCallback<DataState["removeAttachment"]>(
    async (attachmentId) => {
      const a = attachments.find((x) => x.id === attachmentId);
      if (a) await supabase.storage.from("resumes").remove([a.path]);
      setAttachments((prev) => prev.filter((x) => x.id !== attachmentId));
      const { error } = await supabase.from("attachments").delete().eq("id", attachmentId);
      if (error) notify("Error: " + error.message);
      else notify(tr("File removed", "Archivo quitado"));
    },
    [supabase, attachments, notify],
  );

  const openAttachment = useCallback<DataState["openAttachment"]>(
    async (attachmentId) => {
      const a = attachments.find((x) => x.id === attachmentId);
      if (!a) return;
      const { data, error } = await supabase.storage.from("resumes").createSignedUrl(a.path, SEGUNDOS_DEL_ENLACE);
      if (error || !data) { notify(tr("Could not open file: ", "No se pudo abrir el archivo: ") + (error?.message ?? tr("unknown", "desconocido"))); return; }
      muestra(data.signedUrl, a.name, a.path);
    },
    [supabase, attachments, notify, muestra],
  );

  // ---------------- Settings CRUD ----------------
  const saveSettings = useCallback<DataState["saveSettings"]>(
    async (patch) => {
      setSettings((prev) => ({ ...prev, ...patch }));
      const { error } = await supabase.from("settings").update(patch).eq("id", 1);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const addQuestion = useCallback<DataState["addQuestion"]>(
    async (q) => {
      const sort = questions.length;
      const { error } = await supabase.from("questions").insert({ sort, ...q });
      if (error) notify("Error: " + error.message);
      else reloadAll();
    },
    [supabase, questions.length, notify, reloadAll],
  );

  const updateQuestion = useCallback<DataState["updateQuestion"]>(
    async (id, patch) => {
      setQuestions((prev) => prev.map((q) => (q.id === id ? { ...q, ...patch } : q)));
      const { error } = await supabase.from("questions").update(patch).eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const deleteQuestion = useCallback<DataState["deleteQuestion"]>(
    async (id) => {
      setQuestions((prev) => prev.filter((q) => q.id !== id));
      const { error } = await supabase.from("questions").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const duplicateQuestion = useCallback<DataState["duplicateQuestion"]>(
    async (id) => {
      const original = questions.find((q) => q.id === id);
      if (!original) return;
      // Make room for the copy right after the original: bump everything
      // after it (in the same set) up by one sort slot first.
      // G-19 (D-201): the same one-column writes the loop made (`update({ sort })`, nothing
      // else touched), but in parallel — one round trip instead of N in series. The arithmetic
      // is lib/recruiting/sort-plan.ts, tested against the old loop.
      const bumps = bumpSort(questions.filter((q) => q.set_id === original.set_id), original.sort, { inclusive: false });
      const bumped = await Promise.all(bumps.map((b) => supabase.from("questions").update({ sort: b.sort }).eq("id", b.id)));
      const bumpErr = bumped.find((r) => r.error)?.error;
      if (bumpErr) { notify("Error: " + bumpErr.message); return; }
      const { error } = await supabase.from("questions").insert({
        text: original.text,
        text_es: original.text_es,
        category: original.category,
        role: original.role,
        active: original.active,
        weight: original.weight,
        scale: original.scale,
        set_id: original.set_id,
        sort: original.sort + 1,
      });
      if (error) { notify("Error: " + error.message); return; }
      reloadAll();
    },
    [supabase, questions, notify, reloadAll],
  );

  const reorderQuestions = useCallback<DataState["reorderQuestions"]>(
    async (ids) => {
      const sortById = new Map(ids.map((id, i) => [id, i]));
      setQuestions((prev) => prev.map((q) => (sortById.has(q.id) ? { ...q, sort: sortById.get(q.id)! } : q)));
      // G-19 (D-201): same `update({ sort })` per dragged id as before, in parallel instead of
      // in series. Only the sort column travels, so nothing another person edited gets overwritten.
      const results = await Promise.all(sortByIds(ids).map((p) => supabase.from("questions").update({ sort: p.sort }).eq("id", p.id)));
      const err = results.find((r) => r.error)?.error;
      if (err) notify("Error: " + err.message);
    },
    [supabase, notify],
  );

  const addTemplate = useCallback<DataState["addTemplate"]>(
    async (t) => {
      const { error } = await supabase.from("templates").insert(t);
      if (error) notify("Error: " + error.message);
      else reloadAll();
    },
    [supabase, notify, reloadAll],
  );

  const deleteTemplate = useCallback<DataState["deleteTemplate"]>(
    async (id) => {
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      const { error } = await supabase.from("templates").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const addCustomField = useCallback<DataState["addCustomField"]>(
    async (label) => {
      const sort = customFields.length;
      const { error } = await supabase.from("custom_fields").insert({ label, sort });
      if (error) notify("Error: " + error.message);
      else reloadAll();
    },
    [supabase, customFields.length, notify, reloadAll],
  );

  const deleteCustomField = useCallback<DataState["deleteCustomField"]>(
    async (id) => {
      setCustomFields((prev) => prev.filter((c) => c.id !== id));
      const { error } = await supabase.from("custom_fields").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const addJob = useCallback<DataState["addJob"]>(
    async (j) => {
      const { error } = await supabase.from("jobs").insert(j);
      if (error) notify("Error: " + error.message);
      else { reloadAll(); notify(tr("Job created ✓", "Puesto creado ✓")); }
    },
    [supabase, notify, reloadAll],
  );
  const updateJob = useCallback<DataState["updateJob"]>(
    async (id, patch) => {
      setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
      const { error } = await supabase.from("jobs").update(patch).eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );
  const deleteJob = useCallback<DataState["deleteJob"]>(
    async (id) => {
      setJobs((prev) => prev.filter((j) => j.id !== id));
      const { error } = await supabase.from("jobs").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );

  const addQuestionSet = useCallback<DataState["addQuestionSet"]>(
    async (name) => {
      const isFirst = questionSets.length === 0;
      const { error } = await supabase.from("question_sets").insert({ name, is_default: isFirst });
      if (error) notify("Error: " + error.message);
      else { reloadAll(); notify(tr("Question set added ✓", "Grupo de preguntas agregado ✓")); }
    },
    [supabase, questionSets.length, notify, reloadAll],
  );
  const updateQuestionSet = useCallback<DataState["updateQuestionSet"]>(
    async (id, patch) => {
      // only one default at a time
      if (patch.is_default) {
        await supabase.from("question_sets").update({ is_default: false }).neq("id", id);
      }
      setQuestionSets((prev) => prev.map((s) => (patch.is_default ? { ...s, is_default: s.id === id } : s.id === id ? { ...s, ...patch } : s)));
      const { error } = await supabase.from("question_sets").update(patch).eq("id", id);
      if (error) {
        // 23505 = unique violation: only one set may claim a given position.
        if (error.code === "23505" && patch.role) {
          const taken = questionSets.find((s) => s.role === patch.role && s.id !== id);
          notify(tr(`"${patch.role}" is already used by the "${taken?.name ?? "another"}" set. A position can only have one set.`, `"${patch.role}" ya lo usa el grupo "${taken?.name ?? "otro"}". Un puesto solo puede tener un grupo.`));
        } else {
          notify("Error: " + error.message);
        }
        reloadAll(); // the optimistic patch above never landed — put it back
        return;
      }
      reloadAll();
    },
    [supabase, notify, reloadAll, questionSets],
  );
  const deleteQuestionSet = useCallback<DataState["deleteQuestionSet"]>(
    async (id) => {
      setQuestionSets((prev) => prev.filter((s) => s.id !== id));
      const { error } = await supabase.from("question_sets").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
      else reloadAll();
    },
    [supabase, notify, reloadAll],
  );

  const importScorecard = useCallback<DataState["importScorecard"]>(
    async (sc) => {
      // 1) Ensure the role exists on the settings row.
      const curRoles = settings.roles || [];
      if (!curRoles.includes(sc.role)) {
        const { error } = await supabase.from("settings").update({ roles: [...curRoles, sc.role] }).eq("id", 1);
        if (error) { notify("Error: " + error.message); return 0; }
      }
      // 2) Reuse the question set by name, or create it. Both the lookup and the
      // duplicate check hit the DB rather than local state: `questionSets` is
      // stale for the whole window between an import and the reload it triggers,
      // and trusting it there lets a second click create a same-named set and
      // import a second copy of every question.
      const { data: existing, error: findErr } = await supabase
        .from("question_sets")
        .select("id")
        .eq("name", sc.set_name)
        .maybeSingle();
      if (findErr) { notify("Error: " + findErr.message); return 0; }

      let setId = existing?.id as string | undefined;
      if (setId) {
        // Nothing in the schema stops duplicate question rows, so importing into
        // a set that already has questions would silently double it. Refuse.
        const { count, error } = await supabase
          .from("questions")
          .select("id", { count: "exact", head: true })
          .eq("set_id", setId);
        if (error) { notify("Error: " + error.message); return 0; }
        if ((count ?? 0) > 0) {
          notify(tr(`"${sc.set_name}" already has ${count} questions — nothing imported.`, `"${sc.set_name}" ya tiene ${count} preguntas — no se importó nada.`));
          return 0;
        }
      } else {
        const { data, error } = await supabase
          .from("question_sets")
          .insert({ name: sc.set_name, role: sc.role, is_default: questionSets.length === 0 })
          .select("id")
          .single();
        if (error || !data) { notify("Error: " + (error?.message ?? tr("could not create set", "no se pudo crear el grupo"))); return 0; }
        setId = data.id as string;
      }
      // 3) Bulk-insert the questions.
      const base = questions.length;
      const rows = sc.items.map((it, i) => ({
        text: it.text_en,
        text_es: it.text_es,
        category: it.category_en,
        role: sc.role,
        active: true,
        set_id: setId,
        scale: it.scale,
        sort: base + i,
      }));
      const { error } = await supabase.from("questions").insert(rows);
      if (error) { notify("Error: " + error.message); return 0; }
      reloadAll();
      notify(tr(`${rows.length} questions imported ✓`, `${rows.length} preguntas importadas ✓`));
      return rows.length;
    },
    [supabase, settings.roles, questionSets, questions.length, notify, reloadAll],
  );

  const addStage = useCallback<DataState["addStage"]>(
    async (s) => {
      const key = (s.key || s.label || "stage").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") + "_" + Math.random().toString(36).slice(2, 6);
      // Place the new active stage right after the last active stage but before
      // the terminal (won/lost) stages. `sort` is an INTEGER column, so we shift
      // every stage at/after that slot down by one to make room (a fractional
      // sort like 3.5 would throw "invalid input syntax for type integer").
      const activeSorts = stages.filter((x) => x.type === "active").map((x) => x.sort);
      const newSort = activeSorts.length ? Math.max(...activeSorts) + 1 : 0;
      const toShift = stages.filter((x) => x.sort >= newSort);
      // G-19 (D-201): same `update({ sort })` per shifted stage, in parallel. Only sort travels
      // (stages has no realtime channel, so a full-row write could have overwritten someone
      // else's edit). Before, a failure here was silently ignored; now it stops the insert.
      const shifted = await Promise.all(bumpSort(toShift, newSort, { inclusive: true }).map((b) => supabase.from("stages").update({ sort: b.sort }).eq("id", b.id)));
      const shiftErr = shifted.find((r) => r.error)?.error;
      if (shiftErr) { notify("Error: " + shiftErr.message); return; }
      const { error } = await supabase.from("stages").insert({ key, type: "active", color: "#6b7686", sort: newSort, ...s });
      if (error) notify("Error: " + error.message);
      else { reloadAll(); notify(tr("Stage added ✓", "Etapa agregada ✓")); }
    },
    [supabase, stages, notify, reloadAll],
  );
  const updateStage = useCallback<DataState["updateStage"]>(
    async (id, patch) => {
      setStages((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)).sort((a, b) => a.sort - b.sort));
      const { error } = await supabase.from("stages").update(patch).eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, notify],
  );
  const deleteStage = useCallback<DataState["deleteStage"]>(
    async (id) => {
      const s = stages.find((x) => x.id === id);
      if (s && s.type !== "active") { notify(tr("The Hired/Discarded stages can't be deleted", "Las etapas Contratado/Descartado no se pueden borrar")); return; }
      if (s && candidates.some((c) => c.status === s.key)) { notify(tr("Move its candidates out first", "Primero mueve sus candidatos a otra etapa")); return; }
      setStages((prev) => prev.filter((x) => x.id !== id));
      const { error } = await supabase.from("stages").delete().eq("id", id);
      if (error) notify("Error: " + error.message);
    },
    [supabase, stages, candidates, notify],
  );

  const updateUserName = useCallback<DataState["updateUserName"]>(
    async (userId, name) => {
      const clean = name.trim();
      if (!clean) { notify(tr("Name can't be empty", "El nombre no puede quedar vacío")); return; }
      setRecruiters((prev) => prev.map((p) => (p.id === userId ? { ...p, full_name: clean } : p)));
      const { error } = await supabase.schema("public").from("profiles").update({ full_name: clean }).eq("id", userId);
      if (error) { notify("Error: " + error.message); reloadAll(); }
      else notify(tr("Name updated ✓", "Nombre actualizado ✓"));
    },
    [supabase, notify, reloadAll],
  );

  // Memoizado (dependencias explícitas): antes era un objeto nuevo en cada render y repintaba a todos los consumidores
  // aunque nada de lo que leen hubiera cambiado.
  const value: DataState = useMemo(() => ({
    ready,
    me,
    hub,
    settings,
    roles: settings.roles || [],
    questions,
    templates,
    customFields,
    recruiters,
    candidates,
    contacts,
    jobs,
    stages: stagesEnIdioma,
    stagesGuardadas: stages,
    attachments,
    toast,
    notify,
    addCandidate,
    updateCandidate,
    deleteCandidate,
    toggleFavorite,
    addContact,
    contactsFor,
    stageHistoryFor,
    uploadResume,
    removeResume,
    openResumeFile,
    resumeLink,
    attachmentsFor,
    addAttachment,
    removeAttachment,
    openAttachment,
    saveSettings,
    addQuestion,
    updateQuestion,
    deleteQuestion,
    duplicateQuestion,
    reorderQuestions,
    addTemplate,
    deleteTemplate,
    addCustomField,
    deleteCustomField,
    updateUserName,
    addJob,
    updateJob,
    deleteJob,
    questionSets,
    addQuestionSet,
    updateQuestionSet,
    importScorecard,
    deleteQuestionSet,
    addStage,
    updateStage,
    deleteStage,
  }), [addAttachment, addCandidate, addContact, addCustomField, addJob, addQuestion, addQuestionSet, addStage, addTemplate, attachments, attachmentsFor, candidates, contacts, contactsFor, customFields, deleteCandidate, deleteCustomField, deleteJob, deleteQuestion, deleteQuestionSet, deleteStage, deleteTemplate, duplicateQuestion, hub, importScorecard, jobs, me, notify, openAttachment, openResumeFile, questionSets, questions, ready, recruiters, removeAttachment, removeResume, reorderQuestions, resumeLink, saveSettings, settings, stageHistoryFor, stages, stagesEnIdioma, templates, toast, toggleFavorite, updateCandidate, updateJob, updateQuestion, updateQuestionSet, updateStage, updateUserName, uploadResume]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {visor && <VisorDeArchivo archivo={visor} onClose={() => setVisor(null)} t={tr} />}
      {toast && <div className="toast">{toast}</div>}
      {authGone && <SessionExpired />}
      {/* Vacío pero explicado (D-171). Solo cuando la sesión NO está muerta: para eso ya
          está SessionExpired, y dos avisos a la vez sobre lo mismo se leen como un error
          del aviso. El botón reintenta al momento en vez de esperar al siguiente ciclo. */}
      {!authGone && fallo && (
        <div className="rec-load-fail">
          <b>No se pudieron cargar los datos.</b>
          <span>{fallo === "no-session" ? "La sesión no llegó a establecerse." : fallo}</span>
          <button className="btn btn-sm btn-primary" onClick={() => { retriesRef.current = 0; void reloadAll(); }}>
            Reintentar
          </button>
        </div>
      )}
    </Ctx.Provider>
  );
}
