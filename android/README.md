# Lector Punto de Venta (app de Android)

App de Android (Java, sin Kotlin) que convierte el teléfono en lector de códigos para la caja.
Es un WebView a pantalla completa que abre la página del teléfono (`movil.html`) que sirve
`PuntoVenta.exe` en la red local (`https://IP:8766/movil.html?k=CÓDIGO`).

- Paquete `bo.puntoventa.lector`, minSdk 24 (Android 7), targetSdk 34.
- `MainActivity.java`: WebView, permiso de cámara, navegación bloqueada (solo las páginas de la
  app y la computadora guardada), certificado autofirmado aceptado solo para esa IP:8766 y con la
  misma huella SHA-256 de la primera conexión, puente `AndroidApp`.
- `Conexion.java`: validación de la dirección (https, IPv4 privada, puerto 8766, `/movil.html`,
  parámetro `k`). Probada con JUnit en `src/test`.
- `assets/conectar.html`: primera conexión escaneando el QR de la computadora (o IP y código a mano).
- `assets/sin-conexion.html`: la computadora no responde; reintenta cada 5 s.
- El lector ZXing (`js/vendor/zxing.min.js` y su licencia) se copia a `assets/vendor/` al compilar.

## Puente con JavaScript

Las páginas permitidas llaman `AndroidApp.postMessage(JSON.stringify({accion: ...}))`:
`conectar` (`url`, o `ip` y `codigo`; solo desde la app), `reconectar`, `reintentar`,
`vibrar` (`patron`: ms o lista), `ajustes` (abre los permisos de la app) y `version`.
La app responde con `window.lectorApp.recibir({tipo: ...})`. El agente de usuario termina en
`LectorPuntoVenta/<versión>`. Con WebView modernos el objeto se inyecta con
`addWebMessageListener` solo en los dos orígenes permitidos; en WebView antiguos se usa
`@JavascriptInterface` comprobando la dirección de la página.

## Compilar

Requisitos: JDK 17 o superior, Gradle 8.9 o superior y el SDK de Android (plataforma 34 y
build-tools 34) **fuera** del repositorio:

```sh
export ANDROID_HOME=$HOME/android-sdk
sdkmanager "platforms;android-34" "build-tools;34.0.0" "platform-tools"
cd android
gradle test lint assembleRelease
cp app/build/outputs/apk/release/app-release.apk ../LectorPuntoVenta.apk
```

### Clave de firma (¡guárdela!)

El APK release se firma con el almacén `~/android-keys/lector.jks` (alias `lector`). La contraseña
se lee de la variable `LECTOR_KEYSTORE_PASSWORD` o del archivo `lector.pass` junto al almacén.
Otra ubicación: `-PlectorKeystore=/ruta/lector.jks` o la variable `LECTOR_KEYSTORE`.
El almacén y la contraseña **no se guardan en el repositorio**: haga una copia de respaldo.

**Para actualizar la app ya instalada hay que firmar siempre con la misma clave.** Con otra clave
Android no deja instalar encima: habría que desinstalar la app (y volver a escanear el QR).
Si no hay almacén, el APK sale sin firmar (no se puede instalar). Para crear uno nuevo:

```sh
mkdir -p ~/android-keys && cd ~/android-keys
head -c 24 /dev/urandom | base64 | tr -d '/+=' > lector.pass && chmod 600 lector.pass
keytool -genkeypair -keystore lector.jks -storetype PKCS12 -alias lector -keyalg RSA -keysize 3072 \
  -validity 10000 -dname "CN=Lector Punto de Venta, O=Punto de Venta, C=BO" \
  -storepass "$(cat lector.pass)" -keypass "$(cat lector.pass)"
```

Para publicar una versión nueva suba `versionCode` (y `versionName`) en `app/build.gradle`.

Comprobar el APK:

```sh
$ANDROID_HOME/build-tools/34.0.0/apksigner verify --print-certs ../LectorPuntoVenta.apk
$ANDROID_HOME/build-tools/34.0.0/aapt2 dump badging ../LectorPuntoVenta.apk
```
