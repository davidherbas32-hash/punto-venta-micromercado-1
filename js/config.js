/* Configuración del negocio, respaldo (exportar/importar) y reinicio de datos. */
'use strict';

var Config = (function () {
  var CAMPOS = ['nombre', 'direccion', 'nit', 'telefono', 'moneda', 'mensajeTicket'];

  function render() {
    var f = U.$('#config-form');
    var c = DB.data.config;
    CAMPOS.forEach(function (k) { f.elements[k].value = c[k] || ''; });
    var d = DB.data;
    U.$('#config-info').textContent = 'Datos guardados: ' + d.productos.length + ' productos, ' +
      d.categorias.length + ' categorías, ' + d.ventas.length + ' ventas, ' + d.cajas.length + ' turnos de caja, ' +
      d.clientes.length + ' clientes, ' + d.empleados.length + ' empleados, ' + d.usuarios.length + ' usuarios.' +
      (Persistencia.activo() ? ' Copia automática en archivo: activa (base de datos SQLite del programa).' : '');
    renderLector();
  }

  /* ---------- Lector de códigos (QR / barras) ---------- */
  var CHECKS_LECTOR = ['activo', 'autoAgregar', 'sonido', 'multiplicador', 'telefono'];
  var NUMEROS_LECTOR = ['minLargo', 'msMax'];
  var prueba = []; // Momentos de cada carácter recibido en "Probar lector"

  function campoLector(nombre) { return U.$('#config-lector [name="' + nombre + '"]'); }

  function renderLector() {
    var l = DB.lector();
    CHECKS_LECTOR.forEach(function (k) { campoLector(k).checked = !!l[k]; });
    NUMEROS_LECTOR.forEach(function (k) { campoLector(k).value = l[k]; });
    campoLector('sufijo').value = l.sufijo;
    U.$('#lector-opciones').classList.toggle('apagado', !l.activo && !l.telefono);
    U.$('#lector-telefono-nota').textContent = !Telefono.disponible()
      ? 'El teléfono como lector está disponible solo en el programa de escritorio (PuntoVenta.exe).'
      : l.telefono ? 'En la caja aparece el botón “📱 Conectar teléfono” con el código QR para el celular.' : '';
  }

  function guardarLector() {
    var antes = DB.lector().telefono;
    var nuevo = { sufijo: campoLector('sufijo').value };
    CHECKS_LECTOR.forEach(function (k) { nuevo[k] = campoLector(k).checked; });
    NUMEROS_LECTOR.forEach(function (k) { nuevo[k] = campoLector(k).value; });
    try {
      DB.guardarLector(nuevo);
    } catch (err) { U.toast(err.message, 'error'); renderLector(); return; }
    renderLector();
    if (antes && !DB.lector().telefono) Telefono.apagarServidor(); // Cierra el acceso por la red local
    App.actualizarEstado();
    U.toast(DB.lector().activo ? 'Lector de códigos activado. Opciones guardadas.' : 'Lector de códigos desactivado.');
  }

  function resultadoPrueba(texto, tiempos) {
    var l = DB.lector();
    var codigo = Lector.extraerCodigo(texto);
    var p = DB.porCodigo(codigo) || DB.porCodigo(texto);
    var ms = tiempos.length > 1 ? (tiempos[tiempos.length - 1] - tiempos[0]) / (tiempos.length - 1) : null;
    var esLector = ms !== null && ms <= l.msMax && texto.length >= l.minLargo;
    var e = U.esc;
    U.$('#lector-resultado').innerHTML =
      '<div><span>Recibido</span><code>' + e(texto) + '</code></div>' +
      (codigo !== texto.trim() ? '<div><span>Código extraído</span><code>' + e(codigo) + '</code></div>' : '') +
      '<div><span>Velocidad</span><strong>' + (ms === null ? '—' : e(String(Math.round(ms * 10) / 10)) + ' ms/carácter') + '</strong> ' +
      '<em class="' + (esLector ? 'ok' : 'mal') + '">' + (esLector ? 'detectado como lector' : 'parece escritura a mano (más lento que ' + l.msMax + ' ms)') + '</em></div>' +
      '<div><span>Producto</span>' + (p ? '<strong class="ok">' + e(p.nombre) + ' — ' + e(U.fmt(p.precioVenta)) + '</strong>'
        : '<strong class="mal">Código no encontrado: ' + e(codigo) + '</strong>') + '</div>';
    Lector.pitar(!!p);
  }

  function iniciarLector() {
    var panel = U.$('#config-lector');
    panel.addEventListener('change', function (ev) {
      if (ev.target.id === 'lector-prueba') return;
      guardarLector();
    });
    var input = U.$('#lector-prueba');
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === 'Tab') {
        if (!input.value) { prueba = []; return; }
        ev.preventDefault();
        resultadoPrueba(input.value, prueba);
        input.value = '';
        prueba = [];
      } else if (ev.key && ev.key.length === 1 && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
        if (!input.value) prueba = [];
        prueba.push(window.performance ? performance.now() : Date.now());
      }
    });
  }

  function iniciar() {
    iniciarLector();
    var f = U.$('#config-form');
    f.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var nuevo = {};
      CAMPOS.forEach(function (k) { nuevo[k] = String(f.elements[k].value || '').trim(); });
      if (!nuevo.nombre) { U.toast('El nombre del negocio es obligatorio.', 'error'); return; }
      if (!nuevo.moneda) { U.toast('El símbolo de moneda es obligatorio.', 'error'); return; }
      try {
        DB.guardarConfig(nuevo);
      } catch (err) { U.toast(err.message, 'error'); return; }
      App.actualizarEstado();
      U.toast('Configuración guardada.');
    });

    U.$('#config-exportar').addEventListener('click', function () {
      var nombre = 'respaldo-pos-' + U.fechaInput() + '.json';
      var contenido;
      try { contenido = DB.exportar(); } catch (err) { U.toast(err.message, 'error'); return; }
      U.descargar(nombre, contenido, 'application/json');
      U.toast('Respaldo descargado: ' + nombre);
    });

    U.$('#config-importar').addEventListener('change', function (ev) {
      var archivo = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!archivo) return;
      var lector = new FileReader();
      lector.onload = function () {
        if (!confirm('¿Importar el respaldo "' + archivo.name + '"? Se reemplazarán TODOS los datos actuales ' +
          '(incluidos los usuarios, si el respaldo los tiene).')) return;
        try {
          DB.importar(String(lector.result));
        } catch (err) {
          U.toast('No se pudo importar: ' + err.message, 'error');
          return;
        }
        U.toast('Respaldo importado correctamente.');
        App.recargarTodo();
      };
      lector.onerror = function () { U.toast('No se pudo leer el archivo.', 'error'); };
      lector.readAsText(archivo);
    });

    U.$('#config-reiniciar').addEventListener('click', function () {
      U.modal({
        titulo: 'Reiniciar datos',
        html: '<form autocomplete="off"><p>Se eliminarán <strong>todos</strong> los productos, categorías, ventas, cajas, clientes, ' +
          'empleados, movimientos, conteos y la configuración ' +
          'guardados en este navegador. Las cuentas de usuario se conservan. Se recomienda exportar un respaldo antes.</p>' +
          '<label class="check"><input type="checkbox" name="ejemplos" checked> Cargar productos de ejemplo</label>' +
          '<label>Escriba <strong>BORRAR</strong> para confirmar <input type="text" name="confirmacion" autocomplete="off"></label>' +
          '<button type="submit" hidden></button></form>',
        botones: [
          { texto: 'Cancelar' },
          {
            texto: 'Reiniciar todo', clase: 'peligro primario', accion: function (caja) {
              var form = U.$('form', caja);
              if (form.confirmacion.value.trim().toUpperCase() !== 'BORRAR') {
                U.toast('Escriba BORRAR para confirmar.', 'error');
                return false;
              }
              try {
                DB.reiniciar(form.ejemplos.checked);
              } catch (err) { U.toast(err.message, 'error'); return false; }
              U.toast('Datos reiniciados.');
              App.recargarTodo();
            }
          }
        ]
      });
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
