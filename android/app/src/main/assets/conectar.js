/* Primera conexión: leer con la cámara el QR que muestra la computadora
   (https://IP:8766/movil.html?k=CODIGO) o escribir la IP y el código a mano. */
'use strict';

(function () {
  var app = window.lectorApp;
  var video = document.getElementById('c-video');
  var flujo = null;
  var analizar = null;
  var temporizador = null;
  var conectando = false;
  var ultimoMalo = { texto: '', t: 0 };

  function $(id) { return document.getElementById(id); }
  function estado(txt, clase) { var e = $('c-estado'); e.textContent = txt; e.className = 'a-estado' + (clase ? ' ' + clase : ''); }
  function alerta(txt) { var e = $('c-alerta'); e.hidden = !txt; e.textContent = txt || ''; }
  // Aviso cuando la app volvió sola a esta pantalla (la computadora cambió o el código venció).
  var AVISOS = {
    cambio: 'La computadora cambió (se reinstaló el programa o es otra). Escanee el código QR que aparece en la computadora con “📱 Conectar teléfono”.',
    vencido: 'El código de conexión cambió. Escanee el nuevo código QR de la computadora (“📱 Conectar teléfono”).'
  };
  var avisoInicial = AVISOS[new URLSearchParams(location.search).get('aviso')] || '';
  if (avisoInicial) { $('c-aviso').textContent = avisoInicial; $('c-aviso').hidden = false; }
  function vibrar(ms) {
    if (app.enviar('vibrar', { patron: ms })) return; // vibra Android (el navegador lo bloquea sin un toque)
    try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) { /* sin vibración */ }
  }

  /* ---------- Conexión ---------- */
  function conectar(datos, mostrarError) {
    if (!app.disponible()) {
      mostrarError('Abra esta página desde la app “Lector Punto de Venta”.');
      return;
    }
    conectando = true;
    detener();
    estado('Conectando con la computadora ' + datos.ip + '…', 'ok');
    alerta('');
    app.enviar('conectar', { url: datos.url });
  }

  app.alRecibir(function (d) {
    if (d.tipo === 'error') {
      conectando = false;
      alerta(d.mensaje || 'No se pudo conectar.');
      iniciarCamara();
    }
  });

  function qrLeido(texto) {
    if (conectando) return;
    var datos = app.validarUrl(texto);
    if (datos) {
      vibrar(80);
      conectar(datos, alerta);
      return;
    }
    var t = Date.now();
    if (texto === ultimoMalo.texto && t - ultimoMalo.t < 3000) return;
    ultimoMalo = { texto: texto, t: t };
    vibrar([80, 60, 80]);
    alerta('Este código QR no es el de la computadora del punto de venta. Escanee el QR que aparece en la caja al tocar “📱 Conectar teléfono”.');
  }

  /* ---------- Decodificación (solo QR) ---------- */
  function conBarcodeDetector() {
    return window.BarcodeDetector.getSupportedFormats().then(function (f) {
      if (f.indexOf('qr_code') < 0) throw new Error('sin QR');
      var det = new window.BarcodeDetector({ formats: ['qr_code'] });
      return function () { return det.detect(video).then(function (r) { return r.length ? r[0].rawValue : null; }); };
    });
  }

  function cargarZXing() {
    if (window.ZXing) return Promise.resolve();
    return new Promise(function (ok, mal) {
      var s = document.createElement('script');
      s.src = 'vendor/zxing.min.js';
      s.onload = ok;
      s.onerror = function () { mal(new Error('No se pudo cargar el lector de códigos QR.')); };
      document.head.appendChild(s);
    });
  }

  function conZXing() {
    return cargarZXing().then(function () {
      var Z = window.ZXing;
      var hints = new Map();
      hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [Z.BarcodeFormat.QR_CODE]);
      var lector = new Z.MultiFormatReader();
      lector.setHints(hints);
      var lienzo = document.createElement('canvas');
      var ctx = lienzo.getContext('2d', { willReadFrequently: true });
      return function () {
        var w = video.videoWidth, h = video.videoHeight;
        if (!w || !h) return Promise.resolve(null);
        var k = Math.min(1, 800 / w);
        lienzo.width = Math.round(w * k);
        lienzo.height = Math.round(h * k);
        ctx.drawImage(video, 0, 0, lienzo.width, lienzo.height);
        try {
          var bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(lienzo)));
          return Promise.resolve(lector.decodeWithState(bmp).getText());
        } catch (e) {
          return Promise.resolve(null);
        } finally {
          lector.reset();
        }
      };
    });
  }

  function decodificador() {
    if ('BarcodeDetector' in window) return conBarcodeDetector().catch(conZXing);
    return conZXing();
  }

  function ciclo() {
    clearTimeout(temporizador);
    if (!flujo || !analizar || conectando) return;
    analizar().then(function (t) { if (t) qrLeido(t); }).catch(function () { /* cuadro no válido */ }).then(function () {
      temporizador = setTimeout(ciclo, 150);
    });
  }

  /* ---------- Cámara ---------- */
  function detener() {
    clearTimeout(temporizador);
    if (flujo) flujo.getTracks().forEach(function (t) { t.stop(); });
    flujo = null;
    video.srcObject = null;
  }

  function sinCamara(err) {
    var n = err && err.name;
    if (n === 'NotAllowedError' || n === 'SecurityError') {
      alerta('No hay permiso para usar la cámara. Toque “Encender cámara” y elija “Permitir”. Si no aparece la pregunta: ' +
        'Ajustes del teléfono → Aplicaciones → Lector Punto de Venta → Permisos → Cámara → Permitir. ' +
        'También puede escribir los datos a mano (abajo).');
      if (app.disponible()) mostrarBotonAjustes();
    } else if (n === 'NotFoundError' || n === 'OverconstrainedError') {
      alerta('No se encontró una cámara en este teléfono. Escriba los datos a mano (abajo).');
      $('c-manual-panel').open = true;
    } else {
      alerta('No se pudo encender la cámara. ' + (err && err.message ? err.message : '') +
        ' Cierre otras aplicaciones que usen la cámara y toque “Encender cámara”.');
    }
    $('c-iniciar').hidden = false;
    estado('Cámara apagada');
  }

  function mostrarBotonAjustes() {
    if ($('c-ajustes')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'c-ajustes';
    b.className = 'a-btn';
    b.style.marginTop = '.6rem';
    b.textContent = '⚙ Abrir los permisos de la app';
    b.addEventListener('click', function () { app.enviar('ajustes'); });
    $('c-alerta').appendChild(b);
  }

  function iniciarCamara() {
    if (flujo || conectando || document.visibilityState === 'hidden') return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      sinCamara({ name: 'NotFoundError' });
      return;
    }
    $('c-iniciar').hidden = true;
    estado('Encendiendo la cámara…');
    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }
    }).then(function (s) {
      if (conectando || document.visibilityState === 'hidden') { s.getTracks().forEach(function (t) { t.stop(); }); return null; }
      flujo = s;
      video.srcObject = s;
      var p = video.play();
      if (p && p.catch) p.catch(function () { /* se reproduce al tocar */ });
      if (!$('c-alerta').textContent || /cámara/.test($('c-alerta').textContent)) alerta('');
      return analizar || decodificador();
    }).then(function (fn) {
      if (!fn) return;
      analizar = fn;
      estado('Apunte al código QR de la computadora', 'ok');
      ciclo();
    }).catch(sinCamara);
  }

  /* ---------- Datos a mano ---------- */
  function errorManual(txt) { var e = $('c-manual-error'); e.hidden = !txt; e.textContent = txt || ''; }

  $('c-manual').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var ip = $('c-ip').value, codigo = $('c-codigo').value;
    var datos = app.validarManual(ip, codigo);
    if (!datos) {
      if (!app.esIpPrivada(String(ip).trim().replace(/:8766$/, '')) && !/^https:/i.test(ip.trim())) {
        errorManual('La dirección IP no es de una red local. Debe ser como 192.168.1.20 (también 10.x.x.x o 172.16–31.x.x).');
        $('c-ip').focus();
      } else {
        errorManual('Revise el código: es el texto que va después de “k=” en la dirección que muestra la computadora.');
        $('c-codigo').focus();
      }
      return;
    }
    errorManual('');
    conectar(datos, errorManual);
  });

  $('c-iniciar').addEventListener('click', iniciarCamara);

  // La cámara se libera cuando la app pasa a segundo plano y se vuelve a encender al regresar.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') detener();
    else iniciarCamara();
  });

  if (!app.disponible()) $('c-sin-app').hidden = false;
  iniciarCamara();
})();
