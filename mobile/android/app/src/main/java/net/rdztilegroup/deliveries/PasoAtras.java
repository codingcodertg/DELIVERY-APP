package net.rdztilegroup.deliveries;

import java.util.List;
import java.util.Set;

/**
 * A qué página del historial vuelve el botón «Atrás». Sin Android dentro, para poder probarlo en el ordenador.
 * Se corta el texto a mano y no con java.net.URI, que rechaza direcciones que el WebView da por buenas (con «|» o «{»).
 */
final class PasoAtras {
    private PasoAtras() {}

    /** Entrar, salir y cambiar la contraseña: ni se vuelve a ellas ni, estando en una, se vuelve a lo de antes. */
    private static final String[] DE_PASO = {
        "/login", "/auth", "/entrar", "/logout", "/api", "/change-password", "/reset-password", "/no-access", "/device-blocked", "/web-blocked"
    };

    private static final String HTTPS = "https://";

    /** ¿Es una página nuestra? Solo https y solo los servidores que la app abre dentro. */
    static boolean esNuestra(String url, Set<String> servidores) {
        if (url == null || !url.startsWith(HTTPS)) return false;
        return servidores.contains(url.substring(HTTPS.length(), finDelServidor(url)).toLowerCase(java.util.Locale.ROOT));
    }

    private static int finDelServidor(String url) {
        int i = HTTPS.length();
        while (i < url.length() && "/?#\\".indexOf(url.charAt(i)) < 0) i++;
        return i;
    }

    static boolean esDePaso(String url) {
        String ruta = url.substring(finDelServidor(url)).split("[?#]", 2)[0];
        for (String p : DE_PASO) if (ruta.equals(p) || ruta.startsWith(p + "/")) return true;
        return false;
    }

    /**
     * Cuántos pasos hay que retroceder: un número negativo, o 0 si no queda a dónde. Se salta lo que no es nuestro (la
     * página en blanco del arranque), lo de paso y las entradas repetidas, donde «Atrás» parecería no hacer nada.
     */
    static int cuanto(List<String> urls, int actual, Set<String> servidores) {
        if (actual <= 0 || actual >= urls.size()) return 0;
        String aqui = urls.get(actual);
        if (esNuestra(aqui, servidores) && esDePaso(aqui)) return 0;
        for (int i = actual - 1; i >= 0; i--) {
            String url = urls.get(i);
            if (esNuestra(url, servidores) && !esDePaso(url) && !url.equals(aqui)) return i - actual;
        }
        return 0;
    }
}
