import { NextResponse } from "next/server";
import { get } from "@vercel/blob";

// ============================================================
// Link PÚBLICO y fijo al último instalador firmado de iFloor (escritorio Windows).
//
// Sustituye al link de GitHub Releases (releases/latest/download/RTG-Hub-Setup.exe), que deja de servir sin login el día que el
// repositorio pase a privado. Lo abre el aviso «la actualización se bloqueó» de la app (desktop/tienda.js,
// INSTALADOR_MANUAL) en el navegador del sistema, que no tiene sesión ni la cabecera del dispositivo: por eso esta ruta
// NO pide nada. No expone más de lo que ya era público: el mismo instalador estaba en GitHub Releases sin login.
//
// Sirve el mismo fichero que el auto-update (/api/desktop-update): apps/RTG-Hub-Setup.exe del almacén privado de Blob,
// que scripts/publica-desktop.mjs sube junto con apps/latest.yml. De latest.yml sale solo la versión para el nombre
// del fichero descargado. El almacén es privado (sin URL pública a la que redirigir), así que se transmite desde aquí.
// Ningún token sale en la respuesta.
// ============================================================

export const runtime = "nodejs";
export const maxDuration = 300;

/** La versión de latest.yml («version: 1.7.4»), o null si no se puede leer. Exportada para la prueba. */
export function versionDeLatestYml(yml: string): string | null {
  const v = /^version:\s*([0-9][\w.-]*)\s*$/m.exec(yml)?.[1];
  return v ?? null;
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

export async function GET() {
  try {
    const [version, r] = await Promise.all([leeVersion(), get("apps/RTG-Hub-Setup.exe", { access: "private" })]);
    if (!r || r.statusCode !== 200 || !r.stream) {
      return NextResponse.json({ error: "Installer not published yet." }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
    const nombre = version ? `RTG-Hub-Setup-${version}.exe` : "RTG-Hub-Setup.exe";
    return new NextResponse(r.stream as unknown as ReadableStream, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        ...(r.blob?.size ? { "Content-Length": String(r.blob.size) } : {}),
        "Content-Disposition": `attachment; filename="${nombre}"`,
        // Caché corta y solo en el navegador: 78 MB no deben quedarse en la CDN, y tras publicar una versión nueva el
        // link tiene que dar la nueva en minutos.
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    return NextResponse.json({ error: "Store unavailable." }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
