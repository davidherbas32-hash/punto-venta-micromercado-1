/* Pantalla de venta (punto de venta). */
'use strict';

var POS = (function () {
  var carrito = []; // [{productoId, cantidad}] o artículos manuales [{manual: true, mid, nombre, precio, cantidad}]
  var metodo = 'efectivo';
  var categoria = '';
  var resaltado = 0;
  var seleccionado = null; // productoId del ítem elegido en el carrito (Supr lo quita)
  var clienteId = '';
  var LIMITE_GRILLA = 60;
  var SIN_CODIGO = '__sin_codigo'; // Filtro rápido: productos sin código de barras (pan, huevos sueltos…) y a granel

  /** Productos que no se pueden escanear (sin código, código interno G0001…) o que se venden a granel. */
  function sinCodigoDeBarras(p) { return !p.codigo || p.codigoInterno || p.granel; }

  function e(s) { return U.esc(s); }

  /* ---------- Búsqueda y grilla de productos ---------- */
  function filtrados() {
    var q = U.$('#pos-buscar').value.trim().toLowerCase();
    return DB.data.productos.filter(function (p) {
      if (p.inactivo) return false; // Dados de baja (p. ej. importados de MICROMARK): no se venden
      if (categoria === SIN_CODIGO) { if (!sinCodigoDeBarras(p)) return false; } else if (categoria && p.categoria !== categoria) return false;
      if (!q) return true;
      return p.nombre.toLowerCase().indexOf(q) >= 0 ||
        (p.codigo && p.codigo.indexOf(q) >= 0) ||
        p.categoria.toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }

  function renderCategorias() {
    var cats = DB.categorias();
    var sinCodigo = DB.productosActivos().some(sinCodigoDeBarras);
    if (categoria && cats.indexOf(categoria) < 0 && !(categoria === SIN_CODIGO && sinCodigo)) categoria = '';
    U.$('#pos-categorias').innerHTML =
      '<button type="button" class="chip' + (categoria === '' ? ' activo' : '') + '" data-cat="">Todas</button>' +
      cats.map(function (c) {
        return '<button type="button" class="chip' + (categoria === c ? ' activo' : '') + '" data-cat="' + e(c) + '">' + e(c) + '</button>';
      }).join('') +
      (sinCodigo ? '<button type="button" class="chip chip-sin-codigo' + (categoria === SIN_CODIGO ? ' activo' : '') + '" data-cat="' + SIN_CODIGO +
        '" title="Productos sin código de barras (pan, huevos sueltos…) y a granel">Sin código / a granel</button>' : '');
  }

  function renderProductos() {
    var lista = filtrados();
    if (resaltado >= lista.length) resaltado = 0;
    var cont = U.$('#pos-productos');
    if (!lista.length) {
      cont.innerHTML = '<p class="vacio">No se encontraron productos.</p>';
      return;
    }
    var buscando = U.$('#pos-buscar').value.trim() !== '';
    cont.innerHTML = lista.slice(0, LIMITE_GRILLA).map(function (p, i) {
      var clases = ['prod-tarjeta'];
      if (p.stock <= 0) clases.push('agotado');
      else if (p.stock <= p.stockMinimo) clases.push('bajo');
      if (buscando && i === resaltado) clases.push('resaltado');
      return '<button type="button" class="' + clases.join(' ') + '" data-id="' + e(p.id) + '">' +
        '<span class="prod-nombre">' + e(p.nombre) + '</span>' +
        '<span class="prod-precio">' + e(U.fmt(p.precioVenta)) + (p.unidad && p.unidad !== 'unidad' ? '<small>/' + e(DB.unidad(p)) + '</small>' : '') + '</span>' +
        '<span class="prod-stock">Stock: ' + e(DB.fmtCant(p, p.stock)) + (p.ubicacion ? ' · ' + e(p.ubicacion) : '') + '</span>' +
        '</button>';
    }).join('') + (lista.length > LIMITE_GRILLA
      ? '<p class="vacio">Mostrando ' + LIMITE_GRILLA + ' de ' + lista.length + ' productos. Refine la búsqueda.</p>' : '');
  }

  /* ---------- Cliente ---------- */
  function clienteActual() {
    var c = clienteId ? DB.cliente(clienteId) : null;
    return c && c.activo ? c : null;
  }

  function renderClientes() {
    var sel = U.$('#pos-cliente');
    var lista = DB.clientesActivos();
    if (clienteId && !clienteActual()) clienteId = '';
    sel.innerHTML = '<option value="">' + e(DB.CONSUMIDOR_FINAL) + '</option>' +
      lista.map(function (c) {
        return '<option value="' + e(c.id) + '">' + e(DB.nombreCliente(c)) + ' · ' + e(c.documento) + '</option>';
      }).join('');
    sel.value = clienteId;
  }

  /* ---------- Carrito ---------- */
  /** Clave de un ítem del carrito: el id del producto o el id del artículo manual. */
  function clave(it) { return it.manual ? it.mid : it.productoId; }

  function enCarrito(id) {
    return carrito.find(function (it) { return clave(it) === id; });
  }

  /** Nombre y precio de un ítem (producto del catálogo o artículo manual). */
  function datosItem(it) {
    if (it.manual) return { nombre: it.nombre, precio: it.precio, subtotal: U.mul(it.precio, it.cantidad) };
    var p = DB.producto(it.productoId);
    if (!p) return null;
    return {
      nombre: p.nombre, precio: p.precioVenta, producto: p,
      subtotal: it.importe !== undefined ? it.importe : U.mul(p.precioVenta, it.cantidad)
    };
  }

  /**
   * Agrega un producto al carrito. importe = monto fijo de la línea (a granel "por monto", p. ej. Bs 5 de
   * arroz): se conserva exacto aunque la cantidad se redondee a 3 decimales.
   */
  function agregar(id, cantidad, importe) {
    var p = DB.producto(id);
    if (!p) return false;
    cantidad = cantidad || 1;
    var it = enCarrito(id);
    var nueva = U.sumaCant(it ? it.cantidad : 0, cantidad);
    if (nueva > p.stock) {
      U.toast('Stock insuficiente de "' + p.nombre + '" (disponible: ' + DB.fmtCant(p, p.stock) + ').', 'error');
      return false;
    }
    if (it && (it.importe !== undefined || importe !== undefined)) {
      // Se suman los importes (el que no tenía monto fijo vale precio × cantidad)
      it.importe = U.sum([it.importe !== undefined ? it.importe : U.mul(p.precioVenta, it.cantidad),
        importe !== undefined ? importe : U.mul(p.precioVenta, cantidad)]);
    }
    if (it) {
      it.cantidad = nueva;
      // Mover al inicio para que el último agregado quede visible
      carrito.splice(carrito.indexOf(it), 1);
      carrito.unshift(it);
    } else {
      it = { productoId: id, cantidad: nueva };
      if (importe !== undefined) it.importe = U.r2(importe);
      carrito.unshift(it);
    }
    seleccionado = id;
    renderCarrito();
    return true;
  }

  /**
   * Agrega un producto elegido (clic, Enter o escaneo). A granel y sin cantidad indicada (p. ej. "1.5*")
   * se pregunta cuánto: por cantidad (kg, litros…) o por monto ("Bs 5 de arroz").
   */
  function agregarProducto(id, cantidad, explicita) {
    var p = DB.producto(id);
    if (!p) return false;
    if (p.granel && !explicita) { dialogoGranel(p); return true; }
    return agregar(id, cantidad);
  }

  /* ---------- Venta a granel (por peso o medida) ---------- */
  function dialogoGranel(p) {
    var u = DB.unidad(p);
    var rapidos = [['¼', 0.25], ['½', 0.5], ['1', 1], ['2', 2], ['5', 5]];
    var modo = 'cantidad';
    U.modal({
      titulo: '¿Cuántos ' + u + '? — ' + p.nombre,
      ancho: '460px',
      html: '<form class="form-granel" autocomplete="off">' +
        '<p class="nota">Precio: <strong>' + e(U.fmt(p.precioVenta)) + '/' + e(u) + '</strong> · Stock: ' + e(DB.fmtCant(p, p.stock)) + '</p>' +
        '<div class="pestanas granel-modos" role="tablist">' +
        '<button type="button" class="chip activo" data-modo="cantidad" role="tab">Por cantidad (' + e(u) + ')</button>' +
        '<button type="button" class="chip" data-modo="monto" role="tab">Por monto (' + e(U.moneda()) + ')</button></div>' +
        '<div class="granel-cantidad"><label>Cantidad en ' + e(u) + ' <input type="text" inputmode="decimal" name="cantidad" id="granel-cantidad" class="input-grande" placeholder="Ej.: 1.25"></label>' +
        '<div class="granel-rapidos">' + rapidos.map(function (r) {
          return '<button type="button" class="chip" data-cant="' + r[1] + '">' + r[0] + ' ' + e(u) + '</button>';
        }).join('') + '</div></div>' +
        '<div class="granel-monto" hidden><label>Monto a vender (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="monto" id="granel-monto" class="input-grande" placeholder="Ej.: 5"></label></div>' +
        '<p class="granel-calculo" id="granel-calculo"></p>' +
        '<button type="submit" hidden></button></form>',
      alAbrir: function (caja) {
        var f = U.$('form', caja);
        var calculo = function () {
          var out = U.$('#granel-calculo');
          if (modo === 'monto') {
            var m = U.r2(U.num(f.monto.value));
            out.textContent = m > 0 ? U.r3(m / p.precioVenta).toFixed(3) + ' ' + u + ' = ' + U.fmt(m) : '';
          } else {
            var c = U.r3(U.num(f.cantidad.value));
            out.textContent = c > 0 ? c.toFixed(3) + ' ' + u + ' × ' + U.fmt(p.precioVenta) + '/' + u + ' = ' + U.fmt(U.mul(p.precioVenta, c)) : '';
          }
        };
        f.cantidad.addEventListener('input', calculo);
        f.monto.addEventListener('input', calculo);
        U.$('.granel-modos', caja).addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-modo]');
          if (!b) return;
          modo = b.getAttribute('data-modo');
          U.$$('.granel-modos .chip', caja).forEach(function (x) { x.classList.toggle('activo', x === b); });
          U.$('.granel-cantidad', caja).hidden = modo !== 'cantidad';
          U.$('.granel-monto', caja).hidden = modo !== 'monto';
          (modo === 'monto' ? f.monto : f.cantidad).focus();
          calculo();
        });
        U.$('.granel-rapidos', caja).addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-cant]');
          if (!b) return;
          f.cantidad.value = b.getAttribute('data-cant');
          calculo();
          U.$('.modal-pie .btn.primario', caja).click(); // Un clic: se agrega
        });
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Agregar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            var ok;
            if (modo === 'monto') {
              var monto = U.r2(U.num(f.monto.value));
              var cm = U.r3(monto / p.precioVenta);
              if (monto <= 0 || cm <= 0) { U.toast('Escriba el monto a vender.', 'error'); f.monto.focus(); return false; }
              ok = agregar(p.id, cm, monto);
            } else {
              var c = U.r3(U.num(f.cantidad.value));
              if (c <= 0) { U.toast('Escriba la cantidad en ' + u + '.', 'error'); f.cantidad.focus(); return false; }
              ok = agregar(p.id, c);
            }
            if (!ok) return false;
          }
        }
      ],
      alCerrar: function () { U.$('#pos-buscar').focus(); }
    });
  }

  function fijarCantidad(id, cantidad) {
    var it = enCarrito(id);
    var p = it && !it.manual ? DB.producto(id) : null;
    if (!it || (!it.manual && !p)) return;
    cantidad = U.r3(cantidad);
    if (cantidad <= 0) {
      quitar(id);
      return;
    }
    it.importe = undefined; // Al cambiar la cantidad a mano el importe vuelve a ser precio × cantidad
    if (p && cantidad > p.stock) {
      U.toast('Stock insuficiente de "' + p.nombre + '" (disponible: ' + DB.fmtCant(p, p.stock) + ').', 'error');
      cantidad = p.stock;
    }
    it.cantidad = cantidad;
    renderCarrito();
  }

  function quitar(id) {
    var i = carrito.findIndex(function (it) { return clave(it) === id; });
    if (i < 0) return;
    carrito.splice(i, 1);
    // Queda elegido el ítem siguiente (o el anterior si era el último)
    var sig = carrito[i] || carrito[i - 1];
    seleccionado = sig ? clave(sig) : null;
    renderCarrito();
  }

  /** Quita el ítem elegido del carrito (tecla Supr). */
  function quitarSeleccionado() {
    if (!carrito.length) return;
    if (!seleccionado || !enCarrito(seleccionado)) seleccionado = clave(carrito[0]);
    var d = datosItem(enCarrito(seleccionado));
    quitar(seleccionado);
    if (d) U.toast('Quitado: ' + d.nombre);
  }

  /** Mueve la selección del carrito (+1 abajo, -1 arriba). */
  function moverSeleccion(paso) {
    if (!carrito.length) return;
    var i = carrito.findIndex(function (it) { return clave(it) === seleccionado; });
    i = i < 0 ? 0 : (i + paso + carrito.length) % carrito.length;
    seleccionado = clave(carrito[i]);
    renderCarrito();
    var el = U.$('#pos-carrito .item.seleccionado');
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }

  function vaciar() {
    carrito = [];
    seleccionado = null;
    clienteId = '';
    U.$('#pos-cliente').value = '';
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    if (metodo === 'credito') fijarMetodo('efectivo');
    renderCarrito();
  }

  /** Limpia todo (tecla Esc), con confirmación si el carrito tiene productos. */
  function limpiarTodo() {
    if (!carrito.length) {
      U.$('#pos-buscar').value = '';
      renderProductos();
      return;
    }
    if (!confirm('¿Limpiar todo el carrito? Se quitarán ' + carrito.length + ' producto(s).')) return;
    vaciar();
    U.$('#pos-buscar').value = '';
    renderProductos();
    U.$('#pos-buscar').focus();
  }

  /** Calcula subtotal, descuento y total del carrito actual. */
  function calcular() {
    var lineas = carrito.map(function (it) {
      var d = datosItem(it);
      return d ? d.subtotal : 0;
    });
    var subtotal = U.sum(lineas);
    var dVal = U.num(U.$('#pos-descuento').value);
    var tipo = U.$('#pos-descuento-tipo').value;
    var descuento = tipo === 'porc' ? U.r2(subtotal * Math.min(Math.max(dVal, 0), 100) / 100) : U.r2(Math.max(dVal, 0));
    if (descuento > subtotal) descuento = subtotal;
    var total = U.sub(subtotal, descuento);
    var txtRecibido = U.$('#pos-recibido').value.trim();
    var recibido = txtRecibido === '' ? total : U.r2(U.num(txtRecibido));
    return { subtotal: subtotal, descuento: descuento, total: total, recibido: recibido, cambio: U.sub(recibido, total) };
  }

  function renderCarrito() {
    // Limpiar productos que ya no existen
    carrito = carrito.filter(function (it) { return it.manual || DB.producto(it.productoId); });
    if (seleccionado && !enCarrito(seleccionado)) seleccionado = carrito.length ? clave(carrito[0]) : null;
    var cont = U.$('#pos-carrito');
    if (!carrito.length) {
      cont.innerHTML = '<p class="vacio">El carrito está vacío.<br><small>Escanee un código o haga clic en un producto.</small></p>';
    } else {
      cont.innerHTML = carrito.map(function (it) {
        var d = datosItem(it);
        var id = clave(it);
        var sel = id === seleccionado;
        return '<div class="item' + (sel ? ' seleccionado' : '') + (it.manual ? ' item-manual' : '') + '" data-id="' + e(id) + '"' + (sel ? ' aria-selected="true"' : '') + '>' +
          '<div class="item-info"><span class="item-nombre" title="' + e(d.nombre) + '">' + e(d.nombre) + '</span>' +
          '<span class="item-precio">' + (it.manual ? '<span class="badge aviso">manual</span> ' : '') +
          (d.producto && d.producto.granel
            ? e(DB.fmtCant(d.producto, it.cantidad) + ' × ' + U.fmt(d.precio) + '/' + DB.unidad(d.producto))
            : e(U.fmt(d.precio)) + ' c/u') + '</span></div>' +
          '<div class="item-cant">' +
          '<button type="button" class="btn-cant" data-acc="menos" aria-label="Disminuir">−</button>' +
          '<input type="text" inputmode="decimal" class="input-cant' + (d.producto && d.producto.granel ? ' cant-granel' : '') + '" value="' +
          e(d.producto && d.producto.granel ? U.r3(it.cantidad).toFixed(3) : U.fmtCant(it.cantidad)) + '" aria-label="Cantidad">' +
          '<button type="button" class="btn-cant" data-acc="mas" aria-label="Aumentar">+</button>' +
          '</div>' +
          '<div class="item-sub">' + e(U.fmt(d.subtotal)) + '</div>' +
          '<button type="button" class="btn-quitar" data-acc="quitar" aria-label="Quitar" title="Quitar">✕</button>' +
          '</div>';
      }).join('');
    }
    U.$('#pos-quitar').disabled = !carrito.length;
    U.$('#pos-vaciar').disabled = !carrito.length;
    renderTotales();
  }

  function renderTotales() {
    var t = calcular();
    U.$('#pos-factura').textContent = 'Factura N° ' + String(DB.proximoNumero()).padStart(6, '0');
    U.$('#pos-subtotal').textContent = U.fmt(t.subtotal);
    U.$('#pos-total').textContent = U.fmt(t.total);
    var cambio = U.$('#pos-cambio');
    cambio.textContent = U.fmt(t.cambio);
    cambio.classList.toggle('negativo', t.cambio < 0);
    U.$('#pos-efectivo').hidden = metodo !== 'efectivo';

    // Información de crédito del cliente
    var infoCred = U.$('#pos-credito');
    var cli = clienteActual();
    var creditoOk = true;
    if (metodo === 'credito') {
      infoCred.hidden = false;
      if (!cli) {
        creditoOk = false;
        infoCred.className = 'info-credito error';
        infoCred.textContent = 'Para vender a crédito elija un cliente registrado.';
      } else {
        var disp = DB.creditoDisponible(cli);
        creditoOk = t.total <= disp;
        infoCred.className = 'info-credito' + (creditoOk ? '' : ' error');
        infoCred.textContent = 'Crédito de ' + DB.nombreCliente(cli) + ': disponible ' + U.fmt(disp) +
          ' (límite ' + U.fmt(cli.limiteCredito) + ', deuda ' + U.fmt(cli.creditoUsado) + ')' +
          (creditoOk ? '' : ' — el total supera el crédito disponible.');
      }
    } else {
      infoCred.hidden = true;
    }

    var btn = U.$('#pos-cobrar');
    btn.disabled = !carrito.length || !creditoOk;
    btn.textContent = carrito.length ? 'COBRAR ' + U.fmt(t.total) + ' (F1)' : 'COBRAR (F1)';
    var aviso = U.$('#pos-aviso-caja');
    var cajaAbierta = !!DB.cajaAbierta();
    aviso.hidden = cajaAbierta;
    aviso.innerHTML = 'Su caja está cerrada. Debe abrirla antes de vender. <a href="#caja">Abrir caja</a>';
    if (!cajaAbierta) btn.disabled = true;
    if (window.Telefono) Telefono.cambio(); // El teléfono de la cajera ve el carrito
  }

  function renderBilletes() {
    var vals = [10, 20, 50, 100, 200];
    U.$('#pos-billetes').innerHTML = '<button type="button" class="chip" data-billete="exacto">Exacto</button>' +
      vals.map(function (v) {
        return '<button type="button" class="chip" data-billete="' + v + '">' + e(U.moneda()) + ' ' + v + '</button>';
      }).join('');
  }

  /* ---------- Cobro ---------- */
  /** Registra la venta (F1, botón COBRAR o COBRAR en el teléfono). Devuelve { venta } o { error }. */
  function cobrar() {
    var fallo = function (msg, campo) {
      U.toast(msg, 'error');
      if (campo) U.$(campo).focus();
      return { error: msg };
    };
    if (U.modalAbierto()) return { error: 'Hay una ventana abierta en la computadora.' };
    if (!DB.cajaAbierta()) return fallo('Debe abrir su caja antes de vender.');
    if (!carrito.length) return fallo('Agregue productos al carrito antes de cobrar.', '#pos-buscar');
    var t = calcular();
    if (metodo === 'efectivo' && t.recibido < t.total) return fallo('El monto recibido es menor al total.', '#pos-recibido');
    var venta;
    try {
      venta = DB.registrarVenta(carrito.map(function (it) {
        return it.manual ? { manual: true, nombre: it.nombre, precio: it.precio, cantidad: it.cantidad }
          : { productoId: it.productoId, cantidad: it.cantidad, importe: it.importe };
      }), {
        metodo: metodo, descuento: t.descuento, recibido: t.recibido, clienteId: clienteActual() ? clienteId : null
      });
    } catch (err) {
      return fallo(err.message);
    }
    carrito = [];
    seleccionado = null;
    clienteId = '';
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    fijarMetodo('efectivo');
    refrescar();
    App.actualizarEstado();
    U.toast('Factura N° ' + Ticket.numero(venta) + ' registrada.', 'ok');
    var titulo = 'Venta registrada' + (venta.metodo === 'efectivo' ? ' — Cambio: ' + U.fmt(venta.cambio) : '');
    U.modal({
      titulo: titulo,
      ancho: '420px',
      html: '<div class="ticket-previa ticket-venta-nueva">' + Ticket.html(venta) + '</div>',
      botones: [
        { texto: 'Nueva venta (Esc)', clase: '' },
        { texto: '🖨 Imprimir ticket', clase: 'primario', accion: function () { Ticket.imprimir(venta); return false; } }
      ],
      alCerrar: function () { U.$('#pos-buscar').focus(); }
    });
    return { venta: venta };
  }

  function fijarMetodo(m) {
    metodo = m;
    U.$$('.metodo').forEach(function (b) {
      var act = b.getAttribute('data-metodo') === m;
      b.classList.toggle('activo', act);
      b.setAttribute('aria-checked', act ? 'true' : 'false');
    });
    renderTotales();
  }

  /* ---------- Lector de códigos ---------- */
  /** "3*" (o "1.5*") al inicio: cantidad con multiplicador. Devuelve { cantidad, resto } o null. */
  function multiplicador(texto) { return Lector.multiplicador(texto); }

  var codigoNoEncontrado = ''; // Último código escaneado que no existe (para "Agregar como artículo manual")

  function avisoLector(msg, codigo) {
    var el = U.$('#pos-aviso-lector');
    el.textContent = msg || '';
    el.hidden = !msg;
    codigoNoEncontrado = msg && codigo ? codigo : '';
    U.$('#pos-aviso-manual').hidden = !codigoNoEncontrado || !DB.permiteManual();
  }

  /* ---------- Artículo manual (fuera del catálogo) ---------- */
  /** Abre el formulario para agregar un artículo que no está en el catálogo (F4). */
  function articuloManual(descripcion) {
    if (!DB.permiteManual()) {
      U.toast('Los artículos manuales están desactivados por el administrador.', 'error');
      return;
    }
    if (U.modalAbierto()) return;
    U.modal({
      titulo: 'Artículo manual',
      ancho: '440px',
      html: '<form class="form-grid form-manual" autocomplete="off">' +
        '<p class="col-2 nota">Para vender algo que no está en el catálogo. No descuenta stock y no tiene costo ' +
        '(en los reportes su ganancia cuenta como 0).</p>' +
        '<label class="col-2">Descripción * <input type="text" name="nombre" id="manual-nombre" maxlength="80" value="' + e(descripcion || '') + '"></label>' +
        '<label>Precio unitario * <input type="text" inputmode="decimal" name="precio" id="manual-precio"></label>' +
        '<label>Cantidad <input type="text" inputmode="decimal" name="cantidad" id="manual-cantidad" value="1"></label>' +
        '<button type="submit" hidden></button></form>',
      alAbrir: function (caja) {
        // Con la descripción ya escrita (código no encontrado) se empieza por el precio
        if (descripcion) setTimeout(function () { var x = U.$('[name=precio]', caja); if (x) x.focus(); }, 40);
      },
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Agregar al carrito', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            var nombre = f.nombre.value.trim();
            var precio = U.r2(U.num(f.precio.value));
            var cantidad = U.r3(U.num(f.cantidad.value || '1'));
            if (!nombre) { U.toast('Escriba la descripción del artículo.', 'error'); f.nombre.focus(); return false; }
            if (precio <= 0) { U.toast('El precio debe ser mayor a 0.', 'error'); f.precio.focus(); return false; }
            if (cantidad <= 0) { U.toast('La cantidad debe ser mayor a 0.', 'error'); f.cantidad.focus(); return false; }
            var it = { manual: true, mid: 'm' + U.uid(), nombre: nombre, precio: precio, cantidad: cantidad };
            carrito.unshift(it);
            seleccionado = it.mid;
            avisoLector('');
            renderCarrito();
            U.toast('Artículo manual agregado: ' + nombre);
          }
        }
      ],
      alCerrar: function () { U.$('#pos-buscar').focus(); }
    });
  }

  /** Muestra u oculta el botón ARTÍCULO MANUAL según la configuración. */
  function renderManual() {
    U.$('#pos-manual').hidden = !DB.permiteManual();
    if (!DB.permiteManual()) {
      U.$('#pos-aviso-manual').hidden = true;
      // Si el administrador lo desactivó con artículos manuales en el carrito, se quitan
      var antes = carrito.length;
      carrito = carrito.filter(function (it) { return !it.manual; });
      if (carrito.length !== antes) U.toast('Se quitaron los artículos manuales: el administrador los desactivó.', 'error');
    }
  }

  function buscarCodigo(texto) {
    var codigo = Lector.extraerCodigo(texto);
    return { codigo: codigo, producto: DB.porCodigo(codigo) || (codigo !== texto.trim() ? DB.porCodigo(texto) : null) };
  }

  /**
   * Código recibido del lector (llamado por Lector). `prefijo` es lo que había escrito en el
   * buscador antes de escanear (p. ej. "3*" para agregar 3 unidades).
   * op.remoto = viene del teléfono (no toca el buscador ni el foco); op.cantidad = cantidad fija.
   */
  function escaneado(texto, prefijo, op) {
    op = op || {};
    var o = DB.lector();
    var input = U.$('#pos-buscar');
    var mult = o.multiplicador ? multiplicador(prefijo) : null;
    var cantidad = op.cantidad > 0 ? U.r3(op.cantidad) : mult && !mult.resto ? mult.cantidad : 1;
    var r = buscarCodigo(texto);
    if (!op.remoto) input.value = '';
    resaltado = 0;
    if (!r.producto) {
      var msg = 'Código no encontrado: ' + (r.codigo || texto.trim());
      avisoLector(msg, r.codigo || texto.trim());
      U.toast(msg, 'error');
      Lector.pitar(false);
      renderProductos();
      if (!op.remoto) input.focus();
      return false;
    }
    avisoLector('');
    var ok = true;
    if (o.autoAgregar) {
      ok = agregarProducto(r.producto.id, cantidad, !!(mult && !mult.resto) || (op.cantidad > 0 && op.cantidad !== 1));
    } else {
      // Sin agregar automáticamente: el código queda en el buscador (Enter lo agrega)
      input.value = (cantidad !== 1 ? U.fmtCant(cantidad) + '*' : '') + r.codigo;
    }
    Lector.pitar(ok);
    renderProductos();
    if (!op.remoto) input.focus();
    return ok;
  }

  /** ¿Está abierto el ticket de la venta recién registrada? (un escaneo lo cierra) */
  function ticketAbierto() { return U.modalAbierto() && !!U.$('#modal .ticket-venta-nueva'); }

  /* ---------- Eventos ---------- */
  function procesarEnter() {
    var input = U.$('#pos-buscar');
    var texto = input.value.trim();
    if (!texto) return;
    var cantidad = 1;
    var mult = DB.lector().activo && DB.lector().multiplicador ? multiplicador(texto) : null;
    if (mult && mult.resto) { cantidad = mult.cantidad; texto = mult.resto.trim(); }
    // 1) Coincidencia exacta de código de barras (lectores USB envían Enter)
    var p = DB.lector().activo ? buscarCodigo(texto).producto : DB.porCodigo(texto);
    if (!p) {
      // 2) Primer resultado (o el resaltado) de la búsqueda
      var lista = filtrados();
      p = lista[resaltado] || lista[0] || null;
    }
    if (!p) {
      U.toast('No se encontró ningún producto para "' + texto + '".', 'error');
      input.select();
      return;
    }
    agregarProducto(p.id, cantidad, !!(mult && mult.resto));
    avisoLector('');
    input.value = '';
    resaltado = 0;
    renderProductos();
    input.focus();
  }

  /** ¿El foco está en un campo de texto con contenido (donde Supr/flechas deben editar el texto)? */
  function editandoTexto() {
    var a = document.activeElement;
    if (!a) return false;
    if (a.tagName === 'SELECT' || a.tagName === 'TEXTAREA') return true;
    if (a.tagName !== 'INPUT') return false;
    if (a.id === 'pos-buscar') return a.value !== '';
    return true;
  }

  /**
   * Atajos propios de la pantalla de venta (llamado desde App con la vista Venta activa y sin modal).
   * Devuelve true si atendió la tecla.
   */
  function tecla(ev) {
    if (ev.key === 'Delete') {
      if (editandoTexto()) return false;
      quitarSeleccionado();
      return true;
    }
    if (ev.key === 'Escape') {
      if (ev.defaultPrevented) return false;
      limpiarTodo();
      return true;
    }
    if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && !editandoTexto()) {
      if (!carrito.length) return false;
      moverSeleccion(ev.key === 'ArrowDown' ? 1 : -1);
      return true;
    }
    return false;
  }

  function iniciar() {
    var buscar = U.$('#pos-buscar');
    buscar.addEventListener('input', function () { resaltado = 0; renderProductos(); });
    buscar.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        procesarEnter();
      } else if ((ev.key === 'ArrowDown' || ev.key === 'ArrowUp') && buscar.value.trim() !== '') {
        var n = Math.min(filtrados().length, LIMITE_GRILLA);
        if (!n) return;
        ev.preventDefault();
        resaltado = (resaltado + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n;
        renderProductos();
        var r = U.$('#pos-productos .prod-tarjeta.resaltado');
        if (r && r.scrollIntoView) r.scrollIntoView({ block: 'nearest' });
      } else if (ev.key === 'Escape' && buscar.value !== '') {
        // Primer Esc: limpia la búsqueda. Con la búsqueda vacía, Esc limpia el carrito.
        ev.preventDefault();
        buscar.value = '';
        renderProductos();
      }
    });

    U.$('#pos-categorias').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-cat]');
      if (!b) return;
      categoria = b.getAttribute('data-cat');
      renderCategorias();
      renderProductos();
    });

    U.$('#pos-productos').addEventListener('click', function (ev) {
      var b = ev.target.closest('.prod-tarjeta');
      if (!b) return;
      agregarProducto(b.getAttribute('data-id'), 1, false);
    });

    var cont = U.$('#pos-carrito');
    cont.addEventListener('click', function (ev) {
      var fila = ev.target.closest('.item');
      if (!fila) return;
      var id = fila.getAttribute('data-id');
      var b = ev.target.closest('[data-acc]');
      if (!b) {
        // Clic en la fila: elegirla
        if (seleccionado !== id) { seleccionado = id; renderCarrito(); }
        return;
      }
      var it = enCarrito(id);
      if (!it) return;
      seleccionado = id;
      var acc = b.getAttribute('data-acc');
      if (acc === 'mas') { if (it.manual) fijarCantidad(id, U.r3(it.cantidad + 1)); else agregar(id, 1); }
      else if (acc === 'menos') fijarCantidad(id, U.r3(it.cantidad - 1));
      else if (acc === 'quitar') quitar(id);
    });
    cont.addEventListener('change', function (ev) {
      if (!ev.target.classList.contains('input-cant')) return;
      var id = ev.target.closest('.item').getAttribute('data-id');
      seleccionado = id;
      fijarCantidad(id, U.num(ev.target.value));
    });
    cont.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.classList.contains('input-cant')) {
        ev.target.blur();
        U.$('#pos-buscar').focus();
      }
    });

    U.$('#pos-quitar').addEventListener('click', quitarSeleccionado);
    U.$('#pos-manual').addEventListener('click', function () { articuloManual(''); });
    U.$('#pos-aviso-manual').addEventListener('click', function () { articuloManual(codigoNoEncontrado); });
    U.$('#pos-vaciar').addEventListener('click', limpiarTodo);
    U.$('#pos-cliente').addEventListener('change', function () {
      clienteId = U.$('#pos-cliente').value;
      renderTotales();
      Lector.reenfocar(true);
    });
    U.$('#pos-descuento').addEventListener('input', renderTotales);
    U.$('#pos-descuento-tipo').addEventListener('change', renderTotales);
    U.$('#pos-recibido').addEventListener('input', renderTotales);
    U.$('#pos-recibido').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); cobrar(); }
    });
    U.$$('.metodo').forEach(function (b) {
      b.addEventListener('click', function () { fijarMetodo(b.getAttribute('data-metodo')); });
    });
    U.$('#pos-billetes').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-billete]');
      if (!b) return;
      var v = b.getAttribute('data-billete');
      U.$('#pos-recibido').value = v === 'exacto' ? calcular().total.toFixed(2) : v;
      renderTotales();
    });
    U.$('#pos-cobrar').addEventListener('click', cobrar);
  }

  function refrescar() {
    renderManual();
    renderBilletes();
    renderCategorias();
    renderProductos();
    renderClientes();
    renderCarrito();
  }

  function mostrar() {
    refrescar();
    setTimeout(function () { U.$('#pos-buscar').focus(); }, 0);
  }

  /** Vacía el carrito sin preguntar (al cerrar sesión). */
  function limpiar() {
    carrito = [];
    seleccionado = null;
    clienteId = '';
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    U.$('#pos-buscar').value = '';
    fijarMetodo('efectivo');
  }

  function tieneItems() { return carrito.length > 0; }

  /** Carrito para el teléfono de la cajera: líneas con cantidad, unidad y subtotal (texto), total y método. */
  function resumen() {
    var items = [];
    carrito.forEach(function (it) {
      var d = datosItem(it);
      if (!d) return;
      var p = d.producto;
      items.push({
        nombre: d.nombre,
        cantidad: p && p.granel ? U.r3(it.cantidad).toFixed(3) : U.fmtCant(it.cantidad),
        unidad: p ? DB.unidad(p) : 'u.',
        subtotal: U.fmt(d.subtotal)
      });
    });
    var t = calcular();
    return { items: items, total: U.fmt(t.total), metodo: metodo };
  }

  /** Quita el último producto agregado (botón del teléfono). Devuelve su nombre o ''. */
  function quitarUltimo() {
    if (!carrito.length) return '';
    var d = datosItem(carrito[0]);
    quitar(clave(carrito[0])); // El último agregado está primero
    return d ? d.nombre : 'producto';
  }

  /** Vacía el carrito sin preguntar (el teléfono ya lo confirmó). Devuelve cuántas líneas quitó. */
  function vaciarRemoto() {
    var n = carrito.length;
    if (n) vaciar();
    return n;
  }

  return {
    iniciar: iniciar, mostrar: mostrar, cobrar: cobrar, refrescar: refrescar,
    limpiar: limpiar, tieneItems: tieneItems, tecla: tecla, resumen: resumen, quitarUltimo: quitarUltimo, vaciarRemoto: vaciarRemoto,
    escaneado: escaneado, ticketAbierto: ticketAbierto, articuloManual: articuloManual
  };
})();
