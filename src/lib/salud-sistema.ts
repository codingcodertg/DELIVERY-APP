// ============================================================
// Bot de salud del sistema (D-NEXT, 2026-12-11). La parte pura: niveles, textos en español y la regla de
// «solo avisar cuando cambia». La usan /api/salud-sistema (el bot de la laptop la llama cada 5 min),
// /api/salud-sistema/alerta (manda el correo), /api/cron/salud-sistema (pg_cron, cada hora: la campana) y la
// pantalla «Salud del sistema». Sin base ni red: se prueba en salud-sistema.test.ts.
//
// Por qué existe: Supabase se colgó dos veces (cada ~15 días), la facturación de Google Maps se apagó sin aviso
// (mapas y millas caídos) y un ALTER ROLE tumbó producción. Nadie se enteró hasta que la gente se quejó.
// ============================================================

export type Nivel = "ok" | "warn" | "fail" | "gris";

export const CHEQUEOS = ["base", "auth", "maps", "correo", "cron", "tamano", "conexiones", "errores"] as const;
export type IdDeChequeo = (typeof CHEQUEOS)[number];

export const TITULOS: Record<IdDeChequeo, string> = {
  base: "Base de datos",
  auth: "Inicio de sesión (Supabase Auth)",
  maps: "Google Maps",
  correo: "Correo (Resend)",
  cron: "Tareas programadas (pg_cron)",
  tamano: "Tamaño de la base",
  conexiones: "Conexiones a la base",
  errores: "Errores de la app (última hora)",
};

export interface Chequeo {
  id: IdDeChequeo;
  nivel: Nivel;
  /** Qué pasa, en español llano. */
  mensaje: string;
  /** Qué hacer. Vacío si todo está bien. */
  queHacer: string;
  /** Milisegundos que tardó (cuando aplica). */
  ms?: number;
}

export const esChequeo = (x: unknown): x is IdDeChequeo => typeof x === "string" && (CHEQUEOS as readonly string[]).includes(x);

// ---- Umbrales (con fecha: envejecen) ---------------------------------------------------------------------------
/** Más lento que esto, la base «contesta pero lenta». Medido 2026-12-11: ~150-400 ms desde Vercel. */
export const BASE_LENTA_MS = 2500;
/** El límite que dio el dueño (Micro, «1 GB»). OJO: en Micro 1 GB es la MEMORIA; el disco es de 8 GB. Se usa como
 *  referencia prudente. Medido 2026-12-11: la base pesa 220 MB (22 %). Ajustar aquí si se decide otra referencia. */
export const LIMITE_BASE_BYTES = 1024 ** 3;
export const TAMANO_WARN = 0.7;
export const TAMANO_FAIL = 0.9;
/** Conexiones: 2026-12-11 había 38 de 60. */
export const CONEXIONES_WARN = 0.8;
export const CONEXIONES_FAIL = 0.95;
/** «job startup timeout» sale suelto casi a diario (ruido conocido, ver la 356). Solo cuenta si se amontona. */
export const CRON_ARRANQUE_WARN = 6;
export const CRON_HTTP_WARN = 3;
export const ERRORES_WARN = 25;
/** Google Maps: se mide una vez cada 30 min si sale bien (cuesta una llamada); 10 min si falla. */
export const MAPS_CACHE_OK_MS = 30 * 60_000;
export const MAPS_CACHE_FALLO_MS = 10 * 60_000;
/** Cuántas lecturas seguidas en rojo antes de avisar (un arranque en frío lento no manda correo). */
export const FALLAS_SEGUIDAS_PARA_AVISAR = 2;

const MB = 1024 ** 2;
const mb = (b: number) => b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${Math.round(b / MB)} MB`;
const ok = (id: IdDeChequeo, mensaje: string, ms?: number): Chequeo => ({ id, nivel: "ok", mensaje, queHacer: "", ...(ms != null ? { ms } : {}) });

const REINICIO = "Supabase Dashboard → proyecto iwhcsvgujydebdyllcqu → Settings → General → Restart project (2–3 min, el hub no responde mientras).";

// ---- Evaluadores --------------------------------------------------------------------------------------------------
export function evaluaBase(r: { ok: boolean; ms: number; motivo?: string | null }): Chequeo {
  if (!r.ok) return {
    id: "base", nivel: "fail", ms: r.ms,
    mensaje: `La base no contesta (${r.motivo || "sin respuesta"}). Nadie puede usar el hub.`,
    queHacer: `Mira status.supabase.com. Si Supabase está bien, reinicia el proyecto: ${REINICIO}`,
  };
  if (r.ms > BASE_LENTA_MS) return {
    id: "base", nivel: "warn", ms: r.ms,
    mensaje: `La base contesta, pero lenta (${(r.ms / 1000).toFixed(1)} s).`,
    queHacer: "Si sigue lenta más de 15 min, revisa Disk IO y CPU en el panel de Supabase; puede ser el aviso de un cuelgue.",
  };
  return ok("base", `Contesta en ${r.ms} ms.`, r.ms);
}

export function evaluaAuth(r: { ok: boolean; ms: number; motivo?: string | null }): Chequeo {
  if (!r.ok) return {
    id: "auth", nivel: "fail", ms: r.ms,
    mensaje: `El servicio de inicio de sesión no contesta (${r.motivo || "sin respuesta"}). Nadie puede entrar.`,
    queHacer: `Mira status.supabase.com. Si la base también falla, reinicia el proyecto: ${REINICIO}`,
  };
  return ok("auth", `Contesta en ${r.ms} ms.`, r.ms);
}

/** Google contesta 200 aunque la facturación esté apagada: lo que cuenta es el `status` del cuerpo. */
export function evaluaMaps(r: { configurado: boolean; status?: string | null; error?: string | null; motivoRed?: string | null }): Chequeo {
  if (!r.configurado) return {
    id: "maps", nivel: "warn", mensaje: "No hay llave de Google Maps (GOOGLE_MAPS_API_KEY).",
    queHacer: "Sin llave, los mapas y las millas usan el respaldo gratuito. Agrega la llave en Vercel si se quitó por error.",
  };
  if (r.motivoRed) return {
    id: "maps", nivel: "warn", mensaje: `No se pudo preguntar a Google (${r.motivoRed}).`,
    queHacer: "Suele ser pasajero. Si se repite, abre un mapa del hub y mira si carga.",
  };
  const s = (r.status ?? "").toUpperCase();
  if (s === "OK" || s === "ZERO_RESULTS") return ok("maps", "La llave funciona (mapas y millas de Google).");
  const detalle = r.error ? ` Google dice: «${r.error.slice(0, 160)}»` : "";
  if (s === "OVER_QUERY_LIMIT") return {
    id: "maps", nivel: "warn", mensaje: `Google Maps llegó a su límite de uso.${detalle}`,
    queHacer: "Revisa las cuotas en console.cloud.google.com → APIs & Services → Quotas.",
  };
  return {
    id: "maps", nivel: "fail",
    mensaje: `Google Maps rechaza la llave (${s || "respuesta rara"}): los mapas y las millas de Google están caídos.${detalle}`,
    queHacer: "Casi siempre es la facturación: console.cloud.google.com → Billing → que la cuenta esté activa y con tarjeta válida. Luego APIs & Services → Credentials → la llave.",
  };
}

export function evaluaCorreo(configurado: boolean): Chequeo {
  if (configurado) return ok("correo", "Resend está configurado (llave y remitente).");
  return {
    id: "correo", nivel: "warn", mensaje: "El correo no está configurado: no salen correos (ni las alertas de este bot).",
    queHacer: "En Vercel → Settings → Environment Variables: RESEND_API_KEY y NOTIFY_FROM_EMAIL (o RESEND_EMAIL_DOMAIN).",
  };
}

/** Lo que devuelve `public.salud_bot_resumen()` (migración 397). */
export interface ResumenDeLaBase {
  db_bytes: number;
  conexiones: number;
  conexiones_max: number;
  tablas: { nombre: string; bytes: number }[];
  cron_fallas: { trabajo: string; motivo: string; veces: number }[];
  http_fallas: { ruta: string; tipo: string; veces: number }[];
  errores_hora: number;
}

const SIN_396 = "falta aplicar la migración 397";
const gris = (id: IdDeChequeo, motivo: string): Chequeo => ({ id, nivel: "gris", mensaje: `Sin datos: ${motivo}.`, queHacer: "" });

export function evaluaCron(r: ResumenDeLaBase | null, motivo: string | null): Chequeo {
  if (!r) return gris("cron", motivo ?? SIN_396);
  const arranque = r.cron_fallas.filter((f) => /startup timeout/i.test(f.motivo)).reduce((a, f) => a + f.veces, 0);
  const otras = r.cron_fallas.filter((f) => !/startup timeout/i.test(f.motivo));
  const http = r.http_fallas.reduce((a, f) => a + f.veces, 0);
  const partes: string[] = [];
  if (otras.length) partes.push(otras.slice(0, 3).map((f) => `${f.trabajo}: ${f.motivo} (x${f.veces})`).join("; "));
  if (arranque >= CRON_ARRANQUE_WARN) partes.push(`${arranque} trabajos no arrancaron a tiempo`);
  if (http >= CRON_HTTP_WARN) partes.push(r.http_fallas.slice(0, 3).map((f) => `${f.ruta}: ${f.tipo} (x${f.veces})`).join("; "));
  if (!partes.length) return ok("cron", arranque || http ? `Sin fallas importantes en 3 h (${arranque + http} sueltas, normales).` : "Sin fallas en las últimas 3 h.");
  return {
    id: "cron", nivel: "warn", mensaje: `Fallas en las últimas 3 h: ${partes.join(" · ")}.`,
    queHacer: "Abre Central Hub Monitoring → Fallas de la app (origen cron) para ver el detalle. Si son «startup timeout» en montón, la base está saturada.",
  };
}

export function evaluaTamano(r: ResumenDeLaBase | null, motivo: string | null, limite = LIMITE_BASE_BYTES): Chequeo {
  if (!r) return gris("tamano", motivo ?? SIN_396);
  const p = r.db_bytes / limite;
  const top = r.tablas.slice(0, 3).map((t) => `${t.nombre} ${mb(t.bytes)}`).join(", ");
  const msg = `${mb(r.db_bytes)} de ${mb(limite)} (${Math.round(p * 100)} %).${top ? ` Las más grandes: ${top}.` : ""}`;
  if (p >= TAMANO_FAIL) return { id: "tamano", nivel: "fail", mensaje: msg, queHacer: "Hay que limpiar ya las tablas más grandes (cachés, historiales) o subir de plan en Supabase." };
  if (p >= TAMANO_WARN) return { id: "tamano", nivel: "warn", mensaje: msg, queHacer: "Planea una limpieza de las tablas más grandes antes de llegar al 90 %." };
  return ok("tamano", msg);
}

export function evaluaConexiones(r: ResumenDeLaBase | null, motivo: string | null): Chequeo {
  if (!r) return gris("conexiones", motivo ?? SIN_396);
  const max = r.conexiones_max || 1;
  const p = r.conexiones / max;
  const msg = `${r.conexiones} de ${max} conexiones en uso (${Math.round(p * 100)} %).`;
  if (p >= CONEXIONES_FAIL) return { id: "conexiones", nivel: "fail", mensaje: msg, queHacer: `La base está por no aceptar a nadie más. Si no baja en minutos, reinicia: ${REINICIO}` };
  if (p >= CONEXIONES_WARN) return { id: "conexiones", nivel: "warn", mensaje: msg, queHacer: "Vigila: si sigue subiendo, algo deja conexiones abiertas (un cron colgado, una pantalla con muchas suscripciones)." };
  return ok("conexiones", msg);
}

export function evaluaErrores(r: ResumenDeLaBase | null, motivo: string | null): Chequeo {
  if (!r) return gris("errores", motivo ?? SIN_396);
  if (r.errores_hora >= ERRORES_WARN) return {
    id: "errores", nivel: "warn", mensaje: `${r.errores_hora} errores distintos de la app en la última hora.`,
    queHacer: "Abre Central Hub Monitoring → Fallas de la app: si empezó tras una publicación, puede ser esa versión.",
  };
  return ok("errores", r.errores_hora ? `${r.errores_hora} errores sueltos en la última hora (normal).` : "Ningún error registrado en la última hora.");
}

/** El peor nivel de una lista (gris no cuenta como problema). */
export function peorNivel(cs: readonly Pick<Chequeo, "nivel">[]): Nivel {
  if (cs.some((c) => c.nivel === "fail")) return "fail";
  if (cs.some((c) => c.nivel === "warn")) return "warn";
  if (cs.some((c) => c.nivel === "ok")) return "ok";
  return "gris";
}

// ---- Solo avisar cuando cambia ------------------------------------------------------------------------------------
export interface Cambio { id: IdDeChequeo; de: Nivel; a: Nivel; tipo: "empeora" | "recupera" }

/**
 * Compara el estado guardado con el de ahora. Avisa cuando un chequeo PASA a warn o fail (o de warn a fail), y cuando
 * vuelve a ok desde warn/fail («recuperado»). Gris no avisa ni borra el estado anterior (sin datos ≠ sano).
 */
export function cambiosDeEstado(antes: Partial<Record<IdDeChequeo, Nivel>>, ahora: readonly Chequeo[]): Cambio[] {
  const peso: Record<Nivel, number> = { gris: -1, ok: 0, warn: 1, fail: 2 };
  const out: Cambio[] = [];
  for (const c of ahora) {
    if (c.nivel === "gris") continue;
    const de = antes[c.id] ?? "ok";
    if (de === c.nivel || de === "gris" && c.nivel === "ok") continue;
    if (peso[c.nivel] > peso[de]) out.push({ id: c.id, de, a: c.nivel, tipo: "empeora" });
    else if (c.nivel === "ok") out.push({ id: c.id, de, a: "ok", tipo: "recupera" });
    // fail → warn: no se avisa (mejoró, pero sigue mal); el estado se guarda igual.
  }
  return out;
}

/** Texto de la campana (inglés + español, como el resto de avisos). */
export function avisoDeCampana(cambio: Cambio, c: Chequeo | undefined): { message: string; message_es: string } {
  const t = TITULOS[cambio.id];
  if (cambio.tipo === "recupera") return {
    message: `System health: ${t} recovered.`,
    message_es: `Salud del sistema: ${t} se recuperó.`,
  };
  const grave = cambio.a === "fail" ? "FALLA" : "Atención";
  return {
    message: `System health: ${t} — ${cambio.a === "fail" ? "FAILING" : "warning"}. ${c?.mensaje ?? ""}`.trim(),
    message_es: `Salud del sistema · ${grave}: ${t}. ${c?.mensaje ?? ""} ${c?.queHacer ? `Qué hacer: ${c.queHacer}` : ""}`.trim(),
  };
}

/** El correo de alerta. El texto lo arma el servidor con SUS lecturas: el bot solo dice qué ids cambiaron. */
export function correoDeAlerta(args: { fallan: IdDeChequeo[]; recuperados: IdDeChequeo[]; chequeos: readonly Chequeo[]; hubUrl: string }): { asunto: string; texto: string } {
  const de = (id: IdDeChequeo) => args.chequeos.find((c) => c.id === id);
  const lineas: string[] = [];
  for (const id of args.fallan) {
    const c = de(id);
    lineas.push(`✖ ${TITULOS[id]}: ${c?.mensaje ?? "falla"}`);
    if (c?.queHacer) lineas.push(`   Qué hacer: ${c.queHacer}`);
  }
  for (const id of args.recuperados) lineas.push(`✔ ${TITULOS[id]}: se recuperó.`);
  const asunto = args.fallan.length
    ? `RTG Hub: FALLA — ${args.fallan.map((id) => TITULOS[id]).join(", ")}`
    : `RTG Hub: recuperado — ${args.recuperados.map((id) => TITULOS[id]).join(", ")}`;
  const texto = `${lineas.join("\n")}\n\nEstado completo: ${args.hubUrl}/security/salud\nLa base sola: ${args.hubUrl}/api/salud-base\n\n— Bot de salud de RTG Hub (solo avisa cuando algo cambia)`;
  return { asunto, texto };
}

/** Kind de la campana para todos los avisos del bot. */
export const KIND_SALUD_SISTEMA = "system_health";
