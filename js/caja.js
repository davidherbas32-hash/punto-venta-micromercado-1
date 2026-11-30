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
    var cont = U.$('#caja-contenido');
    var abierta = DB.cajaAbierta();
    var html = '';
    if (!abierta) {
      html += '<div class="panel caja-panel">' +
        '<h2>Abrir caja</h2>' +
        '<p>Registre el monto con el que inicia el turno (cambio disponible en efectivo).</p>' +
        '<form id="caja-abrir" class="form-linea" autocomplete="off">' +
        '<label>Monto inicial (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="monto" id="caja-monto-inicial" value="0" required></label>' +
        '<label>Nota <input type="text" name="nota" maxlength="80" placeholder="Cajero, turno…"></label>' +
        '<button type="submit" class="btn primario">Abrir caja</button>' +
        '</form></div>';
    } else {
      var r = DB.resumenCaja(abierta);
      html += '<div class="panel caja-panel">' +
        '<h2>Caja abierta <span class="badge ok">desde ' + e(U.fmtFecha(abierta.apertura)) + '</span></h2>' +
        (abierta.nota ? '<p>Nota: ' + e(abierta.nota) + '</p>' : '') +
        tablaResumen(abierta.montoInicial, r) +
        '<h2 class="separado">Cerrar caja (arqueo)</h2>' +
        '<form id="caja-cerrar" class="form-linea" autocomplete="off">' +
        '<label>Efectivo contado (' + e(U.moneda()) + ') <input type="text" inputmode="decimal" name="contado" id="caja-contado" required></label>' +
        '<label>Observaciones <input type="text" name="nota" maxlength="120"></label>' +
        '<div class="diferencia" id="caja-diferencia">Diferencia: —</div>' +
        '<button type="submit" class="btn peligro">Cerrar caja</button>' +
        '</form></div>';
    }

    var cerradas = DB.data.cajas.filter(function (c) { return c.estado === 'cerrada'; })
      .sort(function (a, b) { return a.cierre < b.cierre ? 1 : -1; }).slice(0, 30);
    html += '<div class="panel"><h2>Cierres anteriores</h2>';
    if (!cerradas.length) {
      html += '<p class="vacio">Todavía no hay cierres de caja.</p>';
    } else {
      html += '<div class="tabla-scroll"><table class="tabla" id="caja-historial"><thead><tr>' +
        '<th>Apertura</th><th>Cierre</th><th class="num">Inicial</th><th class="num">Total ventas</th>' +
        '<th class="num">Esperado</th><th class="num">Contado</th><th class="num">Diferencia</th><th></th></tr></thead><tbody>' +
        cerradas.map(function (c) {
          return '<tr data-id="' + e(c.id) + '"><td>' + e(U.fmtFecha(c.apertura)) + '</td><td>' + e(U.fmtFecha(c.cierre)) + '</td>' +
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

    var fAbrir = U.$('#caja-abrir');
    if (fAbrir) {
      fAbrir.addEventListener('submit', function (ev) {
        ev.preventDefault();
        try {
          DB.abrirCaja(fAbrir.monto.value, fAbrir.nota.value);
        } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Caja abierta.');
        render();
        App.actualizarEstado();
      });
    }
    var fCerrar = U.$('#caja-cerrar');
    if (fCerrar) {
      var r2 = DB.resumenCaja(DB.cajaAbierta());
      fCerrar.contado.addEventListener('input', function () {
        var txt = fCerrar.contado.value.trim();
        var div = U.$('#caja-diferencia');
        if (!txt) { div.textContent = 'Diferencia: —'; div.className = 'diferencia'; return; }
        var dif = U.sub(U.r2(U.num(txt)), r2.esperado);
        div.textContent = 'Diferencia: ' + U.fmt(dif) + (dif === 0 ? ' (cuadra)' : dif > 0 ? ' (sobrante)' : ' (faltante)');
        div.className = 'diferencia ' + claseDif(dif);
      });
      fCerrar.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (!fCerrar.contado.value.trim()) { U.toast('Ingrese el efectivo contado.', 'error'); return; }
        if (!confirm('¿Cerrar la caja? Después no podrá anular las ventas de este turno.')) return;
        var c;
        try {
          c = DB.cerrarCaja(fCerrar.contado.value, fCerrar.nota.value);
        } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Caja cerrada.');
        render();
        App.actualizarEstado();
        verCierre(c);
      });
    }
    var hist = U.$('#caja-historial');
    if (hist) {
      hist.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-acc="ver"]');
        if (!b) return;
        var id = b.closest('tr').getAttribute('data-id');
        var c = DB.data.cajas.find(function (x) { return x.id === id; });
        if (c) verCierre(c);
      });
    }
  }

  function claseDif(d) { return d === 0 ? 'txt-ok' : d > 0 ? 'txt-aviso' : 'txt-peligro'; }

  function htmlCierre(c) {
    var r = c.resumen || { cantidad: 0, metodos: {}, total: 0, esperado: c.esperado };
    return '<div><p>Apertura: <strong>' + e(U.fmtFecha(c.apertura)) + '</strong><br>' +
      'Cierre: <strong>' + e(U.fmtFecha(c.cierre)) + '</strong></p>' +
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
