import {
  cambiaLaFecha, esDomingo, problemaDeFecha, textoDelProblema,
} from "@/lib/dia-de-entrega";
import { AVISO_MISMO_DIA, pideConfirmarMismoDia } from "@/lib/same-day";

/**
 * El aviso debajo de un selector de fecha de entrega: «Los domingos no hay entregas» (siempre cerrados: el dueño,
 * 2026-12-01, quitó la casilla «Caso especial: entregar en domingo» de D-658) y el año imposible. El selector nativo no
 * deja marcar un día de la semana como no disponible: por eso el aviso sale al elegirlo, y el guardado lo para
 * (`problemaAlAgendar`). Sin estado propio. Solo sale cuando la fecha es nueva o cambia, como el tope al guardar.
 *
 * Y a quien no asigna (todos menos logística y admin), una fecha de HOY trae aquí mismo un consejo (en ámbar, sin
 * casilla): que contacte a logística, porque a última hora quizá se reprograme. No bloquea; al guardar se le pregunta
 * una vez (`same-day`).
 */
export function AvisoDeFecha({ fecha, actual, rol, t, hoy, ahora }: {
  fecha: string | null | undefined;
  actual: string | null | undefined;
  rol: string | null | undefined;
  t: (en: string, es: string) => string;
  /** Hoy en Texas (`todayISO()` si falta): decide los años posibles. */
  hoy?: string;
  /** El instante (`new Date()` si falta): decide el consejo de mediodía de ventas. Para fijarlo en las pruebas. */
  ahora?: Date;
}) {
  if (!cambiaLaFecha(fecha, actual)) return null;
  const imposible = problemaDeFecha(fecha, { hoy }) === "fecha_imposible";
  // El año imposible y el domingo se dicen antes: tienen su propio aviso.
  if (!imposible && !esDomingo(fecha) && pideConfirmarMismoDia(fecha, actual, { rol, ahora })) {
    return (
      <div data-aviso-fecha="mismo-dia" role="status"
        style={{ margin: "6px 0 12px", padding: "10px 12px", borderRadius: 8, background: "var(--amber-soft)", border: "1px solid var(--amber)", fontSize: 13, minWidth: 0 }}>
        <div style={{ fontWeight: 700 }}>⚠️ {t(AVISO_MISMO_DIA.en, AVISO_MISMO_DIA.es)}</div>
      </div>
    );
  }
  if (!imposible && !esDomingo(fecha)) return null;
  const aviso = textoDelProblema(imposible ? "fecha_imposible" : "domingo", rol, { hoy });
  return (
    <div data-aviso-fecha={imposible ? "imposible" : "domingo"} role="alert"
      style={{ margin: "6px 0 12px", padding: "10px 12px", borderRadius: 8, background: imposible ? "var(--red-soft)" : "var(--amber-soft)", border: `1px solid ${imposible ? "var(--red)" : "var(--amber)"}`, fontSize: 13, minWidth: 0 }}>
      <div style={{ fontWeight: 700 }}>{imposible ? "⚠ " : "🚫 "}{t(aviso.en, aviso.es)}</div>
    </div>
  );
}
