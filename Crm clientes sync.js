// =============================================================================
// CRM - Sincronización avanzada de clientes para módulo de seguimiento
// Archivo: CRM_Clientes_Sync.gs
// Agrega a sincronizarNVs():
//   - Últimas 4 NVs por cliente (frecuencia)
//   - Productos habituales
//   - Coordenadas desde geo_cache de Firebase drivers
// =============================================================================

var FIREBASE_DRIVERS_URL    = 'https://agua-san-cristobal-drivers-default-rtdb.firebaseio.com/';
var FIREBASE_DRIVERS_SECRET = 'gx8JiVGQJwmvjBUOmNOPyGtZexJdIzhOjTreyvSb';

function firebaseDriversGet(path) {
  var url = FIREBASE_DRIVERS_URL + path + '.json?auth=' + FIREBASE_DRIVERS_SECRET;
  var resp = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (resp.getResponseCode() !== 200) return null;
  return JSON.parse(resp.getContentText());
}

// =============================================================================
// SINCRONIZACIÓN COMPLETA DE NVs - reemplaza sincronizarNVs() en CRM.gs
// Incluye: últimas 4 NVs, frecuencia, productos, coordenadas
// =============================================================================
function sincronizarNVsCompleto() {
  Logger.log('Sincronizando NVs completo...');

  try {
    var ss   = SpreadsheetApp.openById(CONFIG_CRM.sheets_contratos_id);
    var hoja = ss.getSheetByName('Libro Notas venta');
    if (!hoja) throw new Error('Hoja "Libro Notas venta" no encontrada');

    var datos   = hoja.getDataRange().getValues();
    var headers = datos[0].map(function(h) { return String(h).trim(); });

    var col = {
      folio:       headers.indexOf('FOLIO'),
      total:       headers.indexOf('TOTAL'),
      razon:       headers.indexOf('RAZON'),
      rut:         headers.indexOf('RUT'),
      direccion:   headers.indexOf('DIRECCION'),
      ciudad:      headers.indexOf('CIUDAD'),
      comuna:      headers.indexOf('COMUNA'),
      fecha:       headers.indexOf('FECHA'),
      forma_pago:  headers.indexOf('FORMA DE PAGO'),
      operador:    headers.indexOf('OPERADOR'),
      estado:      headers.indexOf('ESTADO'),
      cantidad:    headers.indexOf('CANTIDAD'),
      descripcion: headers.indexOf('DESCRIPCION'),
      unitario:    headers.indexOf('UNITARIO')
    };

    var hoy = new Date();
    // Agrupar todas las NVs por cliente
    var clientesMap = {}; // rut → { nvs:[], productos:{} }

    for (var i = 1; i < datos.length; i++) {
      var fila = datos[i];
      var rut  = String(fila[col.rut] || '').trim();
      if (!rut) continue;
      var fechaVal = fila[col.fecha];
      var fecha    = fechaVal ? new Date(fechaVal) : null;
      if (!fecha || isNaN(fecha.getTime())) continue;

      var rutKey = normalizarRut(rut);
      if (!clientesMap[rutKey]) {
        clientesMap[rutKey] = {
          rut:          rut,
          razon_social: String(fila[col.razon]     || '').trim(),
          direccion:    String(fila[col.direccion]  || '').trim(),
          ciudad:       String(fila[col.ciudad]     || '').trim(),
          comuna:       String(fila[col.comuna]     || '').trim(),
          nvs:          [],
          productos:    {}
        };
      }

      var c = clientesMap[rutKey];

      // Actualizar dirección si no la tenemos
      if (!c.direccion && fila[col.direccion]) {
        c.direccion = String(fila[col.direccion] || '').trim();
        c.ciudad    = String(fila[col.ciudad]    || '').trim();
        c.comuna    = String(fila[col.comuna]    || '').trim();
      }

      // Guardar NV
      c.nvs.push({
        folio:      fila[col.folio]  || '',
        fecha:      fecha,
        fecha_str:  Utilities.formatDate(fecha, 'America/Santiago', 'yyyy-MM-dd'),
        total:      parseInt(fila[col.total]    || 0),
        cantidad:   parseInt(fila[col.cantidad] || 0),
        forma_pago: String(fila[col.forma_pago] || '').trim(),
        operador:   String(fila[col.operador]   || '').trim(),
        estado:     String(fila[col.estado]     || '').trim()
      });

      // Acumular productos
      var desc = String(fila[col.descripcion] || '').trim();
      var qty  = parseInt(fila[col.cantidad] || 0);
      if (desc && qty > 0) {
        // Simplificar descripción larga
        var descCorta = desc.length > 50 ? desc.substring(0, 50) : desc;
        if (!c.productos[descCorta]) c.productos[descCorta] = 0;
        c.productos[descCorta] += qty;
      }
    }

    Logger.log('Clientes en NVs: ' + Object.keys(clientesMap).length);

    // Obtener coordenadas del geocache
    Logger.log('Cargando geocache...');
    var geocache = firebaseDriversGet('geo_cache') || {};
    Logger.log('Entradas geocache: ' + Object.keys(geocache).length);

    var actualizaciones = {};
    var inactivos       = {};
    var stats = { total: 0, con_coords: 0, inactivos: 0 };

    Object.keys(clientesMap).forEach(function(rutKey) {
      var c    = clientesMap[rutKey];
      stats.total++;

      // Ordenar NVs por fecha descendente
      c.nvs.sort(function(a, b) { return b.fecha - a.fecha; });

      var ultimaNV  = c.nvs[0];
      var diasSinNV = Math.floor((hoy - ultimaNV.fecha) / 86400000);

      // Calcular frecuencia promedio entre últimas 4 NVs
      var frecuenciaDias = null;
      var ultimas4 = c.nvs.slice(0, 4);
      if (ultimas4.length >= 2) {
        var difTotal = 0;
        for (var k = 0; k < ultimas4.length - 1; k++) {
          difTotal += Math.abs(ultimas4[k].fecha - ultimas4[k+1].fecha);
        }
        frecuenciaDias = Math.round(difTotal / (ultimas4.length - 1) / 86400000);
      }

      // Top 3 productos más comprados
      var topProductos = Object.keys(c.productos)
        .map(function(d) { return { desc: d, qty: c.productos[d] }; })
        .sort(function(a, b) { return b.qty - a.qty; })
        .slice(0, 3);

      // Buscar coordenadas en geocache
      var coords = null;
      var rutNorm = c.rut; // ej: "09258038-5"  ← tal cual está en el geocache

      // 1° intento: la clave del geocache EMPIEZA con el RUT exacto
      Object.keys(geocache).forEach(function(gk) {
        if (coords) return;
        var gv = geocache[gk];
        if (!gv || !gv.lat || !gv.lon) return;
        if (gk.indexOf(rutNorm + '_') === 0 || gk.indexOf(rutNorm + ' ') === 0) {
          coords = { lat: gv.lat, lng: gv.lon }; // ojo: en drivers es "lon" no "lng"
        }
      });

      // 2° intento: comparar campo rut dentro del objeto geocache
      if (!coords) {
        Object.keys(geocache).forEach(function(gk) {
          if (coords) return;
          var gv = geocache[gk];
          if (!gv || !gv.lat || !gv.lon) return;
          if (gv.rut && gv.rut === rutNorm) {
            coords = { lat: gv.lat, lng: gv.lon };
          }
        });
         }

      if (coords) stats.con_coords++;

      // Últimas 4 NVs para mostrar en ficha
      var hist4 = ultimas4.map(function(nv) {
        return {
          folio:     nv.folio,
          fecha:     nv.fecha_str,
          total:     nv.total,
          cantidad:  nv.cantidad,
          forma_pago: nv.forma_pago
        };
      });

      // Datos de actividad completos
      actualizaciones['clientes/' + rutKey + '/actividad'] = {
        ultima_nv_fecha:   ultimaNV.fecha_str,
        ultima_nv_folio:   ultimaNV.folio,
        ultima_nv_monto:   ultimaNV.total,
        ultima_nv_operador: ultimaNV.operador,
        dias_sin_nv:       diasSinNV,
        total_nvs:         c.nvs.length,
        frecuencia_dias:   frecuenciaDias,
        inactivo:          diasSinNV >= CONFIG_CRM.dias_inactivo,
        ultima_sync:       hoy.toISOString(),
        historial_4:       hist4,
        top_productos:     topProductos
      };

      // Dirección y coordenadas en datos
      if (c.direccion) {
        actualizaciones['clientes/' + rutKey + '/datos/direccion'] = c.direccion;
        actualizaciones['clientes/' + rutKey + '/datos/comuna']    = c.comuna;
        actualizaciones['clientes/' + rutKey + '/datos/ciudad']    = c.ciudad;
      }
      if (coords) {
        actualizaciones['clientes/' + rutKey + '/datos/lat'] = coords.lat;
        actualizaciones['clientes/' + rutKey + '/datos/lng'] = coords.lng;
      }

      // Actualizar razon_social si la tenemos
      actualizaciones['clientes/' + rutKey + '/datos/razon_social'] = c.razon_social;
      actualizaciones['clientes/' + rutKey + '/datos/rut']          = c.rut;
      actualizaciones['clientes/' + rutKey + '/datos/ultima_actividad'] = ultimaNV.fecha_str;

      // Alerta inactivos
      if (diasSinNV >= CONFIG_CRM.dias_inactivo) {
        stats.inactivos++;
        inactivos[rutKey] = {
          rut:           c.rut,
          razon_social:  c.razon_social,
          direccion:     c.direccion,
          comuna:        c.comuna,
          dias_sin_nv:   diasSinNV,
          ultima_nv:     ultimaNV.fecha_str,
          lat:           coords ? coords.lat : null,
          lng:           coords ? coords.lng : null
        };
      }
    });

    // Guardar en Firebase chunks
    var claves = Object.keys(actualizaciones);
    Logger.log('Guardando ' + claves.length + ' entradas en Firebase...');
    var CHUNK = 200;
    for (var j = 0; j < claves.length; j += CHUNK) {
      var chunk = {};
      claves.slice(j, j + CHUNK).forEach(function(k) { chunk[k] = actualizaciones[k]; });
      firebasePatch('', chunk);
    }

    firebasePut('alertas/inactivos', inactivos);
    firebasePatch('sync_status/nvs', {
      ultima_sync:  hoy.toISOString(),
      estado:       'OK',
      total_nvs:    datos.length - 1,
      clientes:     stats.total,
      con_coords:   stats.con_coords,
      inactivos:    stats.inactivos
    });

    var msg = 'NVs sincronizadas: ' + stats.total + ' clientes, ' +
              stats.con_coords + ' con coordenadas, ' +
              stats.inactivos + ' inactivos';
    Logger.log(msg);
    return { success: true, message: msg, stats: stats };

  } catch(e) {
    Logger.log('ERROR sincronizarNVsCompleto: ' + e.message);
    return { success: false, message: e.message };
  }
}

// Test
function testNVsCompleto() {
  var r = sincronizarNVsCompleto();
  Logger.log(JSON.stringify(r));
}