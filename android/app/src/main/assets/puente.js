/* Comunicación con la app de Android y validación de la dirección de la computadora.
   La app expone window.AndroidApp.postMessage(texto JSON) solo en sus páginas y en la de la
   computadora guardada; responde llamando a window.lectorApp.recibir({tipo: ...}).
   La validación definitiva la hace la app (Conexion.java); esta es la misma regla, para avisar al instante. */
'use strict';

(function () {
  var oyentes = [];
  var PUERTO = 8766;

  function octetos(ip) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip || '')) return null;
    var o = ip.split('.');
    for (var i = 0; i < 4; i++) {
      if (o[i].length > 1 && o[i].charAt(0) === '0') return null;
      o[i] = Number(o[i]);
      if (o[i] > 255) return null;
    }
    return o;
  }

  function esIpPrivada(ip) {
    var o = octetos(ip);
    if (!o) return false;
    return o[0] === 10 || (o[0] === 172 && o[1] >= 16 && o[1] <= 31) || (o[0] === 192 && o[1] === 168);
  }

  function codigoValido(k) { return /^[A-Za-z0-9_]{8,128}$/.test(k || ''); }

  /* https://IP:8766/movil.html?k=CODIGO → {ip, codigo, url} o null */
  function validarUrl(texto) {
    texto = String(texto || '').trim();
    var m = /^https:\/\/(\d{1,3}(?:\.\d{1,3}){3}):(\d+)\/movil\.html\?([^#]*)$/i.exec(texto);
    if (!m || Number(m[2]) !== PUERTO || !esIpPrivada(m[1])) return null;
    var ks = m[3].split('&').filter(function (p) { return p.indexOf('k=') === 0; });
    if (ks.length !== 1) return null;
    var k = ks[0].slice(2);
    if (!codigoValido(k)) return null;
    return { ip: m[1], codigo: k, url: 'https://' + m[1] + ':' + PUERTO + '/movil.html?k=' + k };
  }

  function validarManual(ip, codigo) {
    ip = String(ip || '').trim();
    if (/^https:\/\//i.test(ip)) {
      var u = validarUrl(ip);
      if (u) return u;
      var m = /^https:\/\/([^/:]+)(?::(\d+))?/i.exec(ip);
      if (!m || (m[2] && Number(m[2]) !== PUERTO)) return null;
      ip = m[1];
    } else {
      ip = ip.replace(/:8766$/, '');
    }
    var k = String(codigo || '').replace(/[\s-]/g, '');
    if (/^[0-9A-Fa-f]+$/.test(k)) k = k.toLowerCase();
    if (!esIpPrivada(ip) || !codigoValido(k)) return null;
    return { ip: ip, codigo: k, url: 'https://' + ip + ':' + PUERTO + '/movil.html?k=' + k };
  }

  window.lectorApp = {
    disponible: function () { return !!(window.AndroidApp && window.AndroidApp.postMessage); },
    enviar: function (accion, datos) {
      if (!this.disponible()) return false;
      var m = { accion: accion };
      Object.keys(datos || {}).forEach(function (c) { m[c] = datos[c]; });
      window.AndroidApp.postMessage(JSON.stringify(m));
      return true;
    },
    recibir: function (d) { oyentes.forEach(function (f) { try { f(d || {}); } catch (e) { /* sigue */ } }); },
    alRecibir: function (f) { oyentes.push(f); },
    validarUrl: validarUrl,
    validarManual: validarManual,
    esIpPrivada: esIpPrivada
  };
})();
