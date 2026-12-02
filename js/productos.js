/* Productos e inventario: alta, edición, baja e ingreso de mercadería.
   Con el lector (o el teléfono) en esta pantalla: si el código existe se abre el producto; si no, el
   formulario de producto nuevo con el código (y nombre / precio si el QR los trae). */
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
    var inactivos = U.$('#prod-inactivos').checked;
    var lista = DB.data.productos.filter(function (p) {
      if (p.inactivo && !inactivos) return false; // Inactivos ocultos salvo "Mostrar inactivos"
      if (cat && p.categoria !== cat) return false;
      if (soloBajo && p.stock > p.stockMinimo) return false;
      if (!q) return true;
      return p.nombre.toLowerCase().indexOf(q) >= 0 || p.codigo.indexOf(q) >= 0 || DB.codigoContiene(p, q) ||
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
        var bajo = !p.inactivo && p.stock <= p.stockMinimo;
        return '<tr class="' + (p.inactivo ? 'fila-inactiva' : bajo ? 'fila-bajo' : '') + '" data-id="' + e(p.id) + '">' +
          '<td class="mono">' + e(p.codigo || '—') + (p.codigoInterno ? ' <small class="badge" title="Código interno (sin código de barras)">interno</small>' : '') +
          (p.codigosAlternos && p.codigosAlternos.length ? '<br><small class="cod-alternos" title="Códigos alternos (anteriores): también encuentran el producto">alt.: ' +
            e(p.codigosAlternos.join(', ')) + '</small>' : '') + '</td>' +
          '<td>' + e(p.nombre) + (p.granel ? ' <span class="badge aviso">a granel</span>' : '') +
          (p.inactivo ? ' <span class="badge" title="No aparece en la caja ni en las búsquedas">inactivo</span>' : '') + '</td>' +
          '<td>' + e(p.categoria) + '</td>' +
          '<td>' + e(p.ubicacion || '—') + '</td>' +
          '<td class="num">' + e(U.fmt(p.precioCompra)) + porUnidad(p) + '</td>' +
          '<td class="num">' + e(U.fmt(p.precioVenta)) + porUnidad(p) + '</td>' +
          '<td class="num"><span class="' + (bajo ? 'badge peligro' : 'badge ok') + '">' + e(DB.fmtCant(p, p.stock)) + '</span></td>' +
          '<td class="num">' + e(DB.fmtCant(p, p.stockMinimo)) + '</td>' +
          '<td class="acciones-fila">' +
          '<button type="button" class="btn btn-chico" data-acc="ingreso" title="Ingreso de mercadería">+ Stock</button>' +
          '<button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
          '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>' +
          '</td></tr>';
      }).join('');
    }
    var bajos = DB.stockBajo().length;
    var valor = U.sum(DB.data.productos.map(function (p) { return U.mul(p.precioCompra, Math.max(p.stock, 0)); }));
    var nInactivos = DB.data.productos.length - DB.productosActivos().length;
    U.$('#prod-resumen').innerHTML = e(lista.length + ' de ' + DB.data.productos.length + ' productos') +
      (nInactivos ? e(' (' + nInactivos + ' inactivo' + (nInactivos === 1 ? '' : 's') + (U.$('#prod-inactivos').checked ? ')' : ' ocultos)')) : '') +
      ' · <span class="' + (bajos ? 'txt-peligro' : '') + '">' + e(bajos + ' con stock bajo') + '</span>' +
      ' · Valor del inventario (a precio de compra): <strong>' + e(U.fmt(valor)) + '</strong>';
  }

  /** "/kg" junto al precio de un producto que se vende por medida. */
  function porUnidad(p) { return p.unidad && p.unidad !== 'unidad' ? '<small>/' + e(DB.unidad(p)) + '</small>' : ''; }

  function formulario(p) {
    p = p || { codigo: '', nombre: '', categoria: '', ubicacion: '', precioCompra: '', precioVenta: '', stock: 0, stockMinimo: 5 };
    var pres = p.presentacion || { nombre: '', contenido: '' };
    var unidades = [['unidad', 'Unidad'], ['kg', 'Kilogramo (kg)'], ['litro', 'Litro (L)'], ['metro', 'Metro (m)']];
    // Categorías activas de la lista (más la actual del producto aunque esté inactiva)
    var cats = DB.listaCategorias().filter(function (c) { return c.activo || c.nombre === p.categoria; });
    var actual = p.categoria || (cats.some(function (c) { return c.nombre === 'General'; }) ? 'General' : '');
    var opciones = (actual ? '' : '<option value="">— Elija una categoría —</option>') + cats.map(function (c) {
      return '<option value="' + e(c.nombre) + '"' + (c.nombre === actual ? ' selected' : '') + '>' + e(c.nombre) +
        (c.activo ? '' : ' (inactiva)') + '</option>';
    }).join('');
    return '<form class="form-grid" autocomplete="off">' +
      '<label class="col-2">Código de barras <input type="text" name="codigo" value="' + e(p.codigo) + '" placeholder="Escanee o escriba el código (opcional)"></label>' +
      '<p class="col-2 nota nota-codigo">Opcional: sin código se asigna un código interno (G0001…) y el producto aparece en el botón ' +
      '“Sin código / a granel” de la caja.</p>' +
      (p.codigosAlternos && p.codigosAlternos.length && Auth.esAdmin()
        ? '<div class="col-2 alternos-form"><span>Códigos alternos (anteriores; también encuentran el producto):</span> ' +
          '<span class="chips-alternos" id="prod-alternos">' + p.codigosAlternos.map(function (c) {
            return '<span class="chip-alterno" data-codigo="' + e(c) + '"><span class="mono">' + e(c) + '</span>' +
              '<button type="button" class="chip-quitar" title="Quitar este código alterno" aria-label="Quitar el código alterno ' + e(c) + '">✕</button></span>';
          }).join('') + '</span></div>'
        : '') +
      '<label class="col-2">Nombre * <input type="text" name="nombre" required maxlength="100" value="' + e(p.nombre) + '"></label>' +
      '<label>Categoría * <select name="categoria">' + opciones + '</select></label>' +
      '<label>Ubicación (estante / pasillo) <input type="text" name="ubicacion" maxlength="40" placeholder="Ej.: Pasillo 2, estante B" value="' + e(p.ubicacion || '') + '"></label>' +
      '<label>Precio de compra <input type="text" inputmode="decimal" name="precioCompra" value="' + e(p.precioCompra) + '"></label>' +
      '<label>Precio de venta * <input type="text" inputmode="decimal" name="precioVenta" required value="' + e(p.precioVenta) + '"></label>' +
      '<label>Unidad de venta <select name="unidad">' + unidades.map(function (u) {
        return '<option value="' + u[0] + '"' + ((p.unidad || 'unidad') === u[0] ? ' selected' : '') + '>' + u[1] + '</option>';
      }).join('') + '</select></label>' +
      '<label class="check check-granel"><input type="checkbox" name="granel"' + (p.granel ? ' checked' : '') + '> ' +
      '<span>Se vende a granel / fraccionado<br><small class="nota">Con decimales (p. ej. 1.250 kg). El precio es por kg, litro o metro.</small></span></label>' +
      '<label>Stock <input type="text" inputmode="decimal" name="stock" value="' + e(p.stock) + '"></label>' +
      '<label>Stock mínimo <input type="text" inputmode="decimal" name="stockMinimo" value="' + e(p.stockMinimo) + '"></label>' +
      '<fieldset class="col-2 presentacion"><legend>Presentación de compra (opcional)</legend>' +
      '<label>Nombre <input type="text" name="presNombre" maxlength="30" placeholder="Ej.: Bolsa, Caja, Paquete" value="' + e(pres.nombre) + '"></label>' +
      '<label>Contenido <input type="text" inputmode="decimal" name="presContenido" placeholder="Ej.: 50" value="' + e(pres.contenido) + '"></label>' +
      '<p class="nota">Ejemplo: arroz a granel que se compra en bolsa de 50 kg. En Ingreso de mercadería se escribe cuántas bolsas y su precio, ' +
      'y se calcula el costo por kg.</p></fieldset>' +
      '<label class="check col-2"><input type="checkbox" name="inactivo"' + (p.inactivo ? ' checked' : '') + '> ' +
      '<span>Producto inactivo (dado de baja)<br><small class="nota">No aparece en la caja ni en las búsquedas; se conserva con su historial. ' +
      'Se ve en esta lista con “Mostrar inactivos”.</small></span></label>' +
      '<p class="col-2 nota" id="prod-margen"></p>' +
      '<button type="submit" hidden></button>' +
      '</form>';
  }

  /**
   * Formulario de producto. op.datos = valores iniciales de un producto nuevo (p. ej. el código escaneado
   * y el nombre/precio de un QR); op.alGuardar(producto) se llama después de guardar.
   */
  function abrirFormulario(id, op) {
    op = op || {};
    var existente = id ? DB.producto(id) : null;
    var inicial = existente;
    if (!existente && op.datos) {
      var d = op.datos;
      var cat = d.categoria ? DB.listaCategorias().find(function (c) { return c.activo && c.nombre.toLowerCase() === String(d.categoria).toLowerCase(); }) : null;
      inicial = {
        codigo: d.codigo || '', nombre: d.nombre || '', categoria: cat ? cat.nombre : '', ubicacion: '',
        precioCompra: d.precioCompra ? U.r2(U.num(d.precioCompra)) : '', precioVenta: d.precioVenta ? U.r2(U.num(d.precioVenta)) : '',
        stock: 0, stockMinimo: 5
      };
    }
    U.modal({
      titulo: existente ? 'Editar producto' : 'Nuevo producto',
      html: formulario(inicial),
      alAbrir: function (caja) {
        var f = U.$('form', caja);
        // Producto nuevo con el código ya escaneado: se empieza por el nombre (o el precio si el QR trajo el nombre)
        if (!existente && op.datos && op.datos.codigo) (op.datos.nombre ? f.precioVenta : f.nombre).setAttribute('autofocus', '');
        var granel = function () {
          if (f.granel.checked && f.unidad.value === 'unidad') f.unidad.value = 'kg';
        };
        f.granel.addEventListener('change', granel);
        f.unidad.addEventListener('change', function () { if (f.unidad.value === 'unidad') f.granel.checked = false; });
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
        // Quitar un código alterno (se guarda al pulsar Guardar)
        var chips = U.$('#prod-alternos', caja);
        if (chips) {
          chips.addEventListener('click', function (ev) {
            var b = ev.target.closest('.chip-quitar');
            if (b) chips.removeChild(b.closest('.chip-alterno'));
          });
        }
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (!f.categoria.value) { U.toast('Elija una categoría (puede crearlas en Categorías).', 'error'); return false; }
            var guardado;
            var chips = U.$('#prod-alternos', caja);
            try {
              guardado = DB.guardarProducto({
                codigosAlternos: chips ? U.$$('.chip-alterno', chips).map(function (x) { return x.getAttribute('data-codigo'); }) : undefined,
                id: existente ? existente.id : null,
                codigo: Lector.extraerCodigo(f.codigo.value), nombre: f.nombre.value, categoria: f.categoria.value, ubicacion: f.ubicacion.value,
                precioCompra: f.precioCompra.value, precioVenta: f.precioVenta.value,
                stock: f.stock.value, stockMinimo: f.stockMinimo.value,
                unidad: f.unidad.value, granel: f.granel.checked, inactivo: f.inactivo.checked,
                presentacion: U.num(f.presContenido.value) > 0 ? { nombre: f.presNombre.value, contenido: f.presContenido.value } : null
              });
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            U.toast(existente ? 'Producto actualizado.' : 'Producto creado' + (guardado.codigoInterno && !existente ? ' con código interno ' + guardado.codigo : '') + '.');
            refrescar();
            if (window.Ingresos) Ingresos.refrescarHistorial(); // El historial registra altas, ajustes y cambios de precio
            if (op.alGuardar) op.alGuardar(guardado);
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
        '<p class="col-2"><strong>' + e(p.nombre) + '</strong><br>Stock actual: ' + e(DB.fmtCant(p, p.stock)) + '</p>' +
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
              U.toast('Stock actualizado: ' + r.nombre + ' = ' + DB.fmtCant(r, r.stock));
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            refrescar();
            if (window.Ingresos) Ingresos.refrescarHistorial();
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
      filas: [['Código', 'Nombre', 'Categoría', 'Ubicación', 'Stock', 'Precio compra', 'Precio venta', 'Stock mínimo', 'Stock bajo', 'Valor al costo',
        'Unidad', 'A granel', 'Códigos alternos']]
        .concat(lista.map(function (p) {
          return [p.codigo, p.nombre, p.categoria, p.ubicacion || '', p.stock, p.precioCompra, p.precioVenta, p.stockMinimo,
            p.stock <= p.stockMinimo ? 'Sí' : 'No', U.mul(p.precioCompra, Math.max(p.stock, 0)), DB.unidad(p), p.granel ? 'Sí' : 'No',
            (p.codigosAlternos || []).join(', ')];
        }))
    }]);
  }

  /** Código del lector o del teléfono en la pantalla Productos: abre el producto o crea uno nuevo con ese código. */
  function escaneado(texto, op) {
    op = op || {};
    var codigo = Lector.extraerCodigo(texto);
    if (!codigo) return false;
    // En Productos se encuentran también los inactivos (para poder reactivarlos)
    var p = DB.porCodigo(codigo, true) || (codigo !== String(texto).trim() ? DB.porCodigo(texto, true) : null);
    if (p) {
      Lector.pitar(true);
      abrirFormulario(p.id);
      return true;
    }
    Lector.pitar(false);
    U.toast('Código nuevo: ' + codigo + '. Complete los datos del producto.');
    abrirFormulario(null, { datos: Lector.extraerDatos(texto) });
    return false;
  }

  function iniciar() {
    U.$('#prod-nuevo').addEventListener('click', function () { abrirFormulario(null); });
    U.$('#prod-excel').addEventListener('click', exportar);
    U.$('#prod-codigos').addEventListener('click', function () { App.ir('codigos'); });
    U.$('#prod-buscar').addEventListener('input', render);
    U.$('#prod-categoria').addEventListener('change', render);
    U.$('#prod-solo-bajo').addEventListener('change', render);
    U.$('#prod-inactivos').addEventListener('change', render);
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

  return { iniciar: iniciar, mostrar: refrescar, abrirIngreso: abrirIngreso, abrirFormulario: abrirFormulario, escaneado: escaneado };
})();
