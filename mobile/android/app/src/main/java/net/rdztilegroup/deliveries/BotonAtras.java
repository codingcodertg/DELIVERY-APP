package net.rdztilegroup.deliveries;

import android.app.Activity;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebBackForwardList;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;

import com.getcapacitor.Bridge;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

import org.json.JSONObject;

/**
 * APK 20: el botón (y el gesto) «Atrás» vuelve un paso DENTRO de la app en vez de sacar de ella.
 *
 * En cada pulsación: 1) se pregunta a la página si tiene algo abierto (src/lib/atras-android), y ella lo cierra; 2) si no,
 * se retrocede en el historial ({@link PasoAtras}); 3) si no queda historial, se avisa y a la segunda la app pasa al fondo.
 *
 * Pasa al fondo ({@code moveTaskToBack}), nunca se cierra: es lo mismo que el botón de inicio, así que la página y el GPS del
 * turno siguen vivos. No se expone nada a la página: se llama a una función SUYA y solo se lee su respuesta.
 */
final class BotonAtras extends OnBackPressedCallback {
    /** Lo que se espera a la página. En pagina.ts, PLAZO_MS es algo menor: una respuesta tardía ya no toca nada. */
    private static final long ESPERA_MS = 1_500L;
    private static final long SEGUNDA_MS = 2_500L;

    private final Activity actividad;
    private final Bridge bridge;
    private final Set<String> servidores = new HashSet<>();
    private final Handler reloj = new Handler(Looper.getMainLooper());
    /** La pregunta en curso. Una respuesta de otra ya no cuenta. */
    private int turno = 0;
    private boolean esperando = false;
    private long avisadoEn = -SEGUNDA_MS;

    BotonAtras(Activity actividad, Bridge bridge) {
        super(true);
        this.actividad = actividad;
        this.bridge = bridge;
        // Los mismos que la app abre dentro (capacitor.config.ts): no se escriben otra vez aquí.
        String[] permitidos = bridge.getConfig().getAllowNavigation();
        if (permitidos != null) for (String s : permitidos) servidores.add(s.toLowerCase(Locale.ROOT));
        try {
            String host = URI.create(bridge.getConfig().getServerUrl()).getHost();
            if (host != null) servidores.add(host.toLowerCase(Locale.ROOT));
        } catch (Exception e) {
            // Sin dirección en la configuración quedan los de arriba.
        }
    }

    @Override
    public void handleOnBackPressed() {
        if (esperando) return;
        WebView web = bridge.getWebView();
        if (!PasoAtras.esNuestra(web.getUrl(), servidores)) { retrocede(web, null); return; }

        final int este = ++turno;
        esperando = true;
        reloj.postDelayed(() -> {
            if (este != turno || !esperando) return;
            esperando = false;
            retrocede(web, null);   // colgada
        }, ESPERA_MS);
        web.evaluateJavascript(pregunta(web), valor -> {
            if (este != turno || !esperando) return;
            esperando = false;
            reloj.removeCallbacksAndMessages(null);
            if ("\"hecho\"".equals(valor) || "\"bloqueado\"".equals(valor)) return;
            // «libre:xx», o null: la página es anterior a esto o no ha cargado.
            retrocede(web, valor);
        });
    }

    private String pregunta(WebView web) {
        WebBackForwardList historial = web.copyBackForwardList();
        int pasos = pasos(historial);
        String destino = pasos < 0 ? JSONObject.quote(historial.getItemAtIndex(historial.getCurrentIndex() + pasos).getUrl()) : "null";
        return "(function(){try{return typeof window.__ifloorAtras==='function'?window.__ifloorAtras("
            + pasos + "," + destino + "," + System.currentTimeMillis() + "):null}catch(e){return null}})()";
    }

    private int pasos(WebBackForwardList historial) {
        List<String> urls = new ArrayList<>();
        for (int i = 0; i < historial.getSize(); i++) urls.add(historial.getItemAtIndex(i).getUrl());
        return PasoAtras.cuanto(urls, historial.getCurrentIndex(), servidores);
    }

    private void retrocede(WebView web, String respuesta) {
        int pasos = pasos(web.copyBackForwardList());
        if (pasos < 0) { web.goBackOrForward(pasos); return; }
        long ahora = SystemClock.elapsedRealtime();
        if (ahora - avisadoEn <= SEGUNDA_MS) {
            avisadoEn = -SEGUNDA_MS;
            actividad.moveTaskToBack(true);
            return;
        }
        avisadoEn = ahora;
        boolean es = respuesta == null || "null".equals(respuesta)
            ? "es".equals(Locale.getDefault().getLanguage()) : "\"libre:es\"".equals(respuesta);
        Toast.makeText(actividad, es ? "Pulsa Atrás otra vez para salir" : "Press Back again to exit", Toast.LENGTH_SHORT).show();
    }
}
