/* La computadora guardada no responde: motivo, lista para revisar y reintento cada 5 s.
   Parámetros: ?motivo=rechazada|tiempo|wifi|certificado|otro&pc=IP */
'use strict';

(function () {
  var app = window.lectorApp;
  var ESPERA_S = 5;
  var MOTIVOS = {
    rechazada: 'La computadora está encendida, pero el lector no está activo: PuntoVenta.exe está cerrado, ' +
      'la opción “Usar teléfono como lector” está apagada o no hay una cajera con la sesión iniciada.',
    tiempo: 'La computadora no responde: puede estar apagada, o el teléfono está conectado a otra red WiFi.',
    wifi: 'El teléfono no está conectado a una red WiFi. Conéctelo a la WiFi de la tienda.',
    certificado: 'El certificado de seguridad de la computadora cambió. Si reinstaló el programa, toque ' +
      '“Conectar a otra computadora” y escanee otra vez el código QR.',
    otro: 'No se pudo abrir la página del lector en la computadora.'
  };
  var q = new URLSearchParams(location.search);
  var motivo = MOTIVOS[q.get('motivo')] ? q.get('motivo') : 'otro';
  var pc = q.get('pc') || '';
  var restante = ESPERA_S;
  var reloj = null;
  var limite = null;
  var probando = false;

  function $(id) { return document.getElementById(id); }

  function mostrarMotivo(m) {
    motivo = MOTIVOS[m] ? m : motivo;
    $('s-motivo').textContent = MOTIVOS[motivo];
  }

  function cuenta() {
    clearInterval(reloj);
    probando = false;
    $('s-reintentar').disabled = false;
    if (motivo === 'certificado') { $('s-cuenta').textContent = ''; return; } // sin reintento automático
    restante = ESPERA_S;
    $('s-cuenta').textContent = 'Reintentando en ' + restante + ' s…';
    reloj = setInterval(function () {
      restante--;
      if (restante <= 0) { reintentar(); return; }
      $('s-cuenta').textContent = 'Reintentando en ' + restante + ' s…';
    }, 1000);
  }

  function reintentar() {
    if (probando) return;
    clearInterval(reloj);
    probando = true;
    $('s-reintentar').disabled = true;
    $('s-cuenta').textContent = 'Probando la conexión…';
    if (!app.enviar('reintentar')) { cuenta(); return; }
    // Si la app no contesta (la página se recarga sola cuando hay conexión), se vuelve a contar.
    clearTimeout(limite);
    limite = setTimeout(cuenta, 8000);
  }

  app.alRecibir(function (d) {
    if (d.tipo === 'sinConexion') {
      clearTimeout(limite);
      if (d.wifi === false) mostrarMotivo('wifi');
      else if (motivo === 'wifi') mostrarMotivo('tiempo');
      cuenta();
    }
  });

  $('s-reintentar').addEventListener('click', function () {
    if (motivo === 'certificado') { app.enviar('reintentar'); return; }
    reintentar();
  });
  $('s-otra').addEventListener('click', function () { app.enviar('reconectar'); });

  mostrarMotivo(motivo);
  if (pc) { $('s-pc').hidden = false; $('s-pc').textContent = 'Computadora: ' + pc + ' (puerto 8766)'; }
  cuenta();
})();
