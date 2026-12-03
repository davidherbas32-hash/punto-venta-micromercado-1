/* Guardado de los datos en la base de datos del lanzador de escritorio (SQLite).

   CONTRATO con el lanzador (main.go), solo cuando location.protocol es http: o https:
   (con file:// no se hace nada y los datos quedan únicamente en localStorage):

   - Todas las peticiones llevan la cabecera  X-PuntoVenta: 1  (sin ella el servidor responde 403;
     así otras páginas web no pueden leer ni escribir los datos del servidor local).
   - Cuerpo (GET 200 y PUT/POST): el estado completo, en el mismo formato que el respaldo:
         { "app": "pos-micromercado", "rev": N, "exportado": "ISO-8601", "datos": { ..., "rev": N, ... } }
     REVISIÓN: la ruta estable es  datos.rev  (entero ≥ 0). Aumenta en 1 con cada guardado
     (DB.guardar). Se repite en la raíz ("rev") con el mismo valor solo por comodidad del servidor.
     Datos anteriores sin "rev" se tratan como rev = 0.
   - Al iniciar, ANTES de cargar los datos y mostrar el inicio de sesión:
       GET /__datos
         200 → JSON con el estado completo. Si la revisión del navegador (localStorage) es MAYOR
               que la del servidor (p. ej. el último PUT no llegó al disco por un corte de luz),
               se conserva la del navegador y se envía al servidor. Si no, el servidor manda:
               su estado se escribe en localStorage.
         204 → todavía no hay datos guardados: se envía el estado actual de localStorage.
       Si el GET falla o no responde en 5 s, la app arranca con localStorage y reintenta la
       lectura en segundo plano; mientras tanto no envía nada (los cambios quedan pendientes).
   - Después de cada guardado se envía el estado completo MÁS RECIENTE:
       PUT /__datos   Content-Type: application/json   cuerpo = estado completo
     · cambios comunes: agrupados con una espera de ~150 ms;
     · operaciones críticas (venta, anulación, abrir/cerrar caja, ingreso de stock, conteo
       finalizado, usuarios y contraseñas…): de inmediato (DB.guardar(true)).
     El servidor responde 204 recién cuando el cambio está escrito en disco. Si falla, se
     reintenta con espera creciente (1 s, 2 s, 5 s y luego cada 10 s) hasta lograrlo; nunca se
     descartan cambios pendientes. Nunca hay dos PUT normales a la vez.
     Si el servidor responde 409 (ya tiene una revisión más nueva, p. ej. guardada por otra ventana)
     esta ventana se pone al día con los datos del servidor en vez de pisarlos (ver ponerseAlDia).
   - Al cerrar u ocultar la ventana (pagehide / beforeunload / visibilitychange) se envían
     los cambios pendientes con fetch(..., { method: 'PUT', keepalive: true }).
     El servidor también acepta POST con el mismo cuerpo y cabeceras.
   - El estado de la sincronización se muestra en la cabecera (#cab-sync):
     "Guardado ✓", "Guardando…" o "Sin conexión con la base de datos — reintentando".
   - Los fallos solo se avisan con console.warn; la app sigue funcionando con localStorage.
   - Datos grandes (p. ej. después de importar MICROMARK con muchas ventas) que no caben en localStorage
     (~5 millones de caracteres): se guardan solo en la base de datos del programa. En localStorage queda
     una marca {"soloServidor": true, "rev": N}; al iniciar los datos se leen del servidor y se pasan a la
     app en memoria (DB.datosEnMemoria). Si otra ventana guarda, esta vuelve a leer el servidor (actualizar). */
'use strict';

var Persistencia = (function () {
  var URL_DATOS = '/__datos';
  var CABECERAS = { 'X-PuntoVenta': '1' };
  var ESPERA_MS = 150;                       // Agrupa cambios seguidos
  var REINTENTOS_MS = [1000, 2000, 5000, 10000]; // Espera entre reintentos (máximo 10 s)
  var LIMITE_PUT_MS = 15000;                 // Un PUT sin respuesta se da por fallido
  var LIMITE_KEEPALIVE = 60000; // Los navegadores limitan a ~64 KB el cuerpo de fetch con keepalive
  var activo = /^https?:$/.test(location.protocol);
  var listo = false;       // Carga inicial terminada (localStorage ya tiene el estado correcto)
  var conectado = false;   // Lectura inicial del servidor resuelta: se puede enviar
  var temporizador = null; // Espera de agrupación
  var reintento = null;    // Espera antes de reintentar tras un fallo
  var fallos = 0;
  var enviando = false;
  var revConfirmada = -1;  // Mayor revisión que el servidor confirmó tener
  var revInicio = 0;       // Revisión al terminar la carga inicial (para detectar cambios de esta sesión)
  var estado = activo ? 'guardando' : 'inactivo';

  var TEXTOS = {
    guardado: 'Guardado ✓',
    guardando: 'Guardando…',
    error: 'Sin conexión con la base de datos — reintentando',
    conflicto: 'La base de datos tiene datos más nuevos — cierre y vuelva a abrir el programa'
  };

  function aviso(msg, err) { console.warn('[Persistencia] ' + msg, err && err.message ? err.message : (err || '')); }

  function revActual() { return window.DB && DB.data ? Number(DB.data.rev) || 0 : 0; }
  function hayPendiente() { return revActual() > revConfirmada; }

  /** Revisión de un estado (objeto con o sin el envoltorio { app, rev, datos }). */
  function revDe(obj) {
    if (!obj || typeof obj !== 'object') return 0;
    var d = obj.datos && typeof obj.datos === 'object' ? obj.datos : obj;
    var r = Number(d.rev);
    if (!isFinite(r)) r = Number(obj.rev);
    return isFinite(r) && r > 0 ? Math.floor(r) : 0;
  }

  /* ---------- Indicador en la cabecera ---------- */
  /* Aviso grande (no se puede pasar por alto) cuando los cambios llevan un rato sin llegar a la
     base de datos: p. ej. el programa de la computadora se cerró. Desaparece solo al guardar. */
  var errorDesde = 0, avisoTimer = null;
  function avisoGrande() {
    var mostrar = estado !== 'guardado' && estado !== 'inactivo' && errorDesde && Date.now() - errorDesde >= 10000;
    var a = document.getElementById('aviso-sin-guardar');
    if (!mostrar) { if (a) a.remove(); return; }
    if (!a) {
      a = document.createElement('div');
      a.id = 'aviso-sin-guardar';
      a.setAttribute('role', 'alert');
      a.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:100000;background:#b91c1c;color:#fff;' +
        'padding:14px 18px;font:600 17px/1.35 Arial,sans-serif;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.35)';
      document.body.appendChild(a);
    }
    a.textContent = estado === 'conflicto'
      ? '⚠ Otra ventana guardó datos más nuevos. Cierre esta ventana y vuelva a abrir el Punto de Venta.'
      : '⚠ LOS CAMBIOS NO SE ESTÁN GUARDANDO EN LA BASE DE DATOS. No cierre esta ventana: abra otra vez el programa ' +
        'del Punto de Venta (doble clic en el .exe) y se guardarán solos. Reintentando…';
  }

  function pintar(nuevo) {
    if (nuevo) estado = nuevo;
    if (estado === 'error' || estado === 'conflicto') {
      if (!errorDesde) errorDesde = Date.now();
      clearTimeout(avisoTimer);
      avisoTimer = setTimeout(avisoGrande, 10500);
    } else if (estado === 'guardado' || estado === 'inactivo') {
      errorDesde = 0; // solo se quita cuando de verdad se guardó (no en cada reintento)
    }
    avisoGrande();
    var el = document.getElementById('cab-sync');
    if (!el) return;
    el.hidden = estado === 'inactivo';
    if (el.hidden) return;
    el.className = 'cab-sync ' + estado;
    el.textContent = TEXTOS[estado] || '';
    el.title = estado === 'guardado'
      ? 'Todos los cambios están guardados en la base de datos (revisión ' + revConfirmada + ').'
      : estado === 'guardando' ? 'Enviando los últimos cambios a la base de datos…'
        : estado === 'error' ? 'Los cambios están a salvo en este equipo y se enviarán apenas responda la base de datos.'
          : 'Otra copia guardó datos más nuevos en la base de datos. Cierre y vuelva a abrir el programa.';
  }

  /* ---------- Envío ---------- */
  function programarReintento(fn) {
    clearTimeout(reintento);
    var ms = REINTENTOS_MS[Math.min(fallos - 1, REINTENTOS_MS.length - 1)];
    reintento = setTimeout(function () { reintento = null; fn(); }, ms);
  }

  function opciones(cuerpo, alSalir) {
    var op = { method: 'PUT', headers: { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' }, body: cuerpo };
    if (alSalir && cuerpo.length < LIMITE_KEEPALIVE) op.keepalive = true;
    return op;
  }

  /** Envía el estado más reciente si hay cambios pendientes (respetando la espera de reintento). */
  function enviar() {
    clearTimeout(temporizador);
    temporizador = null;
    if (!activo || !listo || !conectado || estado === 'conflicto') return;
    if (!hayPendiente()) { if (!enviando && !reintento) pintar('guardado'); return; }
    if (enviando || reintento) return; // Se reenvía al terminar la petición o el reintento
    var cuerpo, rev = revActual();
    try { cuerpo = DB.estadoCompleto(); } catch (e) { aviso('No se pudo preparar el estado.', e); return; }
    enviando = true;
    if (estado !== 'error') pintar('guardando');
    var ctrl = window.AbortController ? new AbortController() : null;
    var op = opciones(cuerpo, false);
    if (ctrl) op.signal = ctrl.signal;
    var limite = setTimeout(function () { if (ctrl) ctrl.abort(); }, LIMITE_PUT_MS);
    var fin = function (ok, msg, err, status) {
      clearTimeout(limite);
      enviando = false;
      if (ok) {
        fallos = 0;
        if (rev > revConfirmada) revConfirmada = rev;
        if (hayPendiente()) enviar(); // Hubo cambios mientras se enviaba: mandar el último estado
        else pintar('guardado');
        return;
      }
      if (status === 409) { ponerseAlDia(rev); return; }
      fallos++;
      aviso(msg + ' Se reintentará.', err);
      pintar('error');
      programarReintento(enviar);
    };
    try {
      fetch(URL_DATOS, op).then(function (r) {
        if (r.ok) fin(true);
        else fin(false, 'El servidor respondió ' + r.status + ' al guardar.', null, r.status);
      }).catch(function (e) { fin(false, 'No se pudo guardar en la base de datos.', e); });
    } catch (e) {
      fin(false, 'No se pudo guardar en la base de datos.', e);
    }
  }

  /**
   * Llamado por DB.guardar() en cada cambio. urgente = operación crítica: se envía ya;
   * si no, se agrupan los cambios seguidos (~150 ms).
   */
  function cambio(urgente) {
    if (!activo || !listo) return;
    if (!conectado) { pintar('error'); return; } // Quedan pendientes hasta poder leer el servidor
    if (estado === 'conflicto') return;
    if (!enviando && !reintento && estado !== 'error') pintar('guardando');
    if (urgente) { enviar(); return; }
    clearTimeout(temporizador);
    temporizador = setTimeout(enviar, ESPERA_MS);
  }

  /**
   * El servidor rechazó el envío (409) porque ya tiene una revisión más nueva: normalmente otra
   * ventana del programa guardó mientras esta tenía datos viejos en memoria. En vez de pisar los
   * datos nuevos, esta ventana se pone al día con los del servidor y sigue funcionando.
   */
  function ponerseAlDia(revRechazada) {
    aviso('La base de datos tiene datos más nuevos que esta ventana (rev ' + revRechazada + '); se actualiza.');
    leerServidor(10000).then(function (res) {
      if (res.vacio) { revConfirmada = -1; enviar(); return; }
      if (res.rev >= revActual()) {
        DB.guardarLocal(res.datos);
        revConfirmada = res.rev;
        // Mismo aviso que cuando otra ventana cambia los datos: recarga el estado y la pantalla
        try { window.dispatchEvent(new StorageEvent('storage', { key: DB.CLAVE })); } catch (e) { DB.cargar(); }
        if (window.U && U.toast) U.toast('Se actualizaron los datos con los cambios de otra ventana.', 'info');
        pintar('guardado');
      } else {
        // Esta ventana ya tiene algo más nuevo (llegó por otra ventana): se vuelve a enviar
        revConfirmada = res.rev;
        enviar();
      }
    }).catch(function (e) {
      fallos++;
      aviso('No se pudo leer la base de datos tras un rechazo.', e);
      pintar('error');
      programarReintento(function () { ponerseAlDia(revRechazada); });
    });
  }

  /** Envía ya los cambios pendientes al cerrar u ocultar la ventana (keepalive, sin esperar). */
  function vaciar() {
    if (!activo || !listo || !conectado || estado === 'conflicto' || !hayPendiente()) return;
    clearTimeout(temporizador);
    temporizador = null;
    var cuerpo, rev = revActual();
    try { cuerpo = DB.estadoCompleto(); } catch (e) { aviso('No se pudo preparar el estado.', e); return; }
    try {
      fetch(URL_DATOS, opciones(cuerpo, true)).then(function (r) {
        if (r.ok && rev > revConfirmada) { revConfirmada = rev; if (!hayPendiente() && !enviando) pintar('guardado'); }
      }).catch(function (e) { aviso('No se pudo guardar al cerrar.', e); });
    } catch (e) { aviso('No se pudo guardar al cerrar.', e); }
  }

  /* ---------- Lectura ---------- */
  function leerServidor(msLimite) {
    var ctrl = window.AbortController ? new AbortController() : null;
    var limite = setTimeout(function () { if (ctrl) ctrl.abort(); }, msLimite);
    var op = { method: 'GET', headers: CABECERAS, cache: 'no-store' };
    if (ctrl) op.signal = ctrl.signal;
    return fetch(URL_DATOS, op).then(function (r) {
      if (r.status === 204) return { vacio: true };
      if (!r.ok) throw new Error('respuesta ' + r.status);
      return r.text().then(function (t) {
        var obj = JSON.parse(t);
        var datos = obj && obj.datos ? obj.datos : obj;
        if (!datos || typeof datos !== 'object' || !Array.isArray(datos.productos)) throw new Error('formato no reconocido');
        return { datos: datos, rev: revDe(obj) };
      });
    }).then(function (res) { clearTimeout(limite); return res; },
      function (e) { clearTimeout(limite); throw e; });
  }

  function localGuardado() {
    try {
      var crudo = localStorage.getItem(DB.CLAVE);
      return crudo ? JSON.parse(crudo) : null;
    } catch (e) { return null; }
  }

  /**
   * La lectura inicial falló: la app ya arrancó con localStorage. Se reintenta en segundo plano.
   * Al lograrla: si el estado con que arrancó esta sesión no es más viejo que el del servidor,
   * se envía el estado local (que incluye los cambios hechos mientras tanto). Si el servidor tiene
   * una revisión más nueva: sin cambios en esta sesión se recarga con los datos del servidor;
   * con cambios, no se sobrescribe nada y se pide reiniciar el programa.
   */
  function reconectar() {
    leerServidor(10000).then(function (res) {
      var revServidor = res.vacio ? -1 : res.rev;
      if (revServidor <= revInicio) {
        conectado = true;
        fallos = 0;
        revConfirmada = Math.min(revServidor, revActual() - 1);
        enviar();
        return;
      }
      if (revActual() === revInicio) {
        aviso('La base de datos tiene datos más nuevos; se recarga la página.');
        DB.guardarLocal(res.datos);
        location.reload();
        return;
      }
      pintar('conflicto');
      aviso('La base de datos tiene una revisión más nueva (' + revServidor + ') que la de esta sesión (' + revInicio + '); no se envían cambios.');
    }).catch(function (e) {
      fallos++;
      aviso('Sigue sin poder leer la base de datos.', e);
      pintar('error');
      programarReintento(reconectar);
    });
  }

  /**
   * Carga inicial. Llama a `listoCb` cuando localStorage ya tiene el estado correcto
   * (o enseguida con file://, o si el servidor no responde).
   */
  function iniciar(listoCb) {
    if (!activo || !window.fetch) { activo = false; listo = true; pintar('inactivo'); listoCb(); return; }

    window.addEventListener('pagehide', vaciar);
    window.addEventListener('beforeunload', vaciar);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') vaciar();
    });

    var arrancar = function () {
      listo = true;
      try { listoCb(); } finally {
        revInicio = revActual();
        pintar();
      }
    };

    // Si los datos solo están en la base del programa (no caben en localStorage) se espera más: no hay otra copia
    var previo = localGuardado();
    leerServidor(previo && previo.soloServidor ? 60000 : 5000).then(function (res) {
      var local = localGuardado();
      var revLocal = revDe(local);
      if (res.vacio || (local && Array.isArray(local.productos) && revLocal > res.rev)) {
        // Sin datos en el servidor, o el navegador tiene cambios que no llegaron al disco: se suben
        if (!res.vacio) aviso('El navegador tiene una revisión más nueva (' + revLocal + ') que la base de datos (' + res.rev + '); se envía la del navegador.');
        revConfirmada = res.vacio ? -1 : res.rev;
      } else {
        DB.guardarLocal(res.datos); // Si no cabe en localStorage, queda en memoria para DB.cargar
        revConfirmada = res.rev;
      }
      conectado = true;
      arrancar();
      enviar();
    }).catch(function (e) {
      aviso('No se pudieron leer los datos de la base de datos; se usan los del navegador y se reintenta.', e);
      fallos = 1;
      estado = 'error';
      arrancar();
      programarReintento(reconectar);
    });
  }

  /**
   * Otra ventana guardó datos que no caben en localStorage (solo dejó la marca soloServidor con su
   * revisión): se leen del servidor y se cargan. Se reintenta un poco si el servidor todavía no tiene
   * esa revisión (el PUT de la otra ventana puede estar en camino). cb() al terminar.
   */
  function actualizar(revMinima, cb) {
    var intentos = 0;
    var leer = function () {
      leerServidor(10000).then(function (res) {
        if (res.vacio) return;
        if (res.rev < revMinima && ++intentos < 10) { setTimeout(leer, 300); return; }
        if (res.rev < revActual()) return; // Esta ventana ya tiene algo más nuevo
        DB.datosEnMemoria = res.datos;
        revConfirmada = Math.max(revConfirmada, res.rev);
        cb();
      }).catch(function (e) {
        aviso('No se pudieron leer los datos de otra ventana.', e);
        if (++intentos < 10) setTimeout(leer, 1000);
      });
    };
    leer();
  }

  /** Promesa que se cumple cuando la base de datos confirmó la revisión actual (o falla tras msLimite). */
  function esperarGuardado(msLimite) {
    var objetivo = revActual();
    var inicio = Date.now();
    return new Promise(function (ok, mal) {
      if (!activo) { ok(); return; }
      (function mirar() {
        if (revConfirmada >= objetivo) { ok(); return; }
        if (Date.now() - inicio > (msLimite || 60000)) { mal(new Error('La base de datos no confirmó el guardado.')); return; }
        if (!enviando && !reintento && !temporizador) enviar();
        setTimeout(mirar, 100);
      })();
    });
  }

  return {
    iniciar: iniciar, cambio: cambio, vaciar: vaciar, actualizar: actualizar, esperarGuardado: esperarGuardado,
    activo: function () { return activo; },
    /** 'inactivo' | 'guardado' | 'guardando' | 'error' | 'conflicto' */
    estado: function () { return estado; },
    pintar: function () { pintar(); }
  };
})();
