package bo.puntoventa.lector;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.net.http.SslCertificate;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.annotation.NonNull;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.HashSet;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lector de códigos para el punto de venta: un WebView a pantalla completa que abre la página
 * del teléfono (movil.html) servida por PuntoVenta.exe en la red local.
 *
 * <ul>
 *   <li>Sin conexión guardada: página local conectar.html (escanear el QR de la computadora).</li>
 *   <li>Solo navega al origen de la app (assets) y al de la computadora guardada.</li>
 *   <li>Certificado autofirmado de la computadora: se acepta solo para esa IP:8766 y con la
 *       huella SHA-256 recordada la primera vez (confianza en el primer uso).</li>
 *   <li>Puente "AndroidApp" (postMessage de un JSON) solo para esos dos orígenes.</li>
 * </ul>
 */
public class MainActivity extends Activity {
    static final String ORIGEN_APP = "https://" + WebViewAssetLoader.DEFAULT_DOMAIN;
    static final String PAGINA_CONECTAR = ORIGEN_APP + "/assets/conectar.html";
    static final String PAGINA_SIN_CONEXION = ORIGEN_APP + "/assets/sin-conexion.html";
    static final String PAGINA_CONECTANDO = ORIGEN_APP + "/assets/conectando.html";
    /** Si la página de la computadora no termina de cargar en este tiempo, se muestra la ayuda (nunca pantalla en blanco). */
    static final long LIMITE_CARGA_MS = 15000;
    private static final String PREF_URL = "url";
    private static final String PREF_HUELLA = "huella:";
    private static final int PEDIDO_CAMARA = 1;

    private WebView web;
    private WebViewAssetLoader cargador;
    private SharedPreferences prefs;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService hilo = Executors.newSingleThreadExecutor();
    /** Computadora guardada (o la que se está conectando). Se lee también desde otros hilos. */
    private volatile Conexion conexion;
    private PermissionRequest pedidoPendiente;
    private boolean usaListener;
    private boolean certificadoRechazado;
    private AlertDialog dialogo;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle estado) {
        super.onCreate(estado);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("lector", MODE_PRIVATE);
        conexion = Conexion.guardada(prefs.getString(PREF_URL, null));

        if ((getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setSupportMultipleWindows(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setGeolocationEnabled(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " LectorPuntoVenta/" + version());

        cargador = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        web.setWebViewClient(new Cliente());
        web.setWebChromeClient(new Cromo());
        instalarPuente();

        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, PEDIDO_CAMARA);
        }
        inicio();
    }

    private void inicio() {
        if (conexion != null) cargarComputadora();
        else web.loadUrl(PAGINA_CONECTAR);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null) web.onResume();
    }

    @Override
    protected void onPause() {
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        if (dialogo != null) dialogo.dismiss();
        hilo.shutdownNow();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    /** Atrás: dentro de la app si se puede; si no, minimiza (no cierra a mitad del turno). */
    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        WebBackForwardList lista = web.copyBackForwardList();
        int i = lista.getCurrentIndex();
        if (i > 0) {
            String anterior = lista.getItemAtIndex(i - 1).getUrl();
            if (permitida(anterior) && !anterior.startsWith(PAGINA_SIN_CONEXION)) {
                web.goBack();
                return;
            }
        }
        moveTaskToBack(true);
    }

    private String version() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (PackageManager.NameNotFoundException e) {
            return "1";
        }
    }

    /* ---------------- Orígenes permitidos ---------------- */

    private static boolean esDeLaApp(String url) {
        return url != null && (url.equals(ORIGEN_APP) || url.startsWith(ORIGEN_APP + "/"));
    }

    private boolean esDeLaComputadora(String url) {
        Conexion c = conexion;
        return c != null && c.esDeEstaComputadora(url);
    }

    private boolean permitida(String url) {
        return esDeLaApp(url) || esDeLaComputadora(url);
    }

    /* ---------------- Conexión ---------------- */

    /** Turno de carga: invalida vigilantes y pruebas anteriores. */
    private int intentoCarga = 0;

    /**
     * Abre la computadora guardada sin dejar nunca la pantalla en blanco: primero se muestra
     * "Conectando…", se prueba el puerto 8766 (3 s) y solo si responde se carga la página;
     * si no termina de cargar en 15 s se muestra la ayuda de "sin conexión".
     */
    private void cargarComputadora() {
        final Conexion c = conexion;
        if (c == null) {
            web.loadUrl(PAGINA_CONECTAR);
            return;
        }
        certificadoRechazado = false;
        actualizarPuente();
        final int mio = ++intentoCarga;
        web.loadUrl(PAGINA_CONECTANDO + "?pc=" + Uri.encode(c.ip));
        hilo.execute(() -> {
            boolean responde;
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(c.ip, Conexion.PUERTO), 3000);
                responde = true;
            } catch (Exception e) {
                responde = false;
            }
            final boolean ok = responde;
            ui.post(() -> {
                if (isFinishing() || conexion != c || mio != intentoCarga) return;
                if (!ok) {
                    buscarEnRed(c, mio);
                    return;
                }
                cargandoComputadora = true;
                web.loadUrl(c.url());
                ui.postDelayed(() -> {
                    if (mio == intentoCarga && cargandoComputadora && !isFinishing()) {
                        cargandoComputadora = false;
                        web.stopLoading();
                        mostrarSinConexion(certificadoRechazado ? "certificado" : "tiempo");
                    }
                }, LIMITE_CARGA_MS);
            });
        });
    }

    private long ultimaBusqueda = 0;

    /**
     * La computadora no responde en su dirección guardada: puede que el router le haya dado otra.
     * Se busca en el WiFi un equipo con el puerto 8766 y EL MISMO certificado (huella guardada);
     * si aparece, se actualiza la dirección sola. Como mucho una búsqueda por minuto.
     */
    private void buscarEnRed(final Conexion c, final int mio) {
        final String huella = prefs.getString(PREF_HUELLA + c.hostPuerto(), null);
        final java.util.LinkedHashSet<String> bases = basesDeRed(c);
        long ahora = System.currentTimeMillis();
        if (huella == null || bases.isEmpty() || ahora - ultimaBusqueda < 60000) {
            mostrarSinConexion("rechazada");
            return;
        }
        ultimaBusqueda = ahora;
        web.loadUrl(PAGINA_CONECTANDO + "?pc=" + Uri.encode(c.ip) + "&buscando=1");
        new Thread(() -> {
            String hallada = null;
            ExecutorService grupo = Executors.newFixedThreadPool(32);
            java.util.List<java.util.concurrent.Future<String>> tareas = new java.util.ArrayList<>();
            for (String base : bases) {
                for (int i = 1; i < 255; i++) {
                    final String ip = base + i;
                    if (ip.equals(c.ip)) continue;
                    tareas.add(grupo.submit(() -> abierto(ip) && huella.equals(huellaRemota(ip)) ? ip : null));
                }
            }
            for (java.util.concurrent.Future<String> t : tareas) {
                try {
                    String r = t.get();
                    if (r != null) {
                        hallada = r;
                        break;
                    }
                } catch (Exception e) {
                    // se sigue con las demás
                }
            }
            grupo.shutdownNow();
            final String nueva = hallada;
            ui.post(() -> {
                if (isFinishing() || conexion != c || mio != intentoCarga) return;
                Conexion n = nueva == null ? null : c.conIp(nueva);
                if (n == null) {
                    mostrarSinConexion("rechazada");
                    return;
                }
                prefs.edit().remove(PREF_HUELLA + c.hostPuerto()).putString(PREF_HUELLA + n.hostPuerto(), huella)
                        .putString(PREF_URL, n.url()).apply();
                conexion = n;
                cargarComputadora();
            });
        }).start();
    }

    /** Prefijos /24 donde buscar: el del WiFi del teléfono y el de la dirección anterior. */
    private java.util.LinkedHashSet<String> basesDeRed(Conexion c) {
        java.util.LinkedHashSet<String> bases = new java.util.LinkedHashSet<>();
        try {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            Network n = cm == null ? null : cm.getActiveNetwork();
            android.net.LinkProperties lp = n == null ? null : cm.getLinkProperties(n);
            if (lp != null) {
                for (android.net.LinkAddress la : lp.getLinkAddresses()) {
                    java.net.InetAddress a = la.getAddress();
                    if (a instanceof java.net.Inet4Address && a.isSiteLocalAddress()) {
                        String ip = a.getHostAddress();
                        bases.add(ip.substring(0, ip.lastIndexOf('.') + 1));
                    }
                }
            }
        } catch (Exception e) {
            // sin datos de la red: solo la dirección anterior
        }
        bases.add(c.ip.substring(0, c.ip.lastIndexOf('.') + 1));
        return bases;
    }

    private static boolean abierto(String ip) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(ip, Conexion.PUERTO), 350);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * Huella SHA-256 del certificado que presenta el equipo en el puerto 8766. Solo se LEE el
     * certificado para compararlo con el guardado; no se envía ningún dato.
     */
    @SuppressLint({"TrustAllX509TrustManager", "CustomX509TrustManager"})
    private static String huellaRemota(String ip) {
        try {
            javax.net.ssl.TrustManager[] leer = {new javax.net.ssl.X509TrustManager() {
                public void checkClientTrusted(X509Certificate[] c, String t) { }
                public void checkServerTrusted(X509Certificate[] c, String t) { }
                public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
            }};
            javax.net.ssl.SSLContext ctx = javax.net.ssl.SSLContext.getInstance("TLS");
            ctx.init(null, leer, null);
            try (Socket base = new Socket()) {
                base.connect(new InetSocketAddress(ip, Conexion.PUERTO), 800);
                base.setSoTimeout(1500);
                try (javax.net.ssl.SSLSocket s = (javax.net.ssl.SSLSocket) ctx.getSocketFactory()
                        .createSocket(base, ip, Conexion.PUERTO, false)) {
                    s.startHandshake();
                    java.security.cert.Certificate[] cs = s.getSession().getPeerCertificates();
                    return cs.length == 0 ? null : Huella.sha256(cs[0].getEncoded());
                }
            }
        } catch (Exception e) {
            return null;
        }
    }

    /** true mientras se espera que la página de la computadora termine de cargar. */
    private boolean cargandoComputadora = false;

    private void conectar(Conexion c) {
        Conexion anterior = conexion;
        if (anterior != null && !anterior.hostPuerto().equals(c.hostPuerto())) {
            // Otra computadora: la huella de la anterior se olvida.
            prefs.edit().remove(PREF_HUELLA + anterior.hostPuerto()).apply();
        }
        conexion = c;
        prefs.edit().putString(PREF_URL, c.url()).apply();
        cargarComputadora();
    }

    /** Olvida la computadora (y la huella de su certificado) y vuelve a la pantalla de conexión. */
    private void reconectar() {
        reconectar(null);
    }

    /** Olvida la computadora guardada y su certificado (borrado automático de los datos de conexión). */
    private void reconectar(String aviso) {
        Conexion c = conexion;
        SharedPreferences.Editor e = prefs.edit().remove(PREF_URL);
        if (c != null) e.remove(PREF_HUELLA + c.hostPuerto());
        e.apply();
        conexion = null;
        cargandoComputadora = false;
        intentoCarga++;
        web.clearSslPreferences();
        actualizarPuente();
        web.loadUrl(PAGINA_CONECTAR + (aviso == null ? "" : "?aviso=" + Uri.encode(aviso)));
        web.clearHistory();
    }

    private void mostrarSinConexion(String motivo) {
        cargandoComputadora = false;
        intentoCarga++;
        Conexion c = conexion;
        if (c == null) {
            web.loadUrl(PAGINA_CONECTAR);
            return;
        }
        if (!certificadoRechazado && !"certificado".equals(motivo) && !hayWifi()) motivo = "wifi";
        web.loadUrl(PAGINA_SIN_CONEXION + "?motivo=" + Uri.encode(motivo) + "&pc=" + Uri.encode(c.ip));
    }

    private boolean hayWifi() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return true;
        for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities nc = cm.getNetworkCapabilities(n);
            if (nc != null && (nc.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
                    || nc.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) {
                return true;
            }
        }
        return false;
    }

    /** Prueba si la computadora responde en el puerto 8766 antes de volver a cargar la página. */
    private void reintentar() {
        final Conexion c = conexion;
        if (c == null) {
            web.loadUrl(PAGINA_CONECTAR);
            return;
        }
        hilo.execute(() -> {
            boolean responde;
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(c.ip, Conexion.PUERTO), 3000);
                responde = true;
            } catch (Exception e) {
                responde = false;
            }
            final boolean ok = responde;
            ui.post(() -> {
                if (isFinishing() || conexion != c) return;
                if (ok) {
                    cargarComputadora();
                } else {
                    responder(objeto("tipo", "sinConexion", "wifi", hayWifi()));
                }
            });
        });
    }

    /* ---------------- Certificado (confianza en el primer uso) ---------------- */

    private static byte[] der(SslCertificate cert) {
        if (cert == null) return null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            X509Certificate x = cert.getX509Certificate();
            if (x == null) return null;
            try {
                return x.getEncoded();
            } catch (CertificateEncodingException e) {
                return null;
            }
        }
        Bundle b = SslCertificate.saveState(cert);
        return b == null ? null : b.getByteArray("x509-certificate");
    }

    /**
     * Huella de respaldo cuando el sistema no entrega los bytes del certificado (algunos
     * Android 7–9): datos visibles del certificado (emisor, sujeto, vigencia). Un certificado
     * nuevo de la computadora tiene otra vigencia, así que el cambio igual se detecta.
     */
    private static String huellaAlternativa(SslCertificate cert) {
        if (cert == null) return null;
        String t = String.valueOf(cert.getIssuedTo() == null ? "" : cert.getIssuedTo().getDName()) + "|"
                + (cert.getIssuedBy() == null ? "" : cert.getIssuedBy().getDName()) + "|"
                + cert.getValidNotBeforeDate() + "|" + cert.getValidNotAfterDate();
        try {
            return Huella.sha256(t.getBytes("UTF-8"));
        } catch (java.io.UnsupportedEncodingException e) {
            return null;
        }
    }

    /** La computadora cambió (se reinstaló o es otra): se olvida sola y se vuelve a escanear el QR. */
    private void certificadoCambio() {
        reconectar("cambio");
    }

    /* ---------------- Puente con JavaScript ---------------- */

    /**
     * Las páginas llaman a {@code AndroidApp.postMessage(JSON.stringify({accion: ...}))}.
     * Con addWebMessageListener el objeto solo existe en los orígenes permitidos; en WebView
     * antiguos se usa @JavascriptInterface y se comprueba la dirección de la página.
     */
    private void instalarPuente() {
        usaListener = WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER);
        if (usaListener) {
            actualizarPuente();
        } else {
            web.addJavascriptInterface(new PuenteJs(), "AndroidApp");
        }
    }

    private void actualizarPuente() {
        if (!usaListener || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        HashSet<String> reglas = new HashSet<>();
        reglas.add(ORIGEN_APP);
        Conexion c = conexion;
        if (c != null) reglas.add(c.origen());
        WebViewCompat.removeWebMessageListener(web, "AndroidApp");
        WebViewCompat.addWebMessageListener(web, "AndroidApp", reglas, new Oyente());
    }

    private class Oyente implements WebViewCompat.WebMessageListener {
        @Override
        public void onPostMessage(@NonNull WebView vista, @NonNull WebMessageCompat mensaje, @NonNull Uri origen,
                                  boolean marcoPrincipal, @NonNull JavaScriptReplyProxy respuesta) {
            if (!marcoPrincipal) return;
            procesar(mensaje.getData(), origen.toString());
        }
    }

    /** Respaldo para WebView sin addWebMessageListener. */
    class PuenteJs {
        @JavascriptInterface
        public void postMessage(final String datos) {
            ui.post(() -> {
                String url = web.getUrl();
                if (!permitida(url)) return;
                Uri u = Uri.parse(url);
                String origen = u.getScheme() + "://" + u.getHost() + (u.getPort() != -1 ? ":" + u.getPort() : "");
                procesar(datos, origen);
            });
        }
    }

    /** Se ejecuta en el hilo de la interfaz. */
    private void procesar(String datos, String origen) {
        boolean deLaApp = ORIGEN_APP.equals(origen);
        boolean deLaPc = !deLaApp && esDeLaComputadora(origen + "/");
        if (!deLaApp && !deLaPc) return;
        JSONObject m;
        try {
            m = new JSONObject(datos == null ? "" : datos);
        } catch (JSONException e) {
            return;
        }
        switch (m.optString("accion")) {
            case "conectar": {
                if (!deLaApp) return;
                Conexion c = m.has("url") ? Conexion.desdeUrl(m.optString("url"))
                        : Conexion.desdeManual(m.optString("ip"), m.optString("codigo"));
                if (c == null) {
                    responder(objeto("tipo", "error", "mensaje", getString(
                            m.has("url") ? R.string.error_qr : R.string.error_manual)));
                } else {
                    conectar(c);
                }
                break;
            }
            case "reconectar":
                reconectar();
                break;
            case "reconectar_vencido":
                reconectar("vencido");
                break;
            case "reintentar":
                if (deLaApp) reintentar();
                break;
            case "ajustes":
                abrirAjustes();
                break;
            case "vibrar":
                vibrar(m.opt("patron"));
                break;
            case "version":
                responder(objeto("tipo", "version", "version", version()));
                break;
            default:
                break;
        }
    }

    private static JSONObject objeto(Object... pares) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i + 1 < pares.length; i += 2) o.put((String) pares[i], pares[i + 1]);
        } catch (JSONException e) {
            // no ocurre con claves de texto
        }
        return o;
    }

    /** Envía datos a la página actual: window.lectorApp.recibir({...}). */
    private void responder(JSONObject datos) {
        if (!permitida(web.getUrl())) return;
        web.evaluateJavascript("window.lectorApp&&window.lectorApp.recibir(" + datos + ")", null);
    }

    /** Vibración al leer un código: un número (ms) o una lista [vibra, pausa, vibra…]. */
    private void vibrar(Object patron) {
        long[] tiempos;
        if (patron instanceof JSONArray) {
            JSONArray a = (JSONArray) patron;
            int n = Math.min(a.length(), 9);
            tiempos = new long[n + 1]; // empieza con 0 ms de espera
            for (int i = 0; i < n; i++) tiempos[i + 1] = Math.max(0, Math.min(1000, a.optLong(i)));
        } else if (patron instanceof Number) {
            tiempos = new long[]{0, Math.max(0, Math.min(1000, ((Number) patron).longValue()))};
        } else {
            return;
        }
        Vibrator v = getSystemService(Vibrator.class);
        if (v == null || !v.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            v.vibrate(VibrationEffect.createWaveform(tiempos, -1));
        } else {
            vibrarAntiguo(v, tiempos);
        }
    }

    @SuppressWarnings("deprecation")
    private static void vibrarAntiguo(Vibrator v, long[] tiempos) {
        v.vibrate(tiempos, -1);
    }

    private void abrirAjustes() {
        try {
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)));
        } catch (Exception e) {
            // sin pantalla de ajustes
        }
    }

    /* ---------------- Cámara ---------------- */

    private boolean hayPermisoCamara() {
        return checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int pedido, @NonNull String[] permisos, @NonNull int[] resultados) {
        super.onRequestPermissionsResult(pedido, permisos, resultados);
        if (pedido != PEDIDO_CAMARA || pedidoPendiente == null) return;
        PermissionRequest p = pedidoPendiente;
        pedidoPendiente = null;
        if (hayPermisoCamara()) p.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        else p.deny();
    }

    private class Cromo extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest pedido) {
            String origen = pedido.getOrigin() == null ? null : pedido.getOrigin().toString();
            boolean soloVideo = Arrays.equals(pedido.getResources(), new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            if (!soloVideo || origen == null || !permitida(origen)) {
                pedido.deny();
                return;
            }
            if (hayPermisoCamara()) {
                pedido.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                return;
            }
            if (pedidoPendiente != null) pedidoPendiente.deny();
            pedidoPendiente = pedido;
            requestPermissions(new String[]{Manifest.permission.CAMERA}, PEDIDO_CAMARA);
        }

        @Override
        public void onPermissionRequestCanceled(PermissionRequest pedido) {
            if (pedido == pedidoPendiente) pedidoPendiente = null;
        }
    }

    /* ---------------- Navegación ---------------- */

    private static WebResourceResponse bloqueada() {
        return new WebResourceResponse("text/plain", "utf-8", 403, "Bloqueado", null,
                new ByteArrayInputStream(new byte[0]));
    }

    private class Cliente extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView vista, WebResourceRequest pedido) {
            Uri u = pedido.getUrl();
            WebResourceResponse r = cargador.shouldInterceptRequest(u);
            if (r != null) return r;
            String esquema = u.getScheme();
            if (("http".equals(esquema) || "https".equals(esquema)) && !permitida(u.toString())) {
                return bloqueada(); // ningún recurso de otros sitios
            }
            return null;
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView vista, WebResourceRequest pedido) {
            return !permitida(pedido.getUrl().toString()); // no se abre nada fuera de la app
        }

        @Override
        public void onPageStarted(WebView vista, String url, Bitmap icono) {
            if (!permitida(url) && !"about:blank".equals(url)) {
                vista.stopLoading();
                inicio();
            }
        }

        @Override
        public void onPageFinished(WebView vista, String url) {
            // En la página del lector "Atrás" minimiza en vez de volver a pantallas viejas.
            if (esDeLaComputadora(url)) {
                cargandoComputadora = false;
                vista.clearHistory();
            }
        }

        // Se continúa solo con la computadora guardada (IP privada:8766) y con la misma huella
        // SHA-256 que la primera vez; cualquier otro error de certificado se cancela.
        @SuppressLint("WebViewClientOnReceivedSslError")
        @Override
        public void onReceivedSslError(WebView vista, SslErrorHandler manejador, SslError error) {
            Conexion c = conexion;
            if (c == null || !c.esDeEstaComputadora(error.getUrl())) {
                manejador.cancel();
                if (c != null) ui.post(() -> mostrarSinConexion("certificado"));
                return;
            }
            String huella = Huella.sha256(der(error.getCertificate()));
            if (huella == null) huella = huellaAlternativa(error.getCertificate());
            if (huella == null) {
                certificadoRechazado = true;
                manejador.cancel();
                ui.post(() -> mostrarSinConexion("certificado"));
                return;
            }
            String clave = PREF_HUELLA + c.hostPuerto();
            String guardada = prefs.getString(clave, null);
            if (guardada == null) {
                // Primera conexión con esta computadora: se recuerda su certificado.
                prefs.edit().putString(clave, huella).apply();
                manejador.proceed();
            } else if (Huella.iguales(guardada, huella)) {
                manejador.proceed();
            } else {
                certificadoRechazado = true;
                manejador.cancel();
                ui.post(MainActivity.this::certificadoCambio);
            }
        }

        @Override
        public void onReceivedError(WebView vista, WebResourceRequest pedido, WebResourceError error) {
            if (!pedido.isForMainFrame() || !esDeLaComputadora(pedido.getUrl().toString())) return;
            String motivo;
            if (certificadoRechazado) {
                motivo = "certificado";
            } else {
                switch (error.getErrorCode()) {
                    case ERROR_CONNECT:
                        motivo = "rechazada";
                        break;
                    case ERROR_TIMEOUT:
                    case ERROR_HOST_LOOKUP:
                        motivo = "tiempo";
                        break;
                    default:
                        motivo = "otro";
                        break;
                }
            }
            final String m = motivo;
            ui.post(() -> mostrarSinConexion(m));
        }

        @Override
        public void onReceivedHttpError(WebView vista, WebResourceRequest pedido, WebResourceResponse respuesta) {
            if (pedido.isForMainFrame() && esDeLaComputadora(pedido.getUrl().toString())
                    && respuesta.getStatusCode() >= 400) {
                ui.post(() -> mostrarSinConexion("otro"));
            }
        }

        @Override
        public boolean onRenderProcessGone(WebView vista, RenderProcessGoneDetail detalle) {
            // El motor del WebView se cerró (falta de memoria): se vuelve a crear la pantalla.
            if (vista == web) {
                ((android.view.ViewGroup) web.getParent()).removeView(web);
                web.destroy();
                web = null;
                recreate();
            }
            return true;
        }
    }
}
