package net.rdztilegroup.deliveries;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * D-838 (APK 7): sube las posiciones al servidor DESDE ANDROID, sin pasar por la página.
 *
 * Con el teléfono bloqueado Android congela la página de la app, y lo que la página tenía que subir llegaba al servidor
 * 20+ minutos tarde (medido el 2026-11-04). Esto corre en un hilo propio de la app nativa, que sigue viva gracias al
 * servicio en primer plano del GPS.
 *
 * Una cola guardada en el teléfono: sin señal, las posiciones esperan (hasta 2 000, se tiran las más viejas) y salen en
 * orden, en lotes de 200, en cuanto hay red. Un 401 (llave caducada) deja la cola intacta hasta que la página dé otra.
 *
 * APK 15 (GPS en lotes): antes cada punto disparaba su propio POST (un envío cada ~5-60 s por chofer). Ahora los puntos se
 * juntan y salen en UN envío cada INTERVALO_MS (~45 s), y además en cuanto vuelve la red, al renovar la llave y al
 * terminar el turno. El servidor los inserta en una sola inserción. La comprobación del intervalo se hace también al
 * llegar cada punto (no solo con el reloj) porque Android puede aplazar los relojes con el teléfono dormido.
 *
 * Después de la APK 17:
 *  · UNA sola cola por proceso (`de`): si Android recreaba la pantalla, quedaban dos envíos vivos con la misma cola guardada.
 *  · La dirección y la llave se guardan con la cola: si Android mata la app, lo pendiente sale al volver a abrirla.
 *  · La cola es del chofer de la llave: si en el mismo teléfono entra OTRO chofer, lo que quedaba no se sube a su nombre.
 *  · Si la respuesta dice que hoy ya se apagó (`corte`), avisa a BatteryGuardPlugin para que deje de leer la ubicación.
 *  · La hora del corte sale de la del servidor (cabecera Date): un reloj mal puesto en el teléfono no lo adelanta ni lo atrasa.
 *  · Tras un fallo espera cada vez más (45 s, 90 s, 3 min); con la llave caducada no insiste hasta tener otra.
 */
final class EnvioDeGps {
    private static final String PREFS = "rtg_gps_directo";
    private static final String CLAVE = "cola";
    private static final int MAX = 2000;
    private static final int LOTE = 200; // <= MAX_POR_ENVIO del servidor (500)
    static final long INTERVALO_MS = 45_000L;
    private static final long ESPERA_MAXIMA_MS = 180_000L;

    private static EnvioDeGps unico;

    /** La última hora que dio el servidor, y el contador del teléfono en ese momento. Juntas: se leen desde varios hilos. */
    private static volatile long[] horaDelServidor = { 0L, 0L };

    /** La hora buena para el corte (`CorteDelGps.hora`). */
    static long ahora() {
        long[] h = horaDelServidor;
        return CorteDelGps.hora(h[0], h[1], SystemClock.elapsedRealtime(), System.currentTimeMillis());
    }

    static synchronized EnvioDeGps de(Context ctx) {
        if (unico == null) unico = new EnvioDeGps(ctx);
        return unico;
    }

    /** ¿Quedó algo sin subir de la última vez? Sin crear nada: quien no es chofer no arranca relojes. */
    static boolean hayGuardado(Context ctx) {
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(CLAVE, "[]").length() > 2;
    }

    /** El último día que el servidor dio por apagado, haya o no subida en marcha. Sin crear nada. */
    static synchronized String diaApagado(Context ctx) {
        if (unico != null) return unico.diaApagado;
        return ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString("apagado", null);
    }

    private final SharedPreferences prefs;
    private final ScheduledExecutorService hilo = Executors.newSingleThreadScheduledExecutor();
    private volatile long ultimoIntento = 0;
    private final List<JSONObject> cola = new ArrayList<>();
    // url, token, dueno, fallos y caducada: siempre con el candado de `cola`.
    private String url;
    private String token;
    private String dueno;
    private int fallos = 0;
    private boolean caducada = false;
    volatile long ultimoOk = 0;
    volatile String ultimoError = null;
    /** El último día (AAAA-MM-DD) que el servidor dio por apagado, y a quién avisar. */
    private volatile String diaApagado;
    private volatile Runnable alCorte;

    private EnvioDeGps(Context ctx) {
        prefs = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        carga();
        // Reloj del lote. scheduleWithFixedDelay (no AtFixedRate): tras un rato dormido sale UNO, no una ráfaga.
        hilo.scheduleWithFixedDelay(this::vaciaSiToca, INTERVALO_MS, INTERVALO_MS / 3, TimeUnit.MILLISECONDS);
        escuchaLaRed(ctx);
    }

    /** Al volver la conexión, lo pendiente sale enseguida (no espera al siguiente lote). */
    private void escuchaLaRed(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return;
        try {
            ConnectivityManager cm = (ConnectivityManager) ctx.getApplicationContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) { reintenta(); }
            });
        } catch (Exception ignored) {
            // Sin aviso de red: el reloj del lote sigue vaciando la cola.
        }
    }

    /** ¿Ya no toca leer la ubicación hoy? (`CorteDelGps`) Guardado: reabrir la app o reiniciar el proceso no lo olvida. */
    boolean apagado() { return CorteDelGps.apagado(ahora(), diaApagado); }

    void alCorte(Runnable r) { alCorte = r; }

    /**
     * Lee `corte` de la respuesta. Nunca lanza: los puntos ya entraron, y un fallo aquí los volvería a mandar.
     */
    private void miraElCorte(HttpURLConnection c, String token) {
        try (InputStream in = c.getInputStream()) {
            byte[] b = new byte[2048];
            int n = 0, k;
            while (n < b.length && (k = in.read(b, n, b.length - n)) > 0) n += k;
            String corte = new JSONObject(new String(b, 0, n, StandardCharsets.UTF_8)).optString("corte", "");
            if (corte.isEmpty()) return;
            synchronized (cola) {
                // Mientras contestaba pudo entrar otro chofer: este corte no es el suyo.
                String de = choferDe(token);
                if (de != null && !de.equals(dueno)) return;
                // Lo atrasado de ayer no borra el corte de hoy.
                if (diaApagado != null && corte.compareTo(diaApagado) <= 0) return;
                diaApagado = corte;
                prefs.edit().putString("apagado", corte).apply();
            }
            Runnable r = alCorte;
            if (r != null && apagado()) r.run();
        } catch (Exception ignored) {
            // Sin respuesta legible: queda el reloj de las 7.
        }
    }

    private boolean toca() {
        long espera;
        synchronized (cola) { espera = Math.min(ESPERA_MAXIMA_MS, INTERVALO_MS << Math.min(fallos, 4)); }
        long pasado = System.currentTimeMillis() - ultimoIntento;
        // pasado < 0: alguien atrasó el reloj del teléfono; sin esto no se subiría nada hasta alcanzarlo.
        return pasado >= espera || pasado < 0;
    }

    private void vaciaSiToca() {
        if (toca()) vacia();
    }

    void configura(String url, String token) {
        String nuevo = choferDe(token);
        synchronized (cola) {
            if (nuevo != null && dueno != null && !nuevo.equals(dueno)) {
                cola.clear();
                guarda();
                // El corte era del otro chofer.
                diaApagado = null;
                prefs.edit().remove("apagado").apply();
            }
            if (nuevo != null) dueno = nuevo;
            this.url = url;
            this.token = token;
            fallos = 0;
            caducada = false;
            prefs.edit().putString("url", url).putString("token", token).putString("dueno", dueno).apply();
        }
    }

    /** El chofer que va dentro de la llave (`gps-token.ts`: base64url de {"d": id, "e": caduca}, punto, firma). */
    private static String choferDe(String token) {
        try {
            byte[] j = android.util.Base64.decode(token.substring(0, token.indexOf('.')), android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP);
            String d = new JSONObject(new String(j, StandardCharsets.UTF_8)).optString("d", "");
            return d.isEmpty() ? null : d;
        } catch (Exception e) {
            return null;
        }
    }

    void agrega(JSONObject fix) {
        synchronized (cola) {
            cola.add(fix);
            while (cola.size() > MAX) cola.remove(0);
            guarda();
        }
        // Ya NO se manda cada punto: solo si toca el lote (por si el reloj se durmió).
        if (toca()) hilo.execute(this::vaciaSiToca);
    }

    /** Vacía YA: red recuperada, llave nueva o fin de turno. */
    void reintenta() {
        hilo.execute(this::vacia);
    }

    int pendientes() {
        synchronized (cola) { return cola.size(); }
    }

    private void vacia() {
        ultimoIntento = System.currentTimeMillis();
        while (true) {
            List<JSONObject> lote;
            String url, token;
            synchronized (cola) {
                if (cola.isEmpty() || this.url == null || this.token == null || caducada) return;
                lote = new ArrayList<>(cola.subList(0, Math.min(LOTE, cola.size())));
                url = this.url;
                token = this.token;
            }
            int code = envia(lote, url, token);
            if ((code >= 200 && code < 300) || code == 400) {
                // 400 = el servidor no lo acepta y nunca lo aceptará: se tira para no atascar la cola.
                synchronized (cola) {
                    // Solo lo enviado: mientras se enviaba, la cola llena pudo tirar lo más viejo, o cambiar de chofer.
                    for (JSONObject o : lote) if (!cola.isEmpty() && cola.get(0) == o) cola.remove(0);
                    fallos = 0;
                    guarda();
                }
                if (code != 400) { ultimoOk = System.currentTimeMillis(); ultimoError = null; }
            } else {
                ultimoError = code == 401 ? "llave caducada" : ("http " + code);
                synchronized (cola) {
                    fallos++;
                    // Si mientras tanto llegó una llave nueva, la caducada es la otra.
                    if (code == 401 && token.equals(this.token)) caducada = true;
                }
                return;
            }
        }
    }

    private int envia(List<JSONObject> lote, String url, String token) {
        HttpURLConnection c = null;
        try {
            JSONArray arr = new JSONArray();
            for (JSONObject o : lote) arr.put(o);
            byte[] cuerpo = new JSONObject().put("fixes", arr).toString().getBytes(StandardCharsets.UTF_8);
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(15000);
            c.setReadTimeout(20000);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("Authorization", "Bearer " + token);
            try (OutputStream os = c.getOutputStream()) { os.write(cuerpo); }
            int code = c.getResponseCode();
            long hora = c.getDate();
            if (hora > 0) horaDelServidor = new long[] { hora, SystemClock.elapsedRealtime() };
            if (code >= 200 && code < 300) miraElCorte(c, token);
            return code;
        } catch (Exception e) {
            ultimoError = e.getClass().getSimpleName();
            return -1;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private void carga() {
        url = prefs.getString("url", null);
        token = prefs.getString("token", null);
        dueno = prefs.getString("dueno", null);
        diaApagado = prefs.getString("apagado", null);
        try {
            JSONArray arr = new JSONArray(prefs.getString(CLAVE, "[]"));
            synchronized (cola) {
                for (int i = 0; i < arr.length(); i++) cola.add(arr.getJSONObject(i));
            }
        } catch (Exception ignored) {
            // Una cola ilegible se empieza de cero: perder unas posiciones es mejor que no arrancar.
        }
    }

    private void guarda() {
        JSONArray arr = new JSONArray();
        for (JSONObject o : cola) arr.put(o);
        prefs.edit().putString(CLAVE, arr.toString()).apply();
    }
}
