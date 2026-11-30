/* Usuarios (solo administrador): alta, edición, contraseña, activar/desactivar y baja. */
'use strict';

var Usuarios = (function () {
  function e(s) { return U.esc(s); }

  function render() {
    var yo = Auth.usuario();
    if (!yo || yo.rol !== 'admin') return;
    var lista = DB.data.usuarios.slice().sort(function (a, b) {
      if (a.activo !== b.activo) return a.activo ? -1 : 1;
      if (a.rol !== b.rol) return a.rol === 'admin' ? -1 : 1;
      return a.nombre.localeCompare(b.nombre, 'es');
    });
    U.$('#usu-tabla tbody').innerHTML = lista.map(function (u) {
      var esYo = u.id === yo.id;
      var bloqueo = DB.bloqueoRestante(u);
      return '<tr class="' + (u.activo ? '' : 'fila-inactiva') + '" data-id="' + e(u.id) + '">' +
        '<td>' + e(u.nombre) + (esYo ? ' <span class="badge">usted</span>' : '') + '</td>' +
        '<td class="mono">' + e(u.usuario) + '</td>' +
        '<td><span class="badge ' + (u.rol === 'admin' ? 'rol-admin' : 'rol-cajero') + '">' + e(Auth.nombreRol(u.rol)) + '</span></td>' +
        '<td>' + (u.activo ? '<span class="badge ok">Activo</span>' : '<span class="badge peligro">Inactivo</span>') +
        (bloqueo ? ' <span class="badge aviso" title="Bloqueado por intentos fallidos">🔒 Bloqueado ' + e(Auth.minutos(bloqueo)) + '</span>' :
          (u.intentosFallidos ? ' <small class="txt-aviso">' + e(u.intentosFallidos) + ' intento(s) fallido(s)</small>' : '')) + '</td>' +
        '<td>' + e(u.ultimoAcceso || u.ultimoIngreso ? U.fmtFecha(u.ultimoAcceso || u.ultimoIngreso) : 'Nunca') +
        (u.ultimoIngreso ? '<br><small class="nota">Ingresó: ' + e(U.fmtFecha(u.ultimoIngreso)) + '</small>' : '') + '</td>' +
        '<td class="acciones-fila">' +
        (bloqueo || u.intentosFallidos ? '<button type="button" class="btn btn-chico" data-acc="desbloquear">Desbloquear</button>' : '') +
        '<button type="button" class="btn btn-chico" data-acc="editar">Editar</button>' +
        '<button type="button" class="btn btn-chico" data-acc="clave">Contraseña</button>' +
        (esYo ? '' :
          '<button type="button" class="btn btn-chico" data-acc="activo">' + (u.activo ? 'Desactivar' : 'Activar') + '</button>' +
          '<button type="button" class="btn btn-chico peligro" data-acc="eliminar">Eliminar</button>') +
        '</td></tr>';
    }).join('');
  }

  function formulario(u) {
    var nuevo = !u;
    u = u || { nombre: '', usuario: '', rol: 'cajero' };
    return '<form class="form-grid" autocomplete="off">' +
      '<label class="col-2">Nombre completo * <input type="text" name="nombre" maxlength="60" value="' + e(u.nombre) + '"></label>' +
      '<label>Usuario (para ingresar) * <input type="text" name="usuario" maxlength="30" autocapitalize="off" spellcheck="false" value="' + e(u.usuario) + '"></label>' +
      '<label>Rol <select name="rol">' +
      '<option value="cajero"' + (u.rol === 'cajero' ? ' selected' : '') + '>Cajera/Cajero (punto de venta)</option>' +
      '<option value="admin"' + (u.rol === 'admin' ? ' selected' : '') + '>Administrador (panel de administración)</option>' +
      '</select></label>' +
      (nuevo
        ? '<label>Contraseña * <input type="password" name="clave" autocomplete="new-password"></label>' +
          '<label>Repita la contraseña * <input type="password" name="repetir" autocomplete="new-password"></label>'
        : '') +
      '<p class="col-2 nota">El usuario no distingue mayúsculas de minúsculas y no puede tener espacios. ' +
      'La contraseña debe tener al menos 4 caracteres.</p>' +
      '<button type="submit" hidden></button></form>';
  }

  function abrirFormulario(id) {
    var existente = id ? DB.usuario(id) : null;
    U.modal({
      titulo: existente ? 'Editar usuario' : 'Nuevo usuario',
      html: formulario(existente),
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (!existente && f.clave.value !== f.repetir.value) {
              U.toast('Las contraseñas no coinciden.', 'error');
              return false;
            }
            try {
              DB.guardarUsuario({
                id: existente ? existente.id : null,
                nombre: f.nombre.value, usuario: f.usuario.value, rol: f.rol.value,
                clave: existente ? undefined : f.clave.value
              });
            } catch (err) {
              U.toast(err.message, 'error');
              return false;
            }
            U.toast(existente ? 'Usuario actualizado.' : 'Usuario creado.');
            refrescar();
          }
        }
      ]
    });
  }

  function cambiarClave(id) {
    var u = DB.usuario(id);
    if (!u) return;
    U.modal({
      titulo: 'Cambiar contraseña de ' + u.nombre,
      ancho: '420px',
      html: '<form autocomplete="off">' +
        '<label>Nueva contraseña (mínimo 4 caracteres) <input type="password" name="nueva" autocomplete="new-password"></label>' +
        '<label>Repita la contraseña <input type="password" name="repetir" autocomplete="new-password"></label>' +
        '<button type="submit" hidden></button></form>',
      botones: [
        { texto: 'Cancelar' },
        {
          texto: 'Guardar', clase: 'primario', accion: function (caja) {
            var f = U.$('form', caja);
            if (f.nueva.value !== f.repetir.value) { U.toast('Las contraseñas no coinciden.', 'error'); return false; }
            try {
              DB.cambiarClave(id, f.nueva.value);
            } catch (err) { U.toast(err.message, 'error'); return false; }
            U.toast('Contraseña de ' + u.nombre + ' actualizada.');
            refrescar();
          }
        }
      ]
    });
  }

  function alternarActivo(id) {
    var u = DB.usuario(id);
    if (!u) return;
    if (u.activo && !confirm('¿Desactivar a "' + u.nombre + '"? No podrá ingresar hasta que se active de nuevo.')) return;
    try {
      DB.guardarUsuario({ id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, activo: !u.activo });
    } catch (err) { U.toast(err.message, 'error'); return; }
    U.toast(u.activo ? 'Usuario activado.' : 'Usuario desactivado.');
    refrescar();
  }

  function eliminar(id) {
    var u = DB.usuario(id);
    if (!u) return;
    if (!confirm('¿Eliminar el usuario "' + u.nombre + '"? Sus ventas anteriores se conservarán con su nombre.')) return;
    try {
      DB.eliminarUsuario(id);
    } catch (err) { U.toast(err.message, 'error'); return; }
    U.toast('Usuario eliminado.');
    refrescar();
  }

  function refrescar() {
    render();
    App.actualizarEstado();
  }

  function iniciar() {
    U.$('#usu-nuevo').addEventListener('click', function () { abrirFormulario(null); });
    U.$('#usu-tabla').addEventListener('click', function (ev) {
      var b = ev.target.closest('[data-acc]');
      if (!b) return;
      var id = b.closest('tr').getAttribute('data-id');
      var acc = b.getAttribute('data-acc');
      if (acc === 'editar') abrirFormulario(id);
      else if (acc === 'clave') cambiarClave(id);
      else if (acc === 'activo') alternarActivo(id);
      else if (acc === 'eliminar') eliminar(id);
      else if (acc === 'desbloquear') {
        try { DB.desbloquearUsuario(id); } catch (err) { U.toast(err.message, 'error'); return; }
        U.toast('Usuario desbloqueado.');
        refrescar();
      }
    });
  }

  return { iniciar: iniciar, mostrar: render };
})();
