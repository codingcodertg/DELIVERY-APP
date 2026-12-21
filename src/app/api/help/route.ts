import { NextResponse } from "next/server";
import { resendFrom } from "@/lib/email";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorAlCliente } from "@/lib/api-error";
import { CUBO_DE_ADJUNTOS, LIMITES_DE_ADJUNTOS, VALIDEZ_DEL_ENLACE, esMiRuta, lineasDeAdjuntos } from "@/lib/help-attachments";
import { destinoDeAyuda, type ContactoDeAyuda } from "@/lib/ayuda-flotante";
import { enlaceParaCopiar, htmlDelCorreoDeAyuda } from "@/lib/ayuda-para-claude";
import { origenPublico } from "@/lib/avisos-cliente-envio";

import { requireUser } from "@/lib/api-auth";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { limpiaDispositivo, limpiaUbicacion, nombreDeRuta, textoDelDispositivo } from "@/lib/ayuda-ubicacion";
import { faltaLaColumna } from "@/lib/help-requests";
import { NO_SE_PUDO_COMPROBAR, conViendoComo } from "@/lib/admin-detras";
import { quienEscribeDeVerdad } from "@/lib/admin-detras-servidor";
import { roleLabel as etiquetaDelRol } from "@/lib/constants";
import { LIMITE_DE_UBICACION } from "@/lib/ayuda-ubicacion";

// ============================================================
// In-app Help button (#help) — emails a support request to the address an
// admin configures in Settings (Settings.help_email, default DEFAULT_HELP_EMAIL).
//
// The client sends the user's message plus lightweight context (who they are,
// which page they were on, the app version). We compose a readable support
// email and deliver it through Resend — the same provider the customer-
// notification path uses. With RESEND_API_KEY / NOTIFY_FROM_EMAIL unset it
// runs in dry-run mode (ok:false, dryRun:true) so the button still "works"
// in local/demo without a mail account.
//
// replyTo is set to the requester's email so hitting reply reaches them.
// ============================================================

/** Largo máximo del mensaje de ayuda (auditoría 2026-12-14). */
const MAX_MENSAJE_DE_AYUDA = 10_000;

export const runtime = "nodejs";

interface HelpBody {
  message: string;
  /** Lo mandaban los clientes leído de `settings`. Desde D-530 se IGNORA: el destino lo decide el servidor
   *  (`destinoDeAyuda`), porque quien no tiene Entregas no puede leer `settings` y su solicitud se iba a otro sitio. */
  to?: string;
  page?: string;        // where the user was when they tapped Help
  senderName?: string;
  senderEmail?: string;
  role?: string;
  appVersion?: string;
  lang?: string;
  /** Dónde estaba, con palabras (D-901): app, pantalla, pestaña, ficha abierta. Lo compone el navegador al mandar. */
  ubicacion?: { en?: unknown; es?: unknown };
  /** Teléfono o computadora, tamaño de pantalla y navegador. */
  dispositivo?: unknown;
  /** Lo ya subido al cubo privado: la ruta dentro de `help-files` y con qué nombre se eligió. */
  archivos?: { path?: string; nombre?: string }[];
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

/**
 * Los ajustes de ayuda, leídos con la llave de servicio (D-530). Con la sesión de la persona no vale: `settings`
 * solo la lee quien tiene Entregas (`has_deliveries_access()`, migración 100), y la burbuja está en todas las apps.
 * Solo se sacan estas dos columnas, y solo el teléfono vuelve al navegador. Si la lectura falla, `null`: el teléfono
 * no se enseña y el correo va a la dirección por defecto, que es lo que pasaba antes con quien no podía leerla.
 */
async function ajustesDeAyuda(): Promise<{ help_email: string | null; help_phone: string | null } | null> {
  try {
    const { data } = await createAdminClient().from("settings").select("help_email, help_phone").eq("id", 1).maybeSingle();
    return (data as { help_email: string | null; help_phone: string | null } | null) ?? null;
  } catch {
    return null;
  }
}

/**
 * Lo que la burbuja de Ayuda necesita y antes sacaba del `DataProvider` de Entregas (D-530): el teléfono de ayuda
 * y quién escribe. Con sesión, como el POST; sin ella, 401 y la burbuja no puede mandar nada.
 */
export async function GET() {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const [ajustes, { data: perfil }] = await Promise.all([
    ajustesDeAyuda(),
    auth.supabase.from("profiles").select("full_name, role").eq("id", auth.user.id).maybeSingle(),
  ]);
  const contacto: ContactoDeAyuda = {
    id: auth.user.id,
    telefono: ajustes?.help_phone?.trim() || null,
    nombre: (perfil?.full_name as string | null | undefined)?.trim() || null,
    rol: (perfil?.role as string | null | undefined) ?? null,
  };
  return NextResponse.json(contacto);
}

export async function POST(req: Request) {
  // Sin sesión no hay servicio (D-172): esta ruta estaba abierta a internet.
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const lim = await limita(req, { clave: "help", max: 10, ventanaSeg: 60 });
  if (!lim.ok) return respuesta429(lim.reset);

  let body: HelpBody;
  try {
    body = (await req.json()) as HelpBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const message = (body.message || "").trim();
  if (!message) {
    return NextResponse.json({ error: "A message is required." }, { status: 400 });
  }
  // Auditoría 2026-12-14 (F-548dd24c34): topes de largo antes de guardar y mandar por correo.
  if (message.length > MAX_MENSAJE_DE_AYUDA) {
    return NextResponse.json({ error: `The message is too long (max ${MAX_MENSAJE_DE_AYUDA} characters).` }, { status: 400 });
  }
  const corta = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : undefined);
  body = {
    ...body,
    senderName: corta(body.senderName, 120), senderEmail: corta(body.senderEmail, 254), role: corta(body.role, 60),
    page: corta(body.page, 300), appVersion: corta(body.appVersion, 40), lang: corta(body.lang, 16),
  };

  // Un admin dentro de «Cambiar usuario» (ayuda 99f9d90f): la sesión es la de la otra persona, pero la solicitud es SUYA.
  // Quién es lo comprueba el servidor (`quienEscribeDeVerdad`); lo que mande el navegador no cuenta. Si no se puede
  // comprobar no se guarda a nombre de nadie: mejor decirlo que dejar a la otra persona con una solicitud que no hizo.
  const quien = await quienEscribeDeVerdad(auth);
  if (quien.tipo === "dudoso") {
    return NextResponse.json({ error: NO_SE_PUDO_COMPROBAR.en, suplantacion: NO_SE_PUDO_COMPROBAR }, { status: 409 });
  }
  const admin = quien.tipo === "admin" ? quien : null;
  if (admin) {
    body = {
      ...body, senderName: admin.nombre ?? undefined, senderEmail: admin.correo ?? undefined,
      role: etiquetaDelRol("admin", body.lang === "es" ? "es" : "en"),
    };
  }

  // El destino lo decide el servidor, no el navegador (D-530): ver `destinoDeAyuda`.
  const to = destinoDeAyuda((await ajustesDeAyuda())?.help_email);
  const senderEmail = (body.senderEmail || "").trim();
  const who = body.senderName?.trim() || senderEmail || "A user";
  const roleLabel = body.role ? ` (${body.role})` : "";

  // Los adjuntos (D-284). Se firma SOLO lo que está en la carpeta de quien manda la solicitud: la
  // ruta llega del cliente, y sin esta comprobación bastaría con escribir la carpeta de otra persona
  // para llevarse un enlace firmado a su fichero. El cubo ya lo impide al leer con la sesión, pero
  // aquí se firma con la llave de servicio, que se salta RLS.
  const pedidos = (body.archivos ?? []).slice(0, LIMITES_DE_ADJUNTOS.maxFicheros);
  const mios = pedidos.filter((a) => esMiRuta((a.path || "").trim(), auth.user.id));
  // Lo subido dentro de «Cambiar usuario» cayó en la carpeta de la otra persona: pasa a la del admin, que es de quien es
  // la solicitud. Si un fichero no se puede mover se queda donde está (el admin lee todo el cubo) y la solicitud sale igual.
  if (admin && mios.length) {
    const cubo = createAdminClient().storage.from(CUBO_DE_ADJUNTOS);
    for (const a of mios) {
      const de = (a.path || "").trim();
      const a2 = `${admin.id}${de.slice(auth.user.id.length)}`;
      const { error } = await cubo.move(de, a2).catch((e: unknown) => ({ error: e }));
      if (!error) a.path = a2;
    }
  }
  const adjuntos: { nombre: string; url: string | null }[] = [];
  if (mios.length) {
    const almacen = createAdminClient().storage.from(CUBO_DE_ADJUNTOS);
    for (const a of mios) {
      const ruta = (a.path || "").trim();
      const nombre = ((a.nombre || "").trim() || ruta.split("/").pop() || "archivo").slice(0, 200);
      try {
        const { data } = await almacen.createSignedUrl(ruta, VALIDEZ_DEL_ENLACE);
        adjuntos.push({ nombre, url: data?.signedUrl ?? null });
      } catch {
        // Un enlace que no se pudo firmar no tumba la solicitud: el mensaje vale por sí solo, y el
        // correo dice qué adjunto se quedó sin enlace.
        adjuntos.push({ nombre, url: null });
      }
    }
  }

  // Dónde estaba (D-901). Lo dice el navegador, que es quien sabe la pestaña y la ficha abierta; aquí se comprueba y
  // se acota. Si no llega (una pestaña abierta desde antes del despliegue), se deduce de la ruta: nunca una ruta cruda.
  const pagina = body.page?.trim() || null;
  const deLaRuta = pagina ? nombreDeRuta(pagina) : null;
  const enDonde = limpiaUbicacion(body.ubicacion?.en) ?? deLaRuta?.en ?? null;
  const esDonde = limpiaUbicacion(body.ubicacion?.es) ?? deLaRuta?.es ?? null;
  // La ubicación sigue diciendo en quién estaba el admin, también si el navegador no lo mandó.
  const ubicacionEn = admin ? conViendoComo(enDonde, admin.como, "en", LIMITE_DE_UBICACION) : enDonde;
  const ubicacionEs = admin ? conViendoComo(esDonde, admin.como, "es", LIMITE_DE_UBICACION) : esDonde;
  const dispositivo = limpiaDispositivo(body.dispositivo);

  // Se guarda antes de intentar el correo (D-285). Si la llamada a Resend revienta o tarda, la
  // solicitud ya está en el historial que el admin ve en el hub; el resultado del envío se anota
  // justo después, sobre esta misma fila.
  const filaBase = {
    user_id: admin?.id ?? auth.user.id,
    sender_name: body.senderName?.trim() || null,
    sender_email: senderEmail || null,
    role_label: body.role?.trim() || null,
    page: pagina,
    app_version: body.appVersion?.trim() || null,
    lang: body.lang?.trim() || null,
    message,
    files: mios.map((a) => ({ path: (a.path || "").trim(), nombre: (a.nombre || "").trim().slice(0, 200) })),
    email_to: to,
  };
  // Con la sesión de siempre. A nombre del admin va con la llave de servicio: la política solo deja `user_id = auth.uid()`.
  const guarda = (f: Record<string, unknown>) => (admin ? createAdminClient() : auth.supabase).from("help_requests").insert(f).select("id").maybeSingle();
  let { data: fila, error: errorAlGuardar } = await guarda({ ...filaBase, location_en: ubicacionEn, location_es: ubicacionEs, device: dispositivo });
  // La 258 (las tres columnas) se aplica aparte del despliegue. Mientras no esté, la solicitud se guarda como antes:
  // perder la ubicación en la fila es mucho menos que perder la solicitud. El correo la lleva igual.
  if (faltaLaColumna(errorAlGuardar)) ({ data: fila, error: errorAlGuardar } = await guarda(filaBase));
  // Guardar es lo importante: si ni eso se pudo, se dice, en vez de mandar un correo que nadie podrá
  // volver a encontrar.
  if (errorAlGuardar) {
    return errorAlCliente("help", errorAlGuardar, 500, "could not save the request");
  }

  /** El resultado del envío, sobre la fila recién creada. Con la llave de servicio: la política de la
   *  120 deja actualizar solo al admin, y quien escribe la solicitud casi nunca lo es. */
  const anotaElEnvio = async (ok: boolean, error?: string) => {
    if (!fila?.id) return;
    try {
      await createAdminClient().from("help_requests").update({ email_ok: ok, email_error: error ?? null }).eq("id", fila.id);
    } catch { /* el correo ya se intentó; no se pierde la solicitud por no poder anotarlo */ }
  };

  // El asunto dice dónde: en la bandeja del correo se sabe de qué pantalla habla sin abrirlo.
  const subject = `Help request from ${who}${roleLabel}${ubicacionEn ? ` — ${ubicacionEn}` : ""}`;
  const aparato = textoDelDispositivo(dispositivo, "en");
  // «📋 Copy for Claude» (D-844): la pantalla del hub que deja la solicitud lista para pegarla en Claude —texto e
  // imagen de una vez— y baja la captura sola. Absoluto, con el dominio de producción: el correo se abre fuera de la app.
  const copiar = fila?.id ? enlaceParaCopiar(origenPublico(req.url), String(fila.id)) : null;
  const contexto = [
    `From: ${who}${senderEmail ? ` <${senderEmail}>` : ""}${roleLabel}`,
    ubicacionEn ? `Where: ${ubicacionEn}` : null,
    body.page ? `Page: ${body.page}` : null,
    aparato ? `Device: ${aparato}` : null,
    body.appVersion ? `App version: ${body.appVersion}` : null,
    body.lang ? `Language: ${body.lang}` : null,
    `Sent: ${new Date().toISOString()}`,
  ].filter((l): l is string => !!l);
  const text = [
    ubicacionEn ? `Where: ${ubicacionEn}` : null,
    message,
    "",
    copiar ? `📋 Copy for Claude: ${copiar}` : null,
    "———",
    ...contexto,
    ...lineasDeAdjuntos(adjuntos),
  ]
    .filter(Boolean)
    .join("\n");
  // Lo mismo en HTML, con el botón arriba y las fotos adjuntas pintadas dentro (el mismo enlace firmado de 30 días).
  // El texto sigue yendo: es lo que lee un cliente sin HTML.
  const html = htmlDelCorreoDeAyuda({ mensaje: message, ubicacion: ubicacionEn, contexto, adjuntos, enlaceParaCopiar: copiar });

  const key = process.env.RESEND_API_KEY;
  const from = resendFrom();
  if (!key || !from) {
    // No mail provider yet — don't fail the button; report dry-run so the UI
    // can tell the user their request was recorded but email isn't live. La solicitud SÍ queda
    // guardada, y el historial dice que no salió correo.
    await anotaElEnvio(false, "email provider not configured");
    return NextResponse.json({ ok: false, dryRun: true, reason: "email provider not configured", to, comoAdmin: !!admin });
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from,
        to,
        subject,
        text,
        html,
        ...(EMAIL_RE.test(senderEmail) ? { reply_to: senderEmail } : {}),
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => "");
      await anotaElEnvio(false, `email send failed (${res.status}) ${detail}`.trim());
      return NextResponse.json({ error: `email send failed (${res.status})`, detail }, { status: 502 });
    }
    await anotaElEnvio(true);
    return NextResponse.json({ ok: true, to, comoAdmin: !!admin });
  } catch (e) {
    await anotaElEnvio(false, (e as Error).message);
    return errorAlCliente("help", e, 500, "Could not send the request.");
  }
}
