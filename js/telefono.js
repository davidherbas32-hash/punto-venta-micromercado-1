/* Teléfono como lector de códigos (lado de la computadora: ventana de la caja o de administración).
   Solo con el lanzador de escritorio (PuntoVenta.exe), cuando "Usar teléfono como lector" está activo.
   El teléfono escanea el QR (siempre el mismo) y entra con su usuario y contraseña; la computadora manda
   lo que envía ese teléfono SOLO a la ventana de ese usuario:
     - Cajera/Cajero: los códigos van al carrito de su caja; botones COBRAR, Quitar último y Vaciar.
     - Administrador: los códigos van a Ingreso de mercadería (o a Productos / Asignar códigos de barras si está en
       esa pantalla); botones REGISTRAR INGRESO y Vaciar lista.
   Toda ventana con sesión iniciada escucha sola. Si el mismo usuario tiene dos ventanas, recibe la última
   que se activó: avisa a las demás por localStorage ('pos_movil_dueno' con su id de usuario, evento
   'storage') y estas muestran "Teléfono conectado a otra ventana". Usuarios distintos no se molestan.
   - POST /__movil/activar {nuevo} → { urls: ["https://IP:8766/movil.html?k=TOKEN", …], token }
     El código (token) se mantiene entre usos; solo cambia con "Generar nuevo código" (nuevo: true),
     que además cierra las sesiones de los teléfonos.
   - GET  /__movil/escaneos?desde=N&usuario=ID → espera hasta 25 s →
       { ultimo, escaneos: [{ n, tipo: "codigo"|"accion", codigo, cantidad, accion }], telefonos: ["Moto G"] }
   - POST /__movil/pantalla { usuario: ID, estado } → lo que ve el teléfono (carrito o ingreso en curso).
     Se publica al cambiar (con 150 ms de espera) y cada 20 s como latido.
   - POST /__movil/desactivar → cierra el acceso por la red local (al apagar la opción).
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
  var telefonos = [];      // Teléfonos con sesión de este usuario (según la computadora)
  var pedido = null;       // AbortController de la espera en curso
  var espera = null;
  var fallos = 0;
  var sesionPendiente = null; // Activación automática en curso
  var otraVentana = false;    // Otra ventana del mismo usuario activó el teléfono después
  var usuarioId = '';         // Usuario para el que escucha esta ventana
  var CLAVE_DUENO = 'pos_movil_dueno';
  var ID_VENTANA = U.uid();
  var MAX_LINEAS = 50;

  // Publicación de la pantalla para el teléfono
  var publicado = '';      // Último estado enviado (JSON)
  var tPublicar = null;
  var latido = null;
  var mensaje = null;      // { n, texto, error } último aviso para el teléfono
  var nMensaje = 0;
  var ultimoAdmin = null;  // Último código del administrador: { codigo, nombre, stock, unidad } | { codigo, noExiste }
  var ultimoIngreso = null; // { productos, total, hora }

  function e(s) { return U.esc(s); }

  /** ¿Se puede usar el teléfono? (sesión iniciada, opción activa y programa de escritorio) */
  function puedeUsar() {
    var u = Auth.usuario();
    return disponible && !!u && !u.debeCambiarClave && !!DB.lector().telefono && !U.$('#app').hidden;
  }

  function automatico() { return puedeUsar() && !otraVentana; }

  /* ---------- Una sola ventana por usuario recibe lo del teléfono ---------- */
  function anunciar() {
    try { localStorage.setItem(CLAVE_DUENO, JSON.stringify({ id: ID_VENTANA, usuario: usuarioId, t: Date.now() })); } catch (err) { /* sin localStorage */ }
  }

  /** Otra ventana del mismo usuario empezó a escuchar: esta deja de hacerlo. */
  function alCambiarDueno(ev) {
    if (ev.key !== CLAVE_DUENO || !ev.newValue) return;
    var d;
    try { d = JSON.parse(ev.newValue); } catch (err) { return; }
    if (!d || d.id === ID_VENTANA || (!activo && sesionPendiente === null)) return;
    var u = Auth.usuario();
    if (!u || d.usuario !== u.id) return; // Otro usuario: cada uno recibe lo suyo
    detener();
    error = '';
    otraVentana = true;
    pintar();
    refrescarDialogo();
  }

  /* ---------- Indicador y diálogo ---------- */
  function textoTelefonos() {
    if (!telefonos.length) return '';
    if (telefonos.length === 1) return '📱 ' + telefonos[0] + ' conectado';
    return '📱 ' + telefonos.length + ' teléfonos conectados';
  }

  function pintar() {
    var b = U.$('#cab-movil');
    var u = Auth.usuario();
    var ver = !!u && !!DB.lector().telefono;
    b.hidden = !ver;
    if (!ver) return;
    var hay = activo && telefonos.length > 0;
    b.className = 'cab-movil' + (hay ? ' conectado' : '') + (error ? ' error' : '') + (otraVentana ? ' otra' : '');
    b.textContent = !disponible ? '📱 Teléfono' : otraVentana ? '📱 Teléfono conectado a otra ventana'
      : hay ? textoTelefonos() : '📱 Conectar teléfono';
    b.title = otraVentana ? 'Otra ventana de este usuario usa el teléfono. Pulse para usarlo en esta ventana.'
      : hay ? 'Teléfonos con su sesión: ' + telefonos.join(', ') + (ultimoCodigo ? ' · último código: ' + ultimoCodigo : '')
        : 'Usar el teléfono como lector de códigos';
    var ult = U.$('#movil-ultimo');
    if (ult) {
      ult.className = 'movil-ultimo' + (hay || conectado ? ' ok' : '');
      ult.textContent = hay ? textoTelefonos().replace('📱 ', 'Teléfono: ') + ' ✓' + (ultimoCodigo ? ' — último código recibido: ' + ultimoCodigo : '')
        : conectado ? 'Último código recibido: ' + ultimoCodigo : 'Esperando que un teléfono inicie sesión…';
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
    var u = Auth.usuario();
    if (error) {
      html = '<p class="aviso-movil">' + e(error) + '</p>';
    } else if (otraVentana) {
      html = '<p class="aviso-movil">Otra ventana de ' + e(u ? u.nombre : 'este usuario') + ' está recibiendo lo del teléfono.</p>' +
        '<p class="nota">Pulse “Usar en esta ventana” para recibirlo aquí.</p>';
    } else if (!activo) {
      html = '<p class="nota">Preparando la conexión…</p>';
    } else if (!urls.length) {
      html = '<p class="aviso-movil">La computadora no está conectada a una red WiFi/LAN.</p>' +
        '<p class="nota">Conecte la computadora y el teléfono a la misma red WiFi (o la computadora por cable al mismo router) ' +
        'y vuelva a abrir esta ventana.</p>';
    } else {
      var qr = qrcode(0, 'M');
      qr.addData(urls[0]);
      qr.make();
      html = '<div class="movil-dialogo">' +
        '<div class="movil-qr" id="movil-qr">' + qr.createSvgTag({ cellSize: 5, margin: 3, scalable: true }) + '</div>' +
        '<ol class="movil-pasos">' +
        '<li>Conecte el teléfono a la <strong>misma red WiFi</strong> que esta computadora.</li>' +
        '<li>Abra la app <strong>Lector Punto de Venta</strong> (o la cámara del teléfono), apunte a este código QR y toque el enlace.</li>' +
        '<li>Si el navegador dice “La conexión no es privada”, toque <strong>Avanzado → Continuar</strong>. ' +
        'Es normal: el certificado es de esta computadora.</li>' +
        '<li>En el teléfono, <strong>entre con su usuario y contraseña</strong> (los mismos de esta computadora) y ' +
        '<strong>permita el uso de la cámara</strong>.</li></ol>' +
        '</div>' +
        '<p class="nota">' + (u && u.rol === 'admin'
          ? 'Con el usuario <strong>administrador</strong> los códigos van a <strong>Ingreso de mercadería</strong> ' +
            '(o a <strong>Productos</strong> o <strong>Asignar códigos de barras</strong> si tiene esa pantalla abierta) y desde el teléfono puede registrar el ingreso.'
          : 'Con el usuario de <strong>cajera/cajero</strong> los códigos van al carrito de su caja y desde el teléfono puede ' +
            'ver el carrito y pulsar <strong>COBRAR</strong>.') +
        ' Cada teléfono solo manda a la ventana de su propio usuario.</p>' +
        '<p class="nota">El código QR es <strong>el mismo todos los días</strong>: el teléfono lo recuerda. ' +
        '“Generar nuevo código” lo cambia y cierra la sesión de todos los teléfonos.</p>' +
        '<p class="nota">Dirección: <code id="movil-url">' + e(urls[0]) + '</code></p>' +
        (urls.length > 1 ? '<p class="nota">Otras direcciones de esta computadora (si la primera no abre):<br>' +
          urls.slice(1).map(function (x) { return '<code>' + e(x) + '</code>'; }).join('<br>') + '</p>' : '') +
        '<p class="movil-ultimo" id="movil-ultimo"></p>';
    }
    var botones = [];
    if (otraVentana || error) botones.push({ texto: 'Usar en esta ventana', clase: 'primario', accion: function () { tomar(); return false; } });
    botones.push({
      texto: 'Generar nuevo código', accion: function () {
        if (!confirm('¿Generar un código QR nuevo? Todos los teléfonos tendrán que volver a escanearlo y entrar otra vez.')) return false;
        reactivar();
        return false;
      }
    });
    botones.push({ texto: 'Cerrar', clase: otraVentana || error ? '' : 'primario' });
    U.modal({
      titulo: '📱 Conectar teléfono',
      ancho: '620px',
      html: '<div class="movil-conectar">' + html + '</div>',
      botones: botones,
      alCerrar: function () { Lector.reenfocar(true); }
    });
    pintar();
  }

  function dialogoAbierto() { return U.modalAbierto() && !!U.$('#modal .movil-conectar'); }
  function refrescarDialogo() { if (dialogoAbierto()) dialogo(); }

  /* ---------- Servidor ---------- */
  /** nuevo = true: el servidor cambia el código (los teléfonos deben volver a escanear el QR y entrar). */
  function activar(nuevo) {
    var mia = ++sesion;
    var u = Auth.usuario();
    activo = false;
    error = '';
    otraVentana = false;
    usuarioId = u ? u.id : '';
    return fetch('/__movil/activar', { method: 'POST', headers: CABECERAS, body: JSON.stringify(nuevo ? { nuevo: true } : {}), cache: 'no-store' }).then(function (r) {
      if (!r.ok) return r.text().then(function (t) { throw new Error(t.trim() || ('respuesta ' + r.status)); });
      return r.json();
    }).then(function (d) {
      if (mia !== sesion) return;
      urls = Array.isArray(d.urls) ? d.urls : [];
      activo = true;
      anunciar(); // Las demás ventanas de este usuario dejan de escuchar
      desde = typeof d.ultimo === 'number' ? d.ultimo : 0; // Solo lo que llegue desde ahora
      conectado = false;
      fallos = 0;
      escuchar(mia);
      iniciarLatido();
      publicar(true);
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
    fetch('/__movil/escaneos?desde=' + desde + '&usuario=' + encodeURIComponent(usuarioId),
      { headers: { 'X-PuntoVenta': '1' }, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error('respuesta ' + r.status);
        return r.json();
      }).then(function (d) {
        clearTimeout(limite);
        if (mia !== sesion) return;
        fallos = 0;
        var tel = Array.isArray(d.telefonos) ? d.telefonos.map(String) : [];
        if (tel.join('\n') !== telefonos.join('\n')) { telefonos = tel; pintar(); }
        (d.escaneos || []).forEach(function (x) {
          if (x.n <= desde) return;
          if (x.usuarioId && x.usuarioId !== usuarioId) return;
          try { recibir(x); } catch (err) { console.error('[Telefono] Error al atender lo del teléfono:', err); }
        });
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

  /* ---------- Lo que llega del teléfono ---------- */
  function avisar(texto, esError) {
    nMensaje++;
    mensaje = { n: nMensaje, texto: String(texto).slice(0, 200), error: !!esError };
    cambio();
  }

  /** No se pudo atender: aviso en la computadora y en el teléfono. */
  function rechazar(texto) {
    U.toast(texto, 'error');
    Lector.pitar(false);
    avisar(texto, true);
  }

  /** ¿Hay una ventana abierta que no sea el diálogo del QR? */
  function otroModal() { return U.modalAbierto() && !dialogoAbierto(); }

  function recibir(x) {
    if (x.tipo === 'accion') { recibirAccion(String(x.accion || '')); return; }
    var codigo = String(x.codigo || '').trim();
    if (!codigo) return;
    var cantidad = Number(x.cantidad) > 0 ? Number(x.cantidad) : 1;
    conectado = true;
    ultimoCodigo = codigo + (cantidad !== 1 ? ' x' + U.fmtCant(cantidad) : '');
    pintar();
    if (Auth.esAdmin()) recibirAdmin(codigo, cantidad);
    else recibirCajero(codigo, cantidad);
  }

  function productoDe(codigo) {
    var c = Lector.extraerCodigo(codigo);
    return DB.porCodigo(c) || (c !== codigo ? DB.porCodigo(codigo) : null);
  }

  /** Cajera: el código va al carrito (si está en otra pantalla, se pasa a Venta). */
  function recibirCajero(codigo, cantidad) {
    if (App.vistaActual() !== 'venta') {
      if (otroModal()) { rechazar('Código del teléfono (' + codigo + ') no agregado: cierre la ventana abierta en la computadora.'); return; }
      App.ir('venta');
    }
    if (otroModal()) {
      if (!POS.ticketAbierto()) { rechazar('Código del teléfono (' + codigo + ') no agregado: cierre la ventana abierta en la computadora.'); return; }
      U.cerrarModal(); // El ticket de la venta anterior se cierra y sigue la siguiente venta
    }
    var ok = POS.escaneado(codigo, '', { remoto: true, cantidad: cantidad });
    var p = productoDe(codigo);
    if (!p) { avisar('Código ' + Lector.extraerCodigo(codigo) + ' no existe.', true); return; }
    if (!ok) { avisar('No se agregó ' + p.nombre + ': stock insuficiente (disponible: ' + DB.fmtCant(p, p.stock) + ').', true); return; }
    if (U.modalAbierto() && U.$('#modal .form-granel')) avisar('Indique en la computadora cuántos ' + DB.unidad(p) + ' de ' + p.nombre + '.', false);
  }

  /** Administrador: Productos si está en esa pantalla; si no, Ingreso de mercadería (se abre sola). */
  function recibirAdmin(codigo, cantidad) {
    var vista = App.vistaActual();
    var p = productoDe(codigo);
    var c = Lector.extraerCodigo(codigo);
    if (vista === 'codigos') {
      if (otroModal()) { rechazar('Código del teléfono (' + codigo + ') no usado: cierre la ventana abierta en la computadora.'); return; }
      if (dialogoAbierto()) U.cerrarModal();
      var r = Codigos.escaneado(codigo, { remoto: true });
      ultimoAdmin = r.producto ? datosUltimo(r.producto, r.codigo) : null;
      if (r.estado === 'asignado') avisar('Código asignado a ' + r.producto.nombre + '.', false);
      else if (r.estado === 'existe') avisar('Código ya asignado a ' + r.producto.nombre + '.', false);
      else if (r.estado === 'nuevo') avisar('Código nuevo: elija el producto en la computadora.', false);
      else avisar(r.mensaje || 'No se pudo asignar el código.', true);
      return;
    }
    if (vista === 'productos') {
      if (otroModal()) { rechazar('Código del teléfono (' + codigo + ') no usado: cierre la ventana abierta en la computadora.'); return; }
      if (dialogoAbierto()) U.cerrarModal();
      Productos.escaneado(codigo, { remoto: true });
      ultimoAdmin = p ? datosUltimo(p, c) : { codigo: c, noExiste: true };
      avisar(p ? p.nombre + ': abierto en Productos en la computadora.' : 'Código ' + c + ' no existe — créelo en la computadora.', !p);
      return;
    }
    if (vista !== 'ingresos') {
      if (otroModal()) { rechazar('Código del teléfono (' + codigo + ') no usado: cierre la ventana abierta en la computadora.'); return; }
      App.ir('ingresos');
    } else if (otroModal() && !Ingresos.aceptaEscaneoConModal()) {
      rechazar('Código del teléfono (' + codigo + ') no usado: cierre la ventana abierta en la computadora.');
      return;
    }
    if (dialogoAbierto()) U.cerrarModal();
    ultimoAdmin = p ? datosUltimo(p, c) : { codigo: c, noExiste: true };
    Ingresos.escaneado(codigo, '', { remoto: true, cantidad: cantidad });
    if (!p) avisar('Código ' + c + ' no existe — créelo en la computadora.', true);
    else avisar(p.nombre + ' agregado al ingreso' + (cantidad !== 1 ? ' (x' + U.fmtCant(cantidad) + ')' : '') + '.', false);
  }

  function datosUltimo(p, codigo) {
    return { codigo: p.codigo || codigo, nombre: String(p.nombre).slice(0, 60), stock: p.granel ? U.r3(p.stock).toFixed(3) : U.fmtCant(p.stock), unidad: DB.unidad(p) };
  }

  function recibirAccion(accion) {
    var admin = Auth.esAdmin();
    if (admin && accion === 'registrar_ingreso') {
      var r = Ingresos.registrarLote({ remoto: true });
      if (r && r.ok) {
        ultimoIngreso = { productos: r.productos, total: U.fmt(r.monto), hora: horaAhora() };
        avisar('Ingreso registrado ✓ ' + r.productos + ' producto(s) por ' + U.fmt(r.monto) + '.', false);
      } else {
        avisar(r && r.error ? r.error : 'No se pudo registrar el ingreso.', true);
      }
    } else if (admin && accion === 'limpiar_ingreso') {
      var n = Ingresos.vaciarLote(true);
      avisar(n ? 'Lista del ingreso vaciada (' + n + ' producto(s)).' : 'La lista del ingreso ya estaba vacía.', false);
      if (n) U.toast('El teléfono vació la lista del ingreso.');
    } else if (!admin && accion === 'cobrar') {
      cobrarDesdeTelefono();
    } else if (!admin && accion === 'quitar_ultimo') {
      var q = POS.quitarUltimo();
      if (q) { U.toast('Quitado desde el teléfono: ' + q); avisar('Quitado: ' + q + '.', false); } else avisar('El carrito ya está vacío.', true);
    } else if (!admin && accion === 'limpiar') {
      var m = POS.vaciarRemoto();
      if (m) { U.toast('El teléfono vació el carrito.'); avisar('Carrito vaciado (' + m + ' producto(s)).', false); } else avisar('El carrito ya está vacío.', false);
    }
  }

  /** COBRAR desde el teléfono: igual que F1 en la computadora. */
  function cobrarDesdeTelefono() {
    if (!DB.cajaAbierta()) { rechazar('La caja está cerrada: ábrala en la computadora antes de cobrar.'); return; }
    if (App.vistaActual() !== 'venta') {
      if (otroModal() && !POS.ticketAbierto()) { rechazar('No se pudo cobrar: cierre la ventana abierta en la computadora.'); return; }
      App.ir('venta');
    }
    if (otroModal()) {
      if (!POS.ticketAbierto()) { rechazar('No se pudo cobrar: cierre la ventana abierta en la computadora.'); return; }
      U.cerrarModal();
    }
    if (dialogoAbierto()) U.cerrarModal();
    if (!POS.tieneItems()) { rechazar('El carrito está vacío.'); return; }
    var r = POS.cobrar();
    if (r && r.venta) {
      avisar('Venta registrada ✓ ' + U.fmt(r.venta.total) + (r.venta.metodo === 'efectivo' && r.venta.cambio ? ' · Cambio: ' + U.fmt(r.venta.cambio) : '') + '.', false);
    } else {
      avisar(r && r.error ? 'No se pudo cobrar: ' + r.error : 'No se pudo cobrar: revise la computadora.', true);
    }
  }

  function horaAhora() { var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); }

  /* ---------- Pantalla para el teléfono ---------- */
  function cortar(t, n) { t = String(t || ''); return t.length > n ? t.slice(0, n - 1) + '…' : t; }

  function estadoActual() {
    var u = Auth.usuario();
    if (!u) return null;
    var est;
    if (u.rol === 'admin') {
      var r = Ingresos.resumen();
      est = {
        modo: 'ingreso',
        items: r.items.slice(0, MAX_LINEAS).map(function (x) {
          return { nombre: cortar(x.nombre, 40), cantidad: x.cantidad, unidad: x.unidad, costo: x.costo, monto: x.monto };
        }),
        total: r.total, ultimo: ultimoAdmin, ultimoIngreso: ultimoIngreso,
        pantalla: App.vistaActual() === 'codigos' ? 'codigos' : App.vistaActual() === 'productos' ? 'productos' : 'ingreso'
      };
      if (est.pantalla === 'codigos') est.codigos = Codigos.resumen(); // Asignar códigos de barras (teléfono: a dónde van los escaneos)
      if (r.items.length > MAX_LINEAS) est.mas = r.items.length - MAX_LINEAS;
    } else {
      var c = POS.resumen();
      est = {
        modo: 'caja', cajaAbierta: !!DB.cajaAbierta(u.id),
        items: c.items.slice(0, MAX_LINEAS).map(function (x) {
          return { nombre: cortar(x.nombre, 40), cantidad: x.cantidad, unidad: x.unidad, subtotal: x.subtotal };
        }),
        total: c.total, metodo: c.metodo, ultimaVenta: ultimaVenta(u)
      };
      if (c.items.length > MAX_LINEAS) est.mas = c.items.length - MAX_LINEAS;
    }
    est.mensaje = mensaje;
    return est;
  }

  /** Última venta de la caja abierta del usuario (para "Venta registrada ✓"). */
  function ultimaVenta(u) {
    var caja = DB.cajaAbierta(u.id);
    if (!caja) return null;
    var vs = DB.data.ventas;
    for (var i = vs.length - 1; i >= 0 && i >= vs.length - 500; i--) {
      var v = vs[i];
      if (v.usuarioId === u.id && v.cajaId === caja.id && !v.anulada) {
        return { numero: v.numero, total: U.fmt(v.total), cambio: v.metodo === 'efectivo' && v.cambio ? U.fmt(v.cambio) : '', hora: U.fmtFecha(v.fecha).slice(11, 16) };
      }
    }
    return null;
  }

  function enviarPantalla(cuerpo) {
    return fetch('/__movil/pantalla', { method: 'POST', headers: CABECERAS, body: cuerpo, cache: 'no-store', keepalive: cuerpo.length < 60000 })
      .catch(function (err) { console.warn('[Telefono] No se pudo publicar la pantalla.', err && err.message ? err.message : ''); });
  }

  /** Publica lo que debe ver el teléfono. forzar = aunque no haya cambiado (latido). */
  function publicar(forzar) {
    clearTimeout(tPublicar);
    tPublicar = null;
    if (!activo || !usuarioId) return;
    var est;
    try { est = estadoActual(); } catch (err) { console.warn('[Telefono] Estado para el teléfono:', err); return; }
    if (!est) return;
    var cuerpo = JSON.stringify({ usuario: usuarioId, estado: est });
    if (!forzar && cuerpo === publicado) return;
    publicado = cuerpo;
    enviarPantalla(cuerpo);
  }

  /** Algo cambió (carrito, ingreso, caja): se publica en 150 ms. */
  function cambio() {
    if (!activo || tPublicar) return;
    tPublicar = setTimeout(function () { publicar(false); }, 150);
  }

  function iniciarLatido() {
    clearInterval(latido);
    latido = setInterval(function () { publicar(true); }, 20000);
  }

  /** La sesión se cerró en esta ventana: el teléfono lo ve enseguida. */
  function publicarSinSesion(id) {
    if (!id || !disponible) return;
    enviarPantalla(JSON.stringify({ usuario: id, estado: { sinSesion: true } }));
  }

  function detener() {
    sesion++;
    activo = false;
    conectado = false;
    telefonos = [];
    clearTimeout(espera);
    clearTimeout(tPublicar);
    tPublicar = null;
    clearInterval(latido);
    publicado = '';
    if (pedido) { try { pedido.abort(); } catch (err) { /* nada */ } pedido = null; }
  }

  /** Cierra el acceso por la red local (al apagar la opción). */
  function apagarServidor() {
    if (!disponible) return;
    fetch('/__movil/desactivar', { method: 'POST', headers: CABECERAS, body: '{}', cache: 'no-store', keepalive: true })
      .catch(function (err) { console.warn('[Telefono] No se pudo desactivar.', err && err.message ? err.message : ''); });
  }

  function reactivar() { detener(); activar(true); refrescarDialogo(); }

  /** Esta ventana pasa a recibir lo del teléfono (otra ventana del mismo usuario lo tenía). */
  function tomar() {
    detener();
    otraVentana = false;
    error = '';
    sesionPendiente = activar().then(function () { sesionPendiente = null; });
    refrescarDialogo();
  }

  /** Arranca o detiene según la configuración y la sesión (se llama desde App.actualizarEstado). */
  function actualizar() {
    var u = Auth.usuario();
    if ((activo || sesionPendiente !== null) && u && u.id !== usuarioId) {
      // Cambió el usuario de esta ventana sin pasar por el inicio de sesión
      var antes = usuarioId;
      detener();
      sesionPendiente = null;
      publicarSinSesion(antes);
      otraVentana = false;
    }
    if (automatico() && !activo && !error && sesionPendiente === null) {
      sesionPendiente = activar().then(function () { sesionPendiente = null; });
    } else if (!puedeUsar() && (activo || error || otraVentana)) {
      var habia = activo;
      var id = usuarioId;
      detener();
      error = '';
      otraVentana = false;
      if (habia && !DB.lector().telefono) apagarServidor(); // Se apagó la opción
      else if (habia) publicarSinSesion(id);                // Se cerró la sesión: el acceso por la red sigue para las demás ventanas
      usuarioId = '';
    }
    pintar();
    cambio();
  }

  function iniciar() {
    window.addEventListener('storage', alCambiarDueno);
    U.$('#cab-movil').addEventListener('click', function () {
      if (disponible && !activo && !sesionPendiente) tomar();
      dialogo();
    });
    // Al cerrar la ventana, el teléfono deja de ver esta pantalla
    window.addEventListener('pagehide', function () { if (activo) publicarSinSesion(usuarioId); });
  }

  return {
    iniciar: iniciar, actualizar: actualizar, apagarServidor: apagarServidor, cambio: cambio,
    disponible: function () { return disponible; },
    estado: function () {
      return {
        activo: activo, conectado: conectado, urls: urls.slice(), desde: desde, error: error, otraVentana: otraVentana,
        usuarioId: usuarioId, telefonos: telefonos.slice(), publicado: publicado ? JSON.parse(publicado).estado : null
      };
    }
  };
})();
