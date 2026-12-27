package net.rdztilegroup.deliveries;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

import org.junit.Test;

public class PasoAtrasTest {
    private static final String A = "https://rtg-hub.vercel.app";
    private static final Set<String> NUESTROS = new HashSet<>(Arrays.asList("rtg-hub.vercel.app", "ifloor.work"));

    /** Desde la última de la lista. */
    private static int desde(String... urls) { return PasoAtras.cuanto(Arrays.asList(urls), urls.length - 1, NUESTROS); }

    @Test
    public void vuelveALaAnterior() {
        assertEquals(-1, desde(A + "/home", A + "/leads"));
        assertEquals(-1, desde(A + "/home/chat", A + "/home/chat?c=1"));   // la lista del chat: solo cambia la dirección
        assertEquals(-1, desde(A + "/home", "https://ifloor.work/leads"));
    }

    @Test
    public void enLaPrimeraNoHayPaso() {
        assertEquals(0, desde(A + "/home"));
        assertEquals(0, PasoAtras.cuanto(Arrays.asList(A + "/home", A + "/leads"), 0, NUESTROS));   // con páginas solo hacia delante
        assertEquals(0, PasoAtras.cuanto(Arrays.<String>asList(), -1, NUESTROS));
    }

    @Test
    public void nuncaVuelveAEntrarNiAUnaEnBlanco() {
        assertEquals(0, desde("about:blank", A + "/login?next=%2Fhome", A + "/home"));
        assertEquals(-3, desde(A + "/home", A + "/login?next=/", A + "/auth/callback?code=x", A + "/"));
        assertEquals(0, desde("https://otro.example/x", A + "/home"));
    }

    @Test
    public void enLaPantallaDeEntrarNoSeVuelveALoDeAntes() {
        assertEquals(0, desde(A + "/home", A + "/login"));
        assertEquals(-1, desde(A + "/home", A + "/loginx"));
    }

    @Test
    public void lasRepetidasSeSaltan() {
        assertEquals(-2, desde(A + "/home", A + "/leads", A + "/leads"));
    }

    @Test
    public void soloConfiaEnLosNuestros() {
        assertTrue(PasoAtras.esNuestra(A + "/?q=a|b{c}", NUESTROS));
        assertTrue(PasoAtras.esNuestra("https://ifloor.work", NUESTROS));
        for (String mala : new String[] { null, "", "about:blank", "http://ifloor.work/", "https://ifloor.work.malo.example/", "https://ifloor.work@malo.example/",
            "https://malo.example/ifloor.work", "https://ifloor.work:8443/", "https://malo.example\\ifloor.work/", "javascript:1" }) {
            assertFalse(String.valueOf(mala), PasoAtras.esNuestra(mala, NUESTROS));
        }
    }
}
