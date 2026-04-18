// =============================================================================
// MIGRACIÓN FIREBASE CRM → SUPABASE
// Archivo: Migracion_Supabase.gs
// Ejecutar en orden:
// 1. testConexionSupabase()     → verificar conexión
// 2. migrarClientes()           → ~6.000 clientes
// 3. migrarContratos()          → ~1.000 contratos
// 4. migrarContactos()          → ~1.500 contactos
// 5. migrarGestiones()          → historial gestiones
// 6. verificarMigracion()       → comparar conteos
// =============================================================================

var SUPABASE_URL = 'https://hestxmvdzowdnalulurd.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhlc3R4bXZkem93ZG5hbHVsdXJkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0OTU0OTksImV4cCI6MjA5MTA3MTQ5OX0.F1IVhhjQG3xc9t4O0fYtEquGt3Fbmq3ZZO6OTP1h1Ns';

// =============================================================================
// HELPER: llamada a Supabase REST API
// =============================================================================
function supabaseInsert(tabla, datos) {
  var url = SUPABASE_URL + '/rest/v1/' + tabla;
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'apikey':        SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY,
      'Prefer':        'resolution=merge-duplicates' // upsert por unique key
    },
    payload: JSON.stringify(datos),
    muteHttpExceptions: true
  });
  var code = resp.getResponseCode();
  if (code !== 200 && code !== 201) {
    Logger.log('ERROR supabaseInsert ' + tabla + ': ' + resp.getContentText().substring(0,200));
    return false;
  }
  return true;
}

function supabaseUpsert(tabla, datos) {
  var url = SUPABASE_URL + '/rest/v1/' + tabla;
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'apikey':        SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY,
      'Prefer':        'resolution=merge-duplicates,return=minimal'
    },
    payload: JSON.stringify(datos),
    muteHttpExceptions: true
  });
  var code = resp.getResponseCode();
  if (code !== 200 && code !== 201) {
    Logger.log('ERROR supabaseUpsert ' + tabla + ': ' + resp.getContentText().substring(0,200));
    return false;
  }
  return true;
}

// =============================================================================
// TEST CONEXIÓN
// =============================================================================
function testConexionSupabase() {
  var url = SUPABASE_URL + '/rest/v1/clientes?limit=1';
  var resp = UrlFetchApp.fetch(url, {
    headers: {
      'apikey':        SUPABASE_KEY,
      'Authorization': 'Bearer ' + SUPABASE_KEY
    },
    muteHttpExceptions: true
  });
  Logger.log('Status: ' + resp.getResponseCode());
  Logger.log('Body: '   + resp.getContentText().substring(0,200));
  if (resp.getResponseCode() === 200) {
    Logger.log('✅ Conexión Supabase OK');
  } else {
    Logger.log('❌ Error de conexión — verificar URL y API Key');
  }
}

// =============================================================================
// MIGRAR CLIENTES
// Lee Firebase y escribe en Supabase en lotes de 200
// =============================================================================
function migrarClientes() {
  Logger.log('=== MIGRANDO CLIENTES Firebase → Supabase ===');
  var inicio = new Date();

  var data = firebaseGet('clientes') || {};
  var rutKeys = Object.keys(data);
  Logger.log('Total clientes en Firebase: ' + rutKeys.length);

  var insertados = 0, errores = 0, saltados = 0;
  var lote = [];
  var BATCH = 200;

  rutKeys.forEach(function(rutKey) {
    var c   = data[rutKey] || {};
    var d   = c.datos || {};
    var rut = d.rut || '';

    // Saltar registros sin RUT válido
    if (!rut || rut.length < 5) { saltados++; return; }

    lote.push({
      rut:             rut,
      rut_key:         rutKey,
      razon_social:    d.razon_social    || null,
      nombre_fantasia: d.nombre_fantasia || null,
      giro:            d.giro            || null,
      email:           d.email           || null,
      email_cobranza:  d.email_cobranza  || null,
      nombre_cobranza: d.nombre_cobranza || null,
      telefono:        d.telefono        || null,
      whatsapp:        d.whatsapp        || null,
      vendedor:        d.vendedor        || null,
      observacion:     d.observacion     || null,
      direccion:       d.direccion       || null,
      comuna:          d.comuna          || null,
      ciudad:          d.ciudad          || null,
      lat:             d.lat             || null,
      lng:             d.lng             || null,
      tiene_contrato:  d.tiene_contrato  || false,
      contrato_activo: d.contrato_activo || false,
      activo:          true,
      ultima_sync:     d.ultima_sync_contacto || null
    });

    // Enviar cuando llegamos al tamaño del lote
    if (lote.length >= BATCH) {
      if (supabaseUpsert('clientes', lote)) {
        insertados += lote.length;
        Logger.log('Lote OK: ' + insertados + '/' + rutKeys.length);
      } else {
        errores += lote.length;
      }
      lote = [];
    }
  });

  // Último lote
  if (lote.length > 0) {
    if (supabaseUpsert('clientes', lote)) {
      insertados += lote.length;
    } else {
      errores += lote.length;
    }
  }

  var seg = Math.round((new Date() - inicio) / 1000);
  Logger.log('=== CLIENTES COMPLETADO en ' + seg + 's ===');
  Logger.log('Insertados: ' + insertados + ' | Errores: ' + errores + ' | Saltados: ' + saltados);
  return { insertados: insertados, errores: errores, saltados: saltados };
}

// =============================================================================
// MIGRAR CONTRATOS
// =============================================================================
function migrarContratos() {
  Logger.log('=== MIGRANDO CONTRATOS Firebase → Supabase ===');

  var data = firebaseGet('clientes') || {};
  var insertados = 0, errores = 0, saltados = 0;
  var lote = [];
  var BATCH = 200;

  Object.keys(data).forEach(function(rk) {
    var c    = data[rk] || {};
    var d    = c.datos    || {};
    var cont = c.contrato || {};
    var rut  = d.rut || '';

    // Saltar si no tiene nodo contrato o no tiene contrato marcado
    if (!rut || !c.contrato || (!d.tiene_contrato && !d.contrato_activo)) {
      saltados++; return;
    }

    function parseDate(val) {
      if (!val || val === '') return null;
      try {
        var d2 = new Date(val);
        if (isNaN(d2.getTime())) return null;
        return Utilities.formatDate(d2, 'America/Santiago', 'yyyy-MM-dd');
      } catch(e) { return null; }
    }

    lote.push({
      rut_cliente:  rut,
      num_contrato: cont.num_contrato  || null,
      titulo:       cont.titulo        || null,
      descripcion:  cont.descripcion   || null,
      tipo_fact:    cont.tipo_fact     || null,
      con_detalle:  cont.con_detalle   || null,
      moneda:       cont.moneda        || null,
      facturacion:  cont.facturacion   || null,
      area_negocio: cont.area_negocio  || null,
      vendedor:     cont.vendedor      || null,
      cond_pago:    cont.cond_pago     || null,
      prioridad:    cont.prioridad     || null,
      estado:       cont.estado        || null,
      activo:       cont.activo        || false,
      fecha_inicio: parseDate(cont.fecha_inicio),
      fecha_termino:parseDate(cont.fecha_termin),
      fecha_factur: parseDate(cont.fecha_factur),
      observacion:  cont.observacion   || null,
      ultima_sync:  cont.ultima_sync   || null
    });

    if (lote.length >= BATCH) {
      if (supabaseUpsert('contratos', lote)) {
        insertados += lote.length;
        Logger.log('Lote contratos OK: ' + insertados);
      } else { errores += lote.length; }
      lote = [];
    }
  });

  if (lote.length > 0) {
    if (supabaseUpsert('contratos', lote)) insertados += lote.length;
    else errores += lote.length;
  }

  Logger.log('=== CONTRATOS: ' + insertados + ' OK | ' + errores + ' errores | ' + saltados + ' sin contrato ===');
  return { insertados: insertados, errores: errores };
}

// =============================================================================
// MIGRAR CONTACTOS
// =============================================================================
function migrarContactos() {
  Logger.log('=== MIGRANDO CONTACTOS Firebase → Supabase ===');

  var data = firebaseGet('clientes') || {};
  var insertados = 0, errores = 0, sinContacto = 0;
  var lote = [];
  var BATCH = 300;

  Object.keys(data).forEach(function(rutKey) {
    var c    = data[rutKey] || {};
    var d    = c.datos    || {};
    var ctos = c.contactos || {};
    var rut  = d.rut || '';

    if (!rut) return;
    if (!Object.keys(ctos).length) { sinContacto++; return; }

    Object.keys(ctos).forEach(function(ctoId) {
      var cto = ctos[ctoId] || {};

      lote.push({
        rut_cliente: rut,
        id_softnet:  String(cto.id || ctoId),
        nombre:      cto.nombre   || null,
        cargo:       cto.cargo    || null,
        email:       cto.email    || null,
        telefono:    cto.telefono || null,
        celular:     cto.celular  || null,
        whatsapp:    cto.whatsapp || null,
        es_cobranza: cto.es_cobranza || false,
        tiene_email: cto.tiene_email || false
      });

      if (lote.length >= BATCH) {
        if (supabaseUpsert('contactos', lote)) {
          insertados += lote.length;
          Logger.log('Lote contactos OK: ' + insertados);
        } else { errores += lote.length; }
        lote = [];
      }
    });
  });

  if (lote.length > 0) {
    if (supabaseUpsert('contactos', lote)) insertados += lote.length;
    else errores += lote.length;
  }

  Logger.log('=== CONTACTOS: ' + insertados + ' OK | ' + errores + ' errores | ' + sinContacto + ' sin contactos ===');
  return { insertados: insertados, errores: errores };
}

// =============================================================================
// MIGRAR GESTIONES (historial de contacto comercial)
// =============================================================================
function migrarGestiones() {
  Logger.log('=== MIGRANDO GESTIONES Firebase → Supabase ===');

  var data = firebaseGet('clientes') || {};
  var insertados = 0, errores = 0, sinGestiones = 0;
  var lote = [];
  var BATCH = 300;

  Object.keys(data).forEach(function(rutKey) {
    var c    = data[rutKey] || {};
    var d    = c.datos || {};
    var hist = c.historial_gestion || {};
    var rut  = d.rut || '';

    if (!rut) return;
    if (!Object.keys(hist).length) { sinGestiones++; return; }

    Object.keys(hist).forEach(function(gId) {
      var g = hist[gId] || {};

      lote.push({
        rut_cliente: rut,
        tipo:        g.tipo       || 'comentario',
        detalle:     g.detalle    || null,
        resultado:   g.resultado  || null,
        fecha:       g.fecha      || new Date().toISOString(),
        fecha_fmt:   g.fecha_fmt  || null,
        usuario:     g.usuario    || null
      });

      if (lote.length >= BATCH) {
        if (supabaseUpsert('gestiones_crm', lote)) {
          insertados += lote.length;
          Logger.log('Lote gestiones OK: ' + insertados);
        } else { errores += lote.length; }
        lote = [];
      }
    });
  });

  if (lote.length > 0) {
    if (supabaseUpsert('gestiones_crm', lote)) insertados += lote.length;
    else errores += lote.length;
  }

  Logger.log('=== GESTIONES: ' + insertados + ' OK | ' + errores + ' errores | ' + sinGestiones + ' sin gestiones ===');
  return { insertados: insertados, errores: errores };
}

// =============================================================================
// MIGRACIÓN COMPLETA — ejecuta todo en orden
// Tiempo estimado: ~5-8 minutos
// =============================================================================
function migrarTodo() {
  Logger.log('======================================');
  Logger.log('INICIO MIGRACIÓN COMPLETA');
  Logger.log('======================================');
  var inicio = new Date();

  var r1 = migrarClientes();
  Utilities.sleep(2000);

  var r2 = migrarContratos();
  Utilities.sleep(2000);

  var r3 = migrarContactos();
  Utilities.sleep(2000);

  var r4 = migrarGestiones();

  var seg = Math.round((new Date() - inicio) / 1000);
  Logger.log('======================================');
  Logger.log('MIGRACIÓN COMPLETADA en ' + seg + 's');
  Logger.log('Clientes:  ' + r1.insertados + ' migrados');
  Logger.log('Contratos: ' + r2.insertados + ' migrados');
  Logger.log('Contactos: ' + r3.insertados + ' migrados');
  Logger.log('Gestiones: ' + r4.insertados + ' migrados');
  Logger.log('======================================');
}

// =============================================================================
// VERIFICACIÓN FINAL — compara conteos Firebase vs Supabase
// =============================================================================
function verificarMigracion() {
  Logger.log('=== VERIFICACIÓN MIGRACIÓN ===');

  // Conteos Firebase
  var data = firebaseGet('clientes') || {};
  var fbClientes = 0, fbContratos = 0, fbContactos = 0;

  Object.keys(data).forEach(function(rk) {
    var c = data[rk] || {};
    var d = c.datos  || {};
    if (d.rut && d.rut.length >= 5) fbClientes++;
    if (c.contrato && (d.tiene_contrato || d.contrato_activo)) fbContratos++;
    fbContactos += Object.keys(c.contactos || {}).length;
  });

  // Conteos Supabase — usando select=count
  function countSupabase(tabla) {
    var url = SUPABASE_URL + '/rest/v1/' + tabla + '?select=count';
    var resp = UrlFetchApp.fetch(url, {
      headers: {
        'apikey':        SUPABASE_KEY,
        'Authorization': 'Bearer ' + SUPABASE_KEY,
        'Prefer':        'count=exact'
      },
      muteHttpExceptions: true
    });
    // El conteo viene en el header Content-Range: 0-24/6023
    var headers = resp.getAllHeaders();
    var range = headers['content-range'] || headers['Content-Range'] || '';
    Logger.log(tabla + ' content-range: ' + range);
    if (range.indexOf('/') !== -1) {
      return parseInt(range.split('/')[1]) || 0;
    }
    // Fallback: contar el array devuelto
    try {
      var arr = JSON.parse(resp.getContentText());
      return Array.isArray(arr) ? arr.length : 0;
    } catch(e) { return 0; }
  }

  var sbClientes  = countSupabase('clientes');
  var sbContratos = countSupabase('contratos');
  var sbContactos = countSupabase('contactos');

  Logger.log('');
  Logger.log('Tabla        Firebase   Supabase   OK?');
  Logger.log('──────────────────────────────────────');
  Logger.log('Clientes:    ' + fbClientes  + '      ' + sbClientes  + '      ' + (Math.abs(fbClientes-sbClientes)   <= 5 ? '✅' : '⚠️'));
  Logger.log('Contratos:   ' + fbContratos + '      ' + sbContratos + '      ' + (Math.abs(fbContratos-sbContratos) <= 5 ? '✅' : '⚠️'));
  Logger.log('Contactos:   ' + fbContactos + '      ' + sbContactos + '      ' + (Math.abs(fbContactos-sbContactos) <= 5 ? '✅' : '⚠️'));
}
function diagnosticoContratos() {
  var data = firebaseGet('clientes') || {};
  var conContrato = 0, sinContrato = 0;
  var muestraCC = null, muestraSC = null;

  Object.keys(data).forEach(function(rk) {
    var c = data[rk] || {};
    var d = c.datos || {};
    
    // Buscar clientes con contrato según datos
    if (d.tiene_contrato || d.contrato_activo) {
      conContrato++;
      if (!muestraCC) {
        muestraCC = {
          rutKey: rk,
          datos_keys: Object.keys(d),
          tiene_nodo_contrato: !!c.contrato,
          contrato_keys: c.contrato ? Object.keys(c.contrato) : [],
          contrato_sample: c.contrato || null
        };
      }
    } else {
      sinContrato++;
      if (!muestraSC) muestraSC = { rutKey: rk, datos_keys: Object.keys(d) };
    }
  });

  Logger.log('Con contrato (según datos/): ' + conContrato);
  Logger.log('Sin contrato: ' + sinContrato);
  Logger.log('');
  Logger.log('Muestra CON contrato:');
  Logger.log(JSON.stringify(muestraCC, null, 2));
}