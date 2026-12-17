import { HTML_DE_LA_INVITACION } from "@/lib/posada/invitacion";

// La invitación de la Posada 2026 (pública, sin login). En `posada.rdztilegroup.com/` el middleware la reescribe aquí;
// en el dominio del hub se ve en `/posada` para probarla. Es el HTML del contratista tal cual, por eso es un route
// handler y no una página: no pasa por el layout del hub (marco, burbujas, tema, CSS global).
export const dynamic = "force-static";

export function GET() {
  return new Response(HTML_DE_LA_INVITACION, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=86400",
      "x-robots-tag": "noindex",
    },
  });
}
