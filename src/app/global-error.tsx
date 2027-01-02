"use client";

import { useEffect, useState } from "react";
import { PantallaDeFalla } from "@/components/PantallaDeFalla";
import { informarFalla } from "@/lib/fallas/cliente";

/**
 * La última red (2026-11-25): cae aquí si falla el layout raíz. No hay providers ni CSS en este punto, así que la pantalla
 * (`PantallaDeFalla`, 2027-01-01) va con estilos en línea y lee sola el idioma y el tema. La falla se registra (origen
 * cliente) antes de mostrar nada.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [oscuro] = useState(() => typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "dark");
  useEffect(() => {
    informarFalla(error, { origen: "cliente", componente: "global-error.tsx" });
  }, [error]);

  return (
    <html lang="en" data-theme={oscuro ? "dark" : "light"}>
      <head><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
      <body style={{ margin: 0, minHeight: "100vh", background: oscuro ? "#0f1420" : "#f3f6fa" }}>
        <PantallaDeFalla error={error} componente="global-error.tsx" alReintentar={() => reset()} />
      </body>
    </html>
  );
}
