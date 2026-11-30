/* Persistencia en localStorage y operaciones sobre los datos. */
'use strict';

var DB = (function () {
  var CLAVE = 'pos_micromercado_v1';
  var VERSION = 2;
  var USUARIO_INICIAL = 'admin';
  var CLAVE_INICIAL = 'admin123';

  function configInicial() {
    return {
      nombre: 'Micromercado',
      direccion: '',
      nit: '',
      telefono: '',
      moneda: 'Bs.',
      mensajeTicket: '¡Gracias por su compra!'
    };
  }

  function vacio() {
    return {
      version: VERSION,
      config: configInicial(),
      productos: [],
      ventas: [],
      cajas: [],
      ingresos: [],
      usuarios: [],
      secuencia: { venta: 0 },
      sembrado: false
    };
  }

  var PRODUCTOS_EJEMPLO = [
    ['7771234000011', 'Arroz grano de oro 1 kg', 'Abarrotes', 7.5, 9.5, 40, 10],
    ['7771234000028', 'Azúcar blanca 1 kg', 'Abarrotes', 6.2, 7.5, 35, 10],
    ['7771234000035', 'Aceite vegetal 900 ml', 'Abarrotes', 11.8, 14, 24, 6],
    ['7771234000042', 'Fideo tallarín 400 g', 'Abarrotes', 4.1, 5.5, 30, 8],
    ['7771234000059', 'Harina de trigo 1 kg', 'Abarrotes', 5.6, 7, 20, 5],
    ['7771234000066', 'Sal yodada 1 kg', 'Abarrotes', 1.8, 2.5, 25, 5],
    ['7771234000073', 'Leche entera 1 L', 'Lácteos', 5.4, 6.5, 30, 10],
    ['7771234000080', 'Yogurt bebible 1 L', 'Lácteos', 9.2, 12, 12, 4],
    ['7771234000097', 'Queso fresco 500 g', 'Lácteos', 18, 23, 8, 3],
    ['7771234000103', 'Huevo (unidad)', 'Frescos', 0.75, 1, 120, 30],
    ['7771234000110', 'Pan marraqueta (unidad)', 'Panadería', 0.4, 0.5, 100, 20],
    ['7771234000127', 'Gaseosa cola 2 L', 'Bebidas', 9.5, 12, 24, 6],
    ['7771234000134', 'Agua mineral 2 L', 'Bebidas', 4.5, 6, 3, 6],
    ['7771234000141', 'Café instantáneo 50 g', 'Abarrotes', 12.5, 16, 10, 3],
    ['7771234000158', 'Papel higiénico x4', 'Limpieza', 8.5, 11, 15, 5],
    ['7771234000165', 'Detergente en polvo 1 kg', 'Limpieza', 13, 16.5, 2, 4]
  ];

  var api = {
    data: vacio(),

    cargar: function () {
      var crudo = null;
      try { crudo = localStorage.getItem(CLAVE); } catch (e) { crudo = null; }
      if (crudo) {
        try {
          api.data = normalizar(JSON.parse(crudo));
        } catch (e) {
          console.warn('Datos corruptos en localStorage, se reinician.', e);
          api.data = vacio();
        }
      } else {
        api.data = vacio();
      }
      var cambio = asegurarAdmin(api.data);
      if (!api.data.sembrado) {
        sembrar();
        api.data.sembrado = true;
        cambio = true;
      }
      if (cambio) api.guardar();
    },

    guardar: function () {
      try {
        localStorage.setItem(CLAVE, JSON.stringify(api.data));
      } catch (e) {
        U.toast('No se pudo guardar en el navegador: ' + e.message, 'error');
      }
    },

    /* ---------- Productos ---------- */
    producto: function (id) {
      return api.data.productos.find(function (p) { return p.id === id; }) || null;
    },

    porCodigo: function (codigo) {
      codigo = String(codigo || '').trim();
      if (!codigo) return null;
      return api.data.productos.find(function (p) { return p.codigo && p.codigo === codigo; }) || null;
    },

    guardarProducto: function (p) {
      Auth.exigirAdmin();
      var codigo = String(p.codigo || '').trim();
      if (codigo) {
        var dup = api.data.productos.find(function (x) { return x.codigo === codigo && x.id !== p.id; });
        if (dup) throw new Error('El código de barras ya está asignado a "' + dup.nombre + '".');
      }
      var limpio = {
        id: p.id || U.uid(),
        codigo: codigo,
        nombre: String(p.nombre || '').trim(),
        categoria: String(p.categoria || '').trim() || 'General',
        precioCompra: U.r2(U.num(p.precioCompra)),
        precioVenta: U.r2(U.num(p.precioVenta)),
        stock: U.r3(U.num(p.stock)),
        stockMinimo: U.r3(U.num(p.stockMinimo))
      };
      if (!limpio.nombre) throw new Error('El nombre es obligatorio.');
      if (limpio.precioVenta <= 0) throw new Error('El precio de venta debe ser mayor a 0.');
      if (limpio.precioCompra < 0 || limpio.stockMinimo < 0) throw new Error('Los valores no pueden ser negativos.');
      var i = api.data.productos.findIndex(function (x) { return x.id === limpio.id; });
      if (i >= 0) {
        limpio.creado = api.data.productos[i].creado;
        api.data.productos[i] = limpio;
      } else {
        limpio.creado = new Date().toISOString();
        api.data.productos.push(limpio);
      }
      api.guardar();
      return limpio;
    },

    eliminarProducto: function (id) {
      Auth.exigirAdmin();
      api.data.productos = api.data.productos.filter(function (p) { return p.id !== id; });
      api.guardar();
    },

    ingresarStock: function (id, cantidad, costo, nota) {
      Auth.exigirAdmin();
      var p = api.producto(id);
      if (!p) throw new Error('Producto no encontrado.');
      cantidad = U.r3(U.num(cantidad));
      if (cantidad <= 0) throw new Error('La cantidad debe ser mayor a 0.');
      p.stock = U.r3(p.stock + cantidad);
      if (costo !== null && costo !== undefined && costo !== '' && U.num(costo) > 0) {
        p.precioCompra = U.r2(U.num(costo));
      }
      api.data.ingresos.push({
        id: U.uid(), productoId: id, nombre: p.nombre, cantidad: cantidad,
        costo: p.precioCompra, nota: String(nota || ''), fecha: new Date().toISOString()
      });
      api.guardar();
      return p;
    },

    categorias: function () {
      var set = {};
      api.data.productos.forEach(function (p) { if (p.categoria) set[p.categoria] = true; });
      return Object.keys(set).sort(function (a, b) { return a.localeCompare(b, 'es'); });
    },

    stockBajo: function () {
      return api.data.productos.filter(function (p) { return p.stock <= p.stockMinimo; })
        .sort(function (a, b) { return a.stock - b.stock; });
    },

    /* ---------- Caja (cada usuario tiene su propia caja) ---------- */
    /** Caja abierta de un usuario (por defecto, el usuario con sesión iniciada). */
    cajaAbierta: function (usuarioId) {
      if (usuarioId === undefined) {
        var u = Auth.usuario();
        if (!u) return null;
        usuarioId = u.id;
      }
      return api.data.cajas.find(function (c) { return c.estado === 'abierta' && c.usuarioId === usuarioId; }) || null;
    },

    cajasAbiertas: function () {
      return api.data.cajas.filter(function (c) { return c.estado === 'abierta'; });
    },

    caja: function (id) {
      return api.data.cajas.find(function (c) { return c.id === id; }) || null;
    },

    abrirCaja: function (montoInicial, nota) {
      var u = Auth.exigirCajero();
      if (api.cajaAbierta(u.id)) throw new Error('Usted ya tiene una caja abierta.');
      var monto = U.r2(U.num(montoInicial));
      if (monto < 0) throw new Error('El monto inicial no puede ser negativo.');
      var c = {
        id: U.uid(), estado: 'abierta', apertura: new Date().toISOString(),
        montoInicial: monto, nota: String(nota || ''),
        usuarioId: u.id, usuarioNombre: u.nombre
      };
      api.data.cajas.push(c);
      api.guardar();
      return c;
    },

    /** Resumen de las ventas válidas asociadas a una caja. */
    resumenCaja: function (caja) {
      var ventas = api.data.ventas.filter(function (v) { return v.cajaId === caja.id && !v.anulada; });
      var metodos = { efectivo: 0, qr: 0, tarjeta: 0 };
      ventas.forEach(function (v) { metodos[v.metodo] = U.sum([metodos[v.metodo] || 0, v.total]); });
      var total = U.sum(ventas.map(function (v) { return v.total; }));
      var esperado = U.sum([caja.montoInicial, metodos.efectivo]);
      return { cantidad: ventas.length, metodos: metodos, total: total, esperado: esperado };
    },

    /** Cierra una caja. La cajera solo puede cerrar la suya; el administrador puede cerrar cualquiera (p. ej. si quedó abierta). */
    cerrarCaja: function (cajaId, contado, nota) {
      var u = Auth.exigirSesion();
      var c = api.caja(cajaId);
      if (!c || c.estado !== 'abierta') throw new Error('No hay caja abierta.');
      if (c.usuarioId !== u.id && u.rol !== 'admin') throw new Error('Solo puede cerrar su propia caja.');
      var r = api.resumenCaja(c);
      c.estado = 'cerrada';
      c.cierre = new Date().toISOString();
      c.contado = U.r2(U.num(contado));
      c.esperado = r.esperado;
      c.diferencia = U.sub(c.contado, r.esperado);
      c.resumen = r;
      c.notaCierre = String(nota || '');
      c.cerradoPorId = u.id;
      c.cerradoPorNombre = u.nombre;
      api.guardar();
      return c;
    },

    /* ---------- Ventas ---------- */
    /**
     * Registra una venta. items: [{productoId, cantidad}]
     * pago: {metodo, recibido, descuento}
     */
    registrarVenta: function (items, pago) {
      var u = Auth.exigirCajero();
      var caja = api.cajaAbierta(u.id);
      if (!caja) throw new Error('Debe abrir su caja antes de vender.');
      if (!items.length) throw new Error('El carrito está vacío.');
      var lineas = items.map(function (it) {
        var p = api.producto(it.productoId);
        if (!p) throw new Error('Un producto del carrito ya no existe.');
        var cant = U.r3(it.cantidad);
        if (cant <= 0) throw new Error('Cantidad inválida para "' + p.nombre + '".');
        if (cant > p.stock) throw new Error('Stock insuficiente para "' + p.nombre + '" (disponible: ' + U.fmtCant(p.stock) + ').');
        return {
          productoId: p.id, codigo: p.codigo, nombre: p.nombre, cantidad: cant,
          precio: p.precioVenta, costo: p.precioCompra, subtotal: U.mul(p.precioVenta, cant)
        };
      });
      var subtotal = U.sum(lineas.map(function (l) { return l.subtotal; }));
      var descuento = U.r2(U.num(pago.descuento));
      if (descuento < 0 || descuento > subtotal) throw new Error('El descuento no es válido.');
      var total = U.sub(subtotal, descuento);
      var metodo = ['efectivo', 'qr', 'tarjeta'].indexOf(pago.metodo) >= 0 ? pago.metodo : 'efectivo';
      var recibido = metodo === 'efectivo' ? U.r2(U.num(pago.recibido)) : total;
      if (metodo === 'efectivo' && recibido < total) throw new Error('El monto recibido es menor al total.');

      lineas.forEach(function (l) {
        var p = api.producto(l.productoId);
        p.stock = U.r3(p.stock - l.cantidad);
      });
      api.data.secuencia.venta = (api.data.secuencia.venta || 0) + 1;
      var venta = {
        id: U.uid(),
        numero: api.data.secuencia.venta,
        fecha: new Date().toISOString(),
        items: lineas,
        subtotal: subtotal,
        descuento: descuento,
        total: total,
        metodo: metodo,
        recibido: recibido,
        cambio: U.sub(recibido, total),
        cajaId: caja ? caja.id : null,
        usuarioId: u.id,
        usuarioNombre: u.nombre,
        anulada: false
      };
      api.data.ventas.push(venta);
      api.guardar();
      return venta;
    },

    venta: function (id) {
      return api.data.ventas.find(function (v) { return v.id === id; }) || null;
    },

    anularVenta: function (id, motivo) {
      var admin = Auth.exigirAdmin();
      var v = api.venta(id);
      if (!v) throw new Error('Venta no encontrada.');
      if (v.anulada) throw new Error('La venta ya está anulada.');
      if (v.cajaId) {
        var c = api.data.cajas.find(function (x) { return x.id === v.cajaId; });
        if (c && c.estado === 'cerrada') throw new Error('No se puede anular: la caja de esta venta ya fue cerrada.');
      }
      v.items.forEach(function (l) {
        var p = api.producto(l.productoId);
        if (p) p.stock = U.r3(p.stock + l.cantidad);
      });
      v.anulada = true;
      v.fechaAnulacion = new Date().toISOString();
      v.motivoAnulacion = String(motivo || '');
      v.anuladaPorId = admin.id;
      v.anuladaPorNombre = admin.nombre;
      api.guardar();
      return v;
    },

    /* ---------- Usuarios ---------- */
    usuario: function (id) {
      return api.data.usuarios.find(function (u) { return u.id === id; }) || null;
    },

    /** Busca por nombre de usuario sin distinguir mayúsculas/minúsculas. */
    porUsuario: function (nombreUsuario) {
      var k = String(nombreUsuario || '').trim().toLowerCase();
      if (!k) return null;
      return api.data.usuarios.find(function (u) { return u.usuario.toLowerCase() === k; }) || null;
    },

    adminsActivos: function () {
      return api.data.usuarios.filter(function (u) { return u.rol === 'admin' && u.activo; });
    },

    /**
     * Crea o edita un usuario (solo administrador).
     * u: { id?, nombre, usuario, rol, activo, clave (obligatoria al crear) }
     */
    guardarUsuario: function (u) {
      var yo = Auth.exigirAdmin();
      var existente = u.id ? api.usuario(u.id) : null;
      if (u.id && !existente) throw new Error('Usuario no encontrado.');
      var limpio = {
        nombre: String(u.nombre || '').trim(),
        usuario: String(u.usuario || '').trim(),
        rol: u.rol === 'admin' ? 'admin' : 'cajero',
        activo: u.activo === undefined ? (existente ? existente.activo : true) : !!u.activo
      };
      if (!limpio.nombre) throw new Error('El nombre completo es obligatorio.');
      if (!/^\S{3,30}$/.test(limpio.usuario)) throw new Error('El usuario debe tener entre 3 y 30 caracteres, sin espacios.');
      var dup = api.porUsuario(limpio.usuario);
      if (dup && (!existente || dup.id !== existente.id)) throw new Error('El usuario "' + limpio.usuario + '" ya existe.');
      if (existente) {
        if (existente.id === yo.id && (limpio.rol !== 'admin' || !limpio.activo)) {
          throw new Error('No puede quitarse el rol de administrador ni desactivar su propio usuario.');
        }
        if (existente.rol === 'admin' && existente.activo && (limpio.rol !== 'admin' || !limpio.activo) &&
            api.adminsActivos().length <= 1) {
          throw new Error('Debe quedar al menos un administrador activo.');
        }
        Object.assign(existente, limpio);
        // Mantener el nombre actualizado en su caja abierta
        api.data.cajas.forEach(function (c) {
          if (c.usuarioId === existente.id && c.estado === 'abierta') c.usuarioNombre = existente.nombre;
        });
        api.guardar();
        return existente;
      }
      validarClave(u.clave);
      var sal = Auth.nuevaSal();
      var nuevo = Object.assign({
        id: U.uid(), sal: sal, hash: Auth.hashClave(sal, u.clave),
        debeCambiarClave: false, creado: new Date().toISOString(), ultimoIngreso: null
      }, limpio);
      api.data.usuarios.push(nuevo);
      api.guardar();
      return nuevo;
    },

    /**
     * Cambia la contraseña. El administrador puede cambiar la de cualquiera;
     * cada usuario puede cambiar la suya indicando la contraseña actual.
     */
    cambiarClave: function (id, nueva, actual) {
      var yo = Auth.exigirSesion(true);
      if (yo.debeCambiarClave && id !== yo.id) throw new Error('Debe cambiar su contraseña antes de continuar.');
      var u = api.usuario(id);
      if (!u) throw new Error('Usuario no encontrado.');
      if (u.id !== yo.id && yo.rol !== 'admin') throw new Error('Solo el administrador puede cambiar contraseñas de otros usuarios.');
      if (u.id === yo.id && actual !== undefined && !Auth.claveCorrecta(u, actual)) {
        throw new Error('La contraseña actual no es correcta.');
      }
      validarClave(nueva);
      if (Auth.claveCorrecta(u, nueva) && u.debeCambiarClave) throw new Error('La nueva contraseña debe ser distinta de la actual.');
      u.sal = Auth.nuevaSal();
      u.hash = Auth.hashClave(u.sal, nueva);
      u.debeCambiarClave = false;
      api.guardar();
      return u;
    },

    eliminarUsuario: function (id) {
      var yo = Auth.exigirAdmin();
      var u = api.usuario(id);
      if (!u) throw new Error('Usuario no encontrado.');
      if (u.id === yo.id) throw new Error('No puede eliminar su propio usuario.');
      if (u.rol === 'admin' && u.activo && api.adminsActivos().length <= 1) throw new Error('Debe quedar al menos un administrador activo.');
      if (api.cajaAbierta(u.id)) throw new Error('El usuario tiene una caja abierta. Ciérrela antes de eliminarlo.');
      api.data.usuarios = api.data.usuarios.filter(function (x) { return x.id !== id; });
      api.guardar();
    },

    registrarIngreso: function (id) {
      var u = api.usuario(id);
      if (!u) return;
      u.ultimoIngreso = new Date().toISOString();
      api.guardar();
    },

    /** Indica si la cuenta inicial sigue con la contraseña de fábrica. */
    claveInicialPendiente: function () {
      var u = api.porUsuario(USUARIO_INICIAL);
      return !!(u && u.activo && u.debeCambiarClave && Auth.claveCorrecta(u, CLAVE_INICIAL));
    },

    /* ---------- Configuración ---------- */
    guardarConfig: function (nuevo) {
      Auth.exigirAdmin();
      Object.assign(api.data.config, nuevo);
      api.guardar();
    },

    /* ---------- Respaldo ---------- */
    exportar: function () {
      Auth.exigirAdmin();
      return JSON.stringify({
        app: 'pos-micromercado',
        exportado: new Date().toISOString(),
        datos: api.data
      }, null, 2);
    },

    importar: function (texto) {
      Auth.exigirAdmin();
      var obj = JSON.parse(texto);
      var datos = obj && obj.datos ? obj.datos : obj;
      if (!datos || typeof datos !== 'object' || !Array.isArray(datos.productos) || !Array.isArray(datos.ventas)) {
        throw new Error('El archivo no tiene el formato de respaldo esperado.');
      }
      var usuariosActuales = api.data.usuarios;
      var nuevos = normalizar(datos);
      // Respaldos antiguos (sin usuarios): se conservan las cuentas actuales
      if (!Array.isArray(datos.usuarios) || !datos.usuarios.length) nuevos.usuarios = usuariosActuales;
      asegurarAdmin(nuevos);
      api.data = nuevos;
      api.data.sembrado = true;
      api.guardar();
    },

    /** Borra productos, ventas, cajas y configuración. Las cuentas de usuario se conservan. */
    reiniciar: function (conEjemplos) {
      Auth.exigirAdmin();
      var usuarios = api.data.usuarios;
      api.data = vacio();
      api.data.usuarios = usuarios;
      asegurarAdmin(api.data);
      if (conEjemplos) sembrar();
      api.data.sembrado = true;
      api.guardar();
    }
  };

  function validarClave(clave) {
    if (String(clave || '').length < 4) throw new Error('La contraseña debe tener al menos 4 caracteres.');
  }

  /**
   * Garantiza que exista al menos un administrador activo. Si no hay ninguno
   * (primer uso o datos anteriores a los usuarios) crea la cuenta inicial
   * admin / admin123, que pide cambiar la contraseña al ingresar.
   * Devuelve true si modificó los datos.
   */
  function asegurarAdmin(d) {
    if (d.usuarios.some(function (u) { return u.rol === 'admin' && u.activo; })) return false;
    var sal = Auth.nuevaSal();
    var existente = d.usuarios.find(function (u) { return u.usuario.toLowerCase() === USUARIO_INICIAL; });
    var admin = existente || { id: U.uid(), usuario: USUARIO_INICIAL, creado: new Date().toISOString(), ultimoIngreso: null };
    Object.assign(admin, {
      nombre: existente ? existente.nombre : 'Administrador', rol: 'admin', activo: true,
      sal: sal, hash: Auth.hashClave(sal, CLAVE_INICIAL), debeCambiarClave: true
    });
    if (!existente) d.usuarios.push(admin);
    return true;
  }

  function sembrar() {
    PRODUCTOS_EJEMPLO.forEach(function (f) {
      api.data.productos.push({
        id: U.uid(), codigo: f[0], nombre: f[1], categoria: f[2],
        precioCompra: f[3], precioVenta: f[4], stock: f[5], stockMinimo: f[6],
        creado: new Date().toISOString()
      });
    });
  }

  function normalizar(d) {
    var base = vacio();
    var out = {
      version: VERSION,
      config: Object.assign(configInicial(), d.config || {}),
      productos: Array.isArray(d.productos) ? d.productos : [],
      ventas: Array.isArray(d.ventas) ? d.ventas : [],
      cajas: Array.isArray(d.cajas) ? d.cajas : [],
      ingresos: Array.isArray(d.ingresos) ? d.ingresos : [],
      usuarios: Array.isArray(d.usuarios) ? d.usuarios : [],
      secuencia: Object.assign(base.secuencia, d.secuencia || {}),
      sembrado: !!d.sembrado
    };
    out.productos.forEach(function (p) {
      p.id = p.id || U.uid();
      p.precioCompra = U.r2(U.num(p.precioCompra));
      p.precioVenta = U.r2(U.num(p.precioVenta));
      p.stock = U.r3(U.num(p.stock));
      p.stockMinimo = U.r3(U.num(p.stockMinimo));
      p.codigo = String(p.codigo || '');
      p.nombre = String(p.nombre || '');
      p.categoria = String(p.categoria || 'General');
    });
    out.usuarios = out.usuarios.filter(function (u) { return u && u.usuario; });
    out.usuarios.forEach(function (u) {
      u.id = u.id || U.uid();
      u.nombre = String(u.nombre || u.usuario);
      u.usuario = String(u.usuario);
      u.rol = u.rol === 'admin' ? 'admin' : 'cajero';
      u.activo = u.activo !== false;
      u.debeCambiarClave = !!u.debeCambiarClave;
    });
    var maxNum = out.ventas.reduce(function (m, v) { return Math.max(m, Number(v.numero) || 0); }, 0);
    if (out.secuencia.venta < maxNum) out.secuencia.venta = maxNum;
    return out;
  }

  return api;
})();
