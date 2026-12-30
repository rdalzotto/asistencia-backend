require('dotenv').config();

const express = require('express');
const cors    = require('cors');
const path    = require('path');
const db      = require('./db');
const push    = require('./services/pushService');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Middlewares ──────────────────────────────────────────────────────────────
const allowedOrigins = [process.env.FRONTEND_URL, 'https://localhost'].filter(Boolean);
app.use(cors({
  origin: allowedOrigins.length ? allowedOrigins : '*',
  credentials: true,
}));
// El PDF final de una constancia (copia legal, 26/11/2026) puede pesar más:
// solo esa ruta acepta hasta 40 MB. El resto sigue en 10 MB.
app.use(/^\/api\/constancias\/\d+\/pdf$/, express.json({ limit: '40mb' }));
// Un relevamiento de extintores lleva muchas fotos (10/12/2026): antes, al pasar
// los 10 MB, el servidor lo rechazaba entero.
app.use('/api/extintores/auditorias', express.json({ limit: '80mb' }));
// Fotos de la planilla de asistencia de una capacitación (15/12/2026).
app.use('/api/crm/capacitaciones/planilla', express.json({ limit: '30mb' }));
// Fotos de planillas en papel anexadas a la constancia (22/12/2026).
app.use('/api/anexos', express.json({ limit: '30mb' }));
// Hojas de la constancia para firmar a distancia (30/12/2026). Solo el pedido desde la app;
// el enlace público sigue con el límite común.
app.use('/api/firmas-remotas/constancia', express.json({ limit: '30mb' }));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Logging básico ───────────────────────────────────────────────────────────
app.use((req, res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ─── Archivos estáticos (frontend) ───────────────────────────────────────────
app.use(express.static(path.join(__dirname, '../public')));

// ─── Rutas API ────────────────────────────────────────────────────────────────
app.use('/api/auth',           require('./routes/auth'));
app.use('/api/movimientos',    require('./routes/movimientos'));
app.use('/api/licencias',      require('./routes/licencias'));
app.use('/api/config',         require('./routes/config'));
app.use('/api/reportes',       require('./routes/reportes'));
app.use('/api/notificaciones', require('./routes/notificaciones'));
app.use('/api/recursos',       require('./routes/recursos'));
app.use('/api/visitas',        require('./routes/visitas'));
app.use('/api/constancias',    require('./routes/constancias'));
app.use('/api/anexos',         require('./routes/anexos'));
app.use('/api/extintores',     require('./routes/extintores'));
app.use('/api/email',          require('./routes/email'));
app.use('/api/crm',            require('./routes/crm'));
app.use('/api/riesgos',        require('./routes/riesgos'));
app.use('/api/planillas',      require('./routes/planillas'));
app.use('/api/jornadas-especiales', require('./routes/jornadasEspeciales'));
app.use('/api/viajes',         require('./routes/viajes'));
app.use('/api/informes-externos', require('./routes/informesExternos'));
app.use('/api/firmas-remotas', require('./routes/firmasRemotas'));
app.use('/api/verificar',      require('./routes/verificar')); // público: QR de la constancia
app.use('/api/integracion/v1', require('./routes/integracion')); // solo lectura, para el CRM

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), version: '2.3.0' });
});

// QR impreso en las constancias: esta dirección no puede cambiar.
app.get(['/v', '/v/:codigo'], (req, res) => res.sendFile(path.join(__dirname, '../public/verificar.html')));

// ─── Todas las rutas no-API sirven el frontend (SPA) ─────────────────────────
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api')) {
    res.sendFile(path.join(__dirname, '../public/index.html'));
  } else {
    res.status(404).json({ error: 'Endpoint no encontrado' });
  }
});

// ─── Error handler ────────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error('[ERROR]', err.message);
  res.status(500).json({ error: 'Error interno del servidor' });
});

// ─── Cierre automático de jornada (cron inteligente por empleado) ─────────────

// Hora Argentina desde UTC
function horaARActual() {
  const now = new Date();
  const h   = (now.getUTCHours() - 3 + 24) % 24;
  const m   = now.getUTCMinutes();
  return { h, m, hhmm: `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}` };
}

function minDesde(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

// Dueño de la empresa (variable DUENO_EMAIL): sus fichajes no quedan
// pendientes de validación. Mismo criterio que routes/movimientos.js.
function esDuenoEmail(email) {
  const dueno = (process.env.DUENO_EMAIL || '').trim().toLowerCase();
  return !!dueno && String(email || '').toLowerCase() === dueno;
}

// Fichajes sin validar ya recordados a los admins (pasos 5 y 5b del cron). En memoria: si
// el servidor se reinicia justo en esos minutos, a lo sumo se repite un aviso.
const recordadosSinValidar = new Set();

async function registrarEgresoAuto(empleadoId, empleadorId, motivo, tipo = 'egreso') {
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256')
    .update(JSON.stringify({ tipo: 'egreso_automatico', subtipo: tipo, empleadoId, hora: new Date().toISOString(), motivo }))
    .digest('hex');

  await db.query(`
    INSERT INTO public.movimientos
      (empleado_id, empleador_id, tipo, fecha, hora, cierre_automatico, validado, hash_sha256)
    VALUES ($1, $2, $4, CURRENT_DATE, NOW(), TRUE, TRUE, $3)
  `, [empleadoId, empleadorId, hash, tipo]);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const hoy = new Date().toISOString().split('T')[0];
    await require('./services/jornadaService').actualizarBancoHoras(empleadoId, hoy, client);
    await client.query('COMMIT');
  } finally { client.release(); }
}

async function notificarHorasExtra(empleadoId, empleadorId, nombre) {
  try {
    const jornadaSvc = require('./services/jornadaService');
    const hoy   = new Date();
    const anio  = hoy.getFullYear();
    const mes   = hoy.getMonth() + 1;
    const fecha = hoy.toISOString().split('T')[0];

    const horasHoy = await jornadaSvc.calcularHorasJornada(empleadoId, fecha);
    const horasExtraHoy = Math.max(0, horasHoy - 8);
    if (horasExtraHoy <= 0) return;

    const { rows: [bh] } = await db.query(
      'SELECT horas_extra FROM public.banco_horas WHERE empleado_id = $1 AND anio = $2 AND mes = $3',
      [empleadoId, anio, mes]
    );
    const horasExtraMes = Number(bh?.horas_extra || 0).toFixed(1);
    const n = push.notif.horasExtraAcumuladas(nombre, horasExtraHoy.toFixed(1), horasExtraMes);
    await push.pushAdmins(empleadorId, n.titulo, n.cuerpo);
  } catch (err) {
    console.error('[CRON] Error notificando horas extra:', err.message);
  }
}

async function cronJornadaInteligente() {
  const { h, m } = horaARActual();
  const minAhora = h * 60 + m;
  // Log incondicional por tick — antes el cron era 100% silencioso si no
  // encontraba nada que procesar, y eso hacía imposible distinguir "está
  // corriendo bien y no hay nada pendiente" de "dejó de correr".
  console.log(`[CRON] Tick ${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')} AR`);

  const jornadaSvc = require('./services/jornadaService');
  const hoyStr = jornadaSvc.fechaHoyArgentina();

  try {
    // ── 1. Enviar consulta de egreso al cumplirse hora_egreso del turno ────────
    // dia_semana: 1=lun … 6=sab, 7=dom (igual que jornadas_por_dia)
    const diaSemanaHoy = (() => {
      const d = new Date();
      const js = d.getDay(); // 0=dom,1=lun…6=sab
      return js === 0 ? 7 : js;
    })();

    const { rows: conConsulta } = await db.query(`
      SELECT e.id as empleado_id, e.empleador_id, e.nombre, e.apellido,
             COALESCE(jpd.hora_egreso, jc.hora_egreso) AS hora_egreso,
             u.id as usuario_id
      FROM public.empleados e
      JOIN public.jornadas_config jc ON jc.id = e.jornada_config_id
      JOIN public.usuarios u ON u.id = e.usuario_id
      LEFT JOIN public.jornadas_por_dia jpd
        ON jpd.empleado_id = e.id AND jpd.dia_semana = $1
      WHERE COALESCE(jpd.hora_egreso, jc.hora_egreso) IS NOT NULL
        AND e.activo = TRUE
        -- Se pregunta solo a quien está trabajando AHORA en un tramo que
        -- empezó antes de su hora de salida. No a quien está en almuerzo o
        -- en salida externa, ni a quien retomó a propósito después de esa
        -- hora (volvió a las 17 para un trabajo) — Roberto/Walter 30/09/2026.
        AND EXISTS (
          SELECT 1 FROM (
            SELECT m.tipo, m.hora, m.contexto_remoto FROM public.movimientos m
            WHERE m.empleado_id = e.id AND m.fecha = CURRENT_DATE
              AND m.tipo <> 'trabajo_feriado'
            ORDER BY m.hora DESC LIMIT 1
          ) ult
          WHERE ult.tipo IN ('ingreso','regreso_almuerzo','regreso_externo','inicio_jornada_remota')
            -- En trabajo externo no se pregunta: el viaje se puede atrasar.
            AND COALESCE(ult.contexto_remoto, '') <> 'externo'
            AND (ult.hora AT TIME ZONE 'America/Argentina/Buenos_Aires')::time
                < COALESCE(jpd.hora_egreso, jc.hora_egreso)::time
        )
        -- Con jornada especial vigente no se pregunta por la hora de salida
        -- (tiene su propio recordatorio, paso 9).
        AND NOT EXISTS (
          SELECT 1 FROM public.jornadas_especiales je
          WHERE je.empleado_id = e.id AND je.fecha = CURRENT_DATE AND je.estado IN ('pendiente','aprobada')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.consultas_egreso ce
          WHERE ce.empleado_id = e.id
            AND ce.fecha = CURRENT_DATE
        )
    `, [diaSemanaHoy]);

    for (const emp of conConsulta) {
      const minEgreso = minDesde(emp.hora_egreso);
      if (minAhora < minEgreso) continue;

      await db.query(`
        INSERT INTO public.consultas_egreso
          (empleado_id, empleador_id, fecha, enviado_en, fecha_expira, respondido)
        VALUES ($1, $2, CURRENT_DATE, NOW(), NOW() + INTERVAL '15 minutes', FALSE)
        ON CONFLICT (empleado_id, fecha) DO NOTHING
      `, [emp.empleado_id, emp.empleador_id]);

      const n = push.notif.consultaEgreso(emp.hora_egreso);
      await push.pushUsuario(emp.usuario_id, n.titulo, n.cuerpo, { accion: 'consulta_egreso' });
      console.log(`[CRON] Consulta egreso enviada a ${emp.nombre} ${emp.apellido} (${emp.hora_egreso})`);
    }

    // ── 2. Consulta vencida sin respuesta ───────────────────────────────────────
    // Jornadas remotas desde casa: cierre automático, aviso solo al admin.
    // Trabajo externo: NO se cierra (16/12/2026), se trata como la oficina
    // (solo un recordatorio): el viaje se puede atrasar.
    // Jornadas de oficina: YA NO se cierran solas acá. En vez de eso, se le
    // manda un recordatorio push AL EMPLEADO (una sola vez, marcado con
    // recordatorio_enviado) y la jornada queda genuinamente abierta hasta que
    // la fiche él mismo — el cartel persistente en el dashboard usa el mismo
    // flag vía GET /movimientos/consulta-egreso-pendiente. El cierre de
    // seguridad de las 20:00 (paso 4 más abajo) sigue como último resguardo.
    const { rows: sinRespuesta } = await db.query(`
      SELECT ce.id as consulta_id, ce.empleado_id, ce.empleador_id, ce.enviado_en,
        e.nombre, e.apellido, e.usuario_id,
        EXISTS (
          SELECT 1 FROM public.movimientos m3
          WHERE m3.empleado_id = ce.empleado_id AND m3.fecha = CURRENT_DATE
            AND m3.tipo = 'inicio_jornada_remota'
            AND COALESCE(m3.contexto_remoto, '') <> 'externo'
        ) AS es_remoto
      FROM public.consultas_egreso ce
      JOIN public.empleados e ON e.id = ce.empleado_id
      WHERE ce.fecha = CURRENT_DATE
        AND ce.respondido = FALSE
        AND ce.recordatorio_enviado = FALSE
        AND ce.fecha_expira <= NOW()
        AND NOT EXISTS (
          SELECT 1 FROM public.movimientos m
          WHERE m.empleado_id = ce.empleado_id
            AND m.fecha = CURRENT_DATE
            AND m.tipo IN ('egreso','fin_jornada_remota')
        )
    `);
    console.log(`[CRON] Paso 2: ${sinRespuesta.length} fila(s) vencida(s) encontrada(s)`);

    for (const row of sinRespuesta) {
      const nombre = `${row.nombre || ''} ${row.apellido || ''}`.trim();
      // Cada fila se procesa aislada: si una falla (ej. push sin suscripción,
      // dato inconsistente puntual), no tiene que tirar abajo el resto de los
      // pasos del cron ni quedar reintentando la misma fila en bucle cada
      // minuto sin que nadie se entere del motivo real.
      try {
        if (row.es_remoto) {
          await registrarEgresoAuto(row.empleado_id, row.empleador_id, 'sin_respuesta');
          await notificarHorasExtra(row.empleado_id, row.empleador_id, nombre);

          const n = push.notif.cierreSinRespuesta(nombre);
          await push.pushAdmins(row.empleador_id, n.titulo, n.cuerpo);

          await db.query(
            `UPDATE public.consultas_egreso SET respondido = TRUE, respuesta = 'vencida' WHERE id = $1`,
            [row.consulta_id]
          );
          console.log(`[CRON] Egreso por inactividad (remoto): ${nombre}`);
        } else {
          const horaEgreso = new Date(row.enviado_en).toLocaleTimeString('es-AR', {
            hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires',
          });
          const n = push.notif.recordatorioEgreso(horaEgreso);
          await push.pushUsuario(row.usuario_id, n.titulo, n.cuerpo);

          await db.query(
            `UPDATE public.consultas_egreso SET recordatorio_enviado = TRUE WHERE id = $1`,
            [row.consulta_id]
          );
          console.log(`[CRON] Recordatorio de egreso enviado (oficina): ${nombre}`);
        }
      } catch (errFila) {
        console.error(`[CRON] Error procesando consulta_id=${row.consulta_id} (empleado_id=${row.empleado_id}, es_remoto=${row.es_remoto}):`, errFila.message);
      }
    }

    // ── 3. Cerrar extensiones vencidas ─────────────────────────────────────────
    const { rows: extensiones } = await db.query(`
      SELECT ej.empleado_id, ej.empleador_id, ej.hasta_hora,
        -- Pidió quedarse hasta una hora y después salió a un cliente.
        (SELECT m.tipo = 'salida_externa' OR COALESCE(m.contexto_remoto, '') = 'externo' FROM public.movimientos m
          WHERE m.empleado_id = ej.empleado_id AND m.fecha = CURRENT_DATE AND m.tipo <> 'trabajo_feriado'
          ORDER BY m.hora DESC LIMIT 1) AS en_externo
      FROM public.extensiones_jornada ej
      WHERE ej.fecha = CURRENT_DATE
        AND ej.procesado = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM public.movimientos m
          WHERE m.empleado_id = ej.empleado_id
            AND m.fecha = CURRENT_DATE
            AND m.tipo IN ('egreso','fin_jornada_remota')
        )
    `);

    for (const ext of extensiones) {
      if (minAhora < minDesde(ext.hasta_hora)) continue;
      if (ext.en_externo) { // en externo no se cierra: la extensión queda cumplida
        await db.query(
          'UPDATE public.extensiones_jornada SET procesado = TRUE WHERE empleado_id = $1 AND fecha = CURRENT_DATE',
          [ext.empleado_id]
        );
        continue;
      }

      const { rows: [emp] } = await db.query(
        'SELECT nombre, apellido FROM public.empleados WHERE id = $1', [ext.empleado_id]
      );
      const nombre = `${emp?.nombre || ''} ${emp?.apellido || ''}`.trim();
      const horaStr = horaARActual().hhmm;

      await registrarEgresoAuto(ext.empleado_id, ext.empleador_id, 'extension_vencida');
      await notificarHorasExtra(ext.empleado_id, ext.empleador_id, nombre);

      const n = push.notif.cierreExtensionVencida(nombre, horaStr);
      await push.pushAdmins(ext.empleador_id, n.titulo, n.cuerpo);

      await db.query(
        'UPDATE public.extensiones_jornada SET procesado = TRUE WHERE empleado_id = $1 AND fecha = CURRENT_DATE',
        [ext.empleado_id]
      );
      console.log(`[CRON] Egreso por extensión vencida: ${nombre} (hasta ${ext.hasta_hora})`);
    }

    // ── 4. Cierre de seguridad a las 20:00 ────────────────────────────────────
    // Quien está en externo (salida externa o trabajo externo) NO se cierra a
    // las 20 (16/12/2026, pedido de Rogelio): puede estar volviendo de un
    // viaje. A las 20 se le recuerda marcar. A las 23:55 se cierra a todo el que
    // siga abierto (en externo, o que volvió tarde y se olvidó): último
    // resguardo, el cierre se guarda con la fecha del día.
    const esCierreNoche = h === 23 && m >= 55;
    if ((h === 20 && m === 0) || esCierreNoche) {
      // Se mira el ÚLTIMO movimiento del día: antes bastaba con que hubiera
      // un egreso cualquiera más temprano para que alguien que reabrió la
      // jornada a la tarde quedara afuera de este cierre (Walter, 30/09/2026).
      // Quien quedó en almuerzo también se cierra acá.
      const { rows: rezagados } = await db.query(`
        SELECT * FROM (
          SELECT DISTINCT ON (m.empleado_id) m.empleado_id, m.empleador_id, m.tipo AS ultimo_tipo,
            (m.tipo = 'salida_externa' OR (m.tipo = 'inicio_jornada_remota' AND COALESCE(m.contexto_remoto, '') = 'externo')) AS en_externo
          FROM public.movimientos m
          WHERE m.fecha = CURRENT_DATE AND m.tipo <> 'trabajo_feriado'
          ORDER BY m.empleado_id, m.hora DESC
        ) u
        WHERE u.ultimo_tipo NOT IN ('egreso','fin_jornada_remota')
          -- La jornada especial tiene su propio cierre de seguridad (paso 9).
          AND NOT EXISTS (
            SELECT 1 FROM public.jornadas_especiales je
            WHERE je.empleado_id = u.empleado_id AND je.fecha = CURRENT_DATE AND je.estado IN ('pendiente','aprobada')
          )
      `);

      for (const row of rezagados) {
        const { rows: [emp] } = await db.query(
          'SELECT nombre, apellido FROM public.empleados WHERE id = $1', [row.empleado_id]
        );
        const nombre = `${emp?.nombre || ''} ${emp?.apellido || ''}`.trim();
        if (row.en_externo && !esCierreNoche) {
          const n = push.notif.sigueEnExterno();
          await push.avisarEmpleado(row.empleado_id, { tipo: 'sigue_en_externo', titulo: n.titulo, cuerpo: n.cuerpo });
          console.log(`[CRON] 20hs en externo, no se cierra: ${nombre}`);
          continue;
        }
        // Una jornada remota/externa se cierra con su propio tipo (antes se
        // le ponía 'egreso', que no corresponde a esa secuencia).
        const tipoCierre = row.ultimo_tipo === 'inicio_jornada_remota' ? 'fin_jornada_remota' : 'egreso';
        await registrarEgresoAuto(row.empleado_id, row.empleador_id, 'cierre_20hs', tipoCierre);
        const n = esCierreNoche ? push.notif.cierreNoche(nombre) : push.notif.cierreAutomatico(nombre);
        await push.pushAdmins(row.empleador_id, n.titulo, n.cuerpo);
        console.log(`[CRON] Cierre de seguridad ${esCierreNoche ? '23:55' : '20hs'}: ${nombre}`);
      }
    }

    // ── 5. Fichaje de oficina sin GPS sin validar tras 3 horas: se recuerda ───
    // Ya NO cierra la jornada (16/12/2026, pedido de Rogelio): sacaba a Andrea,
    // que ficha sin GPS por elección legítima, aunque siguiera trabajando. Las
    // horas siguen sin contar hasta que el admin valide el fichaje
    // (calcularHorasJornada); acá solo se les avisa a los admins una vez. Como
    // último resguardo queda el cierre de las 20:00.
    const { rows: sinValidarVencidos } = await db.query(`
      SELECT m.id, m.empleador_id, e.nombre, e.apellido
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      WHERE m.gps_valido = FALSE AND m.validado = FALSE AND m.es_remoto = FALSE
        AND m.tipo IN ('ingreso','regreso_almuerzo','regreso_externo')
        AND m.hora <= NOW() - INTERVAL '3 hours'
        AND m.hora > NOW() - INTERVAL '3 hours 10 minutes'
        AND m.fecha = CURRENT_DATE
    `);

    for (const row of sinValidarVencidos) {
      if (recordadosSinValidar.has(String(row.id))) continue;
      recordadosSinValidar.add(String(row.id));
      const nombre = `${row.nombre || ''} ${row.apellido || ''}`.trim();
      const n = push.notif.fichajeSinGpsPorValidar(nombre);
      await push.pushAdmins(row.empleador_id, n.titulo, n.cuerpo);
      console.log(`[CRON] Recordatorio de fichaje sin GPS por validar (3h): ${nombre}`);
    }

    // ── 5b. Jornada remota/externa sin validar tras 3 horas: se recuerda ──────
    // Tampoco cierra más (16/12/2026, pedido de Rogelio): quien está en un
    // cliente o de viaje sigue trabajando aunque nadie lo haya validado. Igual
    // que el paso 5: las horas no cuentan hasta validar y se avisa una vez.
    const { rows: remotosSinValidarVencidos } = await db.query(`
      SELECT m.id, m.empleador_id, e.nombre, e.apellido
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      WHERE m.es_remoto = TRUE AND m.validado = FALSE
        AND m.tipo = 'inicio_jornada_remota'
        AND m.hora <= NOW() - INTERVAL '3 hours'
        AND m.hora > NOW() - INTERVAL '3 hours 10 minutes'
        AND m.fecha = CURRENT_DATE
    `);

    for (const row of remotosSinValidarVencidos) {
      if (recordadosSinValidar.has(String(row.id))) continue;
      recordadosSinValidar.add(String(row.id));
      const nombre = `${row.nombre || ''} ${row.apellido || ''}`.trim();
      const n = push.notif.remotoPorValidar(nombre);
      await push.pushAdmins(row.empleador_id, n.titulo, n.cuerpo);
      console.log(`[CRON] Recordatorio de remoto/externo por validar (3h): ${nombre}`);
    }

    // ── 6. Aviso de extensión de jornada en oficina ───────────────────────────
    // Regla nueva, exclusiva de oficina (no aplica a remoto/externo, que ya
    // tienen su propio aviso de hora_estimada_fin y su tope de 12hs): al
    // llegar a las horas de jornadas_config.horas_diarias_objetivo sin fichar
    // egreso todavía, se avisa al empleado. Se calcula con
    // calcularHorasJornada(..., contarAbierta=true) para contar el tramo
    // abierto hasta este momento, igual que se le muestra al empleado en la
    // app. El aviso se manda una sola vez por jornada (aviso_extension_oficina_en
    // marca que ya se envió) y solo si "m" sigue siendo el último movimiento
    // del día (jornada realmente activa ahora, no en almuerzo/externo/cerrada).
    const { rows: candidatosExtension } = await db.query(`
      SELECT m.id, m.empleado_id, m.empleador_id, e.nombre, e.apellido, e.usuario_id,
             COALESCE(jc.horas_diarias_objetivo, 8) AS horas_objetivo
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      LEFT JOIN public.jornadas_config jc ON jc.id = e.jornada_config_id
      WHERE m.fecha = CURRENT_DATE
        AND m.tipo IN ('ingreso','regreso_almuerzo','regreso_externo')
        AND m.es_remoto = FALSE
        AND m.aviso_extension_oficina_en IS NULL
        AND e.activo = TRUE
        -- En jornada especial pasar las 8 hs es lo esperable: no se avisa.
        AND NOT EXISTS (
          SELECT 1 FROM public.jornadas_especiales je
          WHERE je.empleado_id = m.empleado_id AND je.fecha = CURRENT_DATE AND je.estado IN ('pendiente','aprobada')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.movimientos m2
          WHERE m2.empleado_id = m.empleado_id AND m2.fecha = m.fecha
            AND m2.hora > m.hora
        )
    `);

    for (const cand of candidatosExtension) {
      try {
        const horasHoy = await jornadaSvc.calcularHorasJornada(cand.empleado_id, hoyStr, null, true);
        if (horasHoy < Number(cand.horas_objetivo)) continue;

        await db.query(
          'UPDATE public.movimientos SET aviso_extension_oficina_en = NOW() WHERE id = $1',
          [cand.id]
        );
        const n = push.notif.avisoExtensionOficina(horasHoy.toFixed(1));
        await push.pushUsuario(cand.usuario_id, n.titulo, n.cuerpo);
        console.log(`[CRON] Aviso de extensión de oficina enviado: ${cand.nombre} ${cand.apellido} (${horasHoy.toFixed(1)}h)`);
      } catch (errFila) {
        console.error(`[CRON] Error en aviso extensión oficina (movimiento_id=${cand.id}):`, errFila.message);
      }
    }

    // ── 7. Cierre por extensión de oficina sin responder en 60 minutos ───────
    // A diferencia de "3. Cerrar extensiones vencidas" (que sí cierra la
    // jornada y valida las horas), acá la persona sigue trabajando — no se
    // llama registrarEgresoAuto. Solo se marca el movimiento de apertura como
    // pendiente de revisión del admin (extension_sin_responder=TRUE,
    // validado=FALSE), lo que además hace que calcularHorasJornada excluya
    // todo el día del banco de horas hasta que se valide manualmente vía el
    // mismo POST /movimientos/validar-remoto/:id que ya se usa para GPS/remoto.
    const { rows: vencidasSinResponder } = await db.query(`
      SELECT m.id, m.empleado_id, m.empleador_id, m.fecha, e.nombre, e.apellido, u.email
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      LEFT JOIN public.usuarios u ON u.id = e.usuario_id
      WHERE m.fecha = CURRENT_DATE
        AND m.aviso_extension_oficina_en IS NOT NULL
        AND m.aviso_extension_oficina_en <= NOW() - INTERVAL '60 minutes'
        AND m.motivo_extension IS NULL
        AND m.extension_sin_responder = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM public.movimientos m2
          WHERE m2.empleado_id = m.empleado_id AND m2.fecha = m.fecha
            AND m2.tipo IN ('egreso','fin_jornada_remota') AND m2.hora > m.hora
        )
    `);

    for (const row of vencidasSinResponder) {
      const nombre = `${row.nombre || ''} ${row.apellido || ''}`.trim();
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        // El dueño (DUENO_EMAIL) no queda pendiente de validación: queda
        // constancia de que no respondió, pero sus horas siguen contando.
        if (esDuenoEmail(row.email)) {
          await client.query(`
            UPDATE public.movimientos SET extension_sin_responder = TRUE,
              observacion_admin = CONCAT_WS(' | ', NULLIF(observacion_admin, ''), 'Extensión sin respuesta — validado automáticamente (dueño)')
            WHERE id = $1
          `, [row.id]);
          await client.query('COMMIT');
          continue;
        }
        await client.query(
          'UPDATE public.movimientos SET validado = FALSE, extension_sin_responder = TRUE WHERE id = $1',
          [row.id]
        );
        await jornadaSvc.actualizarBancoHoras(row.empleado_id, row.fecha, client);
        await client.query('COMMIT');

        const n = push.notif.extensionOficinaSinRespuesta(nombre);
        await push.pushAdmins(row.empleador_id, n.titulo, n.cuerpo);
        console.log(`[CRON] Extensión de oficina sin responder — pendiente de validación: ${nombre}`);
      } catch (errFila) {
        await client.query('ROLLBACK');
        console.error(`[CRON] Error cerrando extensión de oficina sin responder (movimiento_id=${row.id}):`, errFila.message);
      } finally {
        client.release();
      }
    }

  } catch (err) {
    console.error('[CRON] Error en cron inteligente:', err.message);
  }

  // ── 8. Avisos de ausencia (28/09/2026): "no registró ingreso ni avisó" y
  // recordatorios del certificado. Fuera del try de arriba: si un paso de
  // cierre falla, estos avisos igual corren (y al revés).
  await require('./services/avisosAusenciaCron').pasosAvisosAusencia({ hoyStr, minAhora });

  // ── 9. Jornada especial: recordatorio y cierre de seguridad propios ──────
  await cronJornadaEspecial();

  // ── 10b. Agenda (02/11/2026): a las 7:30, a los admins, quién no viene hoy y mañana.
  try {
    await require('./services/agendaCron').cronAvisoAgenda({ hoyStr, minAhora });
  } catch (err) {
    console.error('[CRON] Paso agenda falló:', err.message);
  }

  // ── 10. Reporte mensual (02/11/2026): "cerró el mes, firmá tu reporte" y
  // recordatorio diario desde el día 4 a quien no firmó (de 9 a 20).
  try {
    await require('./services/reporteFirmasService').cronAvisosReporte({ hoyStr, minAhora });
  } catch (err) {
    if (err.code !== '42P01') console.error('[CRON] Paso reporte mensual falló:', err.message);
  }
}

// Reemplaza, para quien tiene jornada especial vigente hoy, a la pregunta de
// la hora de salida y al cierre de las 20:00: recordatorio al empleado a la
// hora estimada de fin + 1 h, y cierre a la hora estimada + 4 h (sin hora
// estimada: 14 h desde que empezó), nunca después de las 23:55.
// jornadaService.horariosJornadaEspecial. 01/10/2026.
async function cronJornadaEspecial() {
  try {
    const { rows } = await db.query(`
      SELECT je.id, je.empleado_id, je.empleador_id, je.fecha::text AS fecha, je.tipo,
             to_char(je.hora_fin_estimada, 'HH24:MI') AS hora_fin_estimada, je.recordatorio_enviado_en,
             e.nombre, e.apellido, e.usuario_id, ult.tipo AS ultimo_tipo, ape.hora AS apertura
      FROM public.jornadas_especiales je
      JOIN public.empleados e ON e.id = je.empleado_id
      JOIN LATERAL (
        SELECT m.tipo FROM public.movimientos m
        WHERE m.empleado_id = je.empleado_id AND m.fecha = je.fecha AND m.tipo <> 'trabajo_feriado'
        ORDER BY m.hora DESC LIMIT 1
      ) ult ON TRUE
      LEFT JOIN LATERAL (
        SELECT m.hora FROM public.movimientos m
        WHERE m.empleado_id = je.empleado_id AND m.fecha = je.fecha
          AND m.tipo IN ('ingreso','regreso_almuerzo','regreso_externo','inicio_jornada_remota')
        ORDER BY m.hora ASC LIMIT 1
      ) ape ON TRUE
      WHERE je.fecha = CURRENT_DATE AND je.estado IN ('pendiente','aprobada')
        AND ult.tipo NOT IN ('egreso','fin_jornada_remota')
    `);
    const ahora = new Date();
    for (const r of rows) {
      try {
        const nombre = `${r.nombre || ''} ${r.apellido || ''}`.trim();
        const { recordatorio, cierre } = require('./services/jornadaService').horariosJornadaEspecial({
          fecha: r.fecha, horaFinEstimada: r.hora_fin_estimada, apertura: r.apertura,
        });
        if (ahora >= cierre) {
          const tipoCierre = r.ultimo_tipo === 'inicio_jornada_remota' ? 'fin_jornada_remota' : 'egreso';
          await registrarEgresoAuto(r.empleado_id, r.empleador_id, 'jornada_especial_tope', tipoCierre);
          await push.pushAdmins(r.empleador_id, 'Jornada especial cerrada por el sistema',
            `${nombre} no marcó "Terminé". Si terminó más tarde, corregí la hora desde 📝 Fichaje.`);
          await push.pushUsuario(r.usuario_id, 'Jornada cerrada por el sistema',
            'No marcaste "Terminé". Si terminaste más tarde, avisale al administrador para que corrija la hora.');
          console.log(`[CRON] Cierre de seguridad de jornada especial: ${nombre}`);
        } else if (recordatorio && ahora >= recordatorio && !r.recordatorio_enviado_en) {
          await db.query('UPDATE public.jornadas_especiales SET recordatorio_enviado_en = NOW() WHERE id = $1', [r.id]);
          await push.pushUsuario(r.usuario_id, '¿Ya terminaste?',
            `Tu jornada especial tenía fin estimado a las ${r.hora_fin_estimada}. Cuando termines, marcá "Terminé".`);
          console.log(`[CRON] Recordatorio de jornada especial: ${nombre}`);
        }
      } catch (errFila) {
        console.error(`[CRON] Error en jornada especial id=${r.id}:`, errFila.message);
      }
    }
  } catch (err) {
    if (err.code !== '42P01') console.error('[CRON] Error en jornada especial:', err.message);
  }
}

function iniciarCronCierre() {
  setInterval(cronJornadaInteligente, 60 * 1000);
  console.log('[CRON] Cron de jornada inteligente iniciado (cada 60s)');
}

// ─── Auto-reparación al arrancar ───────────────────────────────────────────────
// Si la tabla usuarios aparece vacía al iniciar (por ejemplo tras una pérdida de
// datos en la base), se recrean el empleador y el usuario admin usando las
// variables de entorno de Railway (que no dependen de Supabase y no se pierden
// con la base). Es la misma lógica de src/db/seed.js pero sin cerrar el pool de
// conexiones, para poder correr dentro del servidor ya arrancado. Es seguro
// ejecutar esto en cada arranque: si ya hay usuarios, no hace nada.
async function autoRepararSiVacio() {
  try {
    const { rows: [{ count }] } = await db.query('SELECT COUNT(*)::int AS count FROM public.usuarios');
    if (count > 0) return; // hay datos, no se toca nada

    console.warn('[AUTO-REPARO] Tabla usuarios vacía — recreando empleador y admin desde variables de entorno...');
    const bcrypt = require('bcryptjs');
    const client = await db.connect();
    try {
      await client.query('BEGIN');

      const { rows: [emp] } = await client.query(`
        INSERT INTO public.empleadores (
          razon_social, nombre_fantasia, cuit, domicilio,
          localidad, provincia, emails_admin
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT (cuit) DO UPDATE SET razon_social = EXCLUDED.razon_social
        RETURNING id
      `, [
        process.env.RAZON_SOCIAL || 'EXIT SRL',
        process.env.NOMBRE_FANTASIA || 'EXIT',
        process.env.CUIT || '30-00000000-0',
        process.env.DOMICILIO || 'Dirección de la empresa',
        process.env.LOCALIDAD || 'Concordia',
        process.env.PROVINCIA || 'Entre Ríos',
        [process.env.ADMIN_EMAIL || 'ingrogeliodalzotto@gmail.com'],
      ]);

      const hash = await bcrypt.hash(process.env.ADMIN_PASSWORD || 'CambiarEstaPassword123!', 12);
      await client.query(`
        INSERT INTO public.usuarios (empleador_id, email, password_hash, rol)
        VALUES ($1,$2,$3,'admin')
        ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
      `, [emp.id, process.env.ADMIN_EMAIL || 'ingrogeliodalzotto@gmail.com', hash]);

      const categorias = [
        { sector: 'tecnico', nombre: 'Visita a empresa — Técnica', requiere_destino: true, orden: 1 },
        { sector: 'tecnico', nombre: 'Visita a empresa — Reunión de Coordinación', requiere_destino: true, orden: 2 },
        { sector: 'tecnico', nombre: 'Visita para cotización', requiere_destino: false, orden: 3 },
        { sector: 'tecnico', nombre: 'Reunión con solicitante de servicio', requiere_destino: false, orden: 4 },
        { sector: 'tecnico', nombre: 'Otras gestiones (describir)', requiere_destino: false, orden: 5 },
        { sector: 'administrativo', nombre: 'Gestión bancaria', requiere_destino: false, orden: 1 },
        { sector: 'administrativo', nombre: 'Gestión de cobro', requiere_destino: false, orden: 2 },
        { sector: 'administrativo', nombre: 'Compra de insumos de oficina', requiere_destino: false, orden: 3 },
        { sector: 'administrativo', nombre: 'Pagos', requiere_destino: false, orden: 4 },
        { sector: 'administrativo', nombre: 'Otras gestiones (describir)', requiere_destino: false, orden: 5 },
        { sector: 'todos', nombre: 'Trámite administrativo general', requiere_destino: false, orden: 10 },
      ];
      for (const cat of categorias) {
        await client.query(`
          INSERT INTO public.categorias_salida (empleador_id, sector, nombre, requiere_destino, orden)
          VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING
        `, [emp.id, cat.sector, cat.nombre, cat.requiere_destino, cat.orden]);
      }

      await client.query(`
        INSERT INTO public.jornadas_config (
          modalidad, hora_ingreso, hora_egreso,
          incluye_almuerzo, hora_almuerzo_inicio, hora_almuerzo_fin,
          dias_laborables, horas_diarias_objetivo
        ) VALUES ('corrida','07:30','16:30',true,'12:00','13:00','{1,2,3,4,5,6}',8)
        ON CONFLICT DO NOTHING
      `);

      await client.query('COMMIT');
      console.warn('[AUTO-REPARO] ✓ Empleador, admin, categorías y jornada por defecto recreados. Empleador id:', emp.id);
      console.warn('[AUTO-REPARO] ⚠ Los técnicos (empleados) y el historial de fichajes NO se recrean automáticamente — requieren reconstrucción manual.');
    } catch (err) {
      await client.query('ROLLBACK');
      console.error('[AUTO-REPARO] Error, se revirtió todo:', err.message);
    } finally {
      client.release();
    }
  } catch (err) {
    console.error('[AUTO-REPARO] No se pudo verificar/reparar:', err.message);
  }
}


// ─── Iniciar servidor ─────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀 AsistenciaAR Backend v2.3 corriendo en puerto ${PORT}`);
  console.log(`   Health check: http://localhost:${PORT}/health\n`);
  autoRepararSiVacio();
  iniciarCronCierre();
  // Banco de horas con vacaciones, licencias y compensatorios (18/12/2026):
  // recalcula los meses desde el arranque limpio, unos segundos después de
  // arrancar para no demorar el primer pedido.
  setTimeout(() => require('./services/recalculoBancoInicio').recalcularBancosDesdeInicio()
    .catch(err => console.error('[BANCO] Recálculo al iniciar:', err.message)), 15000);
});

module.exports = app;
