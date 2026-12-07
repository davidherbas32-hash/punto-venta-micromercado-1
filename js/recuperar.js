/* Recuperar la contraseña del administrador (solo con el programa de escritorio).
   El código de un solo uso lo escribe el programa en un archivo de ESTA computadora
   (carpeta de datos); ver recuperacion.go. Así solo puede usarlo quien tiene acceso a la compu. */
var Recuperacion = (function () {
  'use strict';
  var CAB = { 'X-PuntoVenta': '1', 'Content-Type': 'application/json' };
  var permisoActual = null, permisoVence = 0;

  function disponible() { return location.protocol.indexOf('http') === 0 && !!document.getElementById('pv-version'); }
  function e(t) { return U.esc(t); }
  function post(url, datos) {
    return fetch(url, { method: 'POST', headers: CAB, body: JSON.stringify(datos || {}), cache: 'no-store' })
      .then(function (r) { return r.text().then(function (t) { var j = null; try { j = JSON.parse(t); } catch (x) { /* texto */ } return { status: r.status, ok: r.ok, datos: j, texto: t }; }); });
  }

  function caja() { return U.$('#recuperar-caja'); }
  function cerrar() {
    var c = caja();
    if (c) c.hidden = true;
    U.$('#login-form').hidden = false;
    setTimeout(function () { U.$('#login-usuario').focus(); }, 0);
  }
  function abrir(html) {
    var c = caja();
    U.$('#login-form').hidden = true;
    c.hidden = false;
    c.innerHTML = html;
    c.querySelector('[data-rec="cancelar"]') && c.querySelector('[data-rec="cancelar"]').addEventListener('click', function () { permisoActual = null; cerrar(); });
  }
  function error(msg) {
    var el = U.$('#rec-error');
    if (el) { el.textContent = msg; el.hidden = !msg; }
  }

  function pasoCodigo(archivo) {
    abrir('<h1>Recuperar contraseña</h1>' +
      '<p class="nota">Se creó el archivo <strong>RECUPERAR-CONTRASENA.txt</strong> en la carpeta de datos del programa' +
      ' (se abrió una ventana con el archivo marcado):</p><p class="nota mono">' + e(archivo) + '</p>' +
      '<p class="nota">Ábralo con doble clic y escriba aquí el código de 8 números. Vence en 15 minutos.</p>' +
      '<form id="rec-form-codigo" novalidate><label>Código <input type="text" id="rec-codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="12"></label>' +
      '<div class="login-error" id="rec-error" role="alert" hidden></div>' +
      '<button type="submit" class="btn primario btn-ancho">Continuar</button>' +
      '<button type="button" class="btn btn-ancho" data-rec="cancelar">Cancelar</button></form>');
    U.$('#rec-codigo').focus();
    U.$('#rec-form-codigo').addEventListener('submit', function (ev) {
      ev.preventDefault();
      post('/__recuperar/verificar', { codigo: U.$('#rec-codigo').value }).then(function (r) {
        if (r.ok && r.datos && r.datos.permiso) {
          permisoActual = r.datos.permiso;
          permisoVence = Date.now() + 10 * 60000;
          pasoClave();
        } else if (r.status === 401) {
          error('Código incorrecto. Le quedan ' + (r.datos && r.datos.restantes) + ' intento(s).');
          U.$('#rec-codigo').select();
        } else if (r.status === 410) {
          error('El código venció o se usaron todos los intentos. Pulse Cancelar y vuelva a pedir uno.');
        } else {
          error('No se pudo verificar el código. ' + (r.texto || ''));
        }
      }).catch(function () { error('No hay conexión con el programa de la computadora.'); });
    });
  }

  function pasoClave() {
    var admins = DB.data.usuarios.filter(function (u) { return u.rol === 'admin'; });
    if (!admins.length) { error('No hay usuarios administradores.'); return; }
    abrir('<h1>Nueva contraseña</h1>' +
      '<form id="rec-form-clave" novalidate>' +
      '<label>Administrador <select id="rec-usuario">' + admins.map(function (u) {
        return '<option value="' + e(u.id) + '">' + e(u.usuario) + ' — ' + e(u.nombre || '') + (u.activo === false ? ' (inactivo)' : '') + '</option>';
      }).join('') + '</select></label>' +
      '<label>Nueva contraseña <input type="password" id="rec-nueva" autocomplete="new-password"></label>' +
      '<label>Repita la contraseña <input type="password" id="rec-repetir" autocomplete="new-password"></label>' +
      '<div class="login-error" id="rec-error" role="alert" hidden></div>' +
      '<button type="submit" class="btn primario btn-ancho">Guardar nueva contraseña</button>' +
      '<button type="button" class="btn btn-ancho" data-rec="cancelar">Cancelar</button></form>');
    U.$('#rec-nueva').focus();
    U.$('#rec-form-clave').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var nueva = U.$('#rec-nueva').value;
      if (nueva !== U.$('#rec-repetir').value) { error('Las contraseñas no coinciden.'); return; }
      try {
        var u = DB.restablecerClaveRecuperacion(permisoActual, U.$('#rec-usuario').value, nueva);
        permisoActual = null;
        cerrar();
        U.$('#login-usuario').value = u.usuario;
        U.$('#login-clave').value = '';
        U.$('#login-clave').focus();
        var ok = U.$('#login-error');
        ok.textContent = 'Listo: la contraseña de "' + u.usuario + '" se cambió y la cuenta quedó desbloqueada. Entre con la nueva contraseña.';
        ok.hidden = false;
        ok.classList.add('login-ok');
      } catch (err) { error(err.message); }
    });
  }

  function iniciar() {
    if (!disponible()) return;
    var form = U.$('#login-form');
    var enlace = document.createElement('p');
    enlace.className = 'nota rec-enlace';
    enlace.innerHTML = '<a href="#" id="rec-olvide">¿Olvidó la contraseña del administrador?</a>';
    form.appendChild(enlace);
    var c = document.createElement('div');
    c.id = 'recuperar-caja';
    c.className = 'recuperar-caja';
    c.hidden = true;
    form.parentNode.insertBefore(c, form.nextSibling);
    U.$('#rec-olvide').addEventListener('click', function (ev) {
      ev.preventDefault();
      post('/__recuperar/iniciar', {}).then(function (r) {
        if (r.ok && r.datos) pasoCodigo(r.datos.archivo);
        else U.toast('No se pudo iniciar la recuperación. ' + (r.texto || ''), 'error');
      }).catch(function () { U.toast('No hay conexión con el programa de la computadora.', 'error'); });
    });
  }

  return {
    iniciar: iniciar,
    /** Usado por DB.restablecerClaveRecuperacion: el permiso lo dio el programa tras verificar el código. */
    permisoValido: function (p) { return !!p && p === permisoActual && Date.now() < permisoVence; }
  };
})();
