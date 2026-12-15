import { NextResponse } from "next/server";
import { idDeLlamadaValido, ringcentralConfigured, ringcentralRingOut, ringcentralRingOutStatus, ringcentralRingOutCancel } from "@/lib/ringcentral";

import { requireDeliveries } from "@/lib/api-auth";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { errorAlCliente } from "@/lib/api-error";
import { telefonoUSaE164 } from "@/lib/telefono-correo";

// ============================================================
// Click-to-call via RingCentral RingOut (#driver "Call client" on desktop).
// RingOut first rings the AGENT's phone (`from`), and once they pick up it
// connects them to the customer (`to`). Works from a desktop — no dialer app.
//
// `from` SIEMPRE sale del servidor: RINGCENTRAL_RINGOUT_FROM (el teléfono que debe
// sonar — la línea del despachador o del chofer) y, si no está, RINGCENTRAL_FROM.
// Lo elegía el cliente (`body?.from`) hasta D-505: cualquier sesión podía hacer
// que la centralita de la empresa llamara a un número y lo conectara con otro, los
// dos puestos por quien llamaba a la ruta. Ningún botón de la app lo mandaba nunca.
// ============================================================

export async function GET(req: Request) {
  // Sin sesión no hay servicio (D-172), y sin el módulo de Entregas tampoco (D-505): la
  // respuesta sin `id` lleva el número de la empresa, y el `?id=` sigue una llamada en curso.
  const auth = await requireDeliveries();
  if (!auth.ok) return auth.response;

  // ?id=<callId> polls a live call's status; otherwise reports config readiness.
  const id = new URL(req.url).searchParams.get("id");
  if (id) {
    if (!idDeLlamadaValido(id)) return NextResponse.json({ error: "Invalid call id" }, { status: 400 });
    if (!ringcentralConfigured()) return NextResponse.json({ error: "RingCentral not configured" }, { status: 400 });
    try {
      return NextResponse.json({ ok: true, ...(await ringcentralRingOutStatus(id)) });
    } catch (e) {
      return errorAlCliente("call", e, 502, "The call could not be placed.");
    }
  }
  return NextResponse.json({
    ready: ringcentralConfigured() && !!(process.env.RINGCENTRAL_RINGOUT_FROM || process.env.RINGCENTRAL_FROM),
    from: process.env.RINGCENTRAL_RINGOUT_FROM || process.env.RINGCENTRAL_FROM || null,
  });
}

export async function POST(req: Request) {
  // Sin sesión no hay servicio (D-172), y sin el módulo de Entregas tampoco (D-505): esto inicia
  // una llamada DE VERDAD por la centralita de la empresa.
  const auth = await requireDeliveries();
  if (!auth.ok) return auth.response;
  // Inicia una llamada DE VERDAD (cuesta dinero): tope por IP y tope por USUARIO.
  const lim = await limita(req, { clave: "call", max: 30, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);
  const limUsuario = await limita(req, { clave: "call", max: 20, ventanaSeg: 60, usuario: auth.user.id });
  if (!limUsuario.ok) return respuesta429(limUsuario.reset);

  // `from` no está en el cuerpo a propósito (D-505). Si llega, se ignora.
  let body: { to?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // Solo un teléfono de EE. UU. Sin esta comprobación, cualquier sesión de Entregas podía marcar cualquier número
  // desde la centralita de la empresa. Lo que manda el botón (`telClean` de la ficha del cliente) sí pasa.
  if (typeof body?.to !== "string" || !body.to.trim()) {
    return NextResponse.json({ error: "A destination number (to) is required" }, { status: 400 });
  }
  const to = telefonoUSaE164(body.to);
  if (!to) return NextResponse.json({ error: "Enter a valid US phone number." }, { status: 400 });

  if (!ringcentralConfigured()) {
    return NextResponse.json({ ok: false, dryRun: true, reason: "RingCentral not configured" });
  }
  const from = process.env.RINGCENTRAL_RINGOUT_FROM || process.env.RINGCENTRAL_FROM;
  if (!from) return NextResponse.json({ error: "No caller (from) number configured" }, { status: 400 });

  try {
    const { id, status } = await ringcentralRingOut(from, to);
    return NextResponse.json({ ok: true, id, status, from });
  } catch (e) {
    return errorAlCliente("call", e, 502, "The call could not be placed.");
  }
}

// Hang up / cancel an in-progress call: DELETE /api/call?id=<callId>
export async function DELETE(req: Request) {
  // Sin sesión no hay servicio (D-172), y sin el módulo de Entregas tampoco (D-505).
  const auth = await requireDeliveries();
  if (!auth.ok) return auth.response;

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });
  if (!idDeLlamadaValido(id)) return NextResponse.json({ error: "Invalid call id" }, { status: 400 });
  if (!ringcentralConfigured()) return NextResponse.json({ error: "RingCentral not configured" }, { status: 400 });
  try {
    await ringcentralRingOutCancel(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return errorAlCliente("call", e, 502, "The call could not be placed.");
  }
}
