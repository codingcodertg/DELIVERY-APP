import { NextResponse } from "next/server";
import { get, issueSignedToken, presignUrl } from "@vercel/blob";
import { limita } from "@/lib/rate-limit";
import { versionDeLatestYml } from "@/lib/version-latest-yml";

// ============================================================
// Link PÚBLICO y fijo al último instalador firmado de iFloor (escritorio Windows).
//
// Lo abre el aviso «la actualización se bloqueó» de la app (desktop/tienda.js, INSTALADOR_MANUAL) en el navegador del
// sistema, que no tiene sesión ni la cabecera del dispositivo: por eso esta ruta NO pide nada. La actualización automática
// no pasa por aquí: usa /api/desktop-update.
//
// El fichero es apps/RTG-Hub-Setup.exe, del almacén privado de Blob (lo sube scripts/publica-desktop.mjs). Se redirige a
// un enlace firmado de pocos minutos, así los 78 MB los sirve el almacén y no esta función. Si el enlace no se puede
// firmar o el almacén no lo acepta, se transmite desde aquí, como antes. Ningún token del almacén sale en la respuesta.
//
// Tope diario por conexión, por encima de toda la plantilla (las computadoras de una tienda salen por la misma IP y se
// actualizan a la vez). Lo de todos juntos no corta la descarga: solo se avisa en el registro. El otro contador común es de la
// vía cara (transmitir desde aquí) y no toca al enlace firmado.
// ============================================================

export const runtime = "nodejs";
export const maxDuration = 300;

const INSTALADOR = "apps/RTG-Hub-Setup.exe";
const VALIDEZ_MS = 10 * 60 * 1000;
const POR_CONEXION = { clave: "descarga-ifloor", max: 120, ventanaSeg: 86400 } as const;
const AVISO_TODOS = { clave: "descarga-ifloor-dia", max: 600, ventanaSeg: 86400, usuario: "todos" } as const;
const TRANSMITIDAS = { clave: "descarga-ifloor-transmitida", max: 600, ventanaSeg: 86400, usuario: "todos" } as const;

const SIN_CACHE = { "Cache-Control": "no-store" };

function demasiadas(reset: number): Response {
  const segundos = Math.max(1, Math.ceil(reset - Date.now() / 1000));
  return new Response("Too many downloads right now. Try again later.\nDemasiadas descargas en este momento. Intente más tarde.\n", {
    status: 429,
    headers: { ...SIN_CACHE, "Content-Type": "text/plain; charset=utf-8", "Retry-After": String(segundos) },
  });
}

/** El enlace firmado, comprobado con un byte: si el almacén no lo acepta, null y se transmite desde aquí. */
async function enlaceFirmado(): Promise<string | null> {
  try {
    const validUntil = Date.now() + VALIDEZ_MS;
    const pase = await issueSignedToken({ pathname: INSTALADOR, operations: ["get"], validUntil });
    const { presignedUrl } = await presignUrl(pase, { operation: "get", pathname: INSTALADOR, access: "private", validUntil });
    const prueba = await fetch(presignedUrl, { headers: { Range: "bytes=0-0" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    await prueba.body?.cancel();
    if (prueba.ok) return presignedUrl;
    console.error("[descargas-ifloor] el almacén no aceptó el enlace:", prueba.status);
  } catch (e) {
    console.error("[descargas-ifloor] no se pudo firmar el enlace:", (e as Error).name);
  }
  return null;
}

async function leeVersion(): Promise<string | null> {
  try {
    const r = await get("apps/latest.yml", { access: "private" });
    if (!r || r.statusCode !== 200 || !r.stream) return null;
    return versionDeLatestYml(await new Response(r.stream as unknown as ReadableStream).text());
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  const conexion = await limita(req, POR_CONEXION);
  if (!conexion.ok) return demasiadas(conexion.reset);
  if (!(await limita(req, AVISO_TODOS)).ok) {
    console.error("[descargas-ifloor] más descargas de lo normal entre todos (solo aviso, no se corta)");
  }

  const enlace = await enlaceFirmado();
  // Sin caché: un enlace guardado seguiría apuntando a uno caducado.
  if (enlace) return new Response(null, { status: 302, headers: { ...SIN_CACHE, Location: enlace } });

  const transmitidas = await limita(req, TRANSMITIDAS);
  if (!transmitidas.ok) {
    console.error("[descargas-ifloor] sin enlace firmado y tope de transmitidas alcanzado");
    return demasiadas(transmitidas.reset);
  }

  try {
    const [version, r] = await Promise.all([leeVersion(), get(INSTALADOR, { access: "private" })]);
    if (!r || r.statusCode !== 200 || !r.stream) {
      return NextResponse.json({ error: "Installer not published yet." }, { status: 404, headers: SIN_CACHE });
    }
    const nombre = version ? `RTG-Hub-Setup-${version}.exe` : "RTG-Hub-Setup.exe";
    return new NextResponse(r.stream as unknown as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        ...(r.blob?.size ? { "Content-Length": String(r.blob.size) } : {}),
        "Content-Disposition": `attachment; filename="${nombre}"`,
        // Caché corta y solo en el navegador: tras publicar una versión nueva el link tiene que dar la nueva en minutos.
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json({ error: "Store unavailable." }, { status: 503, headers: SIN_CACHE });
  }
}
