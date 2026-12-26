import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { logSecurity } from "@/lib/security-log-server";
import { borraSuscripciones } from "@/lib/avisos-web/servidor";
import { PONER_MARCA } from "@/lib/cambio-obligatorio";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { errorAlCliente } from "@/lib/api-error";
import { generaContrasenaTemporal } from "@/lib/contrasena-temporal";
import { contrasenaEscrita } from "@/lib/contrasena-nueva";
import { mensajeDeRegla } from "@/lib/contrasena-regla";
import { codigoDeFalloAlGuardar, mensajeDeContrasena } from "@/lib/profile-password";

// ============================================================
// An admin sets a new password for someone who can't reset their own.
//
// This exists because of a deliberate tradeoff: a user with no email signs in
// with a username and no reset link can ever reach them (see lib/username).
// The agreed answer was "they call me" — so the office needs a way to answer
// that call in one click instead of rebuilding the account.
//
// The admin may TYPE it, or leave it blank and one is GENERATED here. Until
// 2026-12-22 it was generated only, so the same three words would not end up
// handed to every driver in the yard. The owner asked for it ("dejame a mi poner
// el password nuevo ya que es interno y ellos lo pueden cambiar despues").
// What covers the old worry now is the mark (D-486): typed or generated, the
// person has to choose their own at the next sign-in. That is why the mark stays.
//
// A typed password is never sent back, logged or recorded: the response only says
// it was set. A generated one is shown exactly once, in the response, because
// there is no other way to see it. Neither is stored anywhere readable.
// ============================================================

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (me?.role !== "admin") {
    return NextResponse.json({ error: "Only admins can reset passwords." }, { status: 403 });
  }
  const lim = await limita(req, { clave: "reset-password", max: 20, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);

  let body: { id?: string; password?: unknown };
  try { body = await req.json(); } catch { return NextResponse.json({ error: "Invalid body." }, { status: 400 }); }
  const id = (body.id || "").trim();
  if (!id) return NextResponse.json({ error: "Missing user." }, { status: 400 });

  // Lo que no sea texto se rechaza: generar en silencio dejaría al admin creyendo que puso otra.
  if (body.password != null && typeof body.password !== "string") {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }
  const { escrita, fallo } = contrasenaEscrita(body.password ?? "");
  if (fallo) return NextResponse.json({ error: mensajeDeRegla(fallo, (en) => en), codigo: fallo }, { status: 400 });

  const admin = createAdminClient();
  const { data: target } = await admin.auth.admin.getUserById(id);
  if (!target?.user) return NextResponse.json({ error: "No such user." }, { status: 404 });

  // La generada es criptográfica (`randomInt`), con la regla del hub: mínimo 8 caracteres (lleva letras y cifras y pasa de 20).
  const password = escrita ?? generaContrasenaTemporal();
  // Y con la marca de «cámbiala al entrar» (D-486), en la misma llamada: esta contraseña la ha
  // visto el admin, así que no se queda. `user_metadata` se fusiona, no se reemplaza.
  const { error } = await admin.auth.admin.updateUserById(id, { password, user_metadata: PONER_MARCA });
  if (error && escrita) {
    // Supabase puede pedir más que la regla del hub (p. ej. que no esté en una lista de filtradas): se dice por qué.
    const { codigo, motivos } = codigoDeFalloAlGuardar(error);
    if (codigo !== "no_guardada") {
      return NextResponse.json({ error: mensajeDeContrasena(codigo, (en) => en, motivos), codigo, ...(motivos ? { motivos } : {}) }, { status: 400 });
    }
    // Con una escrita, al registro van solo el código y el estado: el texto del error no se controla aquí.
    const e = error as { code?: unknown; status?: unknown };
    return errorAlCliente("reset-password", { code: e.code, status: e.status }, 500, "Could not reset the password.");
  }
  if (error) return errorAlCliente("reset-password", error, 500, "Could not reset the password.");

  // Web notifications stop on every browser of theirs; one that stays signed in re-registers itself within the hour.
  // The Android app (device_tokens) is left alone, for the same reason the sessions below are.
  await borraSuscripciones(id);

  // The record is that a reset HAPPENED, never what it produced.
  const { data: prof } = await admin.from("profiles").select("full_name").eq("id", id).maybeSingle();
  await logSecurity({
    actorId: user.id, targetId: id, targetName: prof?.full_name ?? null, kind: "password_reset",
    // Que la escribió el admin sí queda apuntado; cuál, nunca.
    ...(escrita ? { detail: "Typed by the admin · Escrita por el admin" } : {}),
  });

  // Deliberately NOT signing their other sessions out. A driver mid-route with
  // the app open is not who this is for — they're locked out at the login
  // screen, not inside. Kicking the phone that's currently reporting position
  // would turn a forgotten password into a truck off the map.
  const name = target.user.email ?? "";
  return NextResponse.json(escrita ? { ok: true, typed: true, name } : { ok: true, password, name });
}
