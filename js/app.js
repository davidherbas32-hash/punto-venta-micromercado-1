/* Arranque de la aplicación, inicio de sesión, navegación y atajos de teclado. */
'use strict';

var App = (function () {
  var VISTAS = {
    venta: POS,
    misventas: MisVentas,
    productos: Productos,
    codigos: Codigos,
    categorias: Categorias,
    ingresos: Ingresos,
    auditoria: Auditoria,
    ventas: Ventas,
    caja: Caja,
    movimientos: Movimientos,
    clientes: Clientes,
    empleados: Empleados,
    reportes: Reportes,
    usuarios: Usuarios,
    config: Config
  };
  var actual = null;

  /** Primera vista permitida para el usuario actual (su pantalla de inicio). */
  function inicio() {
    return Auth.vistas()[0] || null;
  }

  function ir(nombre) {
    var u = Auth.usuario();
    if (!u || u.debeCambiarClave) { mostrarLogin(); return; }
    if (!VISTAS[nombre]) nombre = inicio();
    if (!Auth.puedeVer(nombre)) {
      U.toast('No tiene permiso para entrar a esa sección.', 'error');
      nombre = inicio();
    }
    U.cerrarModal(true);
    actual = nombre;
    Object.keys(VISTAS).forEach(function (k) {
      U.$('#vista-' + k).hidden = k !== nombre;
    });
    U.$$('#menu a').forEach(function (a) {
      var act = a.getAttribute('data-vista') === nombre;
      a.classList.toggle('activo', act);
      if (act) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    if (location.hash !== '#' + nombre) location.hash = '#' + nombre;
    VISTAS[nombre].mostrar();
    Telefono.cambio(); // El teléfono del administrador ve a qué pantalla van sus escaneos
  }

  function desdeHash() {
    var nombre = (location.hash || '').slice(1);
    if (nombre === actual && !U.$('#app').hidden) return;
    if (!Auth.usuario()) return;
    ir(nombre);
  }

  function actualizarEstado() {
    var c = DB.data.config;
    U.$('#marca-nombre').textContent = c.nombre || window.PV_NOMBRE_INICIAL || 'Micromercado';
    U.$('#login-negocio').textContent = c.nombre || window.PV_NOMBRE_INICIAL || 'Micromercado';
    document.title = c.nombre ? c.nombre + ' — Punto de Venta' : 'Punto de Venta - Micromercado';
    var u = Auth.usuario();
    var el = U.$('#estado-caja');
    Persistencia.pintar();
    U.$('#cab-lector').hidden = !(u && u.rol === 'cajero' && DB.lector().activo);
    Telefono.actualizar();
    if (!u) return;
    U.$('#cab-nombre').textContent = u.nombre;
    if (u.rol === 'cajero') {
      var caja = DB.cajaAbierta(u.id);
      el.className = 'estado-caja ' + (caja ? 'abierta' : 'cerrada');
      el.textContent = caja ? 'Caja abierta · ' + U.fmtFecha(caja.apertura).slice(11) : 'Caja cerrada';
    } else {
      var n = DB.cajasAbiertas().length;
      el.className = 'estado-caja ' + (n ? 'abierta' : 'cerrada');
      el.textContent = n ? n + (n === 1 ? ' caja abierta' : ' cajas abiertas') : 'Ninguna caja abierta';
    }
  }

  /* ---------- Sesión ---------- */
  function mostrarLogin() {
    var u = Auth.usuario();
    actual = null;
    U.cerrarModal(true);
    U.$('#app').hidden = true;
    U.$('#login').hidden = false;
    document.body.classList.remove('rol-admin', 'rol-cajero');
    var cambio = !!(u && u.debeCambiarClave);
    U.$('#login-form').hidden = cambio;
    U.$('#login-cambio').hidden = !cambio;
    U.$('#login-ayuda').hidden = !DB.claveInicialPendiente();
    U.$('#login-error').hidden = true;
    U.$('#cambio-error').hidden = true;
    actualizarEstado();
    if (DB.sinDatos) {
      // Los datos solo están en la base de datos del programa y no se pudieron leer todavía
      U.$('#login-form').hidden = true;
      U.$('#login-error').textContent = 'No se pudieron leer los datos de la base de datos del programa. Espere unos segundos; si no se resuelve, cierre y vuelva a abrir el Punto de Venta.';
      U.$('#login-error').hidden = false;
      return;
    }
    // Instalación nueva con el programa de escritorio: ofrecer importar la base de MICROMARK PRO
    if (!cambio && window.Micromark) Micromark.alMostrarLogin();
    if (cambio) {
      U.$('#cambio-nombre').textContent = u.nombre;
      U.$('#cambio-nueva').value = '';
      U.$('#cambio-repetir').value = '';
      setTimeout(function () { U.$('#cambio-nueva').focus(); }, 0);
    } else {
      U.$('#login-clave').value = '';
      setTimeout(function () { (U.$('#login-usuario').value ? U.$('#login-clave') : U.$('#login-usuario')).focus(); }, 0);
    }
  }

  /** Muestra la ventana que corresponde al rol del usuario con sesión iniciada. */
  function entrar(conservarVista) {
    var u = Auth.usuario();
    if (!u || u.debeCambiarClave) { mostrarLogin(); return; }
    var admin = u.rol === 'admin';
    document.body.classList.toggle('rol-admin', admin);
    document.body.classList.toggle('rol-cajero', !admin);
    U.$('#cab-icono').textContent = admin ? '🛡️' : '🧾';
    U.$('#cab-titulo').textContent = admin ? 'Panel de Administración' : 'Caja - Ventas';
    U.$('#marca-sub').textContent = admin ? 'Administración' : 'Punto de venta';
    U.$('#cab-nombre').textContent = u.nombre;
    U.$('#cab-rol').textContent = Auth.nombreRol(u.rol);
    U.$('#atajos').hidden = admin;
    U.$('#cab-clave').hidden = !admin; // Las cajeras no cambian su contraseña (lo hace el administrador)
    U.$('.txt-menu-caja').textContent = admin ? 'Cajas' : 'Mi caja';
    var permitidas = Auth.vistas();
    U.$$('#menu a').forEach(function (a) {
      a.hidden = permitidas.indexOf(a.getAttribute('data-vista')) < 0;
    });
    U.$('#login').hidden = true;
    U.$('#app').hidden = false;
    actualizarEstado();
    var pedido = conservarVista ? (location.hash || '').slice(1) : '';
    ir(Auth.puedeVer(pedido) ? pedido : inicio());
  }

  function cerrarSesion() {
    if (POS.tieneItems() && !confirm('Hay productos en el carrito. ¿Cerrar sesión de todos modos?')) return;
    POS.limpiar();
    var u = Auth.usuario();
    Auth.cerrarSesion();
    U.$('#login-usuario').value = '';
    mostrarLogin();
    if (u) U.toast('Sesión cerrada. ¡Hasta pronto, ' + u.nombre + '!');
  }

  function cambiarMiClave() {
    var u = Auth.usuario();
    if (!u || u.rol !== 'admin') return;
    U.modal({
      titulo: 'Cambiar mi contraseña',
      ancho: '420px',
      html: '<form autocomplete="off">' +
        '<label>Contraseña actual <input type="password" name="actual" autocomplete="current-password"></label>' +
        '<label>Nueva contraseña (mínimo 4 caracteres) <input type="password" name="nueva" autocomplete="new-password"></label>' +
        '<label>Repita la nueva contraseña <input type="password" name="repetir" autocomplete="new-password"></label>' +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (f.nueva.value !== f.repetir.value) { U.toast('Las contraseñas nuevas no coinciden.', 'error'); return false; }
            try {
              DB.cambiarClave(u.id, f.nueva.value, f.actual.value);
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast('Contraseña actualizada.');
          }
        }
      ]
    });
  }

  function iniciarLogin() {
    if (window.Recuperacion) Recuperacion.iniciar();
    var mostrarError = function (sel, msg) {
      var el = U.$(sel);
      el.textContent = msg;
      el.hidden = false;
    };
    U.$('#login-form').addEventListener('submit', function (ev) {
      ev.preventDefault();
      U.$('#login-error').classList.remove('login-ok');
      var usuario = U.$('#login-usuario').value.trim();
      var clave = U.$('#login-clave').value;
      if (!usuario || !clave) { mostrarError('#login-error', 'Escriba su usuario y contraseña.'); return; }
      var boton = U.$('#login-form button[type=submit]');
      if (boton.disabled) return;
      var r = Auth.iniciarSesion(usuario, clave);
      if (r.micromark) {
        // Usuario importado de MICROMARK que entra por primera vez: se verifica con su contraseña de MICROMARK
        boton.disabled = true;
        Auth.iniciarSesionMicromark(usuario, clave).then(function (r2) {
          boton.disabled = false;
          resultadoLogin(r2);
        });
        return;
      }
      resultadoLogin(r);
    });

    function resultadoLogin(r) {
      if (!r.ok) {
        mostrarError('#login-error', r.error);
        U.$('#login-clave').value = '';
        U.$('#login-clave').focus();
        return;
      }
      U.$('#login-error').hidden = true;
      U.$('#login-clave').value = '';
      if (r.usuario.debeCambiarClave) { mostrarLogin(); return; }
      entrar();
      U.toast('Bienvenida/o, ' + r.usuario.nombre + '.');
    }

    U.$('#login-cambio').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var u = Auth.usuario();
      if (!u) { mostrarLogin(); return; }
      var nueva = U.$('#cambio-nueva').value;
      if (nueva !== U.$('#cambio-repetir').value) { mostrarError('#cambio-error', 'Las contraseñas no coinciden.'); return; }
      try {
        DB.cambiarClave(u.id, nueva);
      } catch (err) {
        mostrarError('#cambio-error', err.message);
        return;
      }
      U.toast('Contraseña actualizada. ¡Bienvenida/o, ' + u.nombre + '!');
      entrar();
    });
    U.$('#cambio-salir').addEventListener('click', function () {
      Auth.cerrarSesion();
      mostrarLogin();
    });
    U.$('#cab-salir').addEventListener('click', cerrarSesion);
    U.$('#cab-clave').addEventListener('click', cambiarMiClave);
  }

  /** Vuelve a dibujar todo (p. ej. tras importar datos). Si la sesión ya no es válida, vuelve al inicio de sesión. */
  function recargarTodo() {
    var u = Auth.usuario();
    if (!u || u.debeCambiarClave) {
      POS.limpiar();
      Auth.cerrarSesion();
      mostrarLogin();
      return;
    }
    entrar(true);
  }

  function atajos(ev) {
    if (U.$('#app').hidden) return;
    var cajero = Auth.puedeVer('venta');
    if (ev.key === 'F2' && cajero) {
      ev.preventDefault();
      if (U.modalAbierto()) U.cerrarModal();
      if (actual !== 'venta') { ir('venta'); return; }
      var b = U.$('#pos-buscar');
      b.focus();
      b.select();
    } else if (ev.key === 'F4' && cajero) {
      // F4 = artículo manual (fuera del catálogo), si el administrador lo permite
      ev.preventDefault();
      if (U.modalAbierto()) return;
      if (actual !== 'venta') ir('venta');
      POS.articuloManual('');
    } else if ((ev.key === 'F1' || ev.key === 'F9') && cajero) {
      // F1 = Cobrar (como en MICROMARK); F9 se mantiene por costumbre
      ev.preventDefault();
      if (U.modalAbierto()) return;
      if (actual !== 'venta') { ir('venta'); return; }
      POS.cobrar();
    } else if (ev.key === 'Escape' && U.modalAbierto()) {
      ev.preventDefault();
      U.cerrarModal();
    } else if (cajero && actual === 'venta' && !U.modalAbierto()) {
      // Supr = quitar ítem elegido, Esc = limpiar todo, ↑/↓ = elegir ítem del carrito
      if (POS.tecla(ev)) ev.preventDefault();
    }
  }

  function iniciar() {
    DB.cargar();
    POS.iniciar();
    Lector.iniciar();
    Telefono.iniciar();
    Productos.iniciar();
    Codigos.iniciar();
    Categorias.iniciar();
    Ingresos.iniciar();
    Auditoria.iniciar();
    Movimientos.iniciar();
    Clientes.iniciar();
    Empleados.iniciar();
    Ventas.iniciar();
    Reportes.iniciar();
    Config.iniciar();
    Usuarios.iniciar();
    if (window.Micromark) Micromark.iniciar();
    iniciarLogin();
    document.addEventListener('keydown', atajos);
    window.addEventListener('hashchange', desdeHash);
    U.$('#modal-fondo').addEventListener('mousedown', function (ev) {
      if (ev.target.id === 'modal-fondo') U.cerrarModal();
    });
    // Sincronizar si los datos cambian en otra ventana (p. ej. un usuario desactivado)
    window.addEventListener('storage', function (ev) {
      if (ev.key && ev.key.indexOf('pos_micromercado') !== 0) return;
      if (DB.cargar() === false) {
        // La otra ventana guardó datos que solo están en la base de datos del programa: se leen de allí
        var marca = null;
        try { marca = JSON.parse(ev.newValue || 'null'); } catch (e) { marca = null; }
        Persistencia.actualizar(marca && marca.rev || 0, function () { if (DB.cargar() !== false) refrescarTras(); });
        return;
      }
      refrescarTras();
    });
    function refrescarTras() {
      if (U.$('#app').hidden) { actualizarEstado(); return; }
      var u = Auth.usuario();
      if (!u || u.debeCambiarClave) { recargarTodo(); return; }
      actualizarEstado();
      if (actual) VISTAS[actual].mostrar();
    }
    if (Auth.usuario() && !Auth.usuario().debeCambiarClave) entrar(true);
    else mostrarLogin();
  }

  return {
    iniciar: iniciar, ir: ir, actualizarEstado: actualizarEstado, recargarTodo: recargarTodo,
    cerrarSesion: cerrarSesion, vistaActual: function () { return actual; }
  };
})();

// Con el lanzador de escritorio (http://127.0.0.1) primero se leen los datos guardados en archivo.
document.addEventListener('DOMContentLoaded', function () { Persistencia.iniciar(App.iniciar); });
