const router  = require('express').Router();
const db      = require('../db');
const { auth, soloAdmin }   = require('../middleware/auth');
const jornada = require('../services/jornadaService');
const push    = require('../services/pushService');
const avisos  = require('../services/avisosEmpleadoService');
const firmas  = require('../services/reporteFirmasService');

// El dueño de la empresa (variable DUENO_EMAIL en Railway) no pasa por la
// validación de sus propios fichajes: sus fichajes nacen validados y puede
// validar los que le hayan quedado pendientes. Sin la variable, no hay
// excepción para nadie. Decisión de Rogelio 28/09/2026.
function esDueno(user) {
  const dueno = (process.env.DUENO_EMAIL || '').trim().toLowerCase();
  return !!dueno && String(user?.email || '').toLowerCase() === dueno;
}

// ¿El movimiento es de un empleado cuyo usuario es el mismo que está
// validando? (admin que también ficha)
async function esFichajePropio(client, movimientoId, usuarioId) {
  const { rows: [r] } = await client.query(`
    SELECT 1 FROM public.movimientos m
    JOIN public.empleados e ON e.id = m.empleado_id
    WHERE m.id = $1 AND e.usuario_id = $2
  `, [movimientoId, usuarioId]);
  return !!r;
}

// ─── POST /movimientos/registrar ──────────────────────────────────────────────
router.post('/registrar', auth, async (req, res) => {
  const {
    tipo, lat, lng, foto_url,
    categoria_salida_id, destino_id, destino_descripcion,
    es_remoto, domicilio_partida_lat, domicilio_partida_lng,
    consentimiento_extra, contexto_remoto, acompanante_id,
    hora_offline, fin_directo,
  } = req.body;

  // ─ Fichaje hecho sin señal y sincronizado después (tablets en campo): la
  // app manda la hora real del dispositivo en hora_offline, y el movimiento
  // se registra con ESA hora — antes quedaba con la hora de sincronización
  // (fix 27/09/2026). Se acepta solo si es del pasado y de hasta 72hs atrás;
  // el movimiento queda marcado en observacion_admin para que el admin sepa
  // que la hora vino del dispositivo y no del servidor. ─
  let horaMov = new Date();
  let esFichajeOffline = false;
  if (hora_offline) {
    const h = new Date(hora_offline);
    const atrasMs = Date.now() - h.getTime();
    if (!Number.isFinite(h.getTime()) || atrasMs < -2 * 60 * 1000)
      return res.status(400).json({ error: 'Hora de fichaje sin conexión inválida' });
    if (atrasMs > 72 * 3600 * 1000)
      return res.status(400).json({ error: 'Fichaje sin conexión de hace más de 72hs — pedile al administrador que lo cargue a mano.' });
    if (atrasMs > 60 * 1000) { horaMov = h; esFichajeOffline = true; }
  }
  const horaMovISO = horaMov.toISOString();

  // 'domicilio' = arrancó la jornada trabajando desde su casa
  // 'externo'    = arrancó la jornada viajando directo hacia un cliente (sin pasar por oficina)
  let contextoRemotoVal = ['domicilio', 'externo'].includes(contexto_remoto) ? contexto_remoto : null;

  const TIPOS_VALIDOS = [
    'ingreso', 'salida_almuerzo', 'regreso_almuerzo', 'egreso',
    'salida_externa', 'regreso_externo',
    'inicio_jornada_remota', 'fin_jornada_remota',
    'trabajo_feriado',
  ];
  if (!TIPOS_VALIDOS.includes(tipo))
    return res.status(400).json({ error: 'Tipo de movimiento inválido' });

  const empleadoId = req.user.empleadoId;
  if (!empleadoId)
    return res.status(400).json({ error: 'Usuario sin empleado asociado' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // Fecha del movimiento con el mismo criterio que CURRENT_DATE de la base
    // (para un fichaje sin conexión, la fecha de la hora real, no la de hoy).
    const { rows: [{ fecha_mov: hoy }] } = await client.query(
      'SELECT ($1::timestamptz)::date::text AS fecha_mov', [horaMovISO]);
    const feriado = await jornada.esFeriado(hoy);

    // ─ Bloqueo: no se puede fichar si tiene vacaciones o ausencia APROBADA para hoy ─
    if (await jornada.tieneAusenciaOVacacionHoy(empleadoId, client)) {
      await client.query('ROLLBACK');
      return res.status(403).json({
        error: 'Tenés vacaciones o una ausencia aprobada para hoy — no podés fichar.'
      });
    }

    // ─ Validar secuencia lógica del fichaje: solo se puede registrar el tipo que
    //   corresponde según el último movimiento del día (no se puede, por ej.,
    //   marcar "Salida externa" sin haber fichado "Ingreso" antes) ─
    // (último movimiento del día ANTERIOR a la hora del fichaje — en un
    // fichaje en vivo es simplemente el último del día).
    const { rows: [ultimoMov] } = await client.query(`
      SELECT tipo, hora FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2 AND hora <= $3::timestamptz
      ORDER BY hora DESC LIMIT 1
    `, [empleadoId, hoy, horaMovISO]);
    // Un fichaje sin conexión no puede meterse ANTES de movimientos que ya
    // están registrados ese día (ej. un cierre automático del sistema que
    // llegó primero) — quedaría una secuencia incoherente. Lo resuelve el admin.
    if (esFichajeOffline) {
      const { rows: [posterior] } = await client.query(`
        SELECT tipo FROM public.movimientos
        WHERE empleado_id = $1 AND fecha = $2 AND hora > $3::timestamptz LIMIT 1
      `, [empleadoId, hoy, horaMovISO]);
      if (posterior) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: `Fichaje sin conexión "${tipo}" no se pudo cargar: ya hay un movimiento posterior ese día ("${posterior.tipo}"). Pedile al administrador que lo corrija.`
        });
      }
    }
    if (!jornada.tipoMovimientoPermitido(ultimoMov?.tipo || null, tipo)) {
      await client.query('ROLLBACK');
      return res.status(400).json({
        error: ultimoMov
          ? `No podés registrar "${tipo}" ahora. Tu último movimiento de hoy fue "${ultimoMov.tipo}".`
          : `No podés registrar "${tipo}" sin haber fichado Ingreso antes.`
      });
    }

    // ─ Jornada especial vigente ese día (viaje, día no hábil, evento,
    // horario partido): los fichajes de oficina se aceptan desde cualquier
    // lugar (el GPS queda solo como registro), sin bloqueo de horario ni
    // tardanza. Que cuenten o no lo decide la aprobación de la jornada
    // especial (calcularHorasJornada), no cada fichaje. 01/10/2026. ─
    const jeDia = await jornada.jornadaEspecialDelDia(empleadoId, hoy, client);
    const jeVigente = jeDia && ['pendiente', 'aprobada'].includes(jeDia.estado) ? jeDia : null;
    const fichajeEnJE = !!jeVigente &&
      ['ingreso', 'egreso', 'salida_almuerzo', 'regreso_almuerzo', 'salida_externa', 'regreso_externo'].includes(tipo);

    // ─ Normalizar lat/lng: tratamos undefined, null y string vacío como "sin GPS" (NULL real en la base,
    // nunca NaN). parseFloat(null) da NaN en JS, por eso antes quedaba guardado "NaN" en vez de NULL. ─
    const latNum = (lat !== undefined && lat !== null && lat !== '') ? parseFloat(lat) : NaN;
    const lngNum = (lng !== undefined && lng !== null && lng !== '') ? parseFloat(lng) : NaN;
    const latVal = Number.isFinite(latNum) ? latNum : null;
    const lngVal = Number.isFinite(lngNum) ? lngNum : null;
    const tieneGps = latVal !== null && lngVal !== null;

    // ─ Bloqueo por horario excepcional (18:00-05:00, hora Argentina) sin GPS,
    // salvo que haya una visita programada ya autorizada por el admin para
    // hoy — Bug 1, puntos 1 y 2 del spec. No se llega a insertar nada.
    // "Externo" (contexto_remoto='externo') queda exceptuado del todo: no
    // tiene ninguna restricción de horario de arranque, spec aprobada por
    // Rogelio el 10/09/2026 — "domicilio" sigue con este chequeo sin cambios. ─
    const MENSAJE_BLOQUEO_HORARIO = 'Este horario está fuera de su jornada normal. Avisá a tu administrador para que te autorice si es necesario, o programá una visita y pedile al administrador que te habilite.';
    const hhmmMov = horaMov.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' });
    if (!jeVigente && !tieneGps && jornada.horaEnVentanaExcepcional(hhmmMov) && ['ingreso', 'inicio_jornada_remota'].includes(tipo) && contextoRemotoVal !== 'externo') {
      const autorizado = await jornada.tieneVisitaAutorizadaHoy(empleadoId, client);
      if (!autorizado) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: MENSAJE_BLOQUEO_HORARIO });
      }
    }

    // ─ "Volver a la oficina": un fin_jornada_remota que cierra una jornada de
    // Trabajo Externo (contexto_remoto='externo') no es un cierre real — el
    // empleado sigue trabajando, solo que ahora está físicamente en la
    // oficina. A diferencia del resto de fichajes remotos (que no llevan
    // chequeo de GPS), este sí lo necesita: se comporta como un ingreso
    // normal, validando contra el radio de la oficina — Bug 3, 16/09/2026.
    let inicioExternoHoy = null;
    if (tipo === 'fin_jornada_remota') {
      // El inicio que este fin cierra es el ÚLTIMO inicio_jornada_remota del
      // día — solo es "volver a la oficina" si ESE fue Externo (antes se
      // buscaba cualquier inicio Externo del día, y un Remoto posterior se
      // confundía con una vuelta de Externo).
      const { rows: [inicioExt] } = await client.query(`
        SELECT hora, contexto_remoto FROM public.movimientos
        WHERE empleado_id = $1 AND fecha = $2 AND hora <= $3::timestamptz
          AND tipo = 'inicio_jornada_remota'
        ORDER BY hora DESC LIMIT 1
      `, [empleadoId, hoy, horaMovISO]);
      inicioExternoHoy = inicioExt?.contexto_remoto === 'externo' ? inicioExt : null;
    }
    // "Me retiro" (fin_directo, 16/12/2026, pedido de Rogelio): terminó la
    // jornada en lo del cliente o en la ruta, sin pasar por la oficina. Es un
    // cierre real: no abre el tramo de oficina ni queda el contexto 'externo'.
    const esVueltaDeExterno = !!inicioExternoHoy && fin_directo !== true;
    const retiroDesdeExterno = (!!inicioExternoHoy && fin_directo === true) ||
      (tipo === 'egreso' && ultimoMov?.tipo === 'salida_externa');
    // El contexto no viaja en el body para el cierre (solo se manda al
    // iniciar) — se fija acá según lo que ya está en la base, para que
    // v_estado_empleados pueda distinguir este caso de un cierre real.
    if (esVueltaDeExterno) contextoRemotoVal = 'externo';

    // ─ Verificar GPS (movimientos de oficina, y "volver a la oficina") ─
    let gpsValido = true;
    let distanciaM = null;
    let observacionAuto = null;
    let salidaFueraRadioVal = false;

    if (esVueltaDeExterno) {
      // Acá sí hace falta confirmar la ubicación, pero a diferencia de un
      // ingreso de oficina no se rechaza el fichaje si falla — el empleado
      // ya está de vuelta y necesita quedar registrado. Sin GPS o fuera del
      // radio, se acepta igual pero queda sin auto-validar (mismo circuito
      // de "Fichajes GPS pendientes" que el resto de los remotos) — spec
      // ajustada 16/09/2026.
      if (!tieneGps) {
        gpsValido = false;
        observacionAuto = 'Volvió a la oficina sin confirmar ubicación (sin señal GPS) — pendiente de validación del admin';
      } else {
        const { rows: [emp] } = await client.query(
          'SELECT oficina_lat, oficina_lng, oficina_radio_m FROM public.empleadores WHERE id = $1',
          [req.user.empleadorId]
        );
        if (emp && emp.oficina_lat != null && emp.oficina_lng != null) {
          distanciaM = Math.round(calcularDistancia(
            latVal, lngVal,
            parseFloat(emp.oficina_lat),
            parseFloat(emp.oficina_lng)
          ));
          const radioPermitido = parseInt(emp.oficina_radio_m) || 300;
          gpsValido = distanciaM <= radioPermitido;
          if (!gpsValido) {
            salidaFueraRadioVal = true;
            observacionAuto = `Volvió a la oficina fuera del radio permitido (${distanciaM}m) — pendiente de validación del admin`;
          }
        }
      }
    } else if (fichajeEnJE) {
      // Jornada especial: no se rechaza por radio. Se guarda la distancia a
      // la oficina como dato (gps_valido NULL = no aplica).
      gpsValido = null;
      observacionAuto = `Jornada especial #${jeVigente.id} (${jornada.TIPOS_JORNADA_ESPECIAL[jeVigente.tipo]})`;
      if (tieneGps) {
        const { rows: [emp] } = await client.query(
          'SELECT oficina_lat, oficina_lng, oficina_radio_m FROM public.empleadores WHERE id = $1',
          [req.user.empleadorId]
        );
        if (emp && emp.oficina_lat != null && emp.oficina_lng != null) {
          distanciaM = Math.round(calcularDistancia(latVal, lngVal, parseFloat(emp.oficina_lat), parseFloat(emp.oficina_lng)));
          salidaFueraRadioVal = distanciaM > (parseInt(emp.oficina_radio_m) || 300);
        }
      } else {
        observacionAuto += ' — sin señal GPS';
      }
    } else if (retiroDesdeExterno) {
      // Se retira desde afuera: no tiene que estar en la oficina. La distancia
      // queda como dato (gps_valido NULL = no aplica).
      gpsValido = null;
      observacionAuto = 'Se retiró directamente desde externo, sin volver a la oficina' + (tieneGps ? '' : ' — sin señal GPS');
      if (tieneGps) {
        const { rows: [emp] } = await client.query(
          'SELECT oficina_lat, oficina_lng, oficina_radio_m FROM public.empleadores WHERE id = $1',
          [req.user.empleadorId]
        );
        if (emp && emp.oficina_lat != null && emp.oficina_lng != null)
          distanciaM = Math.round(calcularDistancia(latVal, lngVal, parseFloat(emp.oficina_lat), parseFloat(emp.oficina_lng)));
      }
    } else if (!es_remoto && ['ingreso','egreso','salida_almuerzo','regreso_almuerzo'].includes(tipo)) {
      if (!tieneGps) {
        // Sin señal GPS al fichar: no bloqueamos el fichaje (el empleado podría estar realmente en la
        // oficina y solo falló el GPS del teléfono), pero tampoco lo damos por válido en silencio —
        // queda marcado para que el admin lo revise y decida.
        gpsValido = false;
        observacionAuto = 'Sin señal GPS al fichar — pendiente de validación manual';
      } else {
        const { rows: [emp] } = await client.query(
          'SELECT oficina_lat, oficina_lng, oficina_radio_m FROM public.empleadores WHERE id = $1',
          [req.user.empleadorId]
        );
        if (emp && emp.oficina_lat != null && emp.oficina_lng != null) {
          distanciaM = Math.round(calcularDistancia(
            latVal, lngVal,
            parseFloat(emp.oficina_lat),
            parseFloat(emp.oficina_lng)
          ));
          const radioPermitido = parseInt(emp.oficina_radio_m) || 300;
          gpsValido = distanciaM <= radioPermitido;
          if (!gpsValido) {
            await client.query('ROLLBACK');
            return res.status(400).json({
              error: `GPS fuera del área permitida (${distanciaM}m de distancia)`,
              distanciaM,
            });
          }
        }
      }
    }

    // ─ Inicio de jornada remota con GPS presente: validar contra la jornada
    // habitual del empleado (salvo visita autorizada), y marcar de forma
    // informativa (no bloquea) si cae fuera del radio de oficina, para el
    // contador mensual separado — Bug 1, puntos 4 y 7 del spec.
    // "Externo" queda exceptuado del chequeo de horario (mismo criterio que
    // el bloqueo de arriba, spec 10/09/2026) — "domicilio" sigue validando
    // contra la jornada habitual sin cambios. El cálculo de distancia a la
    // oficina (salida_fuera_radio, solo informativo) sigue corriendo para
    // ambos contextos, no depende del horario. ─
    if (tipo === 'inicio_jornada_remota' && tieneGps) {
      if (contextoRemotoVal !== 'externo') {
        const dentroDeHorario = await jornada.validarHorarioRemoto(empleadoId);
        if (!dentroDeHorario) {
          const autorizado = await jornada.tieneVisitaAutorizadaHoy(empleadoId, client);
          if (!autorizado) {
            await client.query('ROLLBACK');
            return res.status(403).json({ error: MENSAJE_BLOQUEO_HORARIO });
          }
        }
      }

      const { rows: [emp] } = await client.query(
        'SELECT oficina_lat, oficina_lng, oficina_radio_m FROM public.empleadores WHERE id = $1',
        [req.user.empleadorId]
      );
      if (emp && emp.oficina_lat != null && emp.oficina_lng != null) {
        distanciaM = Math.round(calcularDistancia(
          latVal, lngVal,
          parseFloat(emp.oficina_lat),
          parseFloat(emp.oficina_lng)
        ));
        const radioPermitido = parseInt(emp.oficina_radio_m) || 300;
        salidaFueraRadioVal = distanciaM > radioPermitido;
      }
    }

    // ─ Km recorridos (tramos entre puntos ya conocidos, sin GPS continuo) ─
    // Al cerrar una jornada remota/externa, en vez de una sola línea recta
    // punto-a-punto (que subestima mucho si hubo varias paradas), sumamos
    // los tramos: domicilio de arranque → cada visita marcada "en curso" ese
    // día (ya tienen GPS real capturado al iniciar el viaje) → punto de
    // cierre. Sigue siendo aproximado (línea recta entre puntos, no la ruta
    // real que manejó entre uno y otro), pero se acerca bastante más al
    // itinerario real sin necesitar tracking continuo, batería extra, ni
    // ninguna API paga.
    let kmEstimados = null;
    if (tipo === 'fin_jornada_remota' && tieneGps) {
      const { rows: [inicioHoy] } = await client.query(`
        SELECT domicilio_partida_lat, domicilio_partida_lng, hora
        FROM public.movimientos
        WHERE empleado_id = $1 AND fecha = $2::date AND tipo = 'inicio_jornada_remota'
        ORDER BY hora DESC LIMIT 1
      `, [empleadoId, hoy]);
      if (inicioHoy && inicioHoy.domicilio_partida_lat != null && inicioHoy.domicilio_partida_lng != null) {
        const { rows: visitasHoy } = await client.query(`
          SELECT lat_inicio_real, lng_inicio_real
          FROM public.visitas
          WHERE empleado_id = $1
            AND hora_inicio_real IS NOT NULL
            AND hora_inicio_real >= $2 AND hora_inicio_real::DATE = $3::date
            AND lat_inicio_real IS NOT NULL AND lng_inicio_real IS NOT NULL
          ORDER BY hora_inicio_real ASC
        `, [empleadoId, inicioHoy.hora, hoy]);

        const puntos = [
          { lat: parseFloat(inicioHoy.domicilio_partida_lat), lng: parseFloat(inicioHoy.domicilio_partida_lng) },
          ...visitasHoy.map(v => ({ lat: parseFloat(v.lat_inicio_real), lng: parseFloat(v.lng_inicio_real) })),
          { lat: latVal, lng: lngVal },
        ];
        let metros = 0;
        for (let i = 1; i < puntos.length; i++) {
          metros += calcularDistancia(puntos[i-1].lat, puntos[i-1].lng, puntos[i].lat, puntos[i].lng);
        }
        kmEstimados = Math.round((metros / 1000) * 10) / 10; // 1 decimal
      }
    }

    // ─ Calcular tardanza (solo para ingreso habitual) ─
    let esTardanza    = false;
    let minutosTardanza = 0;

    if (tipo === 'ingreso' && !es_remoto && !jeVigente) {
      const jc   = await jornada.getJornadaConfig(empleadoId);
      const { rows: [conv] } = await client.query(`
        SELECT c.* FROM public.convenios c
        JOIN public.empleadores e ON e.convenio_id = c.id
        WHERE e.id = $1
      `, [req.user.empleadorId]);
      const tardanza = jornada.calcularTardanza(horaMov, jc, conv);
      esTardanza     = tardanza.esTardanza;
      minutosTardanza = tardanza.minutos;
    }

    // ─ Auto-aprobación de "Externo": el fichaje como Externo (contexto_remoto=
    // 'externo') queda validado=true desde el insert sin pasar por
    // pendientes-validacion cuando: (Caso 1) el colaborador ya tiene una
    // visita propia programada para hoy, o (Caso 4) figura como acompañante
    // "mismo_cliente"/"mixta" de la visita de otro colaborador organizada
    // para hoy — Parte A y C del rediseño de fichaje sin GPS de oficina
    // (26/08/2026). Sin ninguno de los dos respaldos (Caso 2/3), sigue el
    // criterio anterior: pendiente de validación manual. Un acompañante
    // "otro_cliente" NO alcanza por sí solo — necesita además su propia
    // visita cargada (Caso 1), tal cual pedía el spec. ─
    // El retiro desde externo no pide otra validación: si el inicio externo
    // está pendiente, el día igual no suma hasta que el admin lo apruebe.
    let validadoVal = fichajeEnJE || retiroDesdeExterno ? true : (es_remoto && !esVueltaDeExterno) ? false : gpsValido;
    let acompananteRow = null;
    if (tipo === 'inicio_jornada_remota' && contextoRemotoVal === 'externo') {
      if (acompanante_id) {
        const { rows: [ac] } = await client.query(`
          SELECT va.id, va.tipo
          FROM public.visita_acompanantes va
          JOIN public.visitas v ON v.id = va.visita_id
          WHERE va.id = $1 AND va.empleado_id = $2
            AND v.fecha = $3::date AND v.estado IN ('programada','en_curso','completada')
        `, [acompanante_id, empleadoId, hoy]);
        if (ac) {
          acompananteRow = ac;
          if (['mismo_cliente', 'mixta'].includes(ac.tipo)) validadoVal = true;
        }
      }
      if (!validadoVal) {
        const tieneVisitaPropia = await jornada.tieneVisitaPropiaHoy(empleadoId, client);
        if (tieneVisitaPropia) validadoVal = true;
      }
    }

    // ─ Aviso de exceso de 12hs (Trabajo Externo) — spec 10/09/2026: "externo"
    // no tiene restricción de horario de arranque (ver bloqueos de arriba),
    // así que el único control automático es el tope legal de 12hs
    // trabajadas. No bloquea el cierre — el empleado igual puede fichar su
    // salida — pero el movimiento queda pendiente de validación del admin,
    // mismo mecanismo que el resto de "Fichajes GPS" pendientes
    // (GET /pendientes-validacion + POST /validar-remoto/:id). ─
    let excesoHorasExterno = null;
    if (inicioExternoHoy) {
      const horasTrabajadas = (horaMov.getTime() - new Date(inicioExternoHoy.hora).getTime()) / 3600000;
      if (horasTrabajadas > 12) {
        excesoHorasExterno = horasTrabajadas;
        validadoVal = false;
        const msgExceso = `Jornada Externo de ${horasTrabajadas.toFixed(1)}hs — supera el límite legal de 12hs, pendiente de validación del admin`;
        observacionAuto = observacionAuto ? `${observacionAuto} | ${msgExceso}` : msgExceso;
      }
    }

    // ─ El dueño no queda pendiente de validación: validarse a sí mismo no
    // tiene sentido (decisión de Rogelio 28/09/2026). Se conserva el dato
    // real de GPS (gps_valido/distancia) y queda anotado por qué se validó. ─
    const validadoPorDueno = esDueno(req.user) && !validadoVal;
    if (validadoPorDueno) {
      validadoVal = true;
      const msgDueno = 'Validado automáticamente (dueño)';
      const previa = (observacionAuto || '').replace(/,? ?(—|-)? ?pendiente de validaci[oó]n[^|]*/gi, '').trim();
      observacionAuto = previa ? `${previa} | ${msgDueno}` : msgDueno;
    }

    if (esFichajeOffline) {
      const sincro = new Date().toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false });
      const msgOffline = `Fichaje sin conexión — hora tomada del dispositivo, sincronizado el ${sincro}`;
      observacionAuto = observacionAuto ? `${observacionAuto} | ${msgOffline}` : msgOffline;
    }

    // ─ Hash SHA-256 (Ley 25.506) ─
    const hashData = {
      tipo, empleadoId, empleadorId: req.user.empleadorId,
      hora: horaMovISO, lat: latVal, lng: lngVal,
    };
    const hash = jornada.generarHash(hashData);

    // ─ Insertar movimiento ─
    const { rows: [mov] } = await client.query(`
      INSERT INTO public.movimientos (
        empleado_id, empleador_id, tipo, fecha, hora,
        lat, lng, gps_valido, distancia_m,
        es_remoto, domicilio_partida_lat, domicilio_partida_lng,
        foto_url, foto_capturada,
        categoria_salida_id, destino_id, destino_descripcion,
        es_tardanza, minutos_tardanza,
        es_feriado,
        consentimiento_extra, consentimiento_hora,
        validado, hash_sha256, observacion_admin,
        contexto_remoto, km_estimados,
        salida_fuera_radio, jornada_especial_id
      ) VALUES (
        $1,$2,$3,($26::timestamptz)::date,$26::timestamptz,
        $4,$5,$6,$7,
        $8,$9,$10,
        $11,$12,
        $13,$14,$15,
        $16,$17,
        $18,
        $19, CASE WHEN $19 THEN $26::timestamptz ELSE NULL END,
        $20,$21,$22,
        $23,$24,
        $25,$27
      ) RETURNING *
    `, [
      empleadoId, req.user.empleadorId, tipo,
      latVal, lngVal,
      gpsValido, distanciaM,
      es_remoto || false,
      domicilio_partida_lat !== undefined ? parseFloat(domicilio_partida_lat) : null,
      domicilio_partida_lng !== undefined ? parseFloat(domicilio_partida_lng) : null,
      foto_url || null, !!foto_url,
      categoria_salida_id ? parseInt(categoria_salida_id) : null,
      destino_id ? parseInt(destino_id) : null,
      destino_descripcion || null,
      esTardanza, minutosTardanza,
      feriado,
      consentimiento_extra || null,
      validadoVal,
      hash,
      observacionAuto,
      contextoRemotoVal,
      kmEstimados,
      salidaFueraRadioVal,
      horaMovISO,
      fichajeEnJE ? jeVigente.id : null,
    ]);

    // ─ "Volver a la oficina" continúa la jornada: el fin_jornada_remota de
    // arriba solo cierra el tramo Externo. Sin un movimiento de apertura a
    // continuación, calcularHorasJornada, el contador de la app y los pasos
    // del cron veían la jornada como terminada y dejaban de contar horas —
    // como si el empleado se hubiera retirado. Se abre acá, en la misma
    // transacción, un 'ingreso' de oficina 1 segundo después (para que quede
    // ordenado detrás del cierre), con el mismo resultado de GPS: si no se
    // pudo confirmar la ubicación, queda pendiente de validación del admin
    // igual que cualquier ingreso de oficina sin GPS. Fix 27/09/2026. ─
    let ingresoOficinaAuto = null;
    if (esVueltaDeExterno) {
      const hashIngreso = jornada.generarHash({
        tipo: 'ingreso', empleadoId, empleadorId: req.user.empleadorId,
        hora: new Date(horaMov.getTime() + 1000).toISOString(), lat: latVal, lng: lngVal,
      });
      const { rows: [ing] } = await client.query(`
        INSERT INTO public.movimientos (
          empleado_id, empleador_id, tipo, fecha, hora,
          lat, lng, gps_valido, distancia_m,
          es_remoto, foto_url, foto_capturada,
          es_tardanza, minutos_tardanza, es_feriado,
          validado, hash_sha256, observacion_admin
        ) VALUES (
          $1,$2,'ingreso',($13::timestamptz)::date,$13::timestamptz + INTERVAL '1 second',
          $3,$4,$5,$6,
          FALSE,$7,$8,
          FALSE,0,$9,
          $10,$11,$12
        ) RETURNING *
      `, [
        empleadoId, req.user.empleadorId,
        latVal, lngVal, gpsValido, distanciaM,
        foto_url || null, !!foto_url,
        feriado,
        gpsValido || esDueno(req.user), hashIngreso,
        gpsValido
          ? 'Ingreso automático a oficina al volver de Trabajo Externo'
          : esDueno(req.user)
            ? 'Ingreso automático a oficina al volver de Trabajo Externo — ubicación no confirmada | Validado automáticamente (dueño)'
            : 'Ingreso automático a oficina al volver de Trabajo Externo — ubicación no confirmada, pendiente de validación del admin',
        horaMovISO,
      ]);
      ingresoOficinaAuto = ing;
    }

    // ─ Marcar la fila de acompañante como confirmada (Parte C.2) — aunque no
    // haya alcanzado para auto-aprobar (caso "otro_cliente" sin visita
    // propia), queda registrado que el colaborador sí confirmó salir de
    // viaje con el organizador. ─
    if (acompananteRow) {
      await client.query(
        `UPDATE public.visita_acompanantes SET confirmado = TRUE, confirmado_en = NOW() WHERE id = $1`,
        [acompananteRow.id]
      );
    }

    // ─ Actualizar banco de horas ─
    await jornada.actualizarBancoHoras(empleadoId, hoy, client);

    await client.query('COMMIT');

    // ─ Notificaciones push a admins ─
    const { rows: [emp] } = await db.query(
      'SELECT nombre, apellido FROM public.empleados WHERE id = $1', [empleadoId]
    );
    const nombre = `${emp?.nombre || ''} ${emp?.apellido || ''}`.trim();
    const hora   = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });

    if (tipo === 'ingreso') {
      const n = push.notif.ingreso(nombre, hora, esTardanza ? minutosTardanza : null);
      await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo);

      if (esTardanza) {
        const { rows: [cnt] } = await db.query(`
          SELECT COUNT(*) as total FROM public.movimientos
          WHERE empleado_id = $1 AND es_tardanza = TRUE
            AND DATE_TRUNC('month', fecha::TIMESTAMPTZ) = DATE_TRUNC('month', NOW())
        `, [empleadoId]);
        if (Number(cnt.total) >= 3) {
          const na = push.notif.tardanzasAcumuladas(nombre, cnt.total);
          await push.pushAdmins(req.user.empleadorId, na.titulo, na.cuerpo);
        }
      }
    } else if (tipo === 'egreso') {
      const n = push.notif.egreso(nombre, hora);
      await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo);
    } else if (tipo === 'salida_externa') {
      const n = push.notif.salidaExterna(nombre, destino_descripcion || 'Gestión externa');
      await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo);
    } else if (tipo === 'inicio_jornada_remota') {
      const n = push.notif.jornadaRemota(nombre, hora);
      await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo);
    } else if (tipo === 'fin_jornada_remota' && excesoHorasExterno) {
      const n = push.notif.excesoHorasExterno(nombre, excesoHorasExterno.toFixed(1));
      await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo);
    }

    res.json({ ok: true, movimiento: mov, ingreso_oficina: ingresoOficinaAuto });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[MOV] Error:', err.message);
    res.status(500).json({ error: 'Error al registrar movimiento' });
  } finally {
    client.release();
  }
});

// ─── GET /movimientos/hoy ─────────────────────────────────────────────────────
router.get('/hoy', auth, async (req, res) => {
  const empleadoId = req.user.empleadoId;
  try {
    const { rows } = await db.query(`
      SELECT m.*, cs.nombre as categoria_nombre, d.nombre as destino_nombre
      FROM public.movimientos m
      LEFT JOIN public.categorias_salida cs ON cs.id = m.categoria_salida_id
      LEFT JOIN public.destinos_externos d ON d.id = m.destino_id
      WHERE m.empleado_id = $1 AND m.fecha = CURRENT_DATE
      ORDER BY m.hora ASC
    `, [empleadoId]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── GET /movimientos/horario-hoy ────────────────────────────────────────────
// Devuelve el horario del empleado para hoy (jornadas_por_dia o fallback a jornadas_config).
// El frontend lo usa para saber cuándo disparar las alertas de fin de jornada.
router.get('/horario-hoy', auth, async (req, res) => {
  try {
    const empleadoId = req.user.empleadoId;
    if (!empleadoId) return res.json({ horario: null });

    // Día de semana en horario Argentina (UTC-3)
    const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
    const diaSemana = ahora.getDay(); // 0=Dom, 1=Lun, ..., 6=Sab

    // Primero: jornada específica del empleado para este día de la semana
    const { rows: jornadaDia } = await db.query(
      `SELECT * FROM public.jornadas_por_dia WHERE empleado_id = $1 AND dia_semana = $2`,
      [empleadoId, diaSemana]
    );
    if (jornadaDia.length && jornadaDia[0].hora_egreso) {
      return res.json({ horario: jornadaDia[0], fuente: 'jornada_por_dia' });
    }

    // Fallback: jornada_config general del empleado
    const { rows: emp } = await db.query(
      `SELECT e.jornada_config_id, jc.modalidad, jc.hora_ingreso, jc.hora_egreso
       FROM public.empleados e
       LEFT JOIN public.jornadas_config jc ON jc.id = e.jornada_config_id
       WHERE e.id = $1`,
      [empleadoId]
    );
    if (emp.length && emp[0].hora_egreso) {
      return res.json({ horario: emp[0], fuente: 'jornada_config' });
    }

    return res.json({ horario: null });
  } catch (err) {
    console.error('[MOV] horario-hoy error:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /movimientos/egreso-justificado ─────────────────────────────────────
// Registra egreso o fin_jornada_remota SIN validación GPS, con justificación del empleado.
// Usado en 3 casos: (1) GPS falla fuera de radio al intentar salida, (2) cierre automático
// del sistema al superar hora de egreso o tope de 12 hs, (3) empleado registra salida olvidada.
router.post('/egreso-justificado', auth, async (req, res) => {
  const {
    tipo,                 // 'egreso' | 'fin_jornada_remota'
    motivo_salida_fuera,  // razón seleccionada por el empleado
    hora_real_egreso,     // HH:MM declarada (puede diferir de hora actual)
    salida_automatica,    // true si lo cerró el sistema, false si lo hizo el empleado
    observacion,
  } = req.body;

  const TIPOS_VALIDOS = ['egreso', 'fin_jornada_remota'];
  if (!TIPOS_VALIDOS.includes(tipo))
    return res.status(400).json({ error: 'Tipo inválido para egreso justificado' });

  const empleadoId = req.user.empleadoId;
  if (!empleadoId)
    return res.status(400).json({ error: 'Usuario sin empleado asociado' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    const hoy = new Date().toISOString().split('T')[0];
    const feriado = await jornada.esFeriado(hoy);

    // Evitar duplicados: bloqueamos solo si la jornada ya está cerrada AHORA
    // (el último movimiento de hoy es un cierre). Si hubo un cierre intermedio
    // seguido de un nuevo ingreso (ej: remoto → oficina), la jornada sigue
    // activa y este egreso es legítimo, no un duplicado.
    if (!(await jornada.jornadaActivaHoy(empleadoId, client))) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Tu jornada de hoy ya está cerrada — no hay una entrada activa para registrar salida.' });
    }

    const hashData = {
      tipo, empleadoId, empleadorId: req.user.empleadorId,
      hora: new Date().toISOString(), lat: null, lng: null,
    };
    const hash = jornada.generarHash(hashData);

    // Armar observación consolidada para el admin
    const obsTexto = [
      motivo_salida_fuera ? `Motivo: ${motivo_salida_fuera}` : null,
      hora_real_egreso    ? `Hora real declarada: ${hora_real_egreso}` : null,
      salida_automatica   ? 'Cerrado automáticamente por el sistema' : null,
      observacion         ? `Obs: ${observacion}` : null,
      esDueno(req.user)   ? 'Validado automáticamente (dueño)' : null,
    ].filter(Boolean).join(' | ');

    const esRemotoTipo = tipo === 'fin_jornada_remota';

    const { rows: [mov] } = await client.query(`
      INSERT INTO public.movimientos (
        empleado_id, empleador_id, tipo, fecha, hora,
        lat, lng, gps_valido, distancia_m,
        es_remoto, foto_url, foto_capturada,
        es_tardanza, minutos_tardanza, es_feriado,
        validado, hash_sha256, observacion_admin,
        motivo_salida_fuera, hora_real_egreso,
        salida_fuera_radio, salida_automatica
      ) VALUES (
        $1,$2,$3,CURRENT_DATE,NOW(),
        NULL,NULL,FALSE,NULL,
        $4,NULL,FALSE,
        FALSE,0,$5,
        $11,$6,$7,
        $8,$9,
        TRUE,$10
      ) RETURNING *
    `, [
      empleadoId, req.user.empleadorId, tipo,
      esRemotoTipo,
      feriado,
      hash,
      obsTexto || null,
      motivo_salida_fuera || null,
      hora_real_egreso    || null,
      salida_automatica   || false,
      esDueno(req.user),  // el dueño no queda pendiente de validación
    ]);

    await jornada.actualizarBancoHoras(empleadoId, hoy, client);
    await client.query('COMMIT');

    // Notificación push a admins
    const { rows: [emp] } = await db.query(
      'SELECT nombre, apellido FROM public.empleados WHERE id = $1', [empleadoId]
    );
    const nombre = `${emp?.nombre || ''} ${emp?.apellido || ''}`.trim();
    const hora   = new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' });
    const n = push.notif.egreso(nombre, hora);
    const sufijo = salida_automatica ? ' (cierre automático)' : ' (salida justificada)';
    await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo + sufijo);

    res.json({ ok: true, movimiento: mov });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[MOV] egreso-justificado error:', err.message);
    res.status(500).json({ error: 'Error al registrar egreso justificado' });
  } finally {
    client.release();
  }
});

// ─── GET /movimientos/historial ───────────────────────────────────────────────
router.get('/historial', auth, async (req, res) => {
  const {
    empleado_id, desde, hasta, tipo,
    page = 1, limit = 50
  } = req.query;

  const offset = (Number(page) - 1) * Number(limit);
  const params = [req.user.empleadorId];
  let where = 'WHERE m.empleador_id = $1';

  if (req.user.rol === 'empleado') {
    params.push(req.user.empleadoId);
    where += ` AND m.empleado_id = $${params.length}`;
  } else if (empleado_id) {
    params.push(empleado_id);
    where += ` AND m.empleado_id = $${params.length}`;
  }

  if (desde) { params.push(desde); where += ` AND m.fecha >= $${params.length}`; }
  if (hasta) { params.push(hasta); where += ` AND m.fecha <= $${params.length}`; }
  if (tipo)  { params.push(tipo);  where += ` AND m.tipo = $${params.length}`; }

  try {
    const { rows } = await db.query(`
      SELECT m.*,
        e.nombre, e.apellido, e.legajo,
        cs.nombre as categoria_nombre,
        d.nombre as destino_nombre
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      LEFT JOIN public.categorias_salida cs ON cs.id = m.categoria_salida_id
      LEFT JOIN public.destinos_externos d ON d.id = m.destino_id
      ${where}
      ORDER BY m.hora DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, [...params, limit, offset]);

    res.json(rows);
  } catch (err) {
    console.error('[MOV] Historial error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /movimientos/validar-remoto (admin) ─────────────────────────────────
// A pesar del nombre (histórico), este endpoint hoy valida CUALQUIER movimiento pendiente
// de revisión humana: jornadas remotas, o fichajes de oficina sin señal GPS.
router.post('/validar-remoto/:id', auth, soloAdmin, async (req, res) => {
  const { id } = req.params;
  const { aprobado, observacion } = req.body;

  const client = await db.connect();
  try {
    await client.query('BEGIN');

    // Un administrador que también ficha (Rogelio, Andrea) no puede validar
    // sus PROPIOS fichajes pendientes: los valida otro administrador
    // (separación de funciones, decisión de Rogelio 28/09/2026).
    if (!esDueno(req.user) && await esFichajePropio(client, id, req.user.id)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'No podés validar tus propios fichajes — tiene que validarlos otro administrador.' });
    }

    const { rows: [mov] } = await client.query(`
      UPDATE public.movimientos SET
        validado = $1,
        validado_por = $2,
        validado_en = NOW(),
        observacion_admin = $3
      WHERE id = $4 AND empleador_id = $5
        AND (es_remoto = TRUE OR gps_valido = FALSE OR salida_fuera_radio = TRUE OR extension_sin_responder = TRUE)
      RETURNING *
    `, [aprobado !== false, req.user.id, observacion || null, id, req.user.empleadorId]);

    if (!mov) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Movimiento no encontrado' });
    }

    if (aprobado !== false) {
      await jornada.actualizarBancoHoras(mov.empleado_id, mov.fecha, client);
    }

    await client.query('COMMIT');
    await push.avisarEmpleado(mov.empleado_id, avisos.fichajeValidado(mov, aprobado !== false), req.user.id);
    await firmas.revisarFirmasTrasCambio(mov.empleado_id, [mov.fecha], req.user.id, 'Se validó o rechazó un fichaje');
    res.json({ ok: true, movimiento: mov });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[MOV] Validar remoto error:', err.message);
    // Se expone el mensaje real (endpoint protegido por soloAdmin) para poder
    // diagnosticar sin depender de tener los logs de Railway a mano.
    res.status(500).json({ error: 'Error interno: ' + err.message });
  } finally {
    client.release();
  }
});

// ─── GET /movimientos/pendientes-validacion (admin) ───────────────────────────
router.get('/pendientes-validacion', auth, soloAdmin, async (req, res) => {
  try {
    const { rows } = await db.query(`
      SELECT m.*, e.nombre, e.apellido, e.legajo
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      WHERE m.empleador_id = $1
        AND (m.es_remoto = TRUE OR m.gps_valido = FALSE OR m.salida_fuera_radio = TRUE
             OR m.extension_sin_responder = TRUE)
        AND m.validado = FALSE
      ORDER BY m.hora DESC
    `, [req.user.empleadorId]);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /movimientos/egreso-manual-admin ────────────────────────────────────
// Admin registra egreso retroactivo para un empleado { empleado_id, fecha, hora }
router.post('/egreso-manual-admin', auth, soloAdmin, async (req, res) => {
  const { empleado_id, fecha, hora } = req.body;
  if (!empleado_id || !fecha || !hora)
    return res.status(400).json({ error: 'empleado_id, fecha y hora son requeridos' });

  try {
    // Verificar que el empleado pertenece al empleador del admin
    const { rows: [emp] } = await db.query(
      'SELECT id, nombre, apellido, empleador_id, usuario_id FROM public.empleados WHERE id = $1 AND empleador_id = $2',
      [empleado_id, req.user.empleadorId]
    );
    if (!emp) return res.status(404).json({ error: 'Empleado no encontrado' });
    // Mismo criterio que validar-remoto: un admin no se carga egresos a sí mismo.
    if (emp.usuario_id === req.user.id && !esDueno(req.user))
      return res.status(403).json({ error: 'No podés registrar un egreso manual para vos mismo — tiene que hacerlo otro administrador.' });

    // Verificar que la jornada de esa fecha siga activa (mismo criterio que
    // el egreso-justificado): bloquear solo si el último movimiento de ese
    // día ya es un cierre, no si hubo un cierre intermedio con reingreso.
    if (!(await jornada.jornadaActivaEnFecha(empleado_id, fecha)))
      return res.status(400).json({ error: 'La jornada de esa fecha ya está cerrada — no hay una entrada activa para registrar egreso.' });

    // Verificar que haya ingreso ese día
    const { rows: ingreso } = await db.query(`
      SELECT id FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2
        AND tipo IN ('ingreso','regreso_almuerzo','regreso_externo','inicio_jornada_remota')
    `, [empleado_id, fecha]);
    if (!ingreso.length)
      return res.status(400).json({ error: 'No hay ingreso registrado para esa fecha' });

    // Construir timestamp con timezone Argentina
    const horaISO = `${fecha}T${hora}:00-03:00`;

    const crypto = require('crypto');
    const hash = crypto.createHash('sha256')
      .update(JSON.stringify({ tipo: 'egreso_manual_admin', empleado_id, fecha, hora, admin: req.user.id }))
      .digest('hex');

    const { rows: [mov] } = await db.query(`
      INSERT INTO public.movimientos
        (empleado_id, empleador_id, tipo, fecha, hora, cierre_automatico, validado, hash_sha256, observacion_admin)
      VALUES ($1, $2, 'egreso', $3, $4, FALSE, TRUE, $5, 'Registrado manualmente por administrador')
      RETURNING *
    `, [empleado_id, req.user.empleadorId, fecha, horaISO, hash]);

    // Actualizar banco de horas
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await jornada.actualizarBancoHoras(empleado_id, fecha, client);
      await client.query('COMMIT');
    } finally { client.release(); }

    const nombre = `${emp.nombre} ${emp.apellido}`.trim();
    const n = push.notif.egresoVoluntario(nombre, hora);
    await push.pushAdmins(req.user.empleadorId, n.titulo, n.cuerpo + ' (manual)');
    await push.avisarEmpleado(empleado_id, avisos.egresoManual(fecha, hora), req.user.id);
    await firmas.revisarFirmasTrasCambio(empleado_id, [fecha], req.user.id, 'Se cargó una salida a mano');

    res.json({ ok: true, movimiento: mov });
  } catch (err) {
    console.error('[MOV] egreso-manual-admin error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /movimientos/fichaje-manual-admin ───────────────────────────────────
// El admin carga un fichaje que el empleado no pudo marcar (ej. Roberto
// 30/09/2026: volvió a trabajar a las 17 y no pudo fichar el regreso).
// { empleado_id, fecha, hora 'HH:MM', tipo, motivo }. Tiene que encajar en la
// secuencia de ese día; queda validado, con quién lo cargó y por qué, y se le
// avisa al empleado.
router.post('/fichaje-manual-admin', auth, soloAdmin, async (req, res) => {
  const { empleado_id, fecha, hora, tipo } = req.body;
  const motivo = String(req.body.motivo || '').trim();
  if (!empleado_id || !/^\d{4}-\d{2}-\d{2}$/.test(fecha || '') || !/^\d{2}:\d{2}$/.test(hora || '') || !tipo)
    return res.status(400).json({ error: 'Faltan datos: empleado, fecha, hora y tipo de fichaje.' });
  if (motivo.length < 5)
    return res.status(400).json({ error: 'Escribí el motivo de la carga manual (queda registrado).' });

  const horaISO = `${fecha}T${hora}:00-03:00`;
  const horaMs = new Date(horaISO).getTime();
  if (!Number.isFinite(horaMs))
    return res.status(400).json({ error: 'Fecha u hora inválida.' });
  if (horaMs > Date.now())
    return res.status(400).json({ error: 'Esa hora todavía no llegó: solo se cargan fichajes de horas que ya pasaron.' });
  if (Date.now() - horaMs > 62 * 24 * 3600 * 1000)
    return res.status(400).json({ error: 'Solo se pueden cargar fichajes de los últimos 2 meses.' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [emp] } = await client.query(
      'SELECT id, nombre, apellido, usuario_id FROM public.empleados WHERE id = $1 AND empleador_id = $2',
      [empleado_id, req.user.empleadorId]
    );
    if (!emp) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Empleado no encontrado' }); }
    // Mismo criterio que validar-remoto: un admin no se carga fichajes a sí mismo.
    if (emp.usuario_id === req.user.id && !esDueno(req.user)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'No podés cargarte un fichaje a vos mismo — tiene que hacerlo otro administrador.' });
    }

    const vecino = async (cond, orden) => (await client.query(`
      SELECT tipo FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2 AND tipo <> 'trabajo_feriado' AND hora ${cond} $3::timestamptz
      ORDER BY hora ${orden} LIMIT 1
    `, [empleado_id, fecha, horaISO])).rows[0]?.tipo || null;
    if (await vecino('=', 'ASC')) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Ya hay un fichaje exactamente a esa hora.' });
    }
    const anterior = await vecino('<', 'DESC');
    const siguiente = await vecino('>', 'ASC');
    const problema = jornada.validarFichajeManual({ anterior, tipo, siguiente });
    if (problema) { await client.query('ROLLBACK'); return res.status(400).json({ error: problema }); }

    const hash = jornada.generarHash({ tipo: 'fichaje_manual_admin', subtipo: tipo, empleado_id, fecha, hora, admin: req.user.id });
    const { rows: [mov] } = await client.query(`
      INSERT INTO public.movimientos
        (empleado_id, empleador_id, tipo, fecha, hora, cierre_automatico,
         validado, validado_por, validado_en, hash_sha256, observacion_admin)
      VALUES ($1, $2, $3, $4, $5, FALSE, TRUE, $6, NOW(), $7, $8)
      RETURNING *
    `, [empleado_id, req.user.empleadorId, tipo, fecha, horaISO, req.user.id, hash,
        `Cargado a mano por administrador: ${motivo}`]);

    await jornada.actualizarBancoHoras(empleado_id, fecha, client);
    await client.query('COMMIT');

    // El empleado se entera de lo que se cargó a su nombre.
    try {
      const fechaTxt = fecha.split('-').reverse().join('/');
      if (emp.usuario_id !== req.user.id)
        await push.avisarUsuario(emp.usuario_id, { tipo: 'fichaje_cargado', titulo: 'Fichaje cargado por administración',
          cuerpo: `${jornada.NOMBRES_TIPO[tipo]} del ${fechaTxt} a las ${hora}. Motivo: ${motivo}` });
    } catch (e) { console.error('[MOV] fichaje-manual-admin push:', e.message); }
    await firmas.revisarFirmasTrasCambio(empleado_id, [fecha], req.user.id, 'Se cargó un fichaje a mano: ' + motivo);

    res.json({ ok: true, movimiento: mov });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[MOV] fichaje-manual-admin error:', err.message);
    res.status(500).json({ error: 'Error interno: ' + err.message });
  } finally {
    client.release();
  }
});

// ─── POST /movimientos/reabrir-cierre-automatico/:id ──────────────────────────
// "▶ Sigue trabajando" (pedido de Rogelio 16/12/2026): el sistema cerró la
// jornada de hoy y la persona sigue trabajando. No se borra el cierre: se
// agrega la apertura 1 segundo después (ingreso, o inicio remoto/externo si
// así venía), validada y con quién lo hizo, y el empleado marca su salida
// normal. Solo cierres del sistema, de hoy, sin fichajes posteriores.
router.post('/reabrir-cierre-automatico/:id', auth, soloAdmin, async (req, res) => {
  const client = await db.connect();
  const no = async (codigo, error) => { await client.query('ROLLBACK'); return res.status(codigo).json({ error }); };
  try {
    await client.query('BEGIN');
    const { rows: [mov] } = await client.query(`
      SELECT m.*, m.fecha::text AS fecha_txt, e.usuario_id,
        to_char(m.hora AT TIME ZONE 'America/Argentina/Buenos_Aires', 'HH24:MI') AS hora_txt,
        to_char(NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS hoy,
        EXTRACT(HOUR FROM NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')::int AS hora_ahora
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      WHERE m.id = $1 AND m.empleador_id = $2
      FOR UPDATE OF m
    `, [req.params.id, req.user.empleadorId]);
    if (!mov) return await no(404, 'Fichaje no encontrado');
    if (!['egreso', 'fin_jornada_remota'].includes(mov.tipo) || !(mov.cierre_automatico || mov.salida_automatica))
      return await no(400, 'Solo se puede reabrir un cierre automático del sistema.');
    if (mov.usuario_id === req.user.id && !esDueno(req.user))
      return await no(403, 'No podés reabrir tu propia jornada — tiene que hacerlo otro administrador.');
    if (mov.fecha_txt !== mov.hoy)
      return await no(400, 'Solo se reabre la jornada de hoy. Para otro día, usá "Corregir hora" con la hora real de salida.');
    // Después de las 20 ya no hay otro cierre de seguridad, y una jornada
    // especial que pasó su tope se volvería a cerrar al minuto.
    const je = await jornada.jornadaEspecialDelDia(mov.empleado_id, mov.fecha_txt, client);
    if (mov.hora_ahora >= 20 || (je && ['pendiente', 'aprobada'].includes(je.estado)))
      return await no(400, 'Esta jornada ya pasó su cierre de seguridad. Cuando termine, usá "Corregir hora" con la hora real de salida.');
    const { rows: [posterior] } = await client.query(`
      SELECT 1 FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2 AND id <> $3 AND tipo <> 'trabajo_feriado' AND hora >= $4 LIMIT 1
    `, [mov.empleado_id, mov.fecha_txt, mov.id, mov.hora]);
    if (posterior) return await no(400, 'Ya hay un fichaje después de esa salida automática: la jornada ya se retomó.');

    const { rows: [inicio] } = mov.tipo === 'fin_jornada_remota' ? await client.query(`
      SELECT contexto_remoto FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2 AND tipo = 'inicio_jornada_remota' AND hora <= $3
      ORDER BY hora DESC LIMIT 1
    `, [mov.empleado_id, mov.fecha_txt, mov.hora]) : { rows: [] };
    const tipo = inicio ? 'inicio_jornada_remota' : 'ingreso';

    const { rows: [quien] } = await client.query('SELECT email FROM public.usuarios WHERE id = $1', [req.user.id]);
    const hash = jornada.generarHash({ tipo: 'reapertura_admin', subtipo: tipo, cierre: mov.id, empleado_id: mov.empleado_id, admin: req.user.id });
    const { rows: [nuevo] } = await client.query(`
      INSERT INTO public.movimientos
        (empleado_id, empleador_id, tipo, fecha, hora, es_remoto, contexto_remoto, cierre_automatico,
         validado, validado_por, validado_en, hash_sha256, observacion_admin)
      SELECT empleado_id, empleador_id, $2, fecha, hora + INTERVAL '1 second', $3, $4, FALSE,
             TRUE, $5, NOW(), $6, $7
      FROM public.movimientos WHERE id = $1
      RETURNING *
    `, [mov.id, tipo, !!inicio, inicio?.contexto_remoto || null, req.user.id, hash,
        `Siguió trabajando: el sistema lo había cerrado a las ${mov.hora_txt}. Reabierto por ${quien?.email || 'admin #' + req.user.id}`]);
    // ¿Queda algún fichaje sin validar? Hasta validarlo, el día no suma horas.
    const { rows: pend } = await client.query(`
      SELECT 1 FROM public.movimientos
      WHERE empleado_id = $1 AND fecha = $2 AND validado = FALSE
        AND (gps_valido = FALSE OR es_remoto = TRUE OR extension_sin_responder = TRUE) LIMIT 1
    `, [mov.empleado_id, mov.fecha_txt]);
    await jornada.actualizarBancoHoras(mov.empleado_id, mov.fecha_txt, client);
    await client.query('COMMIT');

    if (mov.usuario_id !== req.user.id)
      await push.avisarUsuario(mov.usuario_id, { tipo: 'jornada_reabierta', titulo: 'Tu jornada sigue abierta',
        cuerpo: `El sistema te había sacado a las ${mov.hora_txt} y se reabrió. Cuando termines, marcá tu salida como siempre.` });
    res.json({ ok: true, movimiento: nuevo, pendiente_validacion: pend.length > 0 });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[MOV] reabrir-cierre-automatico error:', err.message);
    res.status(500).json({ error: 'Error interno: ' + err.message });
  } finally {
    client.release();
  }
});

// ─── POST /movimientos/corregir-cierre-automatico/:id ─────────────────────────
// El admin corrige la hora de un cierre que hizo el SISTEMA (cierre de las
// 20:00, de la app, etc.), nunca de uno que fichó el empleado. Ej.: volvieron
// de viaje a las 20:30 y el sistema los cerró a las 20:00. { hora 'HH:MM',
// motivo }. La hora original, quién la cambió y por qué quedan escritos en
// observacion_admin; el hash queda como sello del registro original.
// Decisión de Rogelio 01/10/2026.
router.post('/corregir-cierre-automatico/:id', auth, soloAdmin, async (req, res) => {
  const { hora } = req.body;
  const motivo = String(req.body.motivo || '').trim();
  if (!/^\d{2}:\d{2}$/.test(hora || ''))
    return res.status(400).json({ error: 'Indicá la hora real de salida.' });
  if (motivo.length < 5)
    return res.status(400).json({ error: 'Escribí el motivo de la corrección (queda registrado).' });

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: [mov] } = await client.query(`
      SELECT m.*, m.fecha::text AS fecha_txt, e.usuario_id,
        to_char(m.hora AT TIME ZONE 'America/Argentina/Buenos_Aires', 'HH24:MI:SS') AS hora_original
      FROM public.movimientos m
      JOIN public.empleados e ON e.id = m.empleado_id
      WHERE m.id = $1 AND m.empleador_id = $2
      FOR UPDATE OF m
    `, [req.params.id, req.user.empleadorId]);
    if (!mov) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Fichaje no encontrado' }); }
    if (!['egreso', 'fin_jornada_remota'].includes(mov.tipo) || !(mov.cierre_automatico || mov.salida_automatica)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Solo se puede corregir la hora de un cierre automático del sistema.' });
    }
    if (mov.usuario_id === req.user.id && !esDueno(req.user)) {
      await client.query('ROLLBACK');
      return res.status(403).json({ error: 'No podés corregir tus propios fichajes — tiene que hacerlo otro administrador.' });
    }

    const horaISO = `${mov.fecha_txt}T${hora}:00-03:00`;
    if (new Date(horaISO).getTime() > Date.now()) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Esa hora todavía no llegó. Si sigue trabajando, usá "▶ Sigue trabajando" y que marque su salida cuando termine.' });
    }
    // Tiene que quedar entre el fichaje anterior y el siguiente de ese día.
    const { rows: [vec] } = await client.query(`
      SELECT
        (SELECT MAX(hora) FROM public.movimientos
          WHERE empleado_id = $1 AND fecha = $2 AND id <> $3 AND tipo <> 'trabajo_feriado' AND hora <= $4) AS antes,
        (SELECT MIN(hora) FROM public.movimientos
          WHERE empleado_id = $1 AND fecha = $2 AND id <> $3 AND tipo <> 'trabajo_feriado' AND hora > $4) AS despues
    `, [mov.empleado_id, mov.fecha_txt, mov.id, mov.hora]);
    const nueva = new Date(horaISO);
    const hhmm = (d) => new Date(d).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'America/Argentina/Buenos_Aires' });
    if (vec.antes && nueva <= new Date(vec.antes)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `La hora tiene que ser posterior al fichaje anterior (${hhmm(vec.antes)}).` });
    }
    if (vec.despues && nueva >= new Date(vec.despues)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: `La hora tiene que ser anterior al fichaje siguiente (${hhmm(vec.despues)}).` });
    }

    const { rows: [quien] } = await client.query('SELECT email FROM public.usuarios WHERE id = $1', [req.user.id]);
    const nota = `Hora del cierre automático corregida de ${mov.hora_original} a ${hora} por ${quien?.email || 'admin #' + req.user.id}: ${motivo}`;
    const { rows: [act] } = await client.query(`
      UPDATE public.movimientos SET
        hora = $1,
        observacion_admin = CASE WHEN observacion_admin IS NULL OR observacion_admin = '' THEN $2
                                 ELSE observacion_admin || ' | ' || $2 END,
        validado_por = $3, validado_en = NOW()
      WHERE id = $4
      RETURNING *
    `, [horaISO, nota, req.user.id, mov.id]);

    await jornada.actualizarBancoHoras(mov.empleado_id, mov.fecha_txt, client);
    await client.query('COMMIT');

    try {
      const fechaTxt = mov.fecha_txt.split('-').reverse().join('/');
      if (mov.usuario_id !== req.user.id)
        await push.avisarUsuario(mov.usuario_id, { tipo: 'salida_corregida', titulo: 'Hora de salida corregida',
          cuerpo: `Tu salida del ${fechaTxt} pasó de ${mov.hora_original.slice(0, 5)} a ${hora}. Motivo: ${motivo}` });
    } catch (e) { console.error('[MOV] corregir-cierre push:', e.message); }
    await firmas.revisarFirmasTrasCambio(mov.empleado_id, [mov.fecha_txt], req.user.id, 'Se corrigió la hora de una salida: ' + motivo);

    res.json({ ok: true, movimiento: act });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[MOV] corregir-cierre-automatico error:', err.message);
    res.status(500).json({ error: 'Error interno: ' + err.message });
  } finally {
    client.release();
  }
});

// ─── GET /movimientos/consulta-egreso-pendiente ───────────────────────────────
router.get('/consulta-egreso-pendiente', auth, async (req, res) => {
  const empleadoId = req.user.empleadoId;
  if (!empleadoId) return res.json({ pendiente: false, recordatorio_egreso: false });
  try {
    const { rows: [consulta] } = await db.query(`
      SELECT ce.* FROM public.consultas_egreso ce
      WHERE ce.empleado_id = $1
        AND ce.fecha = CURRENT_DATE
        AND ce.respondido = FALSE
        AND ce.fecha_expira > NOW()
    `, [empleadoId]);

    // Recordatorio de egreso (jornada de oficina, pasados los 15 min, sin
    // cerrarse sola): independiente del bloque de arriba, que es el "¿egreso
    // o extensión?" de los primeros 15 min. Se mantiene en true hasta que el
    // empleado fiche egreso — es lo que el frontend usa para el cartel
    // persistente, y sobrevive aunque "consulta" de arriba ya haya vencido.
    const { rows: [rec] } = await db.query(`
      SELECT 1 FROM public.consultas_egreso ce
      WHERE ce.empleado_id = $1 AND ce.fecha = CURRENT_DATE AND ce.recordatorio_enviado = TRUE
        AND NOT EXISTS (
          SELECT 1 FROM public.movimientos m
          WHERE m.empleado_id = ce.empleado_id AND m.fecha = ce.fecha
            AND m.tipo IN ('egreso','fin_jornada_remota')
        )
      LIMIT 1
    `, [empleadoId]);
    const recordatorioEgreso = !!rec;

    if (!consulta) return res.json({ pendiente: false, recordatorio_egreso: recordatorioEgreso });

    // Obtener hora_egreso real del día (jornadas_por_dia o fallback jornadas_config)
    const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
    const diaSemana = ahora.getDay();
    const { rows: jpd } = await db.query(
      'SELECT hora_egreso FROM public.jornadas_por_dia WHERE empleado_id = $1 AND dia_semana = $2',
      [empleadoId, diaSemana]
    );
    let horaEgreso = jpd[0]?.hora_egreso || null;
    if (!horaEgreso) {
      const { rows: jc } = await db.query(
        `SELECT jc.hora_egreso FROM public.jornadas_config jc
         JOIN public.empleados e ON e.jornada_config_id = jc.id WHERE e.id = $1`,
        [empleadoId]
      );
      horaEgreso = jc[0]?.hora_egreso || null;
    }

    res.json({ pendiente: true, hora_egreso_turno: horaEgreso, recordatorio_egreso: recordatorioEgreso });
  } catch (err) {
    console.error('[MOV] consulta-egreso-pendiente error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /movimientos/confirmar-jornada ──────────────────────────────────────
// El empleado responde la consulta de egreso: { accion: 'egreso' | 'extension', hasta_hora: 'HH:MM' }
router.post('/confirmar-jornada', auth, async (req, res) => {
  const { accion, hasta_hora } = req.body;
  const empleadoId  = req.user.empleadoId;
  const empleadorId = req.user.empleadorId;

  if (!empleadoId)
    return res.status(400).json({ error: 'Usuario sin empleado asociado' });
  if (!['egreso', 'extension'].includes(accion))
    return res.status(400).json({ error: 'Acción inválida. Usá "egreso" o "extension"' });

  try {
    // Verificar que haya una consulta pendiente activa para este empleado hoy
    const { rows: [pendiente] } = await db.query(`
      SELECT * FROM public.consultas_egreso
      WHERE empleado_id = $1
        AND fecha = CURRENT_DATE
        AND respondido = FALSE
        AND fecha_expira > NOW()
    `, [empleadoId]);

    if (!pendiente)
      return res.status(404).json({ error: 'No hay consulta de egreso pendiente' });

    const { rows: [emp] } = await db.query(
      'SELECT nombre, apellido, jornada_config_id FROM public.empleados WHERE id = $1',
      [empleadoId]
    );
    const nombre = `${emp?.nombre || ''} ${emp?.apellido || ''}`.trim();

    // Marcar la consulta como respondida
    await db.query(
      'UPDATE public.consultas_egreso SET respondido = TRUE, respuesta = $1, respondido_en = NOW() WHERE id = $2',
      [accion, pendiente.id]
    );

    const horaAR = () => {
      const now = new Date();
      const h   = String((now.getUTCHours() - 3 + 24) % 24).padStart(2, '0');
      const m   = String(now.getUTCMinutes()).padStart(2, '0');
      return `${h}:${m}`;
    };

    if (accion === 'egreso') {
      // Registrar egreso inmediato
      const crypto = require('crypto');
      const hash = crypto.createHash('sha256')
        .update(JSON.stringify({ tipo: 'egreso', empleadoId, hora: new Date().toISOString() }))
        .digest('hex');

      await db.query(`
        INSERT INTO public.movimientos
          (empleado_id, empleador_id, tipo, fecha, hora, cierre_automatico, validado, hash_sha256)
        VALUES ($1, $2, 'egreso', CURRENT_DATE, NOW(), FALSE, TRUE, $3)
      `, [empleadoId, empleadorId, hash]);

      // Actualizar banco de horas
      const client = await db.connect();
      try {
        await client.query('BEGIN');
        await jornada.actualizarBancoHoras(empleadoId, new Date().toISOString().split('T')[0], client);
        await client.query('COMMIT');
      } finally { client.release(); }

      const hora = horaAR();
      const n = push.notif.egresoVoluntario(nombre, hora);
      await push.pushAdmins(empleadorId, n.titulo, n.cuerpo);

      return res.json({ ok: true, mensaje: `Egreso registrado a las ${hora}` });
    }

    if (accion === 'extension') {
      if (!hasta_hora || !/^\d{2}:\d{2}$/.test(hasta_hora))
        return res.status(400).json({ error: 'Indicá la hora de fin en formato HH:MM' });

      // Validar que no supere turno + 3 horas (usando horario real del día)
      const ahoraAR = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
      const diaSemanaHoy = ahoraAR.getDay();
      const { rows: jpdLimit } = await db.query(
        'SELECT hora_egreso FROM public.jornadas_por_dia WHERE empleado_id = $1 AND dia_semana = $2',
        [empleadoId, diaSemanaHoy]
      );
      let horaEgresoBase = jpdLimit[0]?.hora_egreso || null;
      if (!horaEgresoBase) {
        const { rows: jcLimit } = await db.query(`
          SELECT jc.hora_egreso FROM public.jornadas_config jc
          JOIN public.empleados e ON e.jornada_config_id = jc.id WHERE e.id = $1
        `, [empleadoId]);
        horaEgresoBase = jcLimit[0]?.hora_egreso || null;
      }

      if (horaEgresoBase) {
        const [hBase, mBase] = horaEgresoBase.split(':').map(Number);
        const [hExt,  mExt]  = hasta_hora.split(':').map(Number);
        const minBase = hBase * 60 + mBase;
        const minExt  = hExt  * 60 + mExt;
        const maxMin  = minBase + 180; // +3 horas

        if (minExt > maxMin) {
          const maxH = String(Math.floor(maxMin / 60)).padStart(2, '0');
          const maxM = String(maxMin % 60).padStart(2, '0');
          return res.status(400).json({
            error: `No podés extender más de 3 horas. Máximo permitido: ${maxH}:${maxM}`,
          });
        }
      }

      // Guardar la extensión
      await db.query(`
        UPDATE public.consultas_egreso
        SET extension_hasta = $1
        WHERE id = $2
      `, [hasta_hora, pendiente.id]);

      // Registrar en tabla de extensiones activas para que el cron lo procese
      await db.query(`
        INSERT INTO public.extensiones_jornada
          (empleado_id, empleador_id, fecha, hasta_hora, procesado)
        VALUES ($1, $2, CURRENT_DATE, $3, FALSE)
        ON CONFLICT (empleado_id, fecha) DO UPDATE SET hasta_hora = $3, procesado = FALSE
      `, [empleadoId, empleadorId, hasta_hora]);

      const n = push.notif.extensionRegistrada(nombre, hasta_hora);
      await push.pushAdmins(empleadorId, n.titulo, n.cuerpo);

      return res.json({ ok: true, mensaje: `Extensión registrada hasta las ${hasta_hora}` });
    }
  } catch (err) {
    console.error('[MOV] confirmar-jornada error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── GET /movimientos/extension-oficina-pendiente ─────────────────────────────
// Extensión de jornada en oficina (distinto de consulta-egreso-pendiente: ese
// dispara por horario de turno, este por horas efectivamente trabajadas —
// jornadas_config.horas_diarias_objetivo, ver paso 6 del cron en index.js).
router.get('/extension-oficina-pendiente', auth, async (req, res) => {
  const empleadoId = req.user.empleadoId;
  if (!empleadoId) return res.json({ pendiente: false });
  try {
    const { rows: [mov] } = await db.query(`
      SELECT id, aviso_extension_oficina_en FROM public.movimientos
      WHERE empleado_id = $1
        AND fecha = CURRENT_DATE
        AND aviso_extension_oficina_en IS NOT NULL
        AND motivo_extension IS NULL
        AND extension_sin_responder = FALSE
        AND aviso_extension_oficina_en > NOW() - INTERVAL '60 minutes'
    `, [empleadoId]);

    if (!mov) return res.json({ pendiente: false });

    const horasTrabajadas = await jornada.calcularHorasJornada(empleadoId, jornada.fechaHoyArgentina(), null, true);
    const minutosTranscurridos = Math.floor((Date.now() - new Date(mov.aviso_extension_oficina_en)) / 60000);
    const minutosRestantes = Math.max(0, 60 - minutosTranscurridos);

    res.json({ pendiente: true, horas_trabajadas: horasTrabajadas, minutos_restantes: minutosRestantes });
  } catch (err) {
    console.error('[MOV] extension-oficina-pendiente error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── POST /movimientos/responder-extension-oficina ────────────────────────────
// El empleado responde "Necesito quedarme" con un motivo obligatorio. Las
// horas siguen contando normal (no toca `validado`, que ya es TRUE desde el
// ingreso original) — solo deja constancia del motivo.
router.post('/responder-extension-oficina', auth, async (req, res) => {
  const { motivo } = req.body;
  const empleadoId = req.user.empleadoId;

  if (!empleadoId)
    return res.status(400).json({ error: 'Usuario sin empleado asociado' });
  if (!motivo || !motivo.trim())
    return res.status(400).json({ error: 'El motivo es obligatorio' });

  try {
    const { rows: [mov] } = await db.query(`
      UPDATE public.movimientos SET motivo_extension = $1
      WHERE empleado_id = $2
        AND fecha = CURRENT_DATE
        AND aviso_extension_oficina_en IS NOT NULL
        AND motivo_extension IS NULL
        AND extension_sin_responder = FALSE
        AND aviso_extension_oficina_en > NOW() - INTERVAL '60 minutes'
      RETURNING id
    `, [motivo.trim(), empleadoId]);

    if (!mov)
      return res.status(404).json({ error: 'No hay una extensión de jornada pendiente de respuesta' });

    res.json({ ok: true, mensaje: 'Motivo registrado. Tus horas siguen contando con normalidad.' });
  } catch (err) {
    console.error('[MOV] responder-extension-oficina error:', err.message);
    res.status(500).json({ error: 'Error interno' });
  }
});

// ─── Función auxiliar: distancia Haversine ───────────────────────────────────
function calcularDistancia(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const φ1 = lat1 * Math.PI / 180;
  const φ2 = lat2 * Math.PI / 180;
  const Δφ = (lat2 - lat1) * Math.PI / 180;
  const Δλ = (lon2 - lon1) * Math.PI / 180;
  const a  = Math.sin(Δφ/2)**2 + Math.cos(φ1)*Math.cos(φ2)*Math.sin(Δλ/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

module.exports = router;
