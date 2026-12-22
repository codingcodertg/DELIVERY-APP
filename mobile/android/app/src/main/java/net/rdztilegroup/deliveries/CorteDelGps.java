package net.rdztilegroup.deliveries;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Cuándo deja Android de LEER la ubicación (el dueño, 2026-12-21: a las 7 PM, o desde las 6 al llegar a su tienda, «se apaga y
 * hasta el dia siguiente»). La regla entera vive en la web (`corte-del-gps.ts`); aquí solo el reloj de Texas y el día que el
 * servidor dio por apagado (`corte` en la respuesta de /api/gps/ingest). La página no puede apagarlo sola: está congelada.
 */
final class CorteDelGps {
    static final int HORA_TOPE = 19;
    private static final TimeZone TEXAS = TimeZone.getTimeZone("America/Chicago");

    private CorteDelGps() {}

    /** El día de Texas (AAAA-MM-DD) de un instante. */
    static String dia(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
        f.setTimeZone(TEXAS);
        return f.format(new Date(ms));
    }

    /** ¿Apagado ahora? De las 7 PM a medianoche, siempre; antes, si el servidor ya apagó ESE día. */
    static boolean apagado(long ms, String diaApagado) {
        Calendar c = Calendar.getInstance(TEXAS, Locale.US);
        c.setTimeInMillis(ms);
        return c.get(Calendar.HOUR_OF_DAY) >= HORA_TOPE || dia(ms).equals(diaApagado);
    }
}
