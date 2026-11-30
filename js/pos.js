/* Pantalla de venta (punto de venta). */
'use strict';

var POS = (function () {
  var carrito = []; // [{productoId, cantidad}]
  var metodo = 'efectivo';
  var categoria = '';
  var resaltado = 0;
  var LIMITE_GRILLA = 60;

  function e(s) { return U.esc(s); }

  /* ---------- Búsqueda y grilla de productos ---------- */
  function filtrados() {
    var q = U.$('#pos-buscar').value.trim().toLowerCase();
    return DB.data.productos.filter(function (p) {
      if (categoria && p.categoria !== categoria) return false;
      if (!q) return true;
      return p.nombre.toLowerCase().indexOf(q) >= 0 ||
        (p.codigo && p.codigo.indexOf(q) >= 0) ||
        p.categoria.toLowerCase().indexOf(q) >= 0;
    }).sort(function (a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  }

  function renderCategorias() {
    var cats = DB.categorias();
    if (categoria && cats.indexOf(categoria) < 0) categoria = '';
    U.$('#pos-categorias').innerHTML =
      '<button type="button" class="chip' + (categoria === '' ? ' activo' : '') + '" data-cat="">Todas</button>' +
      cats.map(function (c) {
        return '<button type="button" class="chip' + (categoria === c ? ' activo' : '') + '" data-cat="' + e(c) + '">' + e(c) + '</button>';
      }).join('');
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
        '<span class="prod-precio">' + e(U.fmt(p.precioVenta)) + '</span>' +
        '<span class="prod-stock">Stock: ' + e(U.fmtCant(p.stock)) + '</span>' +
        '</button>';
    }).join('') + (lista.length > LIMITE_GRILLA
      ? '<p class="vacio">Mostrando ' + LIMITE_GRILLA + ' de ' + lista.length + ' productos. Refine la búsqueda.</p>' : '');
  }

  /* ---------- Carrito ---------- */
  function enCarrito(id) {
    return carrito.find(function (it) { return it.productoId === id; });
  }

  function agregar(id, cantidad) {
    var p = DB.producto(id);
    if (!p) return;
    cantidad = cantidad || 1;
    var it = enCarrito(id);
    var nueva = U.r3((it ? it.cantidad : 0) + cantidad);
    if (nueva > p.stock) {
      U.toast('Stock insuficiente de "' + p.nombre + '" (disponible: ' + U.fmtCant(p.stock) + ').', 'error');
      return;
    }
    if (it) {
      it.cantidad = nueva;
      // Mover al inicio para que el último agregado quede visible
      carrito.splice(carrito.indexOf(it), 1);
      carrito.unshift(it);
    } else {
      carrito.unshift({ productoId: id, cantidad: nueva });
    }
    renderCarrito();
  }

  function fijarCantidad(id, cantidad) {
    var it = enCarrito(id);
    var p = DB.producto(id);
    if (!it || !p) return;
    cantidad = U.r3(cantidad);
    if (cantidad <= 0) {
      quitar(id);
      return;
    }
    if (cantidad > p.stock) {
      U.toast('Stock insuficiente de "' + p.nombre + '" (disponible: ' + U.fmtCant(p.stock) + ').', 'error');
      cantidad = p.stock;
    }
    it.cantidad = cantidad;
    renderCarrito();
  }

  function quitar(id) {
    carrito = carrito.filter(function (it) { return it.productoId !== id; });
    renderCarrito();
  }

  function vaciar() {
    carrito = [];
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    renderCarrito();
  }

  /** Calcula subtotal, descuento y total del carrito actual. */
  function calcular() {
    var lineas = carrito.map(function (it) {
      var p = DB.producto(it.productoId);
      return p ? U.mul(p.precioVenta, it.cantidad) : 0;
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
    carrito = carrito.filter(function (it) { return DB.producto(it.productoId); });
    var cont = U.$('#pos-carrito');
    if (!carrito.length) {
      cont.innerHTML = '<p class="vacio">El carrito está vacío.<br><small>Escanee un código o haga clic en un producto.</small></p>';
    } else {
      cont.innerHTML = carrito.map(function (it) {
        var p = DB.producto(it.productoId);
        return '<div class="item" data-id="' + e(p.id) + '">' +
          '<div class="item-info"><span class="item-nombre">' + e(p.nombre) + '</span>' +
          '<span class="item-precio">' + e(U.fmt(p.precioVenta)) + ' c/u</span></div>' +
          '<div class="item-cant">' +
          '<button type="button" class="btn-cant" data-acc="menos" aria-label="Disminuir">−</button>' +
          '<input type="text" inputmode="decimal" class="input-cant" value="' + e(U.fmtCant(it.cantidad)) + '" aria-label="Cantidad">' +
          '<button type="button" class="btn-cant" data-acc="mas" aria-label="Aumentar">+</button>' +
          '</div>' +
          '<div class="item-sub">' + e(U.fmt(U.mul(p.precioVenta, it.cantidad))) + '</div>' +
          '<button type="button" class="btn-quitar" data-acc="quitar" aria-label="Quitar" title="Quitar">✕</button>' +
          '</div>';
      }).join('');
    }
    renderTotales();
  }

  function renderTotales() {
    var t = calcular();
    U.$('#pos-subtotal').textContent = U.fmt(t.subtotal);
    U.$('#pos-total').textContent = U.fmt(t.total);
    var cambio = U.$('#pos-cambio');
    cambio.textContent = U.fmt(t.cambio);
    cambio.classList.toggle('negativo', t.cambio < 0);
    U.$('#pos-efectivo').hidden = metodo !== 'efectivo';
    U.$('#pos-cobrar').disabled = !carrito.length;
    U.$('#pos-cobrar').textContent = carrito.length ? 'Cobrar ' + U.fmt(t.total) + ' (F9)' : 'Cobrar (F9)';
    var aviso = U.$('#pos-aviso-caja');
    var cajaAbierta = !!DB.cajaAbierta();
    aviso.hidden = cajaAbierta;
    aviso.innerHTML = 'Su caja está cerrada. Debe abrirla antes de vender. <a href="#caja">Abrir caja</a>';
    if (!cajaAbierta) U.$('#pos-cobrar').disabled = true;
  }

  function renderBilletes() {
    var vals = [10, 20, 50, 100, 200];
    U.$('#pos-billetes').innerHTML = '<button type="button" class="chip" data-billete="exacto">Exacto</button>' +
      vals.map(function (v) {
        return '<button type="button" class="chip" data-billete="' + v + '">' + e(U.moneda()) + ' ' + v + '</button>';
      }).join('');
  }

  /* ---------- Cobro ---------- */
  function cobrar() {
    if (U.modalAbierto()) return;
    if (!DB.cajaAbierta()) {
      U.toast('Debe abrir su caja antes de vender.', 'error');
      return;
    }
    if (!carrito.length) {
      U.toast('Agregue productos al carrito antes de cobrar.', 'error');
      U.$('#pos-buscar').focus();
      return;
    }
    var t = calcular();
    if (metodo === 'efectivo' && t.recibido < t.total) {
      U.toast('El monto recibido es menor al total.', 'error');
      U.$('#pos-recibido').focus();
      return;
    }
    var venta;
    try {
      venta = DB.registrarVenta(carrito.slice(), {
        metodo: metodo, descuento: t.descuento, recibido: t.recibido
      });
    } catch (err) {
      U.toast(err.message, 'error');
      return;
    }
    carrito = [];
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    fijarMetodo('efectivo');
    refrescar();
    App.actualizarEstado();
    U.toast('Venta N° ' + Ticket.numero(venta) + ' registrada.', 'ok');
    var titulo = 'Venta registrada' + (venta.metodo === 'efectivo' ? ' — Cambio: ' + U.fmt(venta.cambio) : '');
    U.modal({
      titulo: titulo,
      ancho: '420px',
      html: '<div class="ticket-previa">' + Ticket.html(venta) + '</div>',
      botones: [
        { texto: 'Nueva venta (Esc)', clase: '' },
        { texto: '🖨 Imprimir ticket', clase: 'primario', accion: function () { Ticket.imprimir(venta); return false; } }
      ],
      alCerrar: function () { U.$('#pos-buscar').focus(); }
    });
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

  /* ---------- Eventos ---------- */
  function procesarEnter() {
    var input = U.$('#pos-buscar');
    var texto = input.value.trim();
    if (!texto) return;
    // 1) Coincidencia exacta de código de barras (lectores USB envían Enter)
    var p = DB.porCodigo(texto);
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
    agregar(p.id, 1);
    input.value = '';
    resaltado = 0;
    renderProductos();
    input.focus();
  }

  function iniciar() {
    var buscar = U.$('#pos-buscar');
    buscar.addEventListener('input', function () { resaltado = 0; renderProductos(); });
    buscar.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        procesarEnter();
      } else if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
        var n = Math.min(filtrados().length, LIMITE_GRILLA);
        if (!n) return;
        ev.preventDefault();
        resaltado = (resaltado + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n;
        renderProductos();
      } else if (ev.key === 'Escape') {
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
      agregar(b.getAttribute('data-id'), 1);
    });

    var cont = U.$('#pos-carrito');
    cont.addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var id = b.closest('.item').getAttribute('data-id');
      var it = enCarrito(id);
      if (!it) return;
      var acc = b.getAttribute('data-acc');
      if (acc === 'mas') agregar(id, 1);
      else if (acc === 'menos') fijarCantidad(id, U.r3(it.cantidad - 1));
      else if (acc === 'quitar') quitar(id);
    });
    cont.addEventListener('change', function (ev) {
      if (!ev.target.classList.contains('input-cant')) return;
      var id = ev.target.closest('.item').getAttribute('data-id');
      fijarCantidad(id, U.num(ev.target.value));
    });
    cont.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && ev.target.classList.contains('input-cant')) {
        ev.target.blur();
        U.$('#pos-buscar').focus();
      }
    });

    U.$('#pos-vaciar').addEventListener('click', function () {
      if (!carrito.length) return;
      if (confirm('¿Vaciar el carrito?')) vaciar();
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
    renderBilletes();
    renderCategorias();
    renderProductos();
    renderCarrito();
  }

  function mostrar() {
    refrescar();
    setTimeout(function () { U.$('#pos-buscar').focus(); }, 0);
  }

  /** Vacía el carrito sin preguntar (al cerrar sesión). */
  function limpiar() {
    carrito = [];
    U.$('#pos-descuento').value = '';
    U.$('#pos-recibido').value = '';
    U.$('#pos-buscar').value = '';
    metodo = 'efectivo';
  }

  function tieneItems() { return carrito.length > 0; }

  return {
    iniciar: iniciar, mostrar: mostrar, cobrar: cobrar, refrescar: refrescar,
    limpiar: limpiar, tieneItems: tieneItems
  };
})();
