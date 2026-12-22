"use client";

import { useEffect, useMemo, useState } from "react";
import { useData } from "@/lib/data-provider";
import { usePrefs } from "@/lib/prefs";
import { silencioCorto, silencioDelGps } from "@/lib/gps-silencio";
import { ordenesCargadasDe } from "@/lib/turno-automatico";
import { useUbicacionesDeChoferes } from "@/lib/ubicaciones-de-choferes";
import { isoInTZ } from "@/lib/utils";

/**
 * La pastilla «📵 42m» junto al nombre de un chofer cuyo TELÉFONO está callado, con el porqué al pasar el cursor o al
 * tocarla. Nada si reporta, si no trabaja hoy o si el día que se mira no es hoy (`fecha`): es un dato de ahora.
 */
export function SilencioDelChofer({ chofer, fecha }: { chofer: string; fecha: string }) {
  const { users, shifts, events, deliveries, notify } = useData();
  const { t } = usePrefs();
  const [ahora, setAhora] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setAhora(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const hoy = isoInTZ(new Date(ahora));
  const activo = fecha === hoy;
  const ubicaciones = useUbicacionesDeChoferes({ activo });

  const s = useMemo(() => {
    if (!activo) return null;
    const id = users.find((u) => u.role === "driver" && u.full_name === chofer)?.id;
    if (!id) return null;
    return silencioDelGps({
      ahora,
      turnos: shifts.filter((x) => x.driver_id === id),
      ultimo: ubicaciones.find((l) => l.driver_id === id) ?? null,
      marcas: events.filter((e) => e.created_by === id && (e.kind === "picked_up" || e.kind === "delivered")).map((e) => Date.parse(e.created_at)),
      cargasVigentes: ordenesCargadasDe(deliveries, chofer, hoy),
    });
  }, [activo, ahora, hoy, chofer, users, shifts, ubicaciones, events, deliveries]);

  if (!s) return null;
  const texto = t(s.en, s.es);
  return (
    <button type="button" className="sema" data-silencio-gps={s.motivo} title={texto} aria-label={texto}
      onClick={(e) => { e.stopPropagation(); notify(`${chofer}: ${texto}`); }}
      style={{ border: 0, cursor: "pointer", fontSize: 10, whiteSpace: "nowrap", background: s.hayQueHacer ? "var(--amber-soft)" : "var(--card)", color: s.hayQueHacer ? "var(--amber-text)" : "var(--gray)" }}>
      📵{s.minutos == null ? "" : ` ${silencioCorto(s.minutos)}`}
    </button>
  );
}
