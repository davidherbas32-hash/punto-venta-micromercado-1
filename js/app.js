/* Arranque de la aplicación, navegación y atajos de teclado. */
'use strict';

var App = (function () {
  var VISTAS = {
    venta: POS,
    productos: Productos,
    ventas: Ventas,
    caja: Caja,
    reportes: Reportes,
    config: Config
  };
  var actual = null;

  function ir(nombre) {
    if (!VISTAS[nombre]) nombre = 'venta';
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
    VISTAS[nombre].mostrar();
  }

  function desdeHash() {
    ir((location.hash || '#venta').slice(1));
  }

  function actualizarEstado() {
    var c = DB.data.config;
    U.$('#marca-nombre').textContent = c.nombre || 'Micromercado';
    document.title = 'Punto de Venta - ' + (c.nombre || 'Micromercado');
    var caja = DB.cajaAbierta();
    var el = U.$('#estado-caja');
    el.className = 'estado-caja ' + (caja ? 'abierta' : 'cerrada');
    el.textContent = caja ? 'Caja abierta · ' + U.fmtFecha(caja.apertura).slice(11) : 'Caja cerrada';
  }

  function recargarTodo() {
    actualizarEstado();
    if (actual) VISTAS[actual].mostrar();
  }

  function atajos(ev) {
    if (ev.key === 'F2') {
      ev.preventDefault();
      if (U.modalAbierto()) U.cerrarModal();
      if (actual !== 'venta') { location.hash = '#venta'; return; }
      var b = U.$('#pos-buscar');
      b.focus();
      b.select();
    } else if (ev.key === 'F9') {
      ev.preventDefault();
      if (U.modalAbierto()) return;
      if (actual !== 'venta') { location.hash = '#venta'; return; }
      POS.cobrar();
    } else if (ev.key === 'Escape' && U.modalAbierto()) {
      ev.preventDefault();
      U.cerrarModal();
    }
  }

  function iniciar() {
    DB.cargar();
    POS.iniciar();
    Productos.iniciar();
    Ventas.iniciar();
    Reportes.iniciar();
    Config.iniciar();
    document.addEventListener('keydown', atajos);
    window.addEventListener('hashchange', desdeHash);
    U.$('#modal-fondo').addEventListener('mousedown', function (ev) {
      if (ev.target.id === 'modal-fondo') U.cerrarModal();
    });
    // Sincronizar si los datos cambian en otra pestaña
    window.addEventListener('storage', function () { DB.cargar(); recargarTodo(); });
    actualizarEstado();
    desdeHash();
  }

  return { iniciar: iniciar, ir: ir, actualizarEstado: actualizarEstado, recargarTodo: recargarTodo };
})();

document.addEventListener('DOMContentLoaded', App.iniciar);
