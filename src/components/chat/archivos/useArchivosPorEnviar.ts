"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { FuenteDelChat } from "@/lib/chat/contrato";
import { cola, haySubidas, losListos, porSubir, revisaLoElegido, tipoDeLoElegido, type AccionDeCola, type ArchivoEnCola, type Rechazado } from "@/lib/chat/adjuntos-de-pantalla";
import type { ArchivoPorEnviar, CambiaArchivos } from "../HuecosDeLaParte2";
import { creaMotor } from "./motor";
import { preparaArchivo } from "./prepara";

/**
 * Los archivos por enviar de un cuadro de escribir. La lista es del cuadro (va con su borrador); aquí se revisa lo que se
 * elige, se sube y se apunta cómo va cada uno. Solo un sitio por lista usa esto: es quien sube.
 */
export function useArchivosPorEnviar({ fuente, conversacionId, archivos, onCambia }: {
  fuente: FuenteDelChat; conversacionId: string; archivos: readonly ArchivoPorEnviar[]; onCambia: CambiaArchivos;
}) {
  const ahora = useRef({ fuente, conversacionId, onCambia });
  const lista = useRef<readonly ArchivoEnCola[]>(archivos);
  const [rechazados, setRechazados] = useState<readonly Rechazado[]>([]);
  const [manda] = useState(() => (a: AccionDeCola) => {
    lista.current = cola(lista.current, a);
    ahora.current.onCambia((l) => cola(l, a));
  });
  const [motor] = useState(() => creaMotor({
    lee: () => lista.current,
    cambia: manda,
    prepara: preparaArchivo,
    sube: (a) => ahora.current.fuente.subirArchivo(ahora.current.conversacionId, a.blob, { nombre: a.nombre, tipo: a.tipo, ancho: a.ancho, alto: a.alto }),
  }));

  useLayoutEffect(() => { ahora.current = { fuente, conversacionId, onCambia }; });
  // Reintentar o quitar en la tira también cambia la lista: al volver aquí, sigue a quien le toque.
  useLayoutEffect(() => { lista.current = archivos; motor.empuja(); }, [archivos, motor]);
  useEffect(() => { motor.sigue(); return () => motor.para(); }, [motor]);

  const agrega = useCallback((elegidos: Iterable<File>) => {
    const { entran, rechazados: no } = revisaLoElegido([...elegidos], lista.current.length);
    setRechazados(no);
    if (!entran.length) return;
    manda({ t: "agrega", archivos: entran.map((f) => porSubir(f.name, tipoDeLoElegido(f), f, crypto.randomUUID())) });
    motor.empuja();
  }, [manda, motor]);
  const olvidaRechazados = useCallback(() => setRechazados([]), []);

  return {
    agrega, rechazados, olvidaRechazados,
    /** Mientras haya alguna, el envío espera. */
    haySubidas: haySubidas(archivos),
    listos: losListos(archivos),
  };
}
