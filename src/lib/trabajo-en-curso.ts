"use client";

import { createClient } from "@/lib/supabase/client";
import { safeToReload } from "@/lib/app-update";
import { escriturasEnVuelo } from "@/lib/fallas/cliente";
import { loadGpsOutbox } from "@/lib/gps-outbox";
import { loadOutbox } from "@/lib/outbox";
import { loadShiftOutbox } from "@/lib/shift-outbox";
import { subidaDeGps } from "@/lib/native-bridge";
import { trabajoEnCurso, trabajoEnElTelefono, type SenalesDeTrabajo, type Trabajo } from "@/lib/actualizacion-obligatoria";

// ============================================================
// ¿Hay trabajo en curso en este teléfono? Junta las señales; la regla es `trabajoEnCurso` (pura, con pruebas).
//
// Vale en cualquier pantalla del hub: no depende del DataProvider de Entregas (que, antes de cargar, dice «sin turnos»
// y parecería que no hay trabajo). Solo se llama cuando ya se sabe que hay una actualización que pedir.
// ============================================================

const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const ESPERA_DE_LA_BASE_MS = 10_000;

const tocados = new Set<Element>();

/**
 * Recuerda los campos y lienzos (firmas) que la persona ha tocado. Cuentan mientras sigan en pantalla con algo dentro:
 * al guardar, la ventana se cierra o el campo se vacía y dejan de contar solos. Los buscadores no cuentan.
 */
export function vigilaLoEscrito(): () => void {
  const apunta = (e: Event) => {
    const el = e.target;
    if (!(el instanceof HTMLElement)) return;
    const campo = e.type === "pointerdown" ? el instanceof HTMLCanvasElement : el.matches("input, textarea, select, [contenteditable]");
    if (campo && !el.matches("input[type=search], .buscador-con-borrar input")) tocados.add(el);
  };
  const eventos = ["input", "change", "pointerdown"] as const;
  for (const ev of eventos) document.addEventListener(ev, apunta, { capture: true, passive: true });
  return () => { for (const ev of eventos) document.removeEventListener(ev, apunta, { capture: true }); };
}

function algoEscrito(): boolean {
  for (const el of tocados) {
    if (!el.isConnected) { tocados.delete(el); continue; }
    const vacio = (el instanceof HTMLInputElement && el.type !== "file") || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement
      ? el.value === "" : false;
    if (!vacio) return true;
  }
  return false;
}

async function leeLaBase(): Promise<SenalesDeTrabajo["base"]> {
  if (SIN_BASE) return { conSesion: false, turnoDesde: null, cargadas: 0 };
  const consulta = async (): Promise<SenalesDeTrabajo["base"]> => {
    const sb = createClient();
    const { data: { session }, error } = await sb.auth.getSession();
    if (error) return null;
    if (!session) return { conSesion: false, turnoDesde: null, cargadas: 0 };
    const [turno, perfil] = await Promise.all([
      sb.from("driver_shifts").select("started_at").eq("driver_id", session.user.id).is("ended_at", null).order("started_at", { ascending: false }).limit(1),
      sb.from("profiles").select("full_name").eq("id", session.user.id).maybeSingle(),
    ]);
    if (turno.error || perfil.error) return null;
    const turnoDesde = (turno.data?.[0]?.started_at as string | undefined) ?? null;
    const nombre = String(perfil.data?.full_name ?? "").trim();
    if (!nombre) return { conSesion: true, turnoDesde, cargadas: 0 };
    // Como `ordenesCargadasDe`: `assigned_driver` guarda el nombre, no el id.
    const cargadas = await sb.from("deliveries").select("id").eq("assigned_driver", nombre).eq("stage", "picked_up").limit(1);
    if (cargadas.error) return null;
    return { conSesion: true, turnoDesde, cargadas: cargadas.data?.length ?? 0 };
  };
  try {
    return await Promise.race([consulta(), new Promise<null>((r) => setTimeout(() => r(null), ESPERA_DE_LA_BASE_MS))]);
  } catch {
    return null;
  }
}

let enColaDesde: number | null = null;

export async function miraElTrabajo(): Promise<Trabajo> {
  const gps = await subidaDeGps();
  const enCola = gps.pendientes + loadOutbox().length + loadGpsOutbox(window.localStorage).length + loadShiftOutbox(window.localStorage).length;
  const ahora = Date.now();
  enColaDesde = enCola > 0 ? enColaDesde ?? ahora : null;
  const telefono = {
    sinGuardar: !safeToReload(document) || algoEscrito(),
    escriturasEnVuelo: escriturasEnVuelo(),
    enCola, enColaDesde, ahora,
  };
  // Si el teléfono ya lo deja claro, no se gasta una consulta.
  if (trabajoEnElTelefono(telefono)) return "trabajando";
  return trabajoEnCurso({ ...telefono, gpsActivo: gps.activa, base: await leeLaBase() });
}
