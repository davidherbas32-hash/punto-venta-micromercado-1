/* Exportación a Excel (.xlsx) sin librerías externas.
   Un .xlsx es un ZIP con archivos XML (Office Open XML). Aquí se arma un ZIP mínimo con
   método STORE (sin compresión) y CRC32, con una hoja por tabla: la primera fila (encabezado)
   va en negrita y los números se guardan como números (los montos con formato 0.00). */
'use strict';

var XLSX = (function () {
  /* ---------- CRC32 ---------- */
  var TABLA_CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = TABLA_CRC[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function utf8(texto) {
    if (window.TextEncoder) return new TextEncoder().encode(texto);
    var s = unescape(encodeURIComponent(texto));
    var b = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
    return b;
  }

  /* ---------- ZIP (método STORE) ---------- */
  /** archivos: [{nombre, datos: Uint8Array}] → Uint8Array con el ZIP. */
  function zip(archivos) {
    var partes = [];
    var central = [];
    var offset = 0;
    var d = new Date();
    var hora = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    var fecha = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

    archivos.forEach(function (a) {
      var nombre = utf8(a.nombre);
      var datos = a.datos;
      var crc = crc32(datos);
      var local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);   // firma de cabecera local
      local.setUint16(4, 20, true);           // versión necesaria
      local.setUint16(6, 0x0800, true);       // nombres en UTF-8
      local.setUint16(8, 0, true);            // método 0 = STORE
      local.setUint16(10, hora, true);
      local.setUint16(12, fecha, true);
      local.setUint32(14, crc, true);
      local.setUint32(18, datos.length, true);
      local.setUint32(22, datos.length, true);
      local.setUint16(26, nombre.length, true);
      local.setUint16(28, 0, true);
      partes.push(new Uint8Array(local.buffer), nombre, datos);

      var cen = new DataView(new ArrayBuffer(46));
      cen.setUint32(0, 0x02014b50, true);     // firma de directorio central
      cen.setUint16(4, 20, true);
      cen.setUint16(6, 20, true);
      cen.setUint16(8, 0x0800, true);
      cen.setUint16(10, 0, true);
      cen.setUint16(12, hora, true);
      cen.setUint16(14, fecha, true);
      cen.setUint32(16, crc, true);
      cen.setUint32(20, datos.length, true);
      cen.setUint32(24, datos.length, true);
      cen.setUint16(28, nombre.length, true);
      cen.setUint16(30, 0, true);
      cen.setUint16(32, 0, true);
      cen.setUint16(34, 0, true);
      cen.setUint16(36, 0, true);
      cen.setUint32(38, 0, true);
      cen.setUint32(42, offset, true);
      central.push(new Uint8Array(cen.buffer), nombre);
      offset += 30 + nombre.length + datos.length;
    });

    var tamCentral = central.reduce(function (s, p) { return s + p.length; }, 0);
    var fin = new DataView(new ArrayBuffer(22));
    fin.setUint32(0, 0x06054b50, true);       // fin del directorio central
    fin.setUint16(8, archivos.length, true);
    fin.setUint16(10, archivos.length, true);
    fin.setUint32(12, tamCentral, true);
    fin.setUint32(16, offset, true);
    var todo = partes.concat(central, [new Uint8Array(fin.buffer)]);
    var total = todo.reduce(function (s, p) { return s + p.length; }, 0);
    var out = new Uint8Array(total);
    var pos = 0;
    todo.forEach(function (p) { out.set(p, pos); pos += p.length; });
    return out;
  }

  /* ---------- Hojas de cálculo ---------- */
  function xml(s) {
    return String(s)
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function columna(i) {
    var s = '';
    i++;
    while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); }
    return s;
  }

  function nombreHoja(n, usados) {
    var base = String(n || 'Hoja').replace(/[\[\]:*?\/\\]/g, ' ').trim().slice(0, 31) || 'Hoja';
    var nombre = base, k = 2;
    while (usados[nombre.toLowerCase()]) { nombre = base.slice(0, 28) + ' ' + k++; }
    usados[nombre.toLowerCase()] = true;
    return nombre;
  }

  /* Estilos: 0 normal, 1 negrita (encabezado), 2 monto 0.00, 3 negrita + monto */
  var ESTILOS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>' +
    '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  /**
   * hoja: { nombre, filas: [[...encabezado], [...], ...], moneda: [índices de columnas con montos],
   *         negritas: [índices de filas (además del encabezado) en negrita] }
   * Una celda puede ser texto, número, null/'' (vacía), booleano o {v: número, monto: true}
   * (formato 0.00 solo para esa celda; ver XLSX.monto).
   */
  function hojaXml(hoja) {
    var moneda = {};
    (hoja.moneda || []).forEach(function (c) { moneda[c] = true; });
    var negritas = {};
    (hoja.negritas || []).forEach(function (f) { negritas[f] = true; });
    var anchos = [];
    var filasXml = hoja.filas.map(function (fila, r) {
      var celdas = fila.map(function (v, c) {
        var ref = columna(c) + (r + 1);
        var esMonto = !!moneda[c];
        if (v && typeof v === 'object' && 'v' in v) { esMonto = !!v.monto; v = v.v; } // Celda {v, monto}
        var largo = v === null || v === undefined ? 0 : String(typeof v === 'number' && esMonto ? v.toFixed(2) : v).length;
        anchos[c] = Math.max(anchos[c] || 8, Math.min(largo + 2, 60));
        if (v === null || v === undefined || v === '') return '';
        var negrita = r === 0 || negritas[r];
        if (typeof v === 'number' && isFinite(v)) {
          var s = esMonto && r > 0 ? (negrita ? 3 : 2) : (negrita ? 1 : 0);
          return '<c r="' + ref + '"' + (s ? ' s="' + s + '"' : '') + '><v>' + v + '</v></c>';
        }
        if (typeof v === 'boolean') v = v ? 'Sí' : 'No';
        return '<c r="' + ref + '" t="inlineStr"' + (negrita ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
      }).join('');
      return '<row r="' + (r + 1) + '">' + celdas + '</row>';
    }).join('');
    var cols = anchos.length ? '<cols>' + anchos.map(function (w, i) {
      return '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (w || 10) + '" customWidth="1"/>';
    }).join('') + '</cols>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
      cols + '<sheetData>' + filasXml + '</sheetData></worksheet>';
  }

  /** Genera el libro .xlsx (Uint8Array) a partir de una lista de hojas. */
  function libro(hojas) {
    if (!hojas || !hojas.length) hojas = [{ nombre: 'Hoja1', filas: [['(sin datos)']] }];
    var usados = {};
    var nombres = hojas.map(function (h) { return nombreHoja(h.nombre, usados); });
    var archivos = [];
    var agregar = function (nombre, texto) { archivos.push({ nombre: nombre, datos: utf8(texto) }); };
    agregar('[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      hojas.map(function (h, i) {
        return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
      }).join('') + '</Types>');
    agregar('_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>');
    agregar('xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheets>' + nombres.map(function (n, i) {
        return '<sheet name="' + xml(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>';
      }).join('') + '</sheets></workbook>');
    agregar('xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      hojas.map(function (h, i) {
        return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>';
      }).join('') +
      '<Relationship Id="rId' + (hojas.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>');
    agregar('xl/styles.xml', ESTILOS);
    hojas.forEach(function (h, i) { agregar('xl/worksheets/sheet' + (i + 1) + '.xml', hojaXml(h)); });
    return zip(archivos);
  }

  /** Genera y descarga el archivo. nombreArchivo sin extensión o con .xlsx. */
  function descargar(nombreArchivo, hojas) {
    var nombre = String(nombreArchivo).replace(/[\\\/:*?"<>|]+/g, '-');
    if (!/\.xlsx$/i.test(nombre)) nombre += '.xlsx';
    U.descargar(nombre, libro(hojas), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    U.toast('Excel descargado: ' + nombre);
    return nombre;
  }

  /** Celda numérica con formato de monto (0.00), para hojas de "Concepto / Valor". */
  function monto(n) { return { v: U.r2(n), monto: true }; }

  return { libro: libro, descargar: descargar, monto: monto, zip: zip, crc32: crc32 };
})();
