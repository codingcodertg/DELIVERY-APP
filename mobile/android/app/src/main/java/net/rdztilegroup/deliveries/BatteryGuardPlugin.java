package net.rdztilegroup.deliveries;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;

import android.location.Location;
import android.os.BatteryManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

import androidx.core.content.ContextCompat;

import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.PermissionState;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Keeps location reporting alive on phones that fight background work.
 *
 * A foreground service (which the GPS plugin already runs) is the strongest
 * guarantee stock Android offers, but it is NOT enough on its own:
 *
 *  - Doze: with the screen off and the phone still, Android throttles work
 *    unless the app is exempt from battery optimisation. A truck at a long
 *    stop looks exactly like a phone on a nightstand.
 *  - OEM battery managers: Samsung, Xiaomi, Oppo, Huawei and others add their
 *    own killers on top, each with a settings screen no app can change
 *    programmatically — by design. The best any app can do is take the driver
 *    straight to the right screen.
 *
 * So this exposes: is the app exempt, ask for the exemption, and open the
 * manufacturer's own screen when there is one.
 */
@CapacitorPlugin(
    name = "BatteryGuard",
    permissions = {
        // Foreground location. COARSE rides along because Android 12+ lets the
        // driver grant only the approximate one.
        @Permission(
            alias = "location",
            strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }
        ),
        // "Allow all the time". On Android 11+ this CANNOT be bundled with the
        // dialog above — Android insists it be asked for separately, after
        // foreground location is already granted.
        @Permission(
            alias = "backgroundLocation",
            strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }
        ),
        // The foreground service's permanent notification (Android 13+).
        // Without it the service still runs, but the driver loses the one
        // visible sign that sharing is on.
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class BatteryGuardPlugin extends Plugin {

    /**
     * Everything that has to be true for a shift to be trackable, read in one
     * call so the app can gate on it.
     *
     * Each value is a tri-state: true = granted, false = denied, and ABSENT
     * when this Android version has no such concept. Absent must never be
     * treated as denied — blocking a driver over a setting that doesn't exist
     * on their phone would leave them unable to work.
     */
    @PluginMethod
    public void permissionState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("location", granted(Manifest.permission.ACCESS_FINE_LOCATION)
            || granted(Manifest.permission.ACCESS_COARSE_LOCATION));
        // Below Android 10 there is no separate background permission: holding
        // foreground location is enough.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ret.put("backgroundLocation", granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION));
        }
        // Notification permission only exists from Android 13.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ret.put("notifications", granted(Manifest.permission.POST_NOTIFICATIONS));
        }
        ret.put("battery", isExempt());
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            ret.put("hibernation", isHibernationExempt());
        }
        ret.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
        ret.put("hasOemSettings", oemIntent() != null);
        ret.put("sdk", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    /** Ask for foreground location. */
    @PluginMethod
    public void requestLocation(PluginCall call) {
        requestPermissionForAlias("location", call, "afterLocation");
    }

    @PermissionCallback
    private void afterLocation(PluginCall call) {
        permissionState(call);
    }

    /**
     * Ask for "allow all the time".
     *
     * Only offered once foreground location is held — asking first is an
     * automatic denial on Android 11+, which would teach the driver the button
     * is broken.
     */
    @PluginMethod
    public void requestBackgroundLocation(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { permissionState(call); return; }
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "afterLocation");
            return;
        }
        requestPermissionForAlias("backgroundLocation", call, "afterLocation");
    }

    /** Ask to post the service's notification (Android 13+). */
    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) { permissionState(call); return; }
        requestPermissionForAlias("notifications", call, "afterLocation");
    }

    /** Open this app's own settings page, for anything Android refuses to ask
     * for twice (a permanently denied permission lands here). */
    @PluginMethod
    public void openAppSettingsPage(PluginCall call) {
        openAppSettings();
        call.resolve(new JSObject().put("opened", true));
    }

    // ---- Time-based position reporting ------------------------------------
    //
    // The GPS plugin reports on DISTANCE: it asks Android for a fix every
    // second at high accuracy, then throws away everything that hasn't moved
    // 40 m. So a parked truck reports nothing, and a day comes back with six
    // hours nobody can account for — while the battery for those six hours has
    // already been spent computing positions we discarded.
    //
    // This adds a second subscription that reports on TIME instead. It costs
    // effectively nothing: Play Services merges both requests, and the
    // high-accuracy one-second request is already there.
    //
    // The fixes are handed to the web layer, which uploads them. Android
    // suspends that layer in the background, but the events queue and flush on
    // wake with the capture time intact — measured in production at over an
    // hour late and still correctly stamped. Reporting every couple of minutes
    // keeps that queue in the dozens, not the thousands.

    private FusedLocationProviderClient fused;
    private LocationCallback timedCallback;

    /** Start reporting a position every `intervalMs`, moving or not. */
    @PluginMethod
    public void startTimedPositions(PluginCall call) {
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            call.reject("Location permission not granted");
            return;
        }
        long interval = call.getLong("intervalMs", 120000L);
        // Pasado el corte tampoco arranca este, aunque sin señal la página no sepa que hoy ya se apagó. Antes de parar el de
        // antes: si es de ayer, hay que saber que seguía encendido.
        boolean off = noTocaLeer(call.getString("watcherId"));
        stopTimed();
        if (off) {
            call.resolve(new JSObject().put("started", false).put("off", true));
            return;
        }
        try {
            fused = LocationServices.getFusedLocationProviderClient(getContext());
            LocationRequest req = LocationRequest.create();
            req.setInterval(interval);
            req.setFastestInterval(interval);
            // BALANCED, not HIGH_ACCURACY: the other subscription already runs
            // the GPS flat out, so asking for high accuracy here would buy
            // nothing and cost battery on any day it doesn't.
            req.setPriority(LocationRequest.PRIORITY_BALANCED_POWER_ACCURACY);
            // Zero on purpose. Distance is the other subscription's job; this
            // one exists precisely to report a truck that ISN'T moving.
            req.setSmallestDisplacement(0f);

            timedCallback = new LocationCallback() {
                @Override
                public void onLocationResult(LocationResult result) {
                    // Sin la subida directa (turno marcado sin señal) este reloj también tiene que ver que pasó el corte.
                    boolean corte = yaPasoElCorte();
                    Location loc = result == null ? null : result.getLastLocation();
                    // Lo tomado antes del corte se entrega aunque llegue después.
                    if (loc == null || tomadoTrasElCorte(loc)) { if (corte) apagaHastaManana(); return; }
                    JSObject fix = new JSObject();
                    fix.put("lat", loc.getLatitude());
                    fix.put("lng", loc.getLongitude());
                    fix.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : null);
                    fix.put("speed", loc.hasSpeed() ? loc.getSpeed() : null);
                    fix.put("bearing", loc.hasBearing() ? loc.getBearing() : null);
                    // The capture time, never the delivery time — the whole
                    // point is that these arrive late and must still say when
                    // the truck was actually there.
                    fix.put("time", loc.getTime());
                    notifyListeners("timedPosition", fix, true);
                    if (corte) apagaHastaManana();
                }
            };
            empiezaALeer();
            fused.requestLocationUpdates(req, timedCallback, Looper.getMainLooper());
            call.resolve(new JSObject().put("started", true).put("intervalMs", interval));
        } catch (SecurityException e) {
            call.reject("Location permission refused by the system");
        } catch (Exception e) {
            call.reject(e.getMessage() == null ? "Could not start timed positions" : e.getMessage());
        }
    }

    /** Stop it. Called on clock-out; leaving it running would report a driver
     * on their own time. */
    @PluginMethod
    public void stopTimedPositions(PluginCall call) {
        stopTimed();
        call.resolve(new JSObject().put("stopped", true));
    }

    private void stopTimed() {
        try {
            if (fused != null && timedCallback != null) fused.removeLocationUpdates(timedCallback);
        } catch (Exception ignored) {
            // Already gone; nothing to undo.
        }
        timedCallback = null;
    }

    // ---- D-838 (APK 7): subida DIRECTA desde Android --------------------------
    //
    // Con el teléfono bloqueado, la página está congelada y lo que tenía que subir llegaba 20+ minutos tarde. Esto pide
    // posiciones de alta precisión cada 5 s y las sube EL MISMO (EnvioDeGps), con la llave del turno que le da la página.
    // Solo manda un punto si el camión se movió 10 m o pasó un minuto (un camión parado sigue viéndose vivo), y nunca uno
    // de más de 65 m de error (D-835). La página recibe cada punto como evento solo para enseñar el estado.

    private EnvioDeGps envio;
    private LocationCallback directCallback;
    private Location ultimoEnviado;
    /** Cuándo se tomó, en el contador del teléfono (no en su hora): atrasar el reloj no deja al camión callado. */
    private long ultimoEnviadoMs = 0;
    /** Desde cuándo se lee la ubicación, en el mismo contador. */
    private volatile long encendidoMs = 0;
    private final Handler principal = new Handler(Looper.getMainLooper());
    private static final long CADA_CUANTO_SE_MIRA_MS = 60_000L;
    /** Los vigilantes que quitó el corte. Una página que despierta al día siguiente no vuelve a encender con uno de ellos. */
    private final java.util.Set<String> quitadosEnElCorte = java.util.Collections.synchronizedSet(new java.util.HashSet<>());
    /** Los vigilantes de la página (otro plugin) que siguen abiertos. Recargar la página no quita el suyo: puede haber más de uno. */
    private final java.util.LinkedHashSet<String> vigilantes = new java.util.LinkedHashSet<>();

    /** Si la última vez Android mató la app con posiciones sin subir, salen al abrirla, haya o no turno. No toma ninguna nueva. */
    @Override
    public void load() {
        super.load();
        if (EnvioDeGps.hayGuardado(getContext())) {
            envio = EnvioDeGps.de(getContext());
            envio.reintenta();
        }
    }

    @PluginMethod
    public void startDirectUpload(PluginCall call) {
        String url = call.getString("url");
        String token = call.getString("token");
        if (url == null || token == null) { call.reject("url and token are required"); return; }
        if (!granted(Manifest.permission.ACCESS_FINE_LOCATION) && !granted(Manifest.permission.ACCESS_COARSE_LOCATION)) {
            call.reject("Location permission not granted");
            return;
        }
        if (envio == null) envio = EnvioDeGps.de(getContext());
        // Otra llamada con la subida ya en marcha solo renueva la llave (la página lo hace al volver al frente).
        envio.configura(url, token);
        envio.reintenta();
        envio.alCorte(() -> principal.post(this::apagaHastaManana));
        // Ya pasó el corte de hoy: ni reabrir la app ni otra carga lo encienden. Lo pendiente sí se sube.
        if (noTocaLeer(call.getString("watcherId"))) {
            call.resolve(new JSObject().put("started", false).put("off", true));
            return;
        }
        if (directCallback != null) { call.resolve(new JSObject().put("started", true).put("renewed", true)); return; }
        long interval = call.getLong("intervalMs", 5000L);
        try {
            if (fused == null) fused = LocationServices.getFusedLocationProviderClient(getContext());
            LocationRequest req = LocationRequest.create();
            req.setInterval(interval);
            req.setFastestInterval(Math.max(1000L, interval / 2));
            req.setPriority(LocationRequest.PRIORITY_HIGH_ACCURACY);
            req.setSmallestDisplacement(0f);
            directCallback = new LocationCallback() {
                @Override
                public void onLocationResult(LocationResult result) {
                    if (result == null) return;
                    // Primero los puntos (lo tomado antes del corte se sube aunque llegue después) y luego se mira si toca apagar.
                    for (Location loc : result.getLocations()) alPunto(loc);
                    if (yaPasoElCorte()) apagaHastaManana();
                }
            };
            empiezaALeer();
            fused.requestLocationUpdates(req, directCallback, Looper.getMainLooper());
            call.resolve(new JSObject().put("started", true));
        } catch (SecurityException e) {
            directCallback = null;
            call.reject("Location permission refused by the system");
        } catch (Exception e) {
            directCallback = null;
            call.reject(e.getMessage() == null ? "Could not start direct upload" : e.getMessage());
        }
    }

    /**
     * Deja de leer la ubicación: la subida directa, el reloj y TODOS los vigilantes del otro plugin (los que llevan la notificación fija y
     * pide GPS cada segundo). Lo vuelve a encender la página al empezar el turno de mañana. En el hilo principal.
     */
    private void apagaHastaManana() {
        stopTimed();
        stopDirect();
        synchronized (vigilantes) { quitadosEnElCorte.addAll(vigilantes); }
        quitaVigilantes(null);
    }

    /** ¿Toca dejar de leer? El corte de hoy, o lo que se lee se encendió otro día y nadie vio pasar su corte. */
    private boolean yaPasoElCorte() {
        long ahora = EnvioDeGps.ahora();
        return CorteDelGps.apagado(ahora, EnvioDeGps.diaApagado(getContext()))
            || CorteDelGps.esDeOtroDia(ahora, SystemClock.elapsedRealtime() - encendidoMs);
    }

    /** ¿Ese punto se tomó ya pasado el corte? Por cuándo se TOMÓ, no por cuándo llega. */
    private boolean tomadoTrasElCorte(Location loc) {
        long hace = SystemClock.elapsedRealtime() - loc.getElapsedRealtimeNanos() / 1_000_000L;
        return CorteDelGps.apagado(EnvioDeGps.ahora() - hace, EnvioDeGps.diaApagado(getContext()));
    }

    private boolean leyendo() { return directCallback != null || timedCallback != null; }

    /**
     * Antes de encender: true si no toca (y lo deja todo apagado). Lo que siga encendido de otro día se apaga siempre. Con un
     * vigilante que ya quitó el corte tampoco se enciende: es la página de ayer, y el turno de hoy abre otro.
     */
    private boolean noTocaLeer(String vigilante) {
        boolean apagado = CorteDelGps.apagado(EnvioDeGps.ahora(), EnvioDeGps.diaApagado(getContext()));
        if (apagado) conoceVigilante(vigilante);
        if (apagado || (leyendo() && yaPasoElCorte())) apagaHastaManana();
        if (apagado || (vigilante != null && quitadosEnElCorte.contains(vigilante))) return true;
        conoceVigilante(vigilante);
        return false;
    }

    /** Apunta desde cuándo se lee y mira la hora cada minuto: sin puntos (Ubicación apagada, bajo techo) nadie más vería el corte. */
    private void empiezaALeer() {
        encendidoMs = SystemClock.elapsedRealtime();
        principal.removeCallbacks(miraLaHora);
        principal.postDelayed(miraLaHora, CADA_CUANTO_SE_MIRA_MS);
    }

    private final Runnable miraLaHora = new Runnable() {
        @Override
        public void run() {
            if (!leyendo()) return;
            if (yaPasoElCorte()) apagaHastaManana();
            else principal.postDelayed(this, CADA_CUANTO_SE_MIRA_MS);
        }
    };

    /**
     * El vigilante de la página (otro plugin): sin su id no se podría apagar con la página congelada. Uno por proceso: al llegar
     * el de una página nueva, fuera los de las anteriores.
     */
    private void conoceVigilante(String id) {
        if (id == null) return;
        quitaVigilantes(id);
        synchronized (vigilantes) { vigilantes.add(id); }
    }

    /** Quita los vigilantes conocidos, menos `salvo`. Quitar uno que la página ya quitó no hace nada. */
    private void quitaVigilantes(String salvo) {
        java.util.List<String> fuera;
        synchronized (vigilantes) {
            fuera = new java.util.ArrayList<>(vigilantes);
            fuera.remove(salvo);
            vigilantes.removeAll(fuera);
        }
        for (String id : fuera) {
            try {
                JSObject datos = new JSObject();
                datos.put("id", id);
                getBridge().callPluginMethod("BackgroundGeolocation", "removeWatcher", new LlamadaSinPagina(datos));
            } catch (Exception ignored) {
                // Lo quita la página al despertar.
            }
        }
    }

    /** Una llamada a otro plugin hecha desde aquí: no hay página esperando respuesta, así que contestar no hace nada. */
    private static final class LlamadaSinPagina extends PluginCall {
        LlamadaSinPagina(JSObject datos) { super(null, "BackgroundGeolocation", CALLBACK_ID_DANGLING, "removeWatcher", datos); }
        @Override public void resolve() {}
        @Override public void resolve(JSObject data) {}
        @Override public void errorCallback(String msg) {}
        @Override public void reject(String msg, String code, Exception ex, JSObject data) {}
    }

    private void alPunto(Location loc) {
        if (loc == null || envio == null) return;
        if (tomadoTrasElCorte(loc)) return;
        if (loc.hasAccuracy() && loc.getAccuracy() > 65f) return;
        long t = loc.getTime();
        long tomado = loc.getElapsedRealtimeNanos() / 1_000_000L;
        if (ultimoEnviado != null) {
            if (tomado - ultimoEnviadoMs < 4000L) return;
            boolean movido = loc.distanceTo(ultimoEnviado) >= 10f;
            if (!movido && tomado - ultimoEnviadoMs < 60000L) return;
        }
        ultimoEnviado = loc;
        ultimoEnviadoMs = tomado;
        try {
            JSONObject f = new JSONObject();
            f.put("lat", loc.getLatitude());
            f.put("lng", loc.getLongitude());
            if (loc.hasAccuracy()) f.put("accuracy_m", (double) loc.getAccuracy());
            if (loc.hasSpeed()) f.put("speed_mps", (double) loc.getSpeed());
            if (loc.hasBearing()) f.put("heading", (double) loc.getBearing());
            int bat = bateria();
            if (bat >= 0) f.put("battery_pct", bat);
            f.put("recorded_at", iso(t));
            envio.agrega(f);
        } catch (Exception ignored) {
            return;
        }
        JSObject js = new JSObject();
        js.put("lat", loc.getLatitude());
        js.put("lng", loc.getLongitude());
        js.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : null);
        js.put("time", t);
        js.put("pending", envio.pendientes());
        // false: con la página congelada no se apilan eventos; la subida ya la hizo Android.
        notifyListeners("directFix", js, false);
    }

    @PluginMethod
    public void stopDirectUpload(PluginCall call) {
        stopDirect();
        call.resolve(new JSObject().put("stopped", true));
    }

    @PluginMethod
    public void directUploadState(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("active", directCallback != null);
        ret.put("pending", envio == null ? 0 : envio.pendientes());
        ret.put("lastOkAt", envio == null ? 0 : envio.ultimoOk);
        ret.put("lastError", envio == null ? null : envio.ultimoError);
        call.resolve(ret);
    }

    private void stopDirect() {
        try {
            if (fused != null && directCallback != null) fused.removeLocationUpdates(directCallback);
        } catch (Exception ignored) {
            // Ya no estaba.
        }
        directCallback = null;
        ultimoEnviado = null;
        // Lo que quede en la cola sale igual en cuanto haya red.
        if (envio != null) envio.reintenta();
    }

    private int bateria() {
        try {
            BatteryManager bm = (BatteryManager) getContext().getSystemService(Context.BATTERY_SERVICE);
            return bm == null ? -1 : bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        } catch (Exception e) {
            return -1;
        }
    }

    private static String iso(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    @Override
    protected void handleOnDestroy() {
        stopTimed();
        stopDirect();
        super.handleOnDestroy();
    }

    private boolean granted(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    /** Is the app already exempt from battery optimisation? */
    @PluginMethod
    public void isIgnoringBatteryOptimizations(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("ignoring", isExempt());
        ret.put("manufacturer", Build.MANUFACTURER == null ? "" : Build.MANUFACTURER);
        ret.put("hasOemSettings", oemIntent() != null);
        ret.put("hibernationExempt", isHibernationExempt());
        call.resolve(ret);
    }

    /**
     * Ask Android to stop hibernating the app.
     *
     * This is NOT the same thing as battery optimisation, and that distinction
     * is why a driver can grant every permission and still lose tracking:
     * "Pause app activity if unused" (Android 11+) suspends the app and revokes
     * its permissions after a stretch of not being OPENED. A driver whose phone
     * sits in a cradle all day is using the app constantly — but never touching
     * it, which is what Android actually measures.
     *
     * The system screen is the only way to change it; no app may set it.
     */
    @PluginMethod
    public void requestHibernationExemption(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            call.resolve(new JSObject().put("exempt", true).put("opened", false));
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_AUTO_REVOKE_PERMISSIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            call.resolve(new JSObject().put("exempt", false).put("opened", true));
        } catch (Exception e) {
            // Some builds don't expose the dedicated screen; the app's own
            // settings page carries the same toggle.
            openAppSettings();
            call.resolve(new JSObject().put("exempt", false).put("opened", true));
        }
    }

    /**
     * Ask Android to exempt the app. Shows the system dialog; the driver still
     * has to accept, which is the point — this is a permission, not a
     * back door.
     */
    @PluginMethod
    public void requestIgnoreBatteryOptimizations(PluginCall call) {
        if (isExempt()) {
            JSObject ret = new JSObject();
            ret.put("ignoring", true);
            call.resolve(ret);
            return;
        }
        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject ret = new JSObject();
            // The dialog is async and gives no result, so report the state as
            // it was — the app re-checks when it next comes to the foreground.
            ret.put("ignoring", false);
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            // Some builds hide this dialog. Fall back to the app's own
            // settings page rather than failing silently.
            openAppSettings();
            call.resolve(new JSObject().put("ignoring", false).put("opened", true));
        }
    }

    /**
     * Open the manufacturer's own auto-start / protected-apps screen. These
     * cannot be toggled programmatically, so the driver taps through it once
     * with the phone in hand.
     */
    @PluginMethod
    public void openOemSettings(PluginCall call) {
        Intent intent = oemIntent();
        try {
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
            } else {
                openAppSettings();
            }
            call.resolve(new JSObject().put("opened", true));
        } catch (Exception e) {
            openAppSettings();
            call.resolve(new JSObject().put("opened", true));
        }
    }

    /**
     * True when the app is exempt from hibernation / permission auto-reset.
     * Below Android 11 the feature does not exist, so nothing can pause us
     * this way and the honest answer is "exempt".
     */
    private boolean isHibernationExempt() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return true;
        try {
            PackageManager pm = getContext().getPackageManager();
            return pm.isAutoRevokeWhitelisted();
        } catch (Exception e) {
            // Unknown is reported as exempt rather than nagging a driver about
            // a setting we could not read.
            return true;
        }
    }

    private boolean isExempt() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
        PowerManager pm = (PowerManager) getContext().getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getContext().getPackageName());
    }

    private void openAppSettings() {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.parse("package:" + getContext().getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (Exception ignored) {
            // Nothing further we can do; the caller already told the driver
            // what to look for.
        }
    }

    /**
     * The known auto-start screens, by manufacturer. Each is resolved before
     * being offered, so a phone whose vendor moved or removed the screen falls
     * back to the standard app-settings page instead of crashing.
     */
    private Intent oemIntent() {
        String mfr = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase();
        Intent intent = new Intent();
        switch (mfr) {
            case "xiaomi":
            case "redmi":
            case "poco":
                intent.setClassName("com.miui.securitycenter",
                        "com.miui.permcenter.autostart.AutoStartManagementActivity");
                break;
            case "oppo":
            case "realme":
                intent.setClassName("com.coloros.safecenter",
                        "com.coloros.safecenter.permission.startup.StartupAppListActivity");
                break;
            case "vivo":
                intent.setClassName("com.vivo.permissionmanager",
                        "com.vivo.permissionmanager.activity.BgStartUpManagerActivity");
                break;
            case "huawei":
            case "honor":
                intent.setClassName("com.huawei.systemmanager",
                        "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity");
                break;
            case "samsung":
                intent.setClassName("com.samsung.android.lool",
                        "com.samsung.android.sm.ui.battery.BatteryActivity");
                break;
            default:
                return null;
        }
        // Only offer it if the screen actually exists on this phone.
        if (getContext().getPackageManager().resolveActivity(intent, 0) == null) return null;
        return intent;
    }
}
