"use server";

import { corteDeCapacitacion } from "@/lib/timetracker/capacitacion-servidor";
import { createClient, isSupabaseConfigured } from "@/lib/clockin/supabase/server";
import { choferesDelDia, estadoDelDia, masDias, usadoDelDia } from "@/lib/cupo-del-dia";
import { DEMO_USERS, demoDeliveries, demoSettings } from "@/lib/demo-data";
import { demoCalendarioDeAusencias } from "./demo-local";

/**
 * Calendario 2 en 1 (el dueño, 2026-12-02): la línea «Cupo de entregas» del calendario de ausencias de Time Tracker.
 * Solo admin y logística (rol del HUB). Lee `cupo_de_dias` (362/369) con la sesión de quien mira: la base decide los
 * permisos y manda los totales solo al admin; a logística le llegan estado y `quedan`.
 */
export type CupoParaFichaje = { fecha: string; estado: "abierto" | "lleno" | "cerrado"; usado: number | null; capacidad: number | null; quedan: number };

const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export async function getCupoParaFichaje(desde: string, hasta: string): Promise<{ ok: true; dias: CupoParaFichaje[] } | { ok: false; message: string }> {
  const corte = await corteDeCapacitacion();
  if (corte) return corte;
  // Va con la guarda aunque solo lee: llama a una función de la base (.rpc) y el barrido trata toda .rpc como escritura.
  if (!FECHA.test(desde) || !FECHA.test(hasta) || hasta < desde) return { ok: false, message: "Invalid range." };
  if (LOCAL_MODE) return { ok: true, dias: demoCupo(desde, hasta) };
  if (!isSupabaseConfigured) return { ok: false, message: "Not configured." };
  const sb = await createClient();
  const { data: { user } } = await sb.auth.getUser();
  if (!user) return { ok: false, message: "Not signed in." };
  const { data: hub } = await sb.schema("public").from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (hub?.role !== "admin" && hub?.role !== "logistics") return { ok: false, message: "Not allowed." };
  const { data, error } = await sb.schema("public").rpc("cupo_de_dias", { p_desde: desde, p_hasta: hasta, p_excluir: null });
  if (error) return { ok: false, message: error.message };
  return {
    ok: true,
    dias: ((data ?? []) as { day: string; estado: CupoParaFichaje["estado"]; quedan: number; cap_ordenes: number | null; usado_ordenes: number | null }[])
      .map((f) => ({ fecha: f.day, estado: f.estado, usado: f.usado_ordenes, capacidad: f.cap_ordenes, quedan: f.quedan })),
  };
}

/** Demo: los choferes demo lun–sáb con el tope de la flota, sus faltas demo y las órdenes demo. */
function demoCupo(desde: string, hasta: string): CupoParaFichaje[] {
  const choferes = DEMO_USERS.filter((u) => u.role === "driver");
  const semana = choferes.flatMap((c) => [1, 2, 3, 4, 5, 6].map((dow) => ({ dow, driver_id: c.id })));
  const ausencias = demoCalendarioDeAusencias(desde, hasta).ausencias;
  const filas = demoDeliveries(demoSettings());
  const out: CupoParaFichaje[] = [];
  for (let f = desde; f <= hasta; f = masDias(f, 1)) {
    const ids = choferesDelDia(f, semana, [], ausencias);
    const e = estadoDelDia({ fecha: f, choferes: ids.map((id) => ({ id, nombre: id, maxOrdenes: 9, maxMillas: 200 })), usado: usadoDelDia(filas, f) });
    out.push({ fecha: f, estado: e.estado, usado: e.usado.ordenes, capacidad: e.capacidad.ordenes, quedan: e.quedan });
  }
  return out;
}
