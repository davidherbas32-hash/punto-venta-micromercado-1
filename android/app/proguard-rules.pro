# Métodos llamados desde JavaScript (puente de respaldo si el WebView no admite addWebMessageListener).
-keepclassmembers class bo.puntoventa.lector.MainActivity$PuenteJs {
    @android.webkit.JavascriptInterface <methods>;
}
