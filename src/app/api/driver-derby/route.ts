import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api-auth";
import { errorAlCliente } from "@/lib/api-error";
import { canOpenTab, tieneAccesoAEntregas, tieneRol } from "@/lib/constants";
import type { UserRole } from "@/lib/types";
import { todayISO } from "@/lib/utils";
import { carrilesPara, esRangoDelDerby, fechasDelRango, type RespuestaDelDerby } from "@/lib/derby-de-choferes";
import { derbyConCache } from "@/lib/derby-servidor";

// ============================================================
// GET /api/driver-derby?range=mes|semana|mesPasado — la tabla del «Driver Derby».
//
// QUIÉN: chofer, admin y logística (la misma pregunta que la pestaña, `canOpenTab`), con el módulo de Entregas.
// QUÉ SALE: por chofer activo, nombre, puntaje, nivel y puesto. Los tres porcentajes, solo los de quien pide; admin y
// logística, los de todos. Ni ids, ni órdenes, ni direcciones, ni clientes, ni GPS. Solo lee.
// `no-store`: la respuesta depende de quién pide. Lo compartido es el cálculo (`derby-servidor.ts`).
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const { supabase, user } = auth;
  const { data, error } = await supabase.from("profiles").select("role, permissions, module_access").eq("id", user.id).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not check your access." }, { status: 503 });
  const yo = data as { role: UserRole; permissions: string[] | null; module_access: string[] | null } | null;
  if (!yo || !canOpenTab("derby", yo as never) || !tieneAccesoAEntregas(yo)) {
    return NextResponse.json({ error: "Only drivers, admin or logistics can see the derby." }, { status: 403 });
  }
  const rango = new URL(req.url).searchParams.get("range") ?? "mes";
  if (!esRangoDelDerby(rango)) return NextResponse.json({ error: "Unknown range." }, { status: 400 });

  const { desde, hasta } = fechasDelRango(rango, todayISO());
  try {
    const c = await derbyConCache(rango, desde, hasta);
    const veTodos = tieneRol(yo as never, "admin") || tieneRol(yo as never, "logistics");
    const cuerpo: RespuestaDelDerby = { ok: true, rango, desde: c.desde, hasta: c.hasta, calculado: c.calculado, actualizando: c.actualizando, parcial: c.parcial, carriles: carrilesPara(c.cifras, { id: user.id, veTodos }) };
    return NextResponse.json(cuerpo, { headers: { "Cache-Control": "private, no-store" } });
  } catch (e) {
    return errorAlCliente("driver-derby", e, 503, "Could not read the scores right now.");
  }
}
