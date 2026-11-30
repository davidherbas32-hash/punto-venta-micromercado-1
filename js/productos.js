/* Productos e inventario: alta, edición, baja e ingreso de mercadería. */
'use strict';

var Productos = (function () {
  function e(s) { return U.esc(s); }

  function renderFiltroCategorias() {
    var sel = U.$('#prod-categoria');
    var actual = sel.value;
    sel.innerHTML = '<option value="">Todas las categorías</option>' +
      DB.categorias().map(function (c) { return '<option value="' + e(c) + '">' + e(c) + '</option>'; }).join('');
    sel.value = DB.categorias().indexOf(actual) >= 0 ? actual : '';
  }

  function filtrados() {
    var q = U.$('#prod-buscar').value.trim().toLowerCase();
    var cat = U.$('#prod-categoria').value;
    var soloBajo = U.$('#prod-solo-bajo').checked;
    var lista = DB.data.productos.filter(function (p) {
      if (cat && p.categoria !== cat) return false;
      if (soloBajo && p.stock > p.stockMinimo) return false;
      if (!q) return true;
      return p.nombre.toLowerCase().indexOf(q) >= 0 || p.codigo.indexOf(q) >= 0 ||
        p.categoria.toLowerCase().indexOf(q) >= 0 || (p.ubicacion || '').toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
    return lista;
  }

  function render() {
    var lista = filtrados();
    var tbody = U.$('#prod-tabla tbody');
    if (!lista.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="vacio">No hay productos que coincidan.</td></tr>';
    } else {
      tbody.innerHTML = lista.map(function (p) {
        var bajo = p.stock <= p.stockMinimo;
        return '<tr class="' + (bajo ? 'fila-bajo' : '') + '" data-id="' + e(p.id) + '">' +
          '<td class="mono">' + e(p.codigo || '—') + '</td>' +
          '<td>' + e(p.nombre) + '</td>' +
          '<td>' + e(p.categoria) + '</td>' +
          '<td>' + e(p.ubicacion || '—') + '</td>' +
          '<td class="num">' + e(U.fmt(p.precioCompra)) + '</td>' +
          '<td class="num">' + e(U.fmt(p.precioVenta)) + '</td>' +
          '<td class="num"><span class="' + (bajo ? 'badge peligro' : 'badge ok') + '">' + e(U.fmtCant(p.stock)) + '</span></td>' +
          '<td class="num">' + e(U.fmtCant(p.stockMinimo)) + '</td>' +
          '<td class="acciones-fila">' +
          '<button type="button" class="btn btn-chico" data-acc="ingreso" title="Ingreso de mercadería">+ Stock</button>' +
          '<button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
          '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>' +
          '</td></tr>';
      }).join('');
    }
    var bajos = DB.stockBajo().length;
    var valor = U.sum(DB.data.productos.map(function (p) { return U.mul(p.precioCompra, Math.max(p.stock, 0)); }));
    U.$('#prod-resumen').innerHTML = e(lista.length + ' de ' + DB.data.productos.length + ' productos') +
      ' · <span class="' + (bajos ? 'txt-peligro' : '') + '">' + e(bajos + ' con stock bajo') + '</span>' +
      ' · Valor del inventario (a precio de compra): <strong>' + e(U.fmt(valor)) + '</strong>';
  }

  function formulario(p) {
    p = p || { codigo: '', nombre: '', categoria: '', ubicacion: '', precioCompra: '', precioVenta: '', stock: 0, stockMinimo: 5 };
    // Categorías activas de la lista (más la actual del producto aunque esté inactiva)
    var cats = DB.listaCategorias().filter(function (c) { return c.activo || c.nombre === p.categoria; });
    var actual = p.categoria || (cats.some(function (c) { return c.nombre === 'General'; }) ? 'General' : '');
    var opciones = (actual ? '' : '<option value="">— Elija una categoría —</option>') + cats.map(function (c) {
      return '<option value="' + e(c.nombre) + '"' + (c.nombre === actual ? ' selected' : '') + '>' + e(c.nombre) +
        (c.activo ? '' : ' (inactiva)') + '</option>';
    }).join('');
    return '<form class="form-grid" autocomplete="off">' +
      '<label class="col-2">Código de barras <input type="text" name="codigo" value="' + e(p.codigo) + '" placeholder="Escanee o escriba el código"></label>' +
      '<label class="col-2">Nombre * <input type="text" name="nombre" required maxlength="100" value="' + e(p.nombre) + '"></label>' +
      '<label>Categoría * <select name="categoria">' + opciones + '</select></label>' +
      '<label>Ubicación (estante / pasillo) <input type="text" name="ubicacion" maxlength="40" placeholder="Ej.: Pasillo 2, estante B" value="' + e(p.ubicacion || '') + '"></label>' +
      '<label>Precio de compra <input type="text" inputmode="decimal" name="precioCompra" value="' + e(p.precioCompra) + '"></label>' +
      '<label>Precio de venta * <input type="text" inputmode="decimal" name="precioVenta" required value="' + e(p.precioVenta) + '"></label>' +
      '<label>Stock <input type="text" inputmode="decimal" name="stock" value="' + e(p.stock) + '"></label>' +
      '<label>Stock mínimo <input type="text" inputmode="decimal" name="stockMinimo" value="' + e(p.stockMinimo) + '"></label>' +
      '<p class="col-2 nota" id="prod-margen"></p>' +
      '<button type="submit" hidden></button>' +
      '</form>';
  }

  function abrirFormulario(id) {
    var existente = id ? DB.producto(id) : null;
    U.modal({
      titulo: existente ? 'Editar producto' : 'Nuevo producto',
      html: formulario(existente),
      alAbrir: function (caja) {
        var f = U.$('form', caja);
        var margen = function () {
          var c = U.num(f.precioCompra.value), v = U.num(f.precioVenta.value);
          U.$('#prod-margen').textContent = v > 0 && c > 0
            ? 'Ganancia por unidad: ' + U.fmt(U.sub(v, c)) + ' (' + U.r2((v - c) / c * 100) + '% sobre costo)' : '';
        };
        f.precioCompra.addEventListener('input', margen);
        f.precioVenta.addEventListener('input', margen);
        margen();
        // Evitar que el Enter del lector de códigos envíe el formulario; de un QR (URL o JSON) se toma el código
        var limpiarCodigo = function () {
          var c = Lector.extraerCodigo(f.codigo.value);
          if (c !== f.codigo.value) f.codigo.value = c;
        };
        f.codigo.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); limpiarCodigo(); f.nombre.focus(); }
        });
        f.codigo.addEventListener('change', limpiarCodigo);
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (!f.categoria.value) { U.toast('Elija una categoría (puede crearlas en Categorías).', 'error'); return false; }
            try {
              DB.guardarProducto({
                id: existente ? existente.id : null,
                codigo: f.codigo.value, nombre: f.nombre.value, categoria: f.categoria.value, ubicacion: f.ubicacion.value,
                precioCompra: f.precioCompra.value, precioVenta: f.precioVenta.value,
                stock: f.stock.value, stockMinimo: f.stockMinimo.value
              });
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            U.toast(existente ? 'Producto actualizado.' : 'Producto creado.');
            refrescar();
          }
        }
      ]
    });
  }

  function abrirIngreso(id, alTerminar) {
    var p = DB.producto(id);
    if (!p) return;
    U.modal({
      titulo: 'Ingreso de mercadería',
      html: '<form class="form-grid" autocomplete="off">' +
        '<p class="col-2"><strong>' + e(p.nombre) + '</strong><br>Stock actual: ' + e(U.fmtCant(p.stock)) + '</p>' +
        '<label>Cantidad que ingresa * <input type="text" inputmode="decimal" name="cantidad" autofocus></label>' +
        '<label>Nuevo precio de compra <input type="text" inputmode="decimal" name="costo" placeholder="' + e(p.precioCompra.toFixed(2)) + '"></label>' +
        '<label class="col-2">Nota (proveedor, factura…) <input type="text" name="nota" maxlength="120"></label>' +
        '<button type="submit" hidden></button>' +
        '</form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Registrar ingreso', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            try {
              var r = DB.ingresarStock(id, f.cantidad.value, f.costo.value, f.nota.value);
              U.toast('Stock actualizado: ' + r.nombre + ' = ' + U.fmtCant(r.stock));
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            refrescar();
            if (alTerminar) alTerminar();
          }
        }
      ]
    });
  }

  function eliminar(id) {
    var p = DB.producto(id);
    if (!p) return;
    if (!confirm('¿Eliminar el producto "' + p.nombre + '"? Las ventas anteriores se conservarán.')) return;
    try {
      DB.eliminarProducto(id);
    } catch (err) { U.toast(err.message, 'error'); return; }
    U.toast('Producto eliminado.');
    refrescar();
  }

  function refrescar() {
    renderFiltroCategorias();
    render();
    App.actualizarEstado();
  }

  function exportar() {
    var lista = filtrados();
    XLSX.descargar('productos-' + U.fechaInput(), [{
      nombre: 'Productos', moneda: [5, 6, 9],
      filas: [['Código', 'Nombre', 'Categoría', 'Ubicación', 'Stock', 'Precio compra', 'Precio venta', 'Stock mínimo', 'Stock bajo', 'Valor al costo']]
        .concat(lista.map(function (p) {
          return [p.codigo, p.nombre, p.categoria, p.ubicacion || '', p.stock, p.precioCompra, p.precioVenta, p.stockMinimo,
            p.stock <= p.stockMinimo ? 'Sí' : 'No', U.mul(p.precioCompra, Math.max(p.stock, 0))];
        }))
    }]);
  }

  function iniciar() {
    U.$('#prod-nuevo').addEventListener('click', function () { abrirFormulario(null); });
    U.$('#prod-excel').addEventListener('click', exportar);
    U.$('#prod-buscar').addEventListener('input', render);
    U.$('#prod-categoria').addEventListener('change', render);
    U.$('#prod-solo-bajo').addEventListener('change', render);
    U.$('#prod-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var id = b.closest('tr').getAttribute('data-id');
      var acc = b.getAttribute('data-acc');
      if (acc === 'editar') abrirFormulario(id);
      else if (acc === 'ingreso') abrirIngreso(id);
      else if (acc === 'eliminar') eliminar(id);
    });
  }

  return { iniciar: iniciar, mostrar: refrescar, abrirIngreso: abrirIngreso };
})();
