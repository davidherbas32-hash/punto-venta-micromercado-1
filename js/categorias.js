/* Categorías de productos (solo administrador): alta, edición, activar/desactivar y baja. */
'use strict';

var Categorias = (function () {
  function e(s) { return U.esc(s); }

  function render() {
    var lista = DB.listaCategorias();
    var tbody = U.$('#cat-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="vacio">Todavía no hay categorías.</td></tr>';
      return;
    }
    tbody.innerHTML = lista.map(function (c) {
      var n = DB.productosEnCategoria(c.nombre);
      return '<tr class="' + (c.activo ? '' : 'fila-inactiva') + '" data-id="' + e(c.id) + '">' +
        '<td><strong>' + e(c.nombre) + '</strong></td>' +
        '<td>' + e(c.descripcion || '—') + '</td>' +
        '<td class="num">' + e(n) + '</td>' +
        '<td>' + (c.activo ? '<span class="badge ok">Activa</span>' : '<span class="badge peligro">Inactiva</span>') + '</td>' +
        '<td class="acciones-fila">' +
        '<button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
        '<button type="button" class="btn btn-chico" data-acc="activo">' + (c.activo ? 'Desactivar' : 'Activar') + '</button>' +
        (n ? '' : '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>') +
        '</td></tr>';
    }).join('');
  }

  function abrirFormulario(id) {
    var c = id ? DB.categoria(id) : null;
    U.modal({
      titulo: c ? 'Editar categoría' : 'Nueva categoría',
      ancho: '480px',
      html: '<form autocomplete="off">' +
        '<label>Nombre * <input type="text" name="nombre" maxlength="40" value="' + e(c ? c.nombre : '') + '"></label>' +
        '<label>Descripción <input type="text" name="descripcion" maxlength="120" value="' + e(c ? c.descripcion : '') + '"></label>' +
        '<label class="check"><input type="checkbox" name="activo"' + (!c || c.activo ? ' checked' : '') + '> Activa</label>' +
        (c ? '<p class="nota">Si cambia el nombre, los productos de esta categoría se actualizan automáticamente.</p>' : '') +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            try {
              DB.guardarCategoria({ id: c ? c.id : null, nombre: f.nombre.value, descripcion: f.descripcion.value, activo: f.activo.checked });
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast(c ? 'Categoría actualizada.' : 'Categoría creada.');
            render();
          }
        }
      ]
    });
  }

  function iniciar() {
    U.$('#cat-nueva').addEventListener('click', function () { abrirFormulario(null); });
    U.$('#cat-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var c = DB.categoria(b.closest('tr').getAttribute('data-id'));
      if (!c) return;
      var acc = b.getAttribute('data-acc');
      try {
        if (acc === 'editar') { abrirFormulario(c.id); return; }
        if (acc === 'activo') {
          DB.guardarCategoria({ id: c.id, nombre: c.nombre, descripcion: c.descripcion, activo: !c.activo });
          U.toast(c.activo ? 'Categoría activada.' : 'Categoría desactivada.');
        } else if (acc === 'eliminar') {
          if (!confirm('¿Eliminar la categoría "' + c.nombre + '"?')) return;
          DB.eliminarCategoria(c.id);
          U.toast('Categoría eliminada.');
        }
      } catch (err) { U.toast(err.message, 'error'); }
      render();
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
