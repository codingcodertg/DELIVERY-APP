import { NextResponse } from "next/server";
import { cronAutorizadoORBoleto } from "@/lib/cron-boleto-base";
import { createAdminClient } from "@/lib/supabase/admin";
import { empujaAviso, faltaEnLaBase } from "@/lib/push-de-avisos-servidor";
import { nombreParaComparar, planResumenDeMerma, planSinFecha, planSinLlamadas, trabajosDeLaHora, type OrdenSinFecha, type TrabajoDiario } from "@/lib/avisos-diarios";
import { KIND_SIN_FECHA_UNA_SEMANA } from "@/lib/avisos-matriz";
import { filtroActivos } from "@/lib/baja";
import { BUSINESS_TZ, todayISO } from "@/lib/utils";
import type { NotifSeed } from "@/lib/notifications";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Los avisos diarios de la matriz del dueño (2026-12-07): resumen de merma, orden sin fecha a la semana, vendedor sin
 * llamadas. pg_cron la llama cada hora (migración 386, `llama_cron` con boleto de un solo uso); qué toca lo decide la
 * hora de Texas (`lib/avisos-diarios.ts`). `?trabajo=merma` (con CRON_SECRET) fuerza uno, para probar.
 */
export async function GET(req: Request) {
  if (!(await cronAutorizadoORBoleto(req, "/api/cron/avisos-diarios"))) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  if (url.searchParams.get("verify") === "1") return NextResponse.json({ ok: true, verify: true });
  const ahora = new Date();
  const partes = new Intl.DateTimeFormat("en-US", { timeZone: BUSINESS_TZ, hour: "numeric", hourCycle: "h23", weekday: "short" }).formatToParts(ahora);
  const hora = Number(partes.find((p) => p.type === "hour")?.value ?? -1);
  const dia = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(partes.find((p) => p.type === "weekday")?.value ?? "");
  const forzado = url.searchParams.get("trabajo") as TrabajoDiario | null;
  const trabajos = forzado ? [forzado] : trabajosDeLaHora(hora, dia);
  if (!trabajos.length) return NextResponse.json({ ok: true, hora, trabajos: [] });

  try {
    const admin = createAdminClient();
    const hoy = todayISO();
    const hecho: Record<string, number | string> = {};
    for (const t of trabajos) {
      // Una vez por día y trabajo: el que llega segundo (un reintento, otra corrida) no reclama nada.
      const reclamo = await admin.from("avisos_de_corte").upsert({ clave: `diario:${t}`, dia: hoy }, { onConflict: "clave,dia", ignoreDuplicates: true }).select("clave");
      if (reclamo.error) { hecho[t] = faltaEnLaBase(reclamo.error, "avisos_de_corte") ? "sin-381" : "error"; continue; }
      if (!(reclamo.data ?? []).length) { hecho[t] = "ya"; continue; }
      const seeds = await planDe(admin, t, hoy);
      hecho[t] = await inserta(admin, seeds);
    }
    return NextResponse.json({ ok: true, hora, hecho });
  } catch {
    console.error("[cron avisos-diarios] falló");
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}

type Admin = ReturnType<typeof createAdminClient>;

async function planDe(admin: Admin, t: TrabajoDiario, hoy: string): Promise<NotifSeed[]> {
  if (t === "merma") {
    // «Hoy» en Texas: desde la medianoche de Texas (el inicio del día en UTC puede ser otro).
    const desde = new Date(Date.now() - 26 * 3600_000).toISOString();
    const [{ data: merma }, { data: personas }] = await Promise.all([
      admin.from("warehouse_reports").select("store, created_at").eq("kind", "scrap").gte("created_at", desde),
      admin.from("profiles").select("id, role, store").in("role", ["manager", "accounting"]).or(filtroActivos()),
    ]);
    const deHoy = (merma ?? []).filter((m) => new Intl.DateTimeFormat("en-CA", { timeZone: BUSINESS_TZ }).format(new Date(m.created_at as string)) === hoy);
    return planResumenDeMerma({ mermaDeHoy: deHoy as { store: string | null }[], personas: (personas ?? []) as never });
  }
  if (t === "sin_fecha") {
    const hace7 = new Date(Date.now() - 7 * 86400_000).toISOString();
    const { data: ordenes } = await admin.from("deliveries")
      .select("id, order_no, order_code, created_by, assigned_sales_rep")
      .is("delivery_date", null).not("stage", "in", "(draft,delivered,canceled,rejected)")
      .eq("is_training", false).lte("created_at", hace7).limit(500);
    const ids = (ordenes ?? []).map((o) => o.id as string);
    if (!ids.length) return [];
    const { data: ya } = await admin.from("notifications").select("delivery_id").eq("kind", KIND_SIN_FECHA_UNA_SEMANA).in("delivery_id", ids);
    return planSinFecha({ ordenes: (ordenes ?? []) as OrdenSinFecha[], yaAvisadas: new Set((ya ?? []).map((n) => n.delivery_id as string)) });
  }
  // sin_llamadas
  const hace24 = new Date(Date.now() - 24 * 3600_000).toISOString();
  const [{ data: gente }, { data: llamadas }, { data: notas }] = await Promise.all([
    admin.from("profiles").select("id, role, store, full_name, module_access").in("role", ["sales", "manager"]).or(filtroActivos()),
    admin.from("rc_lead_calls").select("rep_name").gte("started_at", hace24),
    admin.from("lead_events").select("actor").gte("at", hace24).not("actor", "is", null),
  ]);
  const todos = (gente ?? []) as { id: string; role: string; store: string | null; full_name: string | null; module_access: string[] | null }[];
  return planSinLlamadas({
    vendedores: todos.filter((p) => p.role === "sales" && (p.module_access ?? []).includes("leads")),
    gerentes: todos.filter((p) => p.role === "manager"),
    conLlamada: new Set((llamadas ?? []).map((l) => nombreParaComparar(l.rep_name as string | null)).filter(Boolean)),
    conNota: new Set((notas ?? []).map((n) => n.actor as string)),
  });
}

async function inserta(admin: Admin, seeds: NotifSeed[]): Promise<number> {
  if (!seeds.length) return 0;
  const filas = seeds.map((s) => ({ id: crypto.randomUUID(), ...s }));
  const { error } = await admin.from("notifications").insert(filas);
  if (error) return -1;
  for (const f of filas) await empujaAviso(admin, f.id);
  return filas.length;
}
