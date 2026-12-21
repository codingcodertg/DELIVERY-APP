package net.rdztilegroup.deliveries;

import android.graphics.Color;
import android.view.View;

import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    /** --ink de la web (globals.css): el color de la barra de arriba. Detrás de la barra de estado y la de navegación. */
    private static final int COLOR_BARRAS = Color.parseColor("#152238");

    @Override
    public void onCreate(android.os.Bundle savedInstanceState) {
        // Registered before super so the bridge picks it up on first load —
        // the web app checks battery-optimisation state as soon as a driver
        // clocks in.
        registerPlugin(BatteryGuardPlugin.class);
        super.onCreate(savedInstanceState);
        // D-917: the camera of <input capture> when the app has no camera permission (asks; if denied, falls back to
        // the gallery with a hint instead of doing nothing). Still in onCreate, so its launchers register before onStart.
        getBridge().getWebView().setWebChromeClient(new CamaraDelFormulario(getBridge()));
        bordeABorde();
        marcaSiVieneDePlay();
    }

    /**
     * APK 17: instalada desde Google Play, las actualizaciones las da Play (y su política prohíbe que la app ofrezca
     * descargar otro APK). Se añade " RDZPlay" al user agent; la web (app-update.ts) no muestra el aviso de APK nuevo.
     * Una instalación a mano (sideload) no lleva la marca y sigue viendo el aviso como siempre. Desde KitKat, cambiar el
     * user agent mientras carga la primera página la vuelve a cargar con el nuevo, así que la marca llega desde el inicio.
     */
    private void marcaSiVieneDePlay() {
        if (!"com.android.vending".equals(instaladorDeLaApp())) return;
        android.webkit.WebSettings ajustes = getBridge().getWebView().getSettings();
        String ua = ajustes.getUserAgentString();
        if (ua != null && !ua.contains("RDZPlay")) ajustes.setUserAgentString(ua + " RDZPlay");
    }

    @SuppressWarnings("deprecation")
    private String instaladorDeLaApp() {
        try {
            if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.R) {
                return getPackageManager().getInstallSourceInfo(getPackageName()).getInstallingPackageName();
            }
            return getPackageManager().getInstallerPackageName(getPackageName());
        } catch (Exception e) {
            return null;
        }
    }

    /**
     * APK 15 (targetSdk 36): Android 15+ dibuja la app DEBAJO de la barra de estado y la de navegación, y en Android 16
     * ya no se puede desactivar. La página no sabe nada de eso, así que aquí se le pone un margen del tamaño de las barras
     * (y del recorte de la cámara, y del teclado: con borde a borde «adjustResize» ya no encoge la página y el teclado
     * taparía los campos). Se hace igual en todas las versiones, para que se vea lo mismo en un Android 10 que en un 16.
     */
    private void bordeABorde() {
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        View web = getBridge().getWebView();
        View contenedor = (View) web.getParent();
        contenedor.setBackgroundColor(COLOR_BARRAS);
        // Fondo oscuro detrás de las barras → iconos claros.
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(false);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightNavigationBars(false);
        ViewCompat.setOnApplyWindowInsetsListener(contenedor, (v, insets) -> {
            Insets barras = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets teclado = insets.getInsets(WindowInsetsCompat.Type.ime());
            v.setPadding(barras.left, barras.top, barras.right, Math.max(barras.bottom, teclado.bottom));
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(contenedor);
    }
}
