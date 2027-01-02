"use client";

import { useEffect } from "react";
import { PantallaDeFalla } from "@/components/PantallaDeFalla";
import { informarFalla } from "@/lib/fallas/cliente";

/**
 * La pantalla de un segmento que falló (2026-11-25): en vez de una página en blanco, `PantallaDeFalla` (2027-01-01), que
 * mira si es el internet, nuestro servidor, un trozo que no bajó o la app. La falla queda en «Fallas de la app».
 */
export default function ErrorDeSegmento({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    informarFalla(error, { origen: "cliente", componente: "error.tsx" });
  }, [error]);

  return <PantallaDeFalla error={error} componente="error.tsx" alReintentar={() => reset()} />;
}
