"use client";

import { createClient } from "@/lib/supabase/client";
import { sePierdeAlActualizar } from "@/lib/atras-android/pagina";
import { escriturasEnVuelo } from "@/lib/fallas/cliente";
import { loadOutbox } from "@/lib/outbox";
import { loadShiftOutbox } from "@/lib/shift-outbox";
import { subidaDeGps } from "@/lib/native-bridge";
import { rutaEnLaCola, trabajoEnCurso, type SenalesDeTrabajo, type Trabajo } from "@/lib/actualizacion-obligatoria";

// ============================================================
// ¿Hay trabajo en curso en este teléfono? Junta las señales; la regla es `trabajoEnCurso` (pura, con pruebas).
//
// Vale en cualquier pantalla del hub: no depende del DataProvider de Entregas (que, antes de cargar, dice «sin turnos»
// y parecería que no hay trabajo). Solo se llama cuando ya se sabe que hay una actualización que pedir.
// ============================================================

const SIN_BASE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";
const ESPERA_DE_LA_BASE_MS = 10_000;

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

/** Al abrir una pantalla siempre hay algo saliendo (el chat, los avisos) que acaba enseguida: se le espera esto como mucho. */
const ESPERA_DE_ESCRITURAS_MS = 5_000;
const PASO_MS = 100;

/** Las escrituras que siguen sin respuesta cuando se acaba la espera; 0 en cuanto no queda ninguna. */
async function escriturasTrasEsperar(ms: number): Promise<number> {
  for (let pasado = 0; pasado < ms && escriturasEnVuelo() > 0; pasado += PASO_MS) await new Promise((r) => setTimeout(r, PASO_MS));
  return escriturasEnVuelo();
}

/** ¿Se perdería algo si la app se cerrara ahora para actualizarse? Lo que está en las colas del teléfono no se pierde. */
export async function sePerderiaAlgo(espera = 1_000): Promise<boolean> {
  return sePierdeAlActualizar() || (await escriturasTrasEsperar(espera)) > 0;
}

/** De quién es la sesión, sin ir a la base. null: no se sabe, y entonces cuenta toda la cola. */
async function deQuienEsLaSesion(): Promise<string | null> {
  if (SIN_BASE) return null;
  try { return (await createClient().auth.getSession()).data.session?.user.id ?? null; } catch { return null; }
}

export async function miraElTrabajo(): Promise<Trabajo> {
  // Si la pantalla ya lo deja claro, no se gasta una consulta.
  if (sePierdeAlActualizar()) return "sin_guardar";
  const [gps, base, enVuelo, yo] = await Promise.all([subidaDeGps(), leeLaBase(), escriturasTrasEsperar(ESPERA_DE_ESCRITURAS_MS), deQuienEsLaSesion()]);
  // Lo que dejó otra persona en este teléfono no es la ruta de quien lo lleva ahora.
  const turnos = loadShiftOutbox(window.localStorage).filter((o) => !yo || o.driverId === yo);
  const hitos = loadOutbox().filter((h) => !yo || !h.userId || h.userId === yo);
  const ahora = Date.now();
  return trabajoEnCurso({
    sinGuardar: sePierdeAlActualizar(),   // otra vez: pudo empezar a escribir mientras contestaba la base
    escriturasEnVuelo: enVuelo,
    rutaEnCola: rutaEnLaCola(turnos, hitos, ahora),
    gpsActivo: gps.activa, base, ahora,
  });
}
