/* Caja: apertura con monto inicial y cierre con arqueo. */
'use strict';

var Caja = (function () {
  function e(s) { return U.esc(s); }

  function tablaResumen(montoInicial, r) {
    return '<table class="tabla compacta resumen-caja"><tbody>' +
      '<tr><td>Monto inicial</td><td class="num">' + e(U.fmt(montoInicial)) + '</td></tr>' +
      '<tr><td>Ventas en efectivo</td><td class="num">' + e(U.fmt(r.metodos.efectivo || 0)) + '</td></tr>' +
      '<tr><td>Ventas por QR</td><td class="num">' + e(U.fmt(r.metodos.qr || 0)) + '</td></tr>' +
      '<tr><td>Ventas con tarjeta</td><td class="num">' + e(U.fmt(r.metodos.tarjeta || 0)) + '</td></tr>' +
      '<tr class="destacada"><td>Total vendido (' + e(r.cantidad) + ' ventas)</td><td class="num">' + e(U.fmt(r.total)) + '</td></tr>' +
      '<tr class="destacada"><td>Efectivo esperado en caja</td><td class="num">' + e(U.fmt(r.esperado)) + '</td></tr>' +
      '</tbody></table>';
  }

  function render() {
    var u = Auth.usuario();
    if (!u) return;
    var admin = u.rol === 'admin';
    U.$('#caja-titulo').textContent = admin ? 'Cajas' : 'Mi caja';
    var cont = U.$('#caja-contenido');
    var html = admin ? htmlAbiertasAdmin() : htmlMiCaja(u);

    var cerradas = DB.data.cajas.filter(function (c) {
      return c.estado === 'cerrada' && (admin || c.usuarioId === u.id);
    }).sort(function (a, b) { return a.cierre < b.cierre ? 1 : -1; }).slice(0, admin ? 60 : 30);
    html += '<div class="panel"><h2>' + (admin ? 'Cierres anteriores (todas las cajeras)' : 'Mis cierres anteriores') + '</h2>';
    if (!cerradas.length) {
      html += '<p class="vacio">Todavía no hay cierres de caja.</p>';
    } else {
      html += '<div class="tabla-scroll"><table class="tabla" id="caja-historial"><thead><tr>' +
        (admin ? '<th>Cajera</th>' : '') +
        '<th>Apertura</th><th>Cierre</th><th class="num">Inicial</th><th class="num">Total ventas</th>' +
        '<th class="num">Esperado</th><th class="num">Contado</th><th class="num">Diferencia</th><th></th></tr></thead><tbody>' +
        cerradas.map(function (c) {
          return '<tr data-id="' + e(c.id) + '">' +
            (admin ? '<td>' + e(c.usuarioNombre || '—') + '</td>' : '') +
            '<td>' + e(U.fmtFecha(c.apertura)) + '</td><td>' + e(U.fmtFecha(c.cierre)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.montoInicial)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.resumen ? c.resumen.total : 0)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.esperado)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.contado)) + '</td>' +
            '<td class="num ' + claseDif(c.diferencia) + '">' + e(U.fmt(c.diferencia)) + '</td>' +
            '<td><button type="button" class="btn btn-chico" data-acc="ver">Ver</button></td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div>';
    cont.innerHTML = html;

    var fAbrir = U.$('#caja-abrir', cont);
    if (fAbrir) {
      fAbrir.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try {
          DB.abrirCaja(fAbrir.monto.value, fAbrir.nota.value);
        } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Caja abierta. Ya puede vender.');
        render();
        App.actualizarEstado();
      });
    }
    var fCerrar = U.$('#caja-cerrar', cont);
    if (fCerrar) prepararCierre(fCerrar, DB.cajaAbierta(u.id), function (c) {
      U.toast('Caja cerrada.');
      render();
      App.actualizarEstado();
      verCierre(c);
    });

    var abiertas = U.$('#caja-abiertas');
    if (abiertas) {
      abiertas.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc]');
        if (!b) return;
        var c = DB.caja(b.closest('tr').getAttribute('data-id'));
        if (!c) return;
        if (b.getAttribute('data-acc') === 'cerrar') cerrarDesdeAdmin(c);
        else verAbierta(c);
      });
    }
    var hist = U.$('#caja-historial');
    if (hist) {
      hist.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc="ver"]');
        if (!b) return;
        var c = DB.caja(b.closest('tr').getAttribute('data-id'));
        if (c) verCierre(c);
      });
    }
  }

  /** Panel de la cajera: abrir su caja o ver el turno y cerrarla. */
  function htmlMiCaja(u) {
    var abierta = DB.cajaAbierta(u.id);
    if (!abierta) {
      return '<div class="panel caja-panel">' +
        '<h2>Abrir mi caja</h2>' +
        '<p>Registre el monto con el que inicia su turno (cambio disponible en efectivo). Debe abrir su caja para poder vender.</p>' +
        '<form id="caja-abrir" class="form-linea" autocomplete="off">' +
        '<label>Monto inicial (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="monto" id="caja-monto-inicial" value="0" required></label>' +
        '<label>Nota <input type="text" name="nota" maxlength="80" placeholder="Turno mañana, tarde…"></label>' +
        '<button type="submit" class="btn primario">Abrir caja</button>' +
        '</form></div>';
    }
    return '<div class="panel caja-panel">' +
      '<h2>Caja abierta <span class="badge ok">desde ' + e(U.fmtFecha(abierta.apertura)) + '</span></h2>' +
      (abierta.nota ? '<p>Nota: ' + e(abierta.nota) + '</p>' : '') +
      tablaResumen(abierta.montoInicial, DB.resumenCaja(abierta)) +
      '<h2 class="separado">Cerrar caja (arqueo)</h2>' +
      formCierre() + '</div>';
  }

  function formCierre() {
    return '<form id="caja-cerrar" class="form-linea" autocomplete="off">' +
      '<label>Efectivo contado (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="contado" id="caja-contado" required></label>' +
      '<label>Observaciones <input type="text" name="nota" maxlength="120"></label>' +
      '<div class="diferencia" id="caja-diferencia">Diferencia: —</div>' +
      '<button type="submit" class="btn peligro">Cerrar caja</button>' +
      '</form>';
  }

  /** Conecta el formulario de cierre (cálculo de diferencia y envío). */
  function prepararCierre(form, caja, alCerrar) {
    var r = DB.resumenCaja(caja);
    form.contado.addEventListener('input', function () {
      var txt = form.contado.value.trim();
      var div = U.$('.diferencia', form);
      if (!txt) { div.textContent = 'Diferencia: —'; div.className = 'diferencia'; return; }
      var dif = U.sub(U.r2(U.num(txt)), r.esperado);
      div.textContent = 'Diferencia: ' + U.fmt(dif) + (dif === 0 ? ' (cuadra)' : dif > 0 ? ' (sobrante)' : ' (faltante)');
      div.className = 'diferencia ' + claseDif(dif);
    });
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      if (!form.contado.value.trim()) { U.toast('Ingrese el efectivo contado.', 'error'); return; }
      if (!confirm('¿Cerrar la caja? Después no se podrán anular las ventas de este turno.')) return;
      var c;
      try {
        c = DB.cerrarCaja(caja.id, form.contado.value, form.nota.value);
      } catch (err) { U.toast(err.message, 'error'); return; }
      alCerrar(c);
    });
  }

  /** Panel del administrador: cajas abiertas de todas las cajeras. */
  function htmlAbiertasAdmin() {
    var abiertas = DB.cajasAbiertas().sort(function (a, b) { return a.apertura < b.apertura ? -1 : 1; });
    var html = '<div class="panel"><h2>Cajas abiertas ahora</h2>';
    if (!abiertas.length) {
      html += '<p class="vacio">No hay cajas abiertas. Cada cajera abre su propia caja desde su ventana de ventas.</p>';
    } else {
      html += '<div class="tabla-scroll"><table class="tabla" id="caja-abiertas"><thead><tr>' +
        '<th>Cajera</th><th>Apertura</th><th class="num">Inicial</th><th class="num">N° ventas</th>' +
        '<th class="num">Total vendido</th><th class="num">Efectivo esperado</th><th>Acciones</th></tr></thead><tbody>' +
        abiertas.map(function (c) {
          var r = DB.resumenCaja(c);
          return '<tr data-id="' + e(c.id) + '"><td>' + e(c.usuarioNombre || '(sin usuario)') + '</td>' +
            '<td>' + e(U.fmtFecha(c.apertura)) + '</td>' +
            '<td class="num">' + e(U.fmt(c.montoInicial)) + '</td>' +
            '<td class="num">' + e(r.cantidad) + '</td>' +
            '<td class="num">' + e(U.fmt(r.total)) + '</td>' +
            '<td class="num">' + e(U.fmt(r.esperado)) + '</td>' +
            '<td class="acciones-fila"><button type="button" class="btn btn-chico" data-acc="ver">Ver</button>' +
            '<button type="button" class="btn btn-chico peligro" data-acc="cerrar">Cerrar caja</button></td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<p class="nota">Normalmente cada cajera cierra su caja al terminar su turno. Use "Cerrar caja" solo si alguna quedó abierta.</p>';
    }
    return html + '</div>';
  }

  function verAbierta(c) {
    U.modal({
      titulo: 'Caja abierta de ' + (c.usuarioNombre || '(sin usuario)'),
      ancho: '520px',
      html: '<p>Apertura: <strong>' + e(U.fmtFecha(c.apertura)) + '</strong></p>' +
        (c.nota ? '<p>Nota: ' + e(c.nota) + '</p>' : '') + tablaResumen(c.montoInicial, DB.resumenCaja(c)),
      botones: [{ texto: 'Cerrar' }]
    });
  }

  function cerrarDesdeAdmin(c) {
    U.modal({
      titulo: 'Cerrar la caja de ' + (c.usuarioNombre || '(sin usuario)'),
      ancho: '560px',
      html: tablaResumen(c.montoInicial, DB.resumenCaja(c)) + formCierre(),
      alAbrir: function (caja) {
        var form = U.$('form', caja);
        prepararCierre(form, c, function (cerrada) {
          U.cerrarModal(true);
          U.toast('Caja cerrada.');
          render();
          App.actualizarEstado();
          verCierre(cerrada);
        });
        // El modal genérico intercepta el submit; se reemplaza por el del cierre
        form.onsubmit = null;
      },
      botones: [{ texto: 'Cancelar' }]
    });
  }

  function claseDif(d) { return d === 0 ? 'txt-ok' : d > 0 ? 'txt-aviso' : 'txt-peligro'; }

  function htmlCierre(c) {
    var r = c.resumen || { cantidad: 0, metodos: {}, total: 0, esperado: c.esperado };
    return '<div><p>Cajera: <strong>' + e(c.usuarioNombre || '—') + '</strong><br>' +
      'Apertura: <strong>' + e(U.fmtFecha(c.apertura)) + '</strong><br>' +
      'Cierre: <strong>' + e(U.fmtFecha(c.cierre)) + '</strong>' +
      (c.cerradoPorNombre ? '<br>Cerrada por: <strong>' + e(c.cerradoPorNombre) + '</strong>' : '') + '</p>' +
      tablaResumen(c.montoInicial, r) +
      '<table class="tabla compacta resumen-caja"><tbody>' +
      '<tr><td>Efectivo contado</td><td class="num">' + e(U.fmt(c.contado)) + '</td></tr>' +
      '<tr class="destacada"><td>Diferencia</td><td class="num ' + claseDif(c.diferencia) + '">' + e(U.fmt(c.diferencia)) + '</td></tr>' +
      '</tbody></table>' +
      (c.notaCierre ? '<p>Observaciones: ' + e(c.notaCierre) + '</p>' : '') + '</div>';
  }

  function verCierre(c) {
    U.modal({
      titulo: 'Resumen de cierre de caja',
      ancho: '520px',
      html: htmlCierre(c),
      botones: [
        { texto: 'Cerrar' },
        {
          texto: '🖨 Imprimir', clase: 'primario', accion: function () {
            var area = U.$('#area-impresion');
            area.innerHTML = '<div class="ticket"><div class="t-centro t-titulo">' + e(DB.data.config.nombre) + '</div>' +
              '<div class="t-centro">CIERRE DE CAJA</div><div class="t-linea"></div>' + htmlCierre(c) + '</div>';
            setTimeout(function () { window.print(); }, 50);
            return false;
          }
        }
      ]
    });
  }

  return { mostrar: render };
})();
