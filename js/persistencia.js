/* Guardado de los datos en un archivo cuando la app corre dentro del lanzador de escritorio.

   CONTRATO con el lanzador (main.go), solo cuando location.protocol es http: o https:
   (con file:// no se hace nada y los datos quedan únicamente en localStorage):

   - Todas las peticiones llevan la cabecera  X-PuntoVenta: 1  (sin ella el servidor responde 403;
     así otras páginas web no pueden leer ni escribir los datos del servidor local).
   - Al iniciar, ANTES de cargar los datos y mostrar el inicio de sesión:
       GET /__datos
         200 → cuerpo JSON con el estado completo, en el mismo formato que el respaldo
               ({ app, exportado, datos }). Es la fuente de verdad: se escribe en localStorage.
         204 → todavía no hay archivo guardado: se envía el estado actual de localStorage.
   - Después de cada guardado (DB.guardar), con una espera de ~1 s para agrupar cambios:
       PUT /__datos   Content-Type: application/json   cuerpo = estado completo
   - Al cerrar u ocultar la ventana (pagehide / beforeunload / visibilitychange) se envían
     los cambios pendientes con fetch(..., { method: 'PUT', keepalive: true }).
     El servidor también acepta POST con el mismo cuerpo y cabeceras.
   - Si cualquiera de estas llamadas falla, la app sigue funcionando con localStorage
     (solo se avisa con console.warn). Si falla la lectura inicial, no se envía nada en esa
     sesión para no reemplazar el archivo con datos posiblemente desactualizados. */
'use strict';

var Persistencia = (function () {
  var URL_DATOS = '/__datos';
  var CABECERAS = { 'X-PuntoVenta': '1' };
  var ESPERA_MS = 1000;
  var LIMITE_KEEPALIVE = 60000; // Los navegadores limitan a ~64 KB el cuerpo de fetch con keepalive
  var activo = /^https?:$/.test(location.protocol);
  var temporizador = null;
  var pendiente = false;
  var listo = false; // No enviar nada hasta terminar la carga inicial

  function aviso(msg, err) { console.warn('[Persistencia] ' + msg, err && err.message ? err.message : (err || '')); }

  function cuerpo() { return DB.estadoCompleto(); }

  function enviar(alSalir) {
    if (!activo || !listo) return;
    clearTimeout(temporizador);
    temporizador = null;
    if (!pendiente) return;
    pendiente = false;
    var datos;
    try { datos = cuerpo(); } catch (e) { aviso('No se pudo preparar el estado.', e); return; }
    var op = {
      method: 'PUT',
      headers: { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' },
      body: datos
    };
    if (alSalir && datos.length < LIMITE_KEEPALIVE) op.keepalive = true;
    try {
      fetch(URL_DATOS, op).then(function (r) {
        if (!r.ok) { pendiente = true; aviso('El servidor respondió ' + r.status + ' al guardar.'); }
      }).catch(function (e) { pendiente = true; aviso('No se pudo guardar en el archivo.', e); });
    } catch (e) {
      pendiente = true;
      aviso('No se pudo guardar en el archivo.', e);
    }
  }

  /** Llamado por DB.guardar(): programa el envío agrupando cambios seguidos. */
  function cambio() {
    if (!activo) return;
    pendiente = true;
    if (!listo) return;
    clearTimeout(temporizador);
    temporizador = setTimeout(function () { enviar(false); }, ESPERA_MS);
  }

  /** Envía ya los cambios pendientes (al cerrar u ocultar la ventana). */
  function vaciar() { enviar(true); }

  /**
   * Carga inicial. Llama a `listoCb` cuando localStorage ya tiene el estado correcto
   * (o enseguida con file://, o si el servidor no responde).
   */
  function iniciar(listoCb) {
    var hecho = false;
    var continuar = function (empujar) {
      if (hecho) return;
      hecho = true;
      listo = true;
      try { listoCb(); } finally {
        if (empujar) { pendiente = true; enviar(false); }
      }
    };
    if (!activo || !window.fetch) { listo = true; listoCb(); return; }

    window.addEventListener('pagehide', vaciar);
    window.addEventListener('beforeunload', vaciar);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') vaciar();
    });

    // Si no se pudo leer el archivo, no se sincroniza en esta sesión para no sobrescribirlo
    // con datos del navegador que podrían estar desactualizados.
    var desactivar = function (msg, e) { activo = false; aviso(msg, e); continuar(false); };
    var limite = setTimeout(function () {
      desactivar('El servidor no respondió a tiempo; se usan solo los datos del navegador.');
    }, 5000);
    fetch(URL_DATOS, { method: 'GET', headers: CABECERAS, cache: 'no-store' }).then(function (r) {
      if (r.status === 204) return { vacio: true };
      if (!r.ok) throw new Error('respuesta ' + r.status);
      return r.text().then(function (t) { return { texto: t }; });
    }).then(function (res) {
      clearTimeout(limite);
      if (hecho) return;
      if (res.vacio) { continuar(true); return; } // Sin archivo: se sube el estado actual
      var obj = JSON.parse(res.texto);
      var datos = obj && obj.datos ? obj.datos : obj;
      if (!datos || typeof datos !== 'object' || !Array.isArray(datos.productos)) throw new Error('formato no reconocido');
      localStorage.setItem(DB.CLAVE, JSON.stringify(datos));
      continuar(false);
    }).catch(function (e) {
      clearTimeout(limite);
      if (hecho) return;
      desactivar('No se pudieron leer los datos del archivo; se usan solo los del navegador.', e);
    });
  }

  return { iniciar: iniciar, cambio: cambio, vaciar: vaciar, activo: function () { return activo; } };
})();
