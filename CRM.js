// =============================================================================
// CRM AGUA SAN CRISTÓBAL — Backend Supabase
// Archivo: CRM.gs
// Versión: 2.0 — migrado de Firebase a Supabase
// =============================================================================

var CONFIG_CRM = {
  // Supabase
  supabase_url: 'https://hestxmvdzowdnalulurd.supabase.co',
  supabase_key: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhlc3R4bXZkem93ZG5hbHVsdXJkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzU0OTU0OTksImV4cCI6MjA5MTA3MTQ5OX0.F1IVhhjQG3xc9t4O0fYtEquGt3Fbmq3ZZO6OTP1h1Ns',

  // API Softnet (se mantiene para email y datos)
  api_url:      'https://api.softnet.cl',
  api_username: 'ANDRES',
  api_password: '1980',
  api_rut:      '99536200-7',

  // Email
  email_cobranza:  'aguasancristobal.cobranza@gmail.com',
  email_ventas:    'aguasancristobal.ventas@gmail.com',
  nombre_empresa:  'Agua San Cristóbal',
  link_pago:       'https://www.webpay.cl/company/32131',
  
};
// =============================================================================
// SEGURIDAD — EMAILS
// NUNCA cambiar a true — los emails solo se envían desde el dashboard manualmente
// =============================================================================
var EMAILS_ACTIVOS = false;
// =============================================================================
// SUPABASE — HELPERS
// =============================================================================
function sbHeaders() {
  return {
    'apikey':        CONFIG_CRM.supabase_key,
    'Authorization': 'Bearer ' + CONFIG_CRM.supabase_key,
    'Content-Type':  'application/json'
  };
}

function sbGet(tabla, params) {
  var url = CONFIG_CRM.supabase_url + '/rest/v1/' + tabla;
  if (params) url += '?' + params;
  var resp = UrlFetchApp.fetch(url, {
    headers: sbHeaders(),
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() !== 200) {
    Logger.log('sbGet ERROR ' + tabla + ': ' + resp.getContentText().substring(0,200));
    return null;
  }
  return JSON.parse(resp.getContentText());
}

function sbPost(tabla, datos, onConflict) {
  var url = CONFIG_CRM.supabase_url + '/rest/v1/' + tabla;
  if (onConflict) url += '?on_conflict=' + onConflict;
  var headers = sbHeaders();
  // Con onConflict (upsert) no pedimos body de respuesta
  headers['Prefer'] = onConflict
    ? 'resolution=merge-duplicates,return=minimal'
    : 'return=representation';
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify(datos),
    muteHttpExceptions: true
  });
  var code = resp.getResponseCode();
  if (code !== 200 && code !== 201 && code !== 204) {
    Logger.log('sbPost ERROR ' + tabla + ' (' + code + '): ' + resp.getContentText().substring(0,200));
    return null;
  }
  // return=minimal devuelve body vacío (204) — no parsear
  var body = resp.getContentText();
  if (!body || body.trim() === '') return true;
  try { return JSON.parse(body); }
  catch(e) { return true; } // body no vacío pero no JSON — igual OK
}

function sbPatch(tabla, datos, filtro) {
  var url = CONFIG_CRM.supabase_url + '/rest/v1/' + tabla + '?' + filtro;
  var headers = sbHeaders();
  headers['Prefer'] = 'return=minimal';
  var resp = UrlFetchApp.fetch(url, {
    method: 'patch',
    contentType: 'application/json',
    headers: headers,
    payload: JSON.stringify(datos),
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() !== 204) {
    Logger.log('sbPatch ERROR ' + tabla + ': ' + resp.getContentText().substring(0,200));
    return false;
  }
  return true;
}

// Ejecutar query SQL via RPC (para vistas complejas)
function sbRpc(funcion, params) {
  var url = CONFIG_CRM.supabase_url + '/rest/v1/rpc/' + funcion;
  var resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'application/json',
    headers: sbHeaders(),
    payload: JSON.stringify(params || {}),
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() !== 200) {
    Logger.log('sbRpc ERROR ' + funcion + ': ' + resp.getContentText().substring(0,200));
    return null;
  }
  return JSON.parse(resp.getContentText());
}

// =============================================================================
// SOFTNET — AUTENTICACIÓN (se mantiene para emails)
// =============================================================================
var _tokenCache = null;
var _tokenTimestamp = null;
var TOKEN_DURACION_MS = 3600000;

function loginSoftnet() {
  var ahora = new Date().getTime();
  if (_tokenCache && _tokenTimestamp && (ahora - _tokenTimestamp) < TOKEN_DURACION_MS) {
    return _tokenCache;
  }
  var response = UrlFetchApp.fetch(CONFIG_CRM.api_url + '/login', {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({
      username: CONFIG_CRM.api_username,
      password: CONFIG_CRM.api_password,
      rut:      CONFIG_CRM.api_rut
    }),
    muteHttpExceptions: true
  });
  var data = JSON.parse(response.getContentText());
  if (!data.token) throw new Error('Login Softnet fallido');
  _tokenCache = data.token;
  _tokenTimestamp = ahora;
  return _tokenCache;
}

// =============================================================================
// WEB APP
// =============================================================================
function doGet(e) {
  return HtmlService
    .createHtmlOutputFromFile('CRMApp')
    .setTitle('CRM - Agua San Cristóbal')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// =============================================================================
// FUNCIONES EXPUESTAS AL FRONTEND
// =============================================================================

// Dashboard: stats generales
function getDashboardData() {
  try {
    var cobranza = sbGet('v_resumen_cobranza',
      'select=rut,monto_total_deuda,n_documentos,dias_mayor_atraso,estado_pago,tiene_contrato');

    var stats = { m30:0, m60:0, m90:0, totalDeuda:0, totalDocs:0, conContrato:0, sinContrato:0 };
    if (cobranza) {
      cobranza.forEach(function(c) {
        stats.totalDeuda += parseFloat(c.monto_total_deuda || 0);
        stats.totalDocs  += parseInt(c.n_documentos || 0);
        if (c.estado_pago === '30dias') stats.m30++;
        if (c.estado_pago === '60dias') stats.m60++;
        if (c.estado_pago === '90dias') stats.m90++;
        if (c.tiene_contrato) stats.conContrato++;
        else stats.sinContrato++;
      });
    }

    // Inactivos — retornar lista completa para el mini-listado
    var inactivos = sbGet('actividad_clientes',
      'inactivo=eq.true&select=rut,razon_social,dias_sin_nv&order=dias_sin_nv.desc&limit=20');

    return {
      success: true,
      cobranza: {
        total:         cobranza ? cobranza.length : 0,
        total_deuda:   stats.totalDeuda,
        total_docs:    stats.totalDocs,
        morosos_30:    stats.m30,
        morosos_60:    stats.m60,
        morosos_90:    stats.m90,
        con_contrato:  stats.conContrato,
        sin_contrato:  stats.sinContrato
      },
      inactivos:      inactivos || [],   // ← ahora es LISTA no número
      ultima_sync:    new Date().toISOString()
    };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Clientes con deuda (cobranza)
function getClientesConDeuda(filtro) {
  try {
    filtro = filtro || 'todos';
    var params = 'select=rut,razon_social,email_cobranza,whatsapp,tiene_contrato,' +
                 'n_documentos,monto_total_deuda,dias_mayor_atraso,estado_pago,documentos' +
                 '&order=dias_mayor_atraso.desc';
    if (filtro !== 'todos') {
      params += '&estado_pago=eq.' + filtro;
    }
    var data = sbGet('v_resumen_cobranza', params);
    return { success: true, clientes: data || [], total: data ? data.length : 0 };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Todos los clientes para módulo Clientes
function getClientesCRM() {
  try {
    var BATCH = 1000;
    
    // Paginar clientes maestro
    var maestro = [];
    var offset = 0;
    while(true) {
      var lote = sbGet('clientes',
        'select=rut,razon_social,email,whatsapp,telefono,direccion,comuna,' +
        'lat,lng,tiene_contrato,contrato_activo' +
        '&order=rut.asc&limit=' + BATCH + '&offset=' + offset);
      if (!lote || !lote.length) break;
      maestro = maestro.concat(lote);
      if (lote.length < BATCH) break;
      offset += BATCH;
      if (offset > 8000) break; // seguridad
    }
    Logger.log('Maestro total: ' + maestro.length);

    // Paginar actividad
    var actividad = [];
    offset = 0;
    while(true) {
      var loteA = sbGet('actividad_clientes',
        'select=rut,ultima_nv_fecha,total_nvs,dias_sin_nv,inactivo,' +
        'historial_4,top_productos,frecuencia_dias' +
        '&order=rut.asc&limit=' + BATCH + '&offset=' + offset);
      if (!loteA || !loteA.length) break;
      actividad = actividad.concat(loteA);
      if (loteA.length < BATCH) break;
      offset += BATCH;
      if (offset > 6000) break;
    }
    Logger.log('Actividad total: ' + actividad.length);

    var mapaA = {};
    actividad.forEach(function(a) { mapaA[a.rut] = a; });

    var resultado = maestro.map(function(m) {
      var a = mapaA[m.rut] || {};
      var diasVal = (a.dias_sin_nv !== undefined && a.dias_sin_nv !== null) 
                    ? parseInt(a.dias_sin_nv) : null;
      if (isNaN(diasVal)) diasVal = null;
      return {
        rut:             m.rut,
        razon_social:    m.razon_social || '—',
        email:           m.email || '',
        whatsapp:        m.whatsapp || '',
        telefono:        m.telefono || '',
        direccion:       m.direccion || '',
        comuna:          m.comuna || '',
        lat:             m.lat || null,
        lng:             m.lng || null,
        tiene_contrato:  m.contrato_activo || m.tiene_contrato || false,
        ultima:          a.ultima_nv_fecha || null,
        dias:            diasVal,
        total_nvs:       parseInt(a.total_nvs || 0),
        frecuencia_dias: a.frecuencia_dias ? parseInt(a.frecuencia_dias) : null,
        historial_4:     a.historial_4 || '[]',
        top_productos:   a.top_productos || '[]',
        inactivo:        a.inactivo || false
      };
    });

    return { success: true, clientes: resultado };
  } catch(e) {
    Logger.log('ERROR getClientesCRM: ' + e.message);
    return { success: false, message: e.message };
  }
}

// Contratos activos
function getContratos() {
  try {
    var data = sbGet('contratos',
      'estado=eq.ACTIVO&select=num_contrato,rut_cliente,proveedor,titulo,' +
      'tipo_fact,facturacion,monto,con_detalle,fecha_inicio,fecha_termino' +
      '&order=proveedor.asc&limit=500');
    return { success: true, contratos: data || [] };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Ficha completa de un cliente
function getFichaCliente(rut) {
  try {
    // Datos maestros
    var cliente = sbGet('clientes', 'rut=eq.' + encodeURIComponent(rut) + '&limit=1');
    if (!cliente || !cliente.length) return { success: false, message: 'Cliente no encontrado' };
    var c = cliente[0];

    // Contrato activo
    var contratos = sbGet('contratos',
      'rut_cliente=eq.' + encodeURIComponent(rut) + '&estado=eq.ACTIVO&limit=5');

    // Contactos
    var contactos = sbGet('contactos',
      'rut_cliente=eq.' + encodeURIComponent(rut) + '&order=es_cobranza.desc');

    // Cobranza (desde vista)
    var cobranza = sbGet('v_cobranza',
      'rut=eq.' + encodeURIComponent(rut) + '&order=fecha.asc');

    // Resumen cobranza
    var resumenCob = sbGet('v_resumen_cobranza',
      'rut=eq.' + encodeURIComponent(rut) + '&limit=1');

    // Actividad
    var actividad = sbGet('v_actividad_clientes',
      'rut=eq.' + encodeURIComponent(rut) + '&limit=1');

    // Últimas 8 NVs
    var nvs = sbGet('notas_venta',
      'rut_cliente=eq.' + encodeURIComponent(rut) +
      '&select=numero_nv,folio,fecha,total_nv,cantidad,descripcion_item,operador' +
      '&order=fecha.desc&limit=8');

    // Gestiones
    var gestiones = sbGet('gestiones_crm',
      'rut_cliente=eq.' + encodeURIComponent(rut) + '&order=fecha.desc&limit=20');

    return {
      success:   true,
      datos:     c,
      contratos: contratos || [],
      contactos: contactos || [],
      cobranza:  {
        resumen:    resumenCob ? resumenCob[0] : null,
        documentos: cobranza  || []
      },
      actividad: actividad ? actividad[0] : null,
      nvs:       nvs        || [],
      gestiones: gestiones  || []
    };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Registrar gestión comercial
function registrarGestionManual(rut, tipo, detalle, resultado) {
  try {
    var fechaHoy = new Date();
    var data = sbPost('gestiones_crm', {
      rut_cliente: rut,
      tipo:        tipo,
      detalle:     detalle,
      resultado:   resultado,
      fecha:       fechaHoy.toISOString(),
      fecha_fmt:   Utilities.formatDate(fechaHoy, 'America/Santiago', 'dd-MM-yyyy HH:mm'),
      usuario:     Session.getActiveUser().getEmail()
    });
    return { success: true, message: 'Gestión registrada' };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Enviar email estado de cuenta (cobranza)
function enviarEmailManual(rut) {
  
  return enviarEmailEstadoCuenta(rut);
}

function enviarEmailEstadoCuenta(rut) {
  try {
    // Obtener datos desde Supabase
    var cliente = sbGet('clientes', 'rut=eq.' + encodeURIComponent(rut) + '&limit=1');
    if (!cliente || !cliente.length) throw new Error('Cliente no encontrado: ' + rut);
    var d = cliente[0];

    var emailCliente = d.email_cobranza || d.email || '';
    if (!emailCliente) return { success: false, message: 'Sin email: ' + (d.razon_social||rut) };

    // Documentos pendientes desde vista
    var docs = sbGet('v_cobranza',
      'rut=eq.' + encodeURIComponent(rut) + '&order=fecha.asc');

    // Resumen
    var resumen = sbGet('v_resumen_cobranza',
      'rut=eq.' + encodeURIComponent(rut) + '&limit=1');
    var res = resumen && resumen.length ? resumen[0] : {};

    if (!res.monto_total_deuda || res.monto_total_deuda <= 0) {
      return { success: false, message: d.razon_social + ' no tiene deuda pendiente' };
    }

    var fechaHoy = Utilities.formatDate(new Date(), 'America/Santiago', 'dd-MM-yyyy');
    var tipoDoc  = { '33':'Factura', '39':'Boleta', '52':'Guía Desp.', '61':'Nota Créd.' };

    var filasHTML = '';
    if (docs) {
      docs.forEach(function(doc) {
        var tipo  = tipoDoc[String(doc.tipo_doc)] || 'Documento';
        var dias  = parseInt(doc.dias_atraso || 0);
        var color = dias >= 90 ? '#ffebee' : dias >= 60 ? '#fff3e0' : dias >= 30 ? '#fffde7' : '#ffffff';
        filasHTML += '<tr style="background:' + color + '">' +
          '<td style="padding:8px;border-bottom:1px solid #eee">' + tipo + '</td>' +
          '<td style="padding:8px;border-bottom:1px solid #eee">' + (doc.cto_numero||'—') + '</td>' +
          '<td style="padding:8px;border-bottom:1px solid #eee">' + doc.fecha + '</td>' +
          '<td style="padding:8px;border-bottom:1px solid #eee;text-align:right">$' +
            parseInt(doc.total||0).toLocaleString('es-CL') + '</td>' +
          '<td style="padding:8px;border-bottom:1px solid #eee;text-align:center">' +
            dias + ' días</td>' +
          '</tr>';
      });
    }

    var totalDeuda = parseInt(res.monto_total_deuda||0).toLocaleString('es-CL');
    var tieneContrato = res.tiene_contrato;

    var htmlBody = '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body>' +
      '<div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto">' +
      '<div style="background:#0f4c75;padding:20px;text-align:center">' +
      '<h1 style="color:white;margin:0;font-size:22px">💧 Agua San Cristóbal</h1>' +
      '<p style="color:#90caf9;margin:5px 0 0">Estado de Cuenta</p></div>' +
      '<div style="padding:20px;background:#f8f9fa">' +
      '<p>Estimado/a <strong>' + (d.razon_social||rut) + '</strong>,</p>' +
      '<p>Le informamos que tiene documentos pendientes de pago al ' + fechaHoy + ':</p></div>' +
      '<div style="padding:0 20px">' +
      '<table style="width:100%;border-collapse:collapse;font-size:14px">' +
      '<thead><tr style="background:#0f4c75;color:white">' +
      '<th style="padding:10px;text-align:left">Tipo</th>' +
      '<th style="padding:10px;text-align:left">N° Doc</th>' +
      '<th style="padding:10px;text-align:left">Fecha</th>' +
      '<th style="padding:10px;text-align:right">Total</th>' +
      '<th style="padding:10px;text-align:center">Atraso</th>' +
      '</tr></thead><tbody>' + filasHTML + '</tbody>' +
      '<tfoot><tr style="background:#e3f2fd">' +
      '<td colspan="3" style="padding:10px;font-weight:bold">TOTAL ADEUDADO</td>' +
      '<td style="padding:10px;text-align:right;font-weight:bold;font-size:16px">$' + totalDeuda + '</td>' +
      '<td></td></tr></tfoot></table></div>' +
      '<div style="padding:30px 20px;text-align:center">' +
      (!tieneContrato ? '<p style="color:#555">Puede realizar su pago de forma segura en línea:</p>' +
      '<a href="' + CONFIG_CRM.link_pago + '" style="background:#1565c0;color:white;padding:15px 40px;' +
      'text-decoration:none;border-radius:8px;font-size:16px;font-weight:bold;display:inline-block">' +
      '💳 PAGAR EN LÍNEA</a>' : '') + '</div>' +
      '<div style="padding:20px;background:#f8f9fa;border-top:1px solid #eee">' +
      '<p style="margin:0;font-size:13px;color:#555"><strong>Transferencia bancaria:</strong><br>' +
      'Empresa: Juan y Sergio Vásquez S.A.<br>RUT: 99.536.200-7<br>' +
      'Banco BCI · Cuenta corriente N° 29442141</p></div>' +
      '<div style="padding:15px;background:#0f4c75;text-align:center">' +
      '<p style="color:#90caf9;font-size:12px;margin:0">Agua San Cristóbal · Santiago, Chile</p>' +
      '</div></div></body></html>';

    GmailApp.sendEmail(emailCliente,
      'Estado de Cuenta - Agua San Cristóbal - ' + fechaHoy,
      'Tiene documentos pendientes. Ver detalle en HTML.',
      {
        htmlBody: htmlBody,
        name:     CONFIG_CRM.nombre_empresa + ' - Cobranza',
        replyTo:  CONFIG_CRM.email_cobranza
      }
    );

    return { success: true, message: 'Email enviado a ' + emailCliente };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

// Envío masivo cobranza
function enviarEmailsMasivo(ruts) {
  
  try {
    var enviados=0, errores=0, sinEmail=0;
    ruts.forEach(function(rut) {
      try {
        var r = enviarEmailEstadoCuenta(rut);
        if (r.success) enviados++;
        else if (r.message && r.message.indexOf('Sin email') !== -1) sinEmail++;
        else errores++;
      } catch(e) { errores++; }
      Utilities.sleep(200);
    });
    return { success:true, message:'Enviados: '+enviados+' | Sin email: '+sinEmail+' | Errores: '+errores };
  } catch(e) {
    return { success:false, message:e.message };
  }
}

// Envío masivo promociones/ventas
function enviarEmailPromocion(ruts, asunto, cuerpo) {
  
  try {
    var enviados=0, errores=0, sinEmail=0;
    var fechaHoy = Utilities.formatDate(new Date(), 'America/Santiago', 'dd-MM-yyyy');

    ruts.forEach(function(rut) {
      try {
        var cliente = sbGet('clientes', 'rut=eq.' + encodeURIComponent(rut) + '&limit=1');
        if (!cliente || !cliente.length) { sinEmail++; return; }
        var d = cliente[0];
        var email = d.email || d.email_cobranza || '';
        if (!email) { sinEmail++; return; }

        var htmlBody = '<!DOCTYPE html><html><body>' +
          '<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">' +
          '<div style="background:#0f4c75;padding:20px;text-align:center">' +
          '<h2 style="color:white;margin:0">💧 Agua San Cristóbal</h2></div>' +
          '<div style="padding:24px">' +
          '<p>Estimado/a <strong>' + (d.razon_social||rut) + '</strong>,</p>' +
          '<p style="white-space:pre-wrap">' + cuerpo + '</p></div>' +
          '<div style="background:#f0f4f8;padding:14px;text-align:center;font-size:12px;color:#555">' +
          'Agua San Cristóbal · Santiago, Chile · ' + fechaHoy + '</div>' +
          '</div></body></html>';

        GmailApp.sendEmail(email, asunto, cuerpo, {
          htmlBody: htmlBody,
          name:     CONFIG_CRM.nombre_empresa + ' - Ventas',
          replyTo:  CONFIG_CRM.email_ventas
        });
        enviados++;
        Utilities.sleep(150);
      } catch(e) { errores++; }
    });

    return { success:true, message:'Enviados: '+enviados+' | Sin email: '+sinEmail+' | Errores: '+errores };
  } catch(e) {
    return { success:false, message:e.message };
  }
}

// Sincronización manual desde el frontend
// Solo actualiza contratos (lo único que cambia mensualmente)
function sincronizarManual() {
  Logger.log('Sincronización manual iniciada');
  // Los datos de cobranza y actividad son en tiempo real desde Supabase
  // Solo hay que actualizar contratos si cambiaron
  return { success: true, message: 'Datos en tiempo real desde Supabase ✅' };
}

function testConexionCRM() {
  var r = getDashboardData();
  Logger.log(JSON.stringify(r, null, 2));
}

// =============================================================================
// SINCRONIZAR COBRANZA — Softnet API → Supabase cobranza_snapshot
// Ejecutar diariamente via trigger
// =============================================================================
function sincronizarCobranza() {
  Logger.log('=== SINCRONIZANDO COBRANZA Softnet → Supabase ===');
  var inicio = new Date();

  try {
    // 1. Descargar desde Softnet API
    var resp = UrlFetchApp.fetch(
      CONFIG_CRM.api_url + '/informes/ventasPorCobrar',
      { headers: { 'token': loginSoftnet(), 'Content-Type': 'application/json' },
        muteHttpExceptions: true }
    );
    var data = JSON.parse(resp.getContentText());
    if (!Array.isArray(data)) throw new Error('Respuesta inesperada Softnet: ' + resp.getContentText().substring(0,100));
    Logger.log('Clientes con deuda desde Softnet: ' + data.length);

    // 2. Obtener mapa de contratos activos desde Supabase
    var contratosRaw = sbGet('contratos', 'estado=eq.ACTIVO&select=rut_cliente');
    var rutsConContrato = {};
    if (contratosRaw) {
      contratosRaw.forEach(function(ct) {
        if (ct.rut_cliente) rutsConContrato[ct.rut_cliente] = true;
      });
    }

    // 3. Procesar cada cliente con deuda
    var hoy  = new Date();
    var lote = [];
    var BATCH = 100;
    var insertados = 0, errores = 0;

    data.forEach(function(c) {
      var rut    = String(c.rut_cliente || '').trim();
      var nombre = String(c.cliente     || '').trim();
      var monto  = parseInt(c.Monto     || 0);
      var nDocs  = parseInt(c.Documentos|| 0);
      if (!rut) return;

      // Aplanar detalle de documentos (viene como array de arrays)
      var detallePlano = [];
      var detalleRaw = c.detalle || [];
      detalleRaw.forEach(function(grupo) {
        if (Array.isArray(grupo)) {
          grupo.forEach(function(doc) { detallePlano.push(doc); });
        } else if (grupo && typeof grupo === 'object') {
          detallePlano.push(grupo);
        }
      });

      // Calcular días de atraso y documentos
      var diasMaximo = 0;
      var documentos = detallePlano.map(function(doc) {
        var fechaDoc = new Date(doc.fecha);
        var dias = Math.floor((hoy - fechaDoc) / 86400000);
        if (dias > diasMaximo) diasMaximo = dias;
        return {
          n_doc:      doc.folio || doc.n_doc || '',
          tipo_doc:   String(doc.tipo || ''),
          fecha:      doc.fecha || '',
          neto:       parseInt(doc.neto  || 0),
          iva:        parseInt(doc.iva   || 0),
          total:      parseInt(doc.total || 0),
          dias_atraso: dias
        };
      });

      var estadoPago = diasMaximo >= 90 ? '90dias' :
                       diasMaximo >= 60 ? '60dias' :
                       diasMaximo >= 30 ? '30dias' : 'al_dia';

      lote.push({
        rut:               rut,
        razon_social:      nombre,
        n_documentos:      nDocs,
        monto_total:       monto,
        dias_mayor_atraso: diasMaximo,
        estado_pago:       estadoPago,
        tiene_contrato:    rutsConContrato[rut] || false,
        documentos:        JSON.stringify(documentos),
        ultima_sync:       hoy.toISOString()
      });

      // Enviar lote
      if (lote.length >= BATCH) {
        var ok = sbPost('cobranza_snapshot', lote, 'rut');
        if (ok) insertados += lote.length;
        else    errores   += lote.length;
        lote = [];
      }
    });

    // Último lote
    if (lote.length > 0) {
      var ok = sbPost('cobranza_snapshot', lote, 'rut');
      if (ok) insertados += lote.length;
      else    errores    += lote.length;
    }

    var seg = Math.round((new Date() - inicio) / 1000);
    var msg = 'Cobranza sincronizada: ' + insertados + ' clientes | ' +
              'Errores: ' + errores + ' | ' + seg + 's';
    Logger.log('=== ' + msg + ' ===');
    return { success: true, message: msg };

  } catch(e) {
    Logger.log('ERROR sincronizarCobranza: ' + e.message);
    return { success: false, message: e.message };
  }
}

// Instalar trigger diario
function instalarTriggerCobranza() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'sincronizarCobranza') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('sincronizarCobranza')
    .timeBased()
    .everyDays(1)
    .atHour(7)
    .inTimezone('America/Santiago')
    .create();
  Logger.log('Trigger cobranza instalado: diario a las 7am');
}
function testActividad() {
  // Ver cuántas NVs válidas hay realmente
  var test1 = sbGet('notas_venta',
    'select=rut_cliente,fecha' +
    '&rut_cliente=neq.' + encodeURIComponent('') +
    '&fecha=not.is.null' +
    '&limit=5');
  Logger.log('NVs válidas muestra: ' + JSON.stringify(test1));

  // Ver estado actual de actividad_clientes
  var act = sbGet('actividad_clientes', 'select=rut,total_nvs,ultima_nv_fecha&limit=5');
  Logger.log('Actividad actual: ' + JSON.stringify(act));

  // Contar NVs válidas
  var count = sbGet('notas_venta',
    'select=id' +
    '&rut_cliente=neq.' + encodeURIComponent('') +
    '&fecha=not.is.null' +
    '&limit=1');
  Logger.log('Muestra NVs válidas: ' + (count ? count.length : 0));
}
function sincronizarActividad() {
  Logger.log('=== SINCRONIZANDO ACTIVIDAD ===');
  try {
    var resp = UrlFetchApp.fetch(
      CONFIG_CRM.supabase_url + '/rest/v1/rpc/actualizar_actividad_clientes',
      {
        method: 'post',
        contentType: 'application/json',
        headers: sbHeaders(),
        payload: '{}',
        muteHttpExceptions: true
      }
    );
    if (resp.getResponseCode() !== 200) {
      throw new Error('Error RPC: ' + resp.getContentText().substring(0,200));
    }
    var result = JSON.parse(resp.getContentText());
    var msg = 'Actividad OK: ' + JSON.stringify(result);
    Logger.log(msg);
    return { success: true, message: msg };
  } catch(e) {
    Logger.log('ERROR sincronizarActividad: ' + e.message);
    return { success: false, message: e.message };
  }
}
function getInactivos() {
  try {
    var data = sbGet('actividad_clientes',
      'inactivo=eq.true' +
      '&select=rut,razon_social,comuna,ultima_nv_fecha,dias_sin_nv,total_nvs' +
      '&order=dias_sin_nv.desc&limit=2000');
    return { success: true, inactivos: data || [] };
  } catch(e) {
    return { success: false, message: e.message };
  }
}

function testDocumentosCobranza() {
  var data = sbGet('v_resumen_cobranza',
    'select=rut,documentos&limit=3');
  Logger.log(JSON.stringify(data, null, 2));
  // Verificar tipo de documentos[0].documentos
  if (data && data[0]) {
    Logger.log('Tipo documentos: ' + typeof data[0].documentos);
    Logger.log('Valor: ' + JSON.stringify(data[0].documentos).substring(0, 200));
  }
}

function testLimiteSupabase() {
  var r1 = sbGet('clientes', 'select=rut&order=rut.asc');
  Logger.log('Sin limit: ' + (r1 ? r1.length : 'null'));
  
  var r2 = sbGet('clientes', 'select=rut&order=rut.asc&limit=2000');
  Logger.log('Con limit=2000: ' + (r2 ? r2.length : 'null'));
  
  var r3 = sbGet('clientes', 'select=rut&order=rut.asc&limit=7000');
  Logger.log('Con limit=7000: ' + (r3 ? r3.length : 'null'));
}
// =============================================================================
// GEOCODIFICACIÓN PENDIENTES — Supabase
// Archivo: CRM.gs (agregar al final)
// 
// CONFIGURACIÓN:
//   GEO_POR_EJECUCION : cuántos geocodificar por trigger (cada 5 min)
//   GEO_LIMITE_DIARIO : máximo por día (deja margen para DriverApp)
//
// INSTALAR TRIGGER:
//   ejecutar instalarTriggerGeo() UNA VEZ
//
// RESETEAR PROGRESO:
//   ejecutar resetGeo()
//
// VER ESTADO:
//   ejecutar estadoGeo()
// =============================================================================

var GEO_POR_EJECUCION = 40;   // geocodificaciones por trigger
var GEO_LIMITE_DIARIO = 1200; // deja ~100 libres para DriverApp

// Claves PropertiesService
var GEO_PROP_OFFSET    = 'geo_offset';       // cursor de paginación
var GEO_PROP_HOY       = 'geo_fecha_hoy';    // fecha actual (YYYY-MM-DD)
var GEO_PROP_COUNT_HOY = 'geo_count_hoy';    // cuántas se hicieron hoy
var GEO_PROP_TOTAL     = 'geo_total_ok';     // total histórico geocodificadas

// Firebase Drivers (para geo_cache — igual que antes)
var GEO_FB_URL    = 'https://agua-san-cristobal-drivers-default-rtdb.firebaseio.com/';
var GEO_FB_SECRET = 'gx8JiVGQJwmvjBUOmNOPyGtZexJdIzhOjTreyvSb';

// En CRM.gs — reemplaza la función geocodificarPendientes() anterior
function geocodificarPendientes() {
  var FUNC = 'geocodificarPendientes';
  var props = PropertiesService.getScriptProperties();
  
  // Control diario — máximo 1.200 geocodificaciones/día
  // reservar 100 para DriverApp → límite efectivo 1.100
  var MAX_DIA  = 1100;
  var MAX_LOTE = 40; // por ejecución (trigger cada 5 min)
  
  var hoy = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
  var fechaGuardada = props.getProperty('geo_fecha_hoy') || '';
  var countHoy      = fechaGuardada === hoy ? (parseInt(props.getProperty('geo_count_hoy')) || 0) : 0;
  var totalOk       = parseInt(props.getProperty('geo_total_ok')) || 0;

  if (fechaGuardada !== hoy) {
    props.setProperty('geo_fecha_hoy',  hoy);
    props.setProperty('geo_count_hoy',  '0');
    countHoy = 0;
    Logger.log('Nuevo día — contador reseteado');
  }

  if (countHoy >= MAX_DIA) {
    Logger.log('Límite diario alcanzado: ' + countHoy + '/' + MAX_DIA);
    return;
  }

  // Leer clientes sin coords desde Supabase
  var sinCoords = sbGet('clientes',
    'select=rut,razon_social,direccion,comuna' +
    '&lat=is.null' +
    '&direccion=not.is.null' +
    '&order=id.asc' +
    '&limit=' + MAX_LOTE);

  if (!sinCoords || sinCoords.length === 0) {
    Logger.log('✅ No hay clientes sin coordenadas pendientes');
    // Eliminar trigger si terminó
    ScriptApp.getProjectTriggers().forEach(function(t) {
      if (t.getHandlerFunction() === 'geocodificarPendientes') {
        ScriptApp.deleteTrigger(t);
        Logger.log('Trigger eliminado — geocodificación completa');
      }
    });
    return;
  }

  Logger.log('Clientes a geocodificar este lote: ' + sinCoords.length);

  var geocodificados = 0, fallidos = 0;
  var FIREBASE_URL    = 'https://agua-san-cristobal-drivers-default-rtdb.firebaseio.com/';
  var FIREBASE_SECRET = 'gx8JiVGQJwmvjBUOmNOPyGtZexJdIzhOjTreyvSb';

  // Bbox válida Región Metropolitana
  var LAT_MIN = -34.4, LAT_MAX = -32.9;
  var LNG_MIN = -71.6, LNG_MAX = -69.8;

  sinCoords.forEach(function(cliente) {
    var rut      = cliente.rut;
    var dir      = String(cliente.direccion || '').trim();
    var comuna   = String(cliente.comuna    || '').trim();
    if (!dir || !rut) { fallidos++; return; }

    var dirCompleta = dir + ', ' + comuna + ', Chile';

    try {
      Utilities.sleep(1100); // respetar límite Maps API
      var geo = Maps.newGeocoder().geocode(dirCompleta);

      if (geo.status !== 'OK' || !geo.results.length) {
        Logger.log('No encontrada: ' + dirCompleta);
        fallidos++;
        return;
      }

      var loc = geo.results[0].geometry.location;
      var lat = loc.lat;
      var lng = loc.lng;

      // Validar que esté en Región Metropolitana
      if (lat < LAT_MIN || lat > LAT_MAX || lng < LNG_MIN || lng > LNG_MAX) {
        Logger.log('Coords fuera de RM: ' + rut + ' → ' + lat + ',' + lng);
        fallidos++;
        return;
      }

      // 1. Guardar en Supabase clientes
      var ok = sbPatch('clientes',
        { lat: lat, lng: lng },
        'rut=eq.' + encodeURIComponent(rut));

      if (!ok) {
        Logger.log('Error guardando en Supabase: ' + rut);
        fallidos++;
        return;
      }

      // 2. Guardar en Firebase geo_cache (para DriverApp)
      var clave = (rut + '_' + dirCompleta)
        .replace(/[.#$\[\]/]/g, '_')
        .substring(0, 200);
      try {
        UrlFetchApp.fetch(
          FIREBASE_URL + 'geo_cache/' + encodeURIComponent(clave) +
          '.json?auth=' + FIREBASE_SECRET,
          {
            method:         'put',
            contentType:    'application/json',
            payload:        JSON.stringify({
              rut:       rut,
              direccion: dirCompleta,
              lat:       lat,
              lon:       lng,
              fuente:    'geocodificacion_automatica',
              fecha:     hoy
            }),
            muteHttpExceptions: true
          }
        );
      } catch(e) {
        Logger.log('Aviso: no se guardó en Firebase geo_cache: ' + e.message);
      }

      geocodificados++;
      totalOk++;
      Logger.log('OK: ' + rut + ' → ' + lat + ',' + lng);

    } catch(e) {
      Logger.log('Error geocodificando ' + rut + ': ' + e.message);
      fallidos++;
    }
  });

  // Actualizar contadores
  countHoy += geocodificados;
  props.setProperty('geo_count_hoy', String(countHoy));
  props.setProperty('geo_total_ok',  String(totalOk));

  Logger.log('Lote completado: ' + geocodificados + ' OK | ' +
             fallidos + ' fallidos | ' + countHoy + '/' + MAX_DIA + ' hoy | ' +
             totalOk + ' total acumulado');
}

// Instalar trigger cada 5 minutos
function instalarTriggerGeocodificacion() {
  // Eliminar si ya existe
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'geocodificarPendientes') {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger('geocodificarPendientes')
    .timeBased()
    .everyMinutes(5)
    .create();
  Logger.log('✅ Trigger geocodificación instalado: cada 5 minutos');
  Logger.log('Estimado: ~1.100/día → completa en ~2 días');
}

// Reset manual de contadores si es necesario
function resetContadoresGeo() {
  var props = PropertiesService.getScriptProperties();
  props.deleteProperty('geo_fecha_hoy');
  props.deleteProperty('geo_count_hoy');
  props.deleteProperty('geo_total_ok');
  Logger.log('Contadores reseteados');
}



function estadoGeo() {
  var props  = PropertiesService.getScriptProperties();
  var offset = parseInt(props.getProperty(GEO_PROP_OFFSET)    || '0');
  var hoy    = props.getProperty(GEO_PROP_HOY)                || '—';
  var count  = parseInt(props.getProperty(GEO_PROP_COUNT_HOY) || '0');
  var total  = parseInt(props.getProperty(GEO_PROP_TOTAL)     || '0');

  // Contar pendientes en Supabase
  var pendientes = sbGet('clientes',
    'select=rut' +
    '&or=(lat.is.null,lng.is.null)' +
    '&direccion=not.is.null' +
    '&direccion=neq.' + encodeURIComponent('') +
    '&limit=1&offset=0'
  );

  // Contar con coordenadas
  var conCoords = sbGet('clientes',
    'select=rut&lat=not.is.null&lng=not.is.null&limit=1'
  );

  Logger.log('══════════════════════════════════');
  Logger.log('  ESTADO GEOCODIFICACIÓN');
  Logger.log('══════════════════════════════════');
  Logger.log('  Offset actual:    ' + offset);
  Logger.log('  Hoy (' + hoy + '): ' + count + '/' + GEO_LIMITE_DIARIO);
  Logger.log('  Total geocodif.:  ' + total);
  Logger.log('  Con coordenadas:  ' + (conCoords ? conCoords.length : '?') + ' (muestra limit=1)');
  Logger.log('  Pendientes (aprox): ' + (pendientes ? pendientes.length : '?') + ' (limit=1)');
  Logger.log('──────────────────────────────────');
  Logger.log('  Config: ' + GEO_POR_EJECUCION + ' por ejecución, límite ' + GEO_LIMITE_DIARIO + '/día');

  // Verificar si hay trigger activo
  var triggers = ScriptApp.getProjectTriggers().filter(function(t) {
    return t.getHandlerFunction() === 'geocodificarPendientes';
  });
  Logger.log('  Trigger activo:   ' + (triggers.length > 0 ? '✅ SÍ' : '❌ NO'));
  Logger.log('══════════════════════════════════');
}

function testGeoUno() {
  // Prueba con un solo cliente — verificar antes de instalar trigger
  var clientes = sbGet('clientes',
    'select=rut,rut_key,razon_social,direccion,comuna' +
    '&or=(lat.is.null,lng.is.null)' +
    '&direccion=not.is.null' +
    '&limit=3'
  );
  if (!clientes || !clientes.length) {
    Logger.log('No hay clientes sin coordenadas');
    return;
  }
  Logger.log('Muestra de 3 clientes pendientes:');
  clientes.forEach(function(c) {
    Logger.log('  ' + c.rut + ' | ' + c.razon_social + ' | ' + c.direccion + ', ' + c.comuna);
    var geocoder = Maps.newGeocoder().setRegion('cl');
    var dir = [c.direccion, c.comuna, 'Santiago', 'Chile'].filter(Boolean).join(', ');
    var r = geocoder.geocode(dir);
    if (r.status === 'OK' && r.results.length > 0) {
      var loc = r.results[0].geometry.location;
      Logger.log('  → lat: ' + loc.lat + ', lng: ' + loc.lng + ' ✅');
      Logger.log('  → dir normalizada: ' + r.results[0].formatted_address);
    } else {
      Logger.log('  → Sin resultado. Status: ' + r.status + ' ❌');
    }
  });
}
function auditarEmail() {
  // Revisa los triggers instalados
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(t) {
    Logger.log('Trigger: ' + t.getHandlerFunction() + 
               ' | Tipo: ' + t.getEventType() +
               ' | Fuente: ' + t.getTriggerSource());
  });
}
