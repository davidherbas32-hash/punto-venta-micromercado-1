/* Teléfono como lector de códigos (lado de la computadora: ventana de la caja o de administración).
   Solo con el lanzador de escritorio (PuntoVenta.exe), cuando "Usar teléfono como lector" está activo.
   La caja se conecta sola al iniciar sesión; el administrador, al pulsar "📱 Conectar teléfono" (los
   códigos van a Ingreso de mercadería o a Productos). Solo una ventana recibe los escaneos: la última
   que activó. Al activar, avisa a las demás ventanas por localStorage ('pos_movil_dueno', evento
   'storage') y estas dejan de escuchar y muestran "Teléfono conectado a otra ventana".
   - POST /__movil/activar {nuevo} → { urls: ["https://IP:8766/movil.html?k=TOKEN", …], token }
     El código (token) se mantiene entre sesiones para que el teléfono/la app lo recuerden;
     solo cambia con "Generar nuevo código" (nuevo: true).
     Abre el acceso por la red local y reinicia la cola de escaneos (el token anterior deja de valer).
   - GET  /__movil/escaneos?desde=N → espera hasta 25 s → { ultimo, escaneos: [{ n, codigo, cantidad }] }
     Cada escaneo se agrega al carrito igual que con un lector (respetando la cantidad).
   - POST /__movil/desactivar → cierra el acceso por la red local (al apagar la opción o cerrar sesión).
   Todas las peticiones llevan la cabecera X-PuntoVenta: 1. */
'use strict';

var Telefono = (function () {
  var CABECERAS = { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' };
  var disponible = /^https?:$/.test(location.protocol) && !!window.fetch;
  var activo = false;      // Escuchando escaneos (acceso por la red abierto)
  var urls = [];
  var error = '';          // Último error al activar (se muestra en el diálogo)
  var desde = 0;
  var sesion = 0;          // Aumenta al detener: las respuestas de una escucha anterior se ignoran
  var conectado = false;   // Llegó al menos un escaneo
  var ultimoCodigo = '';
  var pedido = null;       // AbortController de la espera en curso
  var espera = null;
  var fallos = 0;
  var sesionPendiente = null; // Activación automática en curso
  var otraVentana = false;    // Otra ventana activó el teléfono después: esta dejó de escuchar
  var CLAVE_DUENO = 'pos_movil_dueno';
  var ID_VENTANA = U.uid();

  function e(s) { return U.esc(s); }

  /** ¿Se puede usar el teléfono? (sesión iniciada, opción activa y programa de escritorio) */
  function puedeUsar() {
    var u = Auth.usuario();
    return disponible && !!u && !u.debeCambiarClave && !!DB.lector().telefono && !U.$('#app').hidden;
  }

  /** ¿Se conecta solo? Solo la caja (el administrador lo activa con el botón). */
  function automatico() {
    var u = Auth.usuario();
    return puedeUsar() && u.rol === 'cajero' && !otraVentana;
  }

  /* ---------- Una sola ventana recibe los escaneos ---------- */
  function anunciar() {
    try { localStorage.setItem(CLAVE_DUENO, JSON.stringify({ id: ID_VENTANA, t: Date.now() })); } catch (err) { /* sin localStorage */ }
  }

  /** Otra ventana activó el teléfono: el servidor cambió el enlace, así que esta deja de escuchar. */
  function alCambiarDueno(ev) {
    if (ev.key !== CLAVE_DUENO || !ev.newValue) return;
    var d;
    try { d = JSON.parse(ev.newValue); } catch (err) { return; }
    if (!d || d.id === ID_VENTANA || (!activo && sesionPendiente === null)) return;
    detener();
    error = '';
    otraVentana = true;
    pintar();
    refrescarDialogo();
  }

  /* ---------- Indicador y diálogo ---------- */
  function pintar() {
    var b = U.$('#cab-movil');
    var u = Auth.usuario();
    var ver = !!u && !!DB.lector().telefono;
    b.hidden = !ver;
    if (!ver) return;
    b.className = 'cab-movil' + (conectado ? ' conectado' : '') + (error ? ' error' : '') + (otraVentana ? ' otra' : '');
    b.textContent = !disponible ? '📱 Teléfono' : otraVentana ? '📱 Teléfono conectado a otra ventana'
      : conectado ? '📱 Teléfono conectado' : '📱 Conectar teléfono';
    b.title = otraVentana ? 'Otra ventana usa el teléfono. Pulse para conectarlo a esta ventana.'
      : conectado ? 'Último código recibido: ' + ultimoCodigo : 'Usar el teléfono como lector de códigos';
    var ult = U.$('#movil-ultimo');
    if (ult) {
      ult.className = 'movil-ultimo' + (conectado ? ' ok' : '');
      ult.textContent = conectado ? 'Teléfono conectado ✓ — último código recibido: ' + ultimoCodigo : 'Esperando el primer código del teléfono…';
    }
  }

  function dialogo() {
    if (!disponible) {
      U.modal({
        titulo: 'Usar el teléfono como lector',
        ancho: '460px',
        html: '<p class="aviso-movil">Disponible solo en el programa de escritorio (PuntoVenta.exe).</p>' +
          '<p class="nota">Abra el programa con PuntoVenta.exe para conectar el teléfono por WiFi.</p>',
        botones: [{ texto: 'Cerrar', clase: 'primario' }]
      });
      return;
    }
    var html;
    if (error) {
      html = '<p class="aviso-movil">' + e(error) + '</p>';
    } else if (!activo) {
      html = '<p class="nota">Preparando la conexión…</p>';
    } else if (!urls.length) {
      html = '<p class="aviso-movil">La computadora no está conectada a una red WiFi/LAN.</p>' +
        '<p class="nota">Conecte la computadora y el teléfono a la misma red WiFi (o la computadora por cable al mismo router) ' +
        'y pulse “Generar nuevo código”.</p>';
    } else {
      var qr = qrcode(0, 'M');
      qr.addData(urls[0]);
      qr.make();
      html = '<div class="movil-dialogo">' +
        '<div class="movil-qr" id="movil-qr">' + qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }) + '</div>' +
        '<ol class="movil-pasos">' +
        '<li>Conecte el teléfono a la <strong>misma red WiFi</strong> que esta computadora.</li>' +
        '<li>Abra la <strong>cámara</strong> del teléfono, apunte a este código QR y toque el enlace que aparece.</li>' +
        '<li>Si aparece “La conexión no es privada”, toque <strong>Avanzado → Continuar</strong> (o “Acceder al sitio”). ' +
        'Es normal: el certificado es de esta computadora.</li>' +
        '<li><strong>Permita el uso de la cámara</strong> y apunte a los códigos de barras.</li></ol>' +
        '</div>' +
        (Auth.esAdmin() ? '<p class="nota">Los códigos leídos van a la pantalla abierta: <strong>Ingreso de mercadería</strong> ' +
          '(se suman al ingreso) o <strong>Productos</strong> (abre el producto o crea uno nuevo con ese código).</p>' : '') +
        '<p class="nota">Dirección: <code id="movil-url">' + e(urls[0]) + '</code></p>' +
        (urls.length > 1 ? '<p class="nota">Otras direcciones de esta computadora (si la primera no abre):<br>' +
          urls.slice(1).map(function (x) { return '<code>' + e(x) + '</code>'; }).join('<br>') + '</p>' : '') +
        '<p class="movil-ultimo" id="movil-ultimo"></p>';
    }
    U.modal({
      titulo: '📱 Conectar teléfono',
      ancho: '620px',
      html: '<div class="movil-conectar">' + html + '</div>',
      botones: [
        { texto: 'Generar nuevo código', accion: function () { reactivar(); return false; } },
        { texto: 'Cerrar', clase: 'primario' }
      ],
      alCerrar: function () { Lector.reenfocar(true); }
    });
    pintar();
  }

  function dialogoAbierto() { return U.modalAbierto() && !!U.$('#modal .movil-conectar'); }
  function refrescarDialogo() { if (dialogoAbierto()) dialogo(); }

  /* ---------- Servidor ---------- */
  /** nuevo = true: el servidor cambia el código (los teléfonos conectados deben volver a escanear el QR). */
  function activar(nuevo) {
    var mia = ++sesion;
    activo = false;
    error = '';
    otraVentana = false;
    return fetch('/__movil/activar', { method: 'POST', headers: CABECERAS, body: JSON.stringify({ nuevo: !!nuevo }), cache: 'no-store' }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(t.trim() || ('respuesta ' + r.status)); });
      return r.json();
    }).then(function (d) {
      if (mia !== sesion) return;
      urls = Array.isArray(d.urls) ? d.urls : [];
      activo = true;
      anunciar(); // Las demás ventanas dejan de escuchar (el enlace anterior ya no vale)
      desde = 0; // El servidor vació la cola al activar: todo lo que llegue es nuevo
      conectado = false;
      fallos = 0;
      escuchar(mia);
      pintar();
      refrescarDialogo();
    }).catch(function (err) {
      if (mia !== sesion) return;
      error = 'No se pudo activar el teléfono como lector: ' + (err && err.message ? err.message : err);
      console.warn('[Telefono] ' + error);
      pintar();
      refrescarDialogo();
    });
  }

  function escuchar(mia) {
    if (mia !== sesion || !activo) return;
    var ctrl = window.AbortController ? new AbortController() : null;
    pedido = ctrl;
    var limite = setTimeout(function () { if (ctrl) ctrl.abort(); }, 35000);
    fetch('/__movil/escaneos?desde=' + desde, { headers: { 'X-PuntoVenta': '1' }, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error('respuesta ' + r.status);
        return r.json();
      }).then(function (d) {
        clearTimeout(limite);
        if (mia !== sesion) return;
        fallos = 0;
        (d.escaneos || []).forEach(function (x) { if (x.n > desde) recibir(x); });
        if (typeof d.ultimo === 'number' && d.ultimo > desde) desde = d.ultimo;
        escuchar(mia);
      }).catch(function (err) {
        clearTimeout(limite);
        if (mia !== sesion) return;
        fallos++;
        if (fallos === 1 || fallos % 10 === 0) console.warn('[Telefono] Sin respuesta de la computadora; se reintenta.', err && err.message ? err.message : '');
        espera = setTimeout(function () { escuchar(mia); }, Math.min(1000 * fallos, 10000));
      });
  }

  /** Un código llegó del teléfono: se agrega al carrito como un escaneo del lector. */
  function recibir(x) {
    var codigo = String(x.codigo || '').trim();
    if (!codigo) return;
    var cantidad = Number(x.cantidad) > 0 ? Number(x.cantidad) : 1;
    conectado = true;
    ultimoCodigo = codigo + (cantidad !== 1 ? ' x' + U.fmtCant(cantidad) : '');
    pintar();
    if (Auth.esAdmin()) { recibirAdmin(codigo, cantidad); return; }
    if (App.vistaActual() !== 'venta') {
      U.toast('Código del teléfono (' + codigo + ') no agregado: vaya a la pantalla Venta.', 'error');
      Lector.pitar(false);
      return;
    }
    if (U.modalAbierto() && !dialogoAbierto()) {
      if (!POS.ticketAbierto()) {
        U.toast('Código del teléfono (' + codigo + ') no agregado: cierre la ventana abierta.', 'error');
        Lector.pitar(false);
        return;
      }
      U.cerrarModal(); // El ticket de la venta anterior se cierra y sigue la siguiente venta
    }
    POS.escaneado(codigo, '', { remoto: true, cantidad: cantidad });
  }

  /** Administrador: el código va a Ingreso de mercadería (lote) o a Productos, según la pantalla abierta. */
  function recibirAdmin(codigo, cantidad) {
    var vista = App.vistaActual();
    if (vista !== 'ingresos' && vista !== 'productos') {
      U.toast('Abra Ingreso de mercadería o Productos para usar el lector', 'error');
      Lector.pitar(false);
      return;
    }
    if (U.modalAbierto() && !dialogoAbierto() && !(vista === 'ingresos' && Ingresos.aceptaEscaneoConModal())) {
      U.toast('Código del teléfono (' + codigo + ') no usado: cierre la ventana abierta.', 'error');
      Lector.pitar(false);
      return;
    }
    if (vista === 'ingresos') Ingresos.escaneado(codigo, '', { remoto: true, cantidad: cantidad });
    else Productos.escaneado(codigo, { remoto: true });
  }

  function detener() {
    sesion++;
    activo = false;
    conectado = false;
    clearTimeout(espera);
    if (pedido) { try { pedido.abort(); } catch (err) { /* nada */ } pedido = null; }
  }

  /** Cierra el acceso por la red local (al apagar la opción o cerrar sesión). */
  function apagarServidor() {
    if (!disponible) return;
    fetch('/__movil/desactivar', { method: 'POST', headers: CABECERAS, body: '{}', cache: 'no-store', keepalive: true })
      .catch(function (err) { console.warn('[Telefono] No se pudo desactivar.', err && err.message ? err.message : ''); });
  }

  function reactivar() { detener(); activar(true); refrescarDialogo(); }

  /** Arranca o detiene según la configuración y la sesión (se llama desde App.actualizarEstado). */
  function actualizar() {
    if (automatico() && !activo && !error && sesionPendiente === null) {
      sesionPendiente = activar().then(function () { sesionPendiente = null; });
    } else if (!puedeUsar() && (activo || error || otraVentana)) {
      var habia = activo;
      detener();
      error = '';
      otraVentana = false;
      if (habia) apagarServidor();
    }
    pintar();
  }

  /** Al cerrar sesión: deja de escuchar y cierra el acceso por la red. */
  function salir() {
    var habia = activo;
    detener();
    error = '';
    urls = [];
    otraVentana = false;
    if (habia) apagarServidor();
  }

  function iniciar() {
    window.addEventListener('storage', alCambiarDueno);
    U.$('#cab-movil').addEventListener('click', function () {
      if (disponible && !activo && !sesionPendiente) activar();
      dialogo();
    });
  }

  return {
    iniciar: iniciar, actualizar: actualizar, salir: salir, apagarServidor: apagarServidor,
    disponible: function () { return disponible; },
    estado: function () {
      return { activo: activo, conectado: conectado, urls: urls.slice(), desde: desde, error: error, otraVentana: otraVentana };
    }
  };
})();
