package net.rdztilegroup.deliveries;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.TimeZone;

import org.junit.After;
import org.junit.Test;

/** El reloj del corte del GPS, sin teléfono. Las horas se escriben en Texas y se pasan a instante con java.time, otra cuenta distinta. */
public class CorteDelGpsTest {
    private static final ZoneId TEXAS = ZoneId.of("America/Chicago");
    private static final long MIN = 60_000L, HORA = 60 * MIN;
    private final TimeZone deLaMaquina = TimeZone.getDefault();

    @After
    public void restaura() { TimeZone.setDefault(deLaMaquina); }

    private static long a(int ano, int mes, int dia, int h, int m, int s) {
        return ZonedDateTime.of(ano, mes, dia, h, m, s, 0, TEXAS).toInstant().toEpochMilli();
    }

    @Test
    public void cortaALasSieteEnPuntoEnInviernoYEnVerano() {
        for (int mes : new int[] { 1, 7 }) {
            assertFalse(CorteDelGps.apagado(a(2026, mes, 15, 18, 59, 59), null));
            assertTrue(CorteDelGps.apagado(a(2026, mes, 15, 19, 0, 0), null));
            assertTrue(CorteDelGps.apagado(a(2026, mes, 15, 23, 59, 59), null));
            assertFalse(CorteDelGps.apagado(a(2026, mes, 16, 0, 0, 0), null));
        }
    }

    @Test
    public void losDosDiasDeCambioDeHora() {
        // 8 de marzo y 1 de noviembre de 2026.
        for (int[] d : new int[][] { { 3, 8 }, { 11, 1 } }) {
            assertFalse(CorteDelGps.apagado(a(2026, d[0], d[1], 18, 59, 59), null));
            assertTrue(CorteDelGps.apagado(a(2026, d[0], d[1], 19, 0, 0), null));
            // De las 0:30 a las 18:30 es el mismo día, dure 23 o 25 horas.
            long desde = a(2026, d[0], d[1], 0, 30, 0), hasta = a(2026, d[0], d[1], 18, 30, 0);
            assertFalse(CorteDelGps.esDeOtroDia(hasta, hasta - desde));
        }
    }

    @Test
    public void noDependeDeLaZonaDelTelefono() {
        for (String z : new String[] { "Asia/Tokyo", "Pacific/Honolulu", "UTC" }) {
            TimeZone.setDefault(TimeZone.getTimeZone(z));
            assertFalse(CorteDelGps.apagado(a(2026, 12, 22, 18, 59, 59), null));
            assertTrue(CorteDelGps.apagado(a(2026, 12, 22, 19, 0, 0), null));
            assertEquals("2026-12-22", CorteDelGps.dia(a(2026, 12, 22, 23, 30, 0)));
        }
    }

    @Test
    public void elCorteDeLaTiendaApagaEseDiaYNoElSiguiente() {
        assertTrue(CorteDelGps.apagado(a(2026, 12, 22, 18, 20, 0), "2026-12-22"));
        assertFalse(CorteDelGps.apagado(a(2026, 12, 23, 7, 0, 0), "2026-12-22"));
        assertFalse(CorteDelGps.apagado(a(2026, 12, 22, 18, 20, 0), "2026-12-21"));
    }

    @Test
    public void encendidoAyerYSinPuntosDeNoche_seApagaPorLaManana() {
        long cincoDeLaTarde = a(2026, 12, 22, 17, 0, 0);
        long manana = a(2026, 12, 23, 7, 0, 0);
        // La regla del reloj sola lo dejaba encendido: a las 7 de la mañana no son las 7 de la tarde.
        assertFalse(CorteDelGps.apagado(manana, null));
        assertTrue(CorteDelGps.esDeOtroDia(manana, manana - cincoDeLaTarde));
        assertTrue(CorteDelGps.esDeOtroDia(a(2026, 12, 23, 0, 0, 0), a(2026, 12, 23, 0, 0, 0) - cincoDeLaTarde));
        assertFalse(CorteDelGps.esDeOtroDia(cincoDeLaTarde + HORA, HORA));
        // Recién encendido por el turno de hoy.
        assertFalse(CorteDelGps.esDeOtroDia(manana, 0));
        assertFalse(CorteDelGps.esDeOtroDia(manana, -5));
    }

    @Test
    public void conElRelojDelTelefonoMalMandaElDelServidor() {
        long real = a(2026, 12, 22, 18, 50, 0);
        long contador = 9 * HORA;
        // Diez minutos después de la última respuesta son las 7, diga lo que diga el teléfono.
        for (long desfase : new long[] { -26 * HORA, -2 * HORA, 0, 2 * HORA }) {
            long h = CorteDelGps.hora(real, contador, contador + 10 * MIN, real + 10 * MIN + desfase);
            assertEquals(real + 10 * MIN, h);
            assertTrue(CorteDelGps.apagado(h, null));
            assertFalse(CorteDelGps.apagado(CorteDelGps.hora(real, contador, contador + 9 * MIN, real + desfase), null));
        }
        // Sin haber hablado con el servidor, la del teléfono.
        assertEquals(real, CorteDelGps.hora(0, 0, contador, real));
    }

    @Test
    public void corregirElRelojNoPareceOtroDia() {
        // Encendido hace 2 h con el teléfono un día atrasado; llega la hora buena y sigue siendo el mismo día.
        assertFalse(CorteDelGps.esDeOtroDia(a(2026, 12, 22, 10, 0, 0), 2 * HORA));
    }
}
