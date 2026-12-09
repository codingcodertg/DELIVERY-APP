import type { Metadata } from "next";
import { ORIGEN_DE_TARJETAS } from "@/lib/tarjetas/host";
import { IMAGEN_OG_DE_TARJETAS } from "@/lib/tarjetas/datos";
import "./tarjeta.css";

// La tarjeta pública de presentación (NFC). Sin cuenta: la sirve `businesscard.rdztilegroup.com/<slug>` (ver
// `lib/tarjetas/host.ts`) y también `/tarjeta/<slug>` en el dominio del hub, para las pruebas.
export const metadata: Metadata = {
  metadataBase: new URL(ORIGEN_DE_TARJETAS),
  title: "Rodriguez Tile Group",
  description: "Rodriguez Tile Group",
  applicationName: "Rodriguez Tile Group",
  robots: { index: false, follow: false },
  // El layout raíz trae el manifest y la ficha de app iOS del hub: la tarjeta no es una app instalable.
  manifest: null,
  appleWebApp: null,
  // Íconos de la MARCA (Roberto, 2026-12-09: el ícono del hub «shows the app to the public»). Nada del hub aquí.
  icons: {
    icon: [{ url: "/tarjetas/favicon.ico", sizes: "48x48" }, { url: "/tarjetas/icon-32.png", type: "image/png", sizes: "32x32" }, { url: "/tarjetas/icon-192.png", type: "image/png", sizes: "192x192" }],
    apple: "/tarjetas/apple-touch-icon.png",
  },
  openGraph: { siteName: "Rodriguez Tile Group", images: [{ url: IMAGEN_OG_DE_TARJETAS, width: 1200, height: 630, alt: "Rodriguez Tile Group" }] },
  twitter: { card: "summary_large_image", images: [IMAGEN_OG_DE_TARJETAS] },
};

export default function TarjetaLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <link rel="preconnect" href="https://fonts.googleapis.com" />
      <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&display=swap" precedence="tarjetas" />
      {children}
    </>
  );
}
