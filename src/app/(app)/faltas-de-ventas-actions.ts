"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { tieneAccesoAEntregas } from "@/lib/constants";
import type { UserRole } from "@/lib/types";
import { esDevolucion } from "@/lib/devolucion-etiqueta";
import { leeConOpcionales } from "@/lib/columnas-opcionales";
import {
  KIND_FALTA_DE_VENTAS, NOMBRES_DEMO, diaDe, calculaKpis, detalleDeFalta, esTipoDeFalta, faltasDemo, notaLimpia, ordenesDemo,
  motivoResponsableInvalido, motivoDeBorrado, periodoAnterior, puedeBorrarFalta, faltasVivas, puedeReportarFalta, puedeVerFaltas, rangoValido, responsableDeLaOrden,
  type DatosDeFalta, type Falta, type FilaDeKpi, type OrdenParaKpi, type TipoDeFalta,
} from "@/lib/faltas-de-ventas";
import { KIND_DIRECCION_MALA } from "@/lib/acciones-parada";
import { todasLasFilas } from "@/lib/puntualidad";
import type { EventoDeMarca, PersonaDeMarca } from "@/lib/marcado-por";
import { cuentaPorVendedor, direccionesDemo, direccionesIncorrectas, type DireccionIncorrecta, type OrdenParaDireccion } from "@/lib/direccion-incorrecta-ventas";

/**
 * Faltas de ventas (rama kpi-ventas, migración 365). Dos puertas, las dos en el servidor:
 *   · reportar: admin o gerente con Entregas (logística ya no) (`puedeReportarFalta`), sobre una orden que su sesión puede LEER
 *     (la RLS de deliveries decide). Se escribe con la llave de servicio: el vendedor no recibe nada (ni aviso, ni
 *     evento en la orden, ni marca).
 *   · leer (KPIs y lista): solo el admin del hub (`puedeVerFaltas`), comprobado ANTES de usar la llave de servicio.
 */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

async function quienSoy() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: p } = await supabase.from("profiles").select("role, full_name, module_access").eq("id", user.id).maybeSingle();
  return { supabase, userId: user.id, role: (p?.role as string | null) ?? null, nombre: (p?.full_name as string | null) ?? null, module_access: (p?.module_access as string[] | null) ?? null };
}

export interface NuevaFalta { deliveryId: string; faultType: string; note?: string | null; salespersonId?: string | null }

export async function reportSalesFault(input: NuevaFalta): Promise<{ ok: true; sinExpediente: boolean } | { ok: false; message: string }> {
  if (!esTipoDeFalta(input.faultType)) return { ok: false, message: "Pick a fault type." };
  if (LOCAL_MODE) return { ok: true, sinExpediente: false };
  const yo = await quienSoy();
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!puedeReportarFalta(yo) || !tieneAccesoAEntregas({ role: yo.role as UserRole, module_access: yo.module_access })) {
    return { ok: false, message: "Only admins and store managers can report a sales fault." };
  }
  // La orden, con la sesión de quien reporta: si no la puede leer, no la puede reportar.
  const { data: o, error: eo } = await yo.supabase.from("deliveries")
    .select("id, order_no, order_code, delivery_date, account, delivery_name, store, assigned_sales_rep, created_by")
    .eq("id", input.deliveryId).maybeSingle();
  if (eo) return { ok: false, message: eo.message };
  if (!o) return { ok: false, message: "Order not found." };
  const vendedor = (input.salespersonId || "").trim() || responsableDeLaOrden(o as { assigned_sales_rep: string | null; created_by: string | null });
  if (!vendedor) return { ok: false, message: "This order has no salesperson: pick one." };

  let admin;
  try { admin = createAdminClient(); } catch (e) { return { ok: false, message: (e as Error).message }; }
  const [{ data: perfil }, { data: file }] = await Promise.all([
    admin.from("profiles").select("id, full_name, role, left_at").eq("id", vendedor).maybeSingle(),
    admin.schema("recruiting").from("employee_files").select("id, full_name").eq("profile_id", vendedor).order("date_left", { ascending: true, nullsFirst: true }).limit(1).maybeSingle(),
  ]);
  const invalido = motivoResponsableInvalido({
    candidato: perfil ? { id: String(perfil.id), role: (perfil.role as string | null) ?? null, left_at: (perfil.left_at as string | null) ?? null } : null,
    orden: o as { assigned_sales_rep: string | null; created_by: string | null }, reportaId: yo.userId,
  });
  if (invalido || !perfil) return { ok: false, message: invalido ?? "That salesperson does not exist." };

  const datos: DatosDeFalta = {
    fault_type: input.faultType as TipoDeFalta,
    delivery_id: String(o.id),
    order_label: (o.order_code as string | null) || (o.order_no != null ? String(o.order_no) : null),
    order_date: (o.delivery_date as string | null) ?? null,
    customer: (o.account as string | null) || (o.delivery_name as string | null) || null,
    store: (o.store as string | null) ?? null,
    salesperson_id: vendedor,
    salesperson_name: (perfil.full_name as string | null) ?? null,
  };
  const { error } = await admin.schema("recruiting").from("hr_history").insert({
    kind: KIND_FALTA_DE_VENTAS,
    employee_id: file?.id ?? null,
    employee_name: (file?.full_name as string | null) ?? datos.salesperson_name,
    actor_id: yo.userId, actor_name: yo.nombre,
    reason: notaLimpia(input.note),
    detail: detalleDeFalta(datos, "en"),
    data: datos,
  });
  if (error) return { ok: false, message: error.code === "23514" ? "Migration 365 pending: the HR file does not accept sales faults yet." : error.message };
  return { ok: true, sinExpediente: !file };
}

function aFalta(f: Record<string, unknown>): Falta {
  const d = (f.data && typeof f.data === "object" ? f.data : {}) as Record<string, unknown>;
  const s = (v: unknown) => (typeof v === "string" && v ? v : null);
  return {
    id: String(f.id), at: String(f.at), reporter_name: s(f.actor_name), note: s(f.reason),
    fault_type: (s(d.fault_type) ?? "") as TipoDeFalta, delivery_id: s(d.delivery_id), order_label: s(d.order_label),
    order_date: s(d.order_date), customer: s(d.customer), store: s(d.store),
    salesperson_id: s(d.salesperson_id) ?? "", salesperson_name: s(d.salesperson_name) ?? s(f.employee_name),
    voided_at: s(f.voided_at), voided_by_name: s(f.voided_by_name), voided_reason: s(f.voided_reason),
  };
}

export interface KpisDeVentas { filas: FilaDeKpi[]; faltas: Falta[]; tiendas: string[]; /** «Dirección incorrecta» del chofer, del rango (y tienda). */ direcciones: DireccionIncorrecta[] }

/** Los KPIs del rango (y las faltas del rango, para la tarjeta de cada persona). Solo el admin. */
export async function salesKpis(args: { desde: string; hasta: string; tienda?: string | null }): Promise<({ ok: true } & KpisDeVentas) | { ok: false; message: string }> {
  if (!rangoValido(args.desde, args.hasta)) return { ok: false, message: "Invalid date range (max 366 days)." };
  let faltas: Falta[]; let ordenes: OrdenParaKpi[]; let nombres: Map<string, string>;
  let dir: { ordenes: OrdenParaDireccion[]; eventos: EventoDeMarca[]; personas: PersonaDeMarca[] };
  if (LOCAL_MODE) {
    faltas = faltasDemo(); ordenes = ordenesDemo(); nombres = new Map(NOMBRES_DEMO); dir = direccionesDemo();
  } else {
    const yo = await quienSoy();
    if (!yo) return { ok: false, message: "Not signed in." };
    if (!puedeVerFaltas(yo)) return { ok: false, message: "Sales KPIs are for admins only." };
    let admin;
    try { admin = createAdminClient(); } catch (e) { return { ok: false, message: (e as Error).message }; }
    const antes = periodoAnterior(args.desde, args.hasta);
    // Un día de margen a cada lado (UTC vs Brownsville); la cuenta filtra por el día de Brownsville.
    const desdeUtc = new Date(Date.parse(antes.desde + "T00:00:00Z") - 86_400_000).toISOString();
    const hastaUtc = new Date(Date.parse(args.hasta + "T00:00:00Z") + 2 * 86_400_000).toISOString();
    const { data: fs, error: ef } = await admin.schema("recruiting").from("hr_history").select("*") /* «*»: las columnas voided_* (368) pueden no estar aún */
      .eq("kind", KIND_FALTA_DE_VENTAS).gte("at", desdeUtc).lt("at", hastaUtc).order("at", { ascending: false }).limit(5000);
    if (ef) return { ok: false, message: ef.message };
    faltas = (fs ?? []).map((f) => aFalta(f as Record<string, unknown>));
    ordenes = [];
    const desdeO = new Date(Date.parse(args.desde + "T00:00:00Z") - 86_400_000).toISOString();
    for (let i = 0; i < 50; i++) {
      // `devolucion_num` (440), si la base ya la tiene; sin ella, ninguna orden es una devolución.
      const { data, error } = await leeConOpcionales<unknown[] | null>((columnas) => admin.from("deliveries").select(columnas)
        .gte("created_at", desdeO).lt("created_at", hastaUtc).order("created_at").range(i * 1000, i * 1000 + 999),
        "created_at, store, assigned_sales_rep, created_by, is_training", ["devolucion_num"]);
      if (error) return { ok: false, message: error.message };
      // Una devolución (440) no es una orden que alguien vendió: no baja la tasa de faltas de quien la inició.
      ordenes.push(...((data ?? []) as (OrdenParaKpi & { devolucion_num?: number | null })[]).filter((o) => !esDevolucion(o)));
      if (!data || data.length < 1000) break;
    }
    // «Dirección incorrecta» del chofer (2026-12-14): los eventos del rango, sus órdenes (pueden ser de antes del rango)
    // y TODOS los perfiles (el chofer se reconoce por nombre único, igual que en Uso de la app).
    const hastaR = new Date(Date.parse(args.hasta + "T00:00:00Z") + 2 * 86_400_000).toISOString();
    const evs = await todasLasFilas<EventoDeMarca>((a, b) => admin.from("order_events").select("id, delivery_id, kind, created_by, created_at")
      .eq("kind", KIND_DIRECCION_MALA).gte("created_at", desdeO).lt("created_at", hastaR)
      .order("created_at", { ascending: true }).order("id", { ascending: true }).range(a, b) as never, 20_000);
    if (evs.error) return { ok: false, message: evs.error };
    dir = { ordenes: [], eventos: evs.filas, personas: [] };
    const idsO = [...new Set(dir.eventos.map((e) => e.delivery_id))];
    for (let i = 0; i < idsO.length; i += 200) {
      const { data, error } = await leeConOpcionales<unknown[] | null>((columnas) => admin.from("deliveries").select(columnas).in("id", idsO.slice(i, i + 200)),
        "id, assigned_driver, assigned_sales_rep, created_by, store, is_training, order_code, order_no, delivery_date, account, delivery_name", ["devolucion_num"]);
      if (error) return { ok: false, message: error.message };
      dir.ordenes.push(...((data ?? []) as OrdenParaDireccion[]));
    }
    if (idsO.length) {
      for (let i = 0; i < 20; i++) {
        const { data, error } = await admin.from("profiles").select("id, full_name").order("id").range(i * 1000, i * 1000 + 999);
        if (error) return { ok: false, message: error.message };
        dir.personas.push(...(data ?? []).map((p) => ({ id: String(p.id), full_name: String(p.full_name ?? "") })));
        if (!data || data.length < 1000) break;
      }
    }
    const ids = new Set<string>();
    for (const f of faltas) if (f.salesperson_id) ids.add(f.salesperson_id);
    for (const o of dir.ordenes) { const r = responsableDeLaOrden(o); if (r) ids.add(r); }
    for (const o of ordenes) { const r = responsableDeLaOrden(o); if (r) ids.add(r); }
    nombres = new Map();
    const lista = [...ids];
    for (let i = 0; i < lista.length; i += 200) {
      const { data } = await admin.from("profiles").select("id, full_name").in("id", lista.slice(i, i + 200));
      for (const p of data ?? []) nombres.set(String(p.id), String(p.full_name ?? "—"));
    }
  }
  // Las borradas por error (368) no cuentan: ni en el rango ni en el periodo anterior, ni en la tarjeta.
  faltas = faltasVivas(faltas);
  const tiendas = [...new Set([...faltas.map((f) => f.store), ...ordenes.map((o) => o.store)].filter((s): s is string => !!s))].sort();
  const direcciones = direccionesIncorrectas({ ...dir, desde: args.desde, hasta: args.hasta, tienda: args.tienda });
  const filas = calculaKpis({ faltas, ordenes, desde: args.desde, hasta: args.hasta, tienda: args.tienda, nombres, direccionIncorrecta: cuentaPorVendedor(direcciones) });
  const enElRango = faltas.filter((f) => {
    const dia = diaDe(f.at);
    return dia >= args.desde && dia <= args.hasta && (!args.tienda || f.store === args.tienda);
  });
  return { ok: true, filas, faltas: enElRango, tiendas, direcciones };
}

/**
 * Borrar una falta puesta por error (rama kpi-borrar-falta, migración 368). Borrado SUAVE: la fila se queda en el
 * expediente con quién, cuándo y por qué; los KPIs dejan de contarla. Solo el admin del hub, comprobado ANTES de la
 * llave de servicio; el UPDATE va acotado a una falta de ventas viva (kind + voided_at nulo), nunca a otra fila.
 */
export async function voidSalesFault(input: { id: string; reason: string }): Promise<
  { ok: true; voided_at: string; voided_by_name: string | null; voided_reason: string } | { ok: false; message: string }
> {
  const motivo = motivoDeBorrado(input.reason);
  if (!motivo) return { ok: false, message: "Write why this fault is being deleted." };
  const id = (input.id ?? "").trim();
  if (!id) return { ok: false, message: "Fault not found." };
  if (LOCAL_MODE) return { ok: true, voided_at: new Date().toISOString(), voided_by_name: "You (Admin)", voided_reason: motivo };
  const yo = await quienSoy();
  if (!yo) return { ok: false, message: "Not signed in." };
  if (!puedeBorrarFalta(yo)) return { ok: false, message: "Only a hub admin can delete a sales fault." };
  let admin;
  try { admin = createAdminClient(); } catch (e) { return { ok: false, message: (e as Error).message }; }
  const ahora = new Date().toISOString();
  const { data, error } = await admin.schema("recruiting").from("hr_history")
    .update({ voided_at: ahora, voided_by: yo.userId, voided_by_name: yo.nombre, voided_reason: motivo })
    .eq("id", id).eq("kind", KIND_FALTA_DE_VENTAS).is("voided_at", null)
    .select("id");
  if (error) {
    const pendiente = error.code === "42703" || error.code === "PGRST204";
    return { ok: false, message: pendiente ? "Migration 368 pending: faults can't be deleted yet." : error.message };
  }
  if (!data || data.length === 0) return { ok: false, message: "Fault not found or already deleted." };
  return { ok: true, voided_at: ahora, voided_by_name: yo.nombre, voided_reason: motivo };
}
