"use client";

import { useEffect } from "react";
import { PantallaDeFalla } from "@/components/PantallaDeFalla";
import { informarFalla } from "@/lib/fallas/cliente";

/**
 * Una pantalla de Time Tracker que falla (2027-01-01). Está DENTRO del layout a propósito: el cronómetro vive en ese layout
 * (D-470), y con solo el `error.tsx` de arriba una falla de Semana o de Nómina lo desmontaba y el reloj dejaba de contar.
 */
export default function ErrorDeSegmento({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    informarFalla(error, { origen: "cliente", componente: "timetracker/error.tsx" });
  }, [error]);

  return <PantallaDeFalla error={error} componente="timetracker/error.tsx" alReintentar={() => reset()} />;
}
