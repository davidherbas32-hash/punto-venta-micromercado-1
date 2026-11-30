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
      (Persistencia.activo() ? ' Copia automática en archivo: activa.' : '');
  }

  function iniciar() {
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
