package net.rdztilegroup.deliveries;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.appupdate.AppUpdateInfo;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.model.ActivityResult;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.UpdateAvailability;

/**
 * APK 18: la actualización de Google Play dentro de la app (In-App Updates, flujo INMEDIATO).
 *
 * Este plugin NO decide nada: dice qué ofrece Play ({@link #state}) y abre su pantalla cuando se lo piden
 * ({@link #start}). Decide la página (src/lib/actualizacion-obligatoria.ts), que es la que sabe si el chofer lleva una
 * ruta en marcha: Android vuelve a «onResume» también al cerrar la cámara de una entrega, y abrir ahí la pantalla de Play
 * le cortaría el trabajo. Por eso al volver al frente solo se avisa a la página («resumed») y ella vuelve a preguntar.
 *
 * Solo para lo instalado desde Google Play. Una APK puesta a mano contesta «no_es_play» y sigue como siempre.
 */
@CapacitorPlugin(name = "PlayUpdate")
public class PlayUpdatePlugin extends Plugin {

    private static final String PLAY_STORE = "com.android.vending";

    private ActivityResultLauncher<IntentSenderRequest> pantallaDePlay;
    private AppUpdateManager manager;
    /** La llamada que espera a que se cierre la pantalla de Play. Una a la vez. */
    private PluginCall enCurso;
    private boolean pantallaAbierta = false;
    private final Handler reloj = new Handler(Looper.getMainLooper());
    /** Si Play no contesta en esto, el intento cuenta como fallo: el botón no se puede quedar esperando para siempre. */
    private static final long ESPERA_MS = 15_000L;
    private final Runnable seAcabo = () -> { if (!pantallaAbierta) termina("fallo"); };

    /** Quién instaló la app, o null si no se sabe. */
    @SuppressWarnings("deprecation")
    static String instalador(Context ctx) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                return ctx.getPackageManager().getInstallSourceInfo(ctx.getPackageName()).getInstallingPackageName();
            }
            return ctx.getPackageManager().getInstallerPackageName(ctx.getPackageName());
        } catch (Exception e) {
            return null;
        }
    }

    static boolean vieneDePlay(Context ctx) {
        return PLAY_STORE.equals(instalador(ctx));
    }

    @Override
    public void load() {
        // Se registra aquí porque load() corre dentro de onCreate: después de onStart, Android lo rechaza.
        try {
            pantallaDePlay = bridge.registerForActivityResult(
                new ActivityResultContracts.StartIntentSenderForResult(),
                r -> termina(resultado(r.getResultCode()))
            );
            if (vieneDePlay(getContext())) manager = AppUpdateManagerFactory.create(getContext());
        } catch (Exception e) {
            // Sin Play la app arranca igual: state() contestará que no hay nada.
            manager = null;
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        notifyListeners("resumed", new JSObject());
    }

    /** Qué ofrece Play ahora: disponible, en_progreso, ninguna, error o no_es_play. Nunca rechaza. */
    @PluginMethod
    public void state(PluginCall call) {
        if (!vieneDePlay(getContext())) { call.resolve(estado("no_es_play", 0)); return; }
        if (manager == null) { call.resolve(estado("error", 0)); return; }
        try {
            manager.getAppUpdateInfo()
                .addOnSuccessListener(info -> call.resolve(estado(queOfrece(info), info.availableVersionCode())))
                .addOnFailureListener(e -> call.resolve(estado("error", 0)));
        } catch (Exception e) {
            call.resolve(estado("error", 0));
        }
    }

    /**
     * Abre la pantalla de Play (o retoma la que quedó a medias) y contesta cuando se cierra: ok, cancelado, fallo,
     * no_disponible u ocupado. Pide un AppUpdateInfo nuevo cada vez: cada uno sirve para un solo intento.
     */
    @PluginMethod
    public void start(PluginCall call) {
        if (manager == null || pantallaDePlay == null) { call.resolve(res("no_disponible")); return; }
        if (enCurso != null) { call.resolve(res("ocupado")); return; }
        enCurso = call;
        reloj.postDelayed(seAcabo, ESPERA_MS);
        try {
            manager.getAppUpdateInfo()
                .addOnSuccessListener(this::abre)
                .addOnFailureListener(e -> termina("fallo"));
        } catch (Exception e) {
            termina("fallo");
        }
    }

    private void abre(AppUpdateInfo info) {
        if (enCurso == null) return;
        String que = queOfrece(info);
        if (!"disponible".equals(que) && !"en_progreso".equals(que)) { termina("no_disponible"); return; }
        try {
            boolean abierta = manager.startUpdateFlowForResult(
                info, pantallaDePlay, AppUpdateOptions.newBuilder(AppUpdateType.IMMEDIATE).build());
            if (abierta) pantallaAbierta = true;
            else termina("fallo");
        } catch (Exception e) {
            termina("fallo");
        }
    }

    private static String queOfrece(AppUpdateInfo info) {
        int hay = info.updateAvailability();
        if (hay == UpdateAvailability.DEVELOPER_TRIGGERED_UPDATE_IN_PROGRESS) return "en_progreso";
        // Si Play no deja el flujo inmediato en este teléfono, no se exige: no habría cómo cumplirlo.
        if (hay == UpdateAvailability.UPDATE_AVAILABLE && info.isUpdateTypeAllowed(AppUpdateType.IMMEDIATE)) return "disponible";
        return "ninguna";
    }

    private static String resultado(int codigo) {
        if (codigo == Activity.RESULT_OK) return "ok";
        return codigo == ActivityResult.RESULT_IN_APP_UPDATE_FAILED ? "fallo" : "cancelado";
    }

    private void termina(String resultado) {
        PluginCall call = enCurso;
        enCurso = null;
        pantallaAbierta = false;
        reloj.removeCallbacks(seAcabo);
        if (call != null) call.resolve(res(resultado));
    }

    private static JSObject res(String resultado) {
        return new JSObject().put("resultado", resultado);
    }

    private static JSObject estado(String estado, int version) {
        return new JSObject().put("estado", estado).put("version", version);
    }
}
