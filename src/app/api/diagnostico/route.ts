import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { quienEscribeDeVerdad } from "@/lib/admin-detras-servidor";
import { requireUser } from "@/lib/api-auth";
import { errorAlCliente } from "@/lib/api-error";
import { limpiaDispositivo, nombreDeRuta } from "@/lib/ayuda-ubicacion";
import { guardaEnElDemo, losDelDemo } from "@/lib/conexion/demo";
import { limpiaDiagnostico, REMITENTE_AUTOMATICO, textoDelDiagnostico, TOPES } from "@/lib/conexion/informe";
import { limita, respuesta429 } from "@/lib/rate-limit";
import { createAdminClient } from "@/lib/supabase/admin";
import { isoInTZ } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/diagnostico: una falla de la app se vuelve una solicitud de ayuda AUTOMÁTICA (2027-01-01).
 *
 *  · Con sesión. A quién le pasó sale de ella, no del cuerpo. Si el diagnóstico era de otra persona (quedó guardado en el
 *    equipo y ahora entró alguien más), 409 y el navegador lo tira.
 *  · La fila no es de nadie (`user_id` vacío) y la firma la app: nadie aparece escribiendo lo que no escribió, y no sale en
 *    sus «Mis solicitudes». Dentro de «Cambiar usuario» se dice que era el admin; si no se puede comprobar, no se crea.
 *  · Una por falla, persona y día: el id de la fila se calcula de las tres cosas, así que dos a la vez chocan en la base.
 *  · Topes por falla y por día entre todos. Si no se puede contar, NO se crea: aquí perder uno es mejor que crear cientos.
 *  · No manda correo, campana ni push: queda en «Solicitudes de ayuda». La migración 478 avisa solo a quien se elija.
 */
const LOCAL_MODE = process.env.NEXT_PUBLIC_LOCAL_MODE === "true";

function idDe(...partes: string[]): string {
  const h = createHash("sha256").update(partes.join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
const dice = (estado: "creada" | "repetida" | "tope", status = 200) => NextResponse.json({ ok: true, estado }, { status });

export async function POST(req: Request) {
  const auth = LOCAL_MODE ? null : await requireUser();
  if (auth && !auth.ok) return auth.response;

  const texto = await req.text();
  if (texto.length > TOPES.cuerpo) return NextResponse.json({ error: "Too large" }, { status: 413 });
  let cuerpo: unknown;
  try { cuerpo = JSON.parse(texto); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  const ahora = new Date();
  const d = limpiaDiagnostico(cuerpo, ahora.getTime());
  if (!d) return NextResponse.json({ error: "Invalid report" }, { status: 400 });
  // El día en que PASÓ, no el del envío: uno guardado que sale mañana sigue siendo el mismo.
  const dia = isoInTZ(new Date(d.cuando));

  if (!auth) {
    const id = idDe("demo", d.huella, dia);
    return dice(guardaEnElDemo(id, { huella: d.huella, mensaje: textoDelDiagnostico(d, { nombre: "Demo" }) }) ? "creada" : "repetida");
  }

  if (d.usuario !== auth.user.id) return NextResponse.json({ error: "Another user is signed in" }, { status: 409 });
  const lim = await limita(req, { clave: "diagnostico", usuario: auth.user.id, max: TOPES.porPersonaYHora, ventanaSeg: 3600 });
  if (!lim.ok) return respuesta429(lim.reset);
  const quien = await quienEscribeDeVerdad(auth);
  if (quien.tipo === "dudoso") return NextResponse.json({ error: "Could not confirm who is signed in" }, { status: 422 });

  try {
    const admin = createAdminClient();
    const afectado = quien.tipo === "admin" ? quien.id : auth.user.id;
    const id = idDe(afectado, d.huella, dia);
    const { data: hoy, error: alContar } = await admin.from("help_requests").select("id, device")
      .is("user_id", null).eq("sender_name", REMITENTE_AUTOMATICO).gte("created_at", new Date(ahora.getTime() - 24 * 3600_000).toISOString()).limit(200);
    if (alContar) return errorAlCliente("diagnostico", alContar, 503, "could not check the reports");
    const filas = (hoy ?? []) as { id: string; device: { automatico?: { huella?: string } } | null }[];
    if (filas.some((f) => f.id === id)) return dice("repetida");
    if (filas.length >= TOPES.porDia || filas.filter((f) => f.device?.automatico?.huella === d.huella).length >= TOPES.porFallaYDia) return dice("tope");
    // La cuenta de arriba no frena a cien que llegan en el mismo segundo; este contador es atómico.
    const todos = await limita(req, { clave: "diagnostico", usuario: "todos", max: TOPES.porDia, ventanaSeg: 86_400 });
    if (!todos.ok) return dice("tope");

    const { data: perfil } = await admin.from("profiles").select("full_name").eq("id", auth.user.id).maybeSingle();
    const suNombre = (perfil?.full_name as string | null | undefined)?.trim() || "?";
    const donde = nombreDeRuta(d.ruta);
    const { error } = await admin.from("help_requests").insert({
      id, user_id: null, sender_name: REMITENTE_AUTOMATICO, sender_email: null, role_label: null,
      page: d.ruta, app_version: d.version, lang: "en", files: [], email_to: null,
      message: textoDelDiagnostico(d, quien.tipo === "admin" ? { nombre: quien.nombre ?? "admin", viendoComo: quien.como } : { nombre: suNombre }),
      location_en: donde.en, location_es: donde.es,
      device: { ...limpiaDispositivo((cuerpo as { dispositivo?: unknown }).dispositivo), automatico: { tipo: d.tipo, huella: d.huella } },
    });
    if (error?.code === "23505") return dice("repetida");
    if (error) return errorAlCliente("diagnostico", error, 503, "could not save the report");
    return dice("creada");
  } catch (e) {
    return errorAlCliente("diagnostico", e, 503, "could not save the report");
  }
}

/** Solo en el demo: lo que se habría creado, para comprobarlo sin base. */
export async function GET() {
  return LOCAL_MODE ? NextResponse.json(losDelDemo()) : new NextResponse(null, { status: 404 });
}
