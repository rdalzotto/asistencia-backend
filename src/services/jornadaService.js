// jornadaService.js — Lógica legal argentina
// LCT Art. 52, 57, 201 | Ley 11.544 | Decreto 484/2000

const db = require('../db');

// ─── Verificar si una fecha es feriado ───────────────────────────────────────
async function esFeriado(fecha) {
  const { rows } = await db.query(
    'SELECT 1 FROM public.feriados WHERE fecha = $1',
    [fecha]
  );
  return rows.length > 0;
}

// ─── Fecha/hora Argentina (offset fijo UTC-3, sin horario de verano) ────────
// Mismo patrón que ya usan visitas.js e index.js por separado — el servidor
// (Railway) corre en UTC, así que new Date() crudo no sirve para comparar
// contra horarios locales.
function fechaHoyArgentina() {
  const ahoraArg = new Date(Date.now() - 3 * 60 * 60 * 1000);
  return ahoraArg.toISOString().split('T')[0];
}

function horaAhoraArgentina() {
  const ahoraArg = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
  return { h: ahoraArg.getHours(), m: ahoraArg.getMinutes(), dow: ahoraArg.getDay() };
}

// ─── Ventana fija de excepción horaria (18:00 a 05:00, hora Argentina) ──────
// Fuera de este rango, un fichaje de oficina sin GPS se acepta con validación
// manual normal (POST /movimientos/validar-remoto). Dentro de este rango, sin
// GPS, se bloquea directamente salvo que haya una visita autorizada de
// antemano (ver tieneVisitaAutorizadaHoy) — Bug 1, punto 1 del spec.
function estaEnVentanaExcepcional() {
  const { h } = horaAhoraArgentina();
  return h >= 18 || h < 5;
}

// Misma ventana, pero evaluada sobre una hora arbitraria "HH:MM" (para
// visitas programadas de antemano, en vez de la hora actual).
function horaEnVentanaExcepcional(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return false;
  const h = parseInt(hhmm.split(':')[0], 10);
  if (Number.isNaN(h)) return false;
  return h >= 18 || h < 5;
}

// ─── ¿Hay una visita programada y ya aprobada por el admin que autorice el
// fichaje excepcional de hoy? ─────────────────────────────────────────────
// Se apoya en la columna visita_horario_excepcional (marcada al crear la
// visita cuando cae en la ventana 18-05) y en que el estado haya salido de
// 'pendiente_aprobacion' (el admin la aprobó vía el flujo ya existente de
// visitas). Bug 1, punto 2.
async function tieneVisitaAutorizadaHoy(empleadoId, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const fecha = fechaHoyArgentina();
  const { rows } = await queryFn(`
    SELECT 1 FROM public.visitas
    WHERE empleado_id = $1 AND fecha = $2
      AND visita_horario_excepcional = TRUE
      AND estado IN ('programada', 'en_curso', 'completada')
    LIMIT 1
  `, [empleadoId, fecha]);
  return rows.length > 0;
}

// ─── ¿Tiene una visita propia programada para HOY (sin restricción de horario
// excepcional)? ────────────────────────────────────────────────────────────
// Se usa para el fichaje "Externo" sin GPS/fuera de radio: si el colaborador
// ya tiene una visita propia cargada para hoy, el fichaje como Externo queda
// auto-aprobado sin pasar por validación del admin (Parte A, Caso 1 del
// rediseño de fichaje sin GPS de oficina — 26/08/2026).
async function tieneVisitaPropiaHoy(empleadoId, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const fecha = fechaHoyArgentina();
  const { rows } = await queryFn(`
    SELECT 1 FROM public.visitas
    WHERE empleado_id = $1 AND fecha = $2
      AND estado IN ('programada', 'en_curso', 'completada')
    LIMIT 1
  `, [empleadoId, fecha]);
  return rows.length > 0;
}

// ─── ¿La hora actual cae dentro de la jornada habitual del empleado (con
// margen de 60 min antes del ingreso)? ────────────────────────────────────
// Se usa para validar el arranque de una jornada remota cuando SÍ hay GPS
// pero cae fuera del radio de oficina — evita que "remoto" se use como
// excusa para arrancar en cualquier horario. Mismo fallback jornadas_por_dia
// → jornadas_config que ya usa GET /movimientos/horario-hoy. Sin jornada
// configurada, no bloquea (fail-open, igual criterio que el resto del
// código cuando falta configuración). Bug 1, punto 4.
async function validarHorarioRemoto(empleadoId) {
  const { h, m, dow } = horaAhoraArgentina();

  const { rows: jornadaDia } = await db.query(
    `SELECT hora_ingreso, hora_egreso FROM public.jornadas_por_dia WHERE empleado_id = $1 AND dia_semana = $2`,
    [empleadoId, dow]
  );
  let horario = jornadaDia[0]?.hora_egreso ? jornadaDia[0] : null;
  if (!horario) {
    const { rows: jc } = await db.query(
      `SELECT jc.hora_ingreso, jc.hora_egreso FROM public.empleados e
       LEFT JOIN public.jornadas_config jc ON jc.id = e.jornada_config_id
       WHERE e.id = $1`,
      [empleadoId]
    );
    horario = jc[0]?.hora_egreso ? jc[0] : null;
  }
  if (!horario?.hora_ingreso || !horario?.hora_egreso) return true;

  const minAhora    = h * 60 + m;
  const [hIng, mIng] = horario.hora_ingreso.split(':').map(Number);
  const [hEgr, mEgr] = horario.hora_egreso.split(':').map(Number);
  const minIngreso  = hIng * 60 + mIng - 60; // margen de 60 min antes del ingreso habitual
  const minEgreso   = hEgr * 60 + mEgr;

  return minAhora >= minIngreso && minAhora <= minEgreso;
}

// ─── Obtener jornada config de un empleado ───────────────────────────────────
async function getJornadaConfig(empleadoId) {
  const { rows } = await db.query(`
    SELECT jc.* FROM public.jornadas_config jc
    JOIN public.empleados e ON e.jornada_config_id = jc.id
    WHERE e.id = $1
  `, [empleadoId]);
  return rows[0] || null;
}

// ─── Calcular tardanza ───────────────────────────────────────────────────────
function calcularTardanza(horaIngreso, jornadaConfig, convenio) {
  if (!jornadaConfig?.hora_ingreso) return { esTardanza: false, minutos: 0 };

  const tolerancia = convenio?.tolerancia_tardanza_min ?? 10;
  const [hRef, mRef] = jornadaConfig.hora_ingreso.split(':').map(Number);
  const refMs = (hRef * 60 + mRef + tolerancia) * 60 * 1000;

  // Convertir a hora Argentina antes de extraer hs/min — el servidor (Railway)
  // corre en UTC, así que ingreso.getHours() crudo devolvía la hora UTC y
  // marcaba tardanza de ~3hs (el offset ART) en ingresos que en realidad
  // llegaron a horario.
  const ingreso = new Date(new Date(horaIngreso).toLocaleString('en-US', {
    timeZone: 'America/Argentina/Buenos_Aires'
  }));
  const inicioMsFromMidnight =
    ingreso.getHours() * 60 * 60 * 1000 +
    ingreso.getMinutes() * 60 * 1000 +
    ingreso.getSeconds() * 1000;

  if (inicioMsFromMidnight > refMs) {
    const minutos = Math.round((inicioMsFromMidnight - refMs) / 60000);
    return { esTardanza: true, minutos };
  }
  return { esTardanza: false, minutos: 0 };
}

// ─── Calcular horas trabajadas en una jornada ────────────────────────────────
// contarAbierta=true: si la jornada sigue abierta (no fichó egreso todavía),
// suma también el tramo abierto hasta el momento actual. Útil para mostrarle
// al técnico "cuántas horas llevás" antes de que cierre el día.
// Con jornada especial: pendiente o rechazada → el día no suma hasta que el
// admin la apruebe; evento aprobado → horas fijas (horasEventoDelDia).
async function calcularHorasJornada(empleadoId, fecha, client, contarAbierta = false) {
  const je = await jornadaEspecialDelDia(empleadoId, fecha, client);
  if (je && je.estado !== 'aprobada') return 0;
  if (je && je.tipo === 'evento') {
    if (je.alcance === 'completo') return horasEventoDelDia('completo');
    return horasEventoDelDia('medio', await calcularHorasFichadas(empleadoId, fecha, client, contarAbierta));
  }
  return calcularHorasFichadas(empleadoId, fecha, client, contarAbierta);
}

async function calcularHorasFichadas(empleadoId, fecha, client, contarAbierta = false) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);

  // Si el día tiene algún fichaje sin validar por el admin —ya sea de oficina
  // sin GPS (gps_valido=false) o remoto/externo sin auto-aprobación
  // (es_remoto=true, validado=false)— el día completo no suma horas hasta que
  // se valide (Bug 1, puntos 2 y 3 del spec original; extendido a jornadas
  // remotas/externas en el rediseño del 26/08/2026, Parte A) — ni siquiera el
  // tramo previo al fichaje dudoso, para no dar una falsa sensación de "ya
  // está resuelto" en el banco de horas mientras sigue pendiente. Los
  // movimientos remotos auto-aprobados (Caso 1/4 — visita propia o
  // acompañante) ya nacen con validado=true, así que no caen acá. Mismo
  // criterio para extension_sin_responder=true (extensión de jornada en
  // oficina sin respuesta en 60 min, ver paso 6/7 del cron en index.js): todo
  // el día queda afuera hasta validación manual, no solo el tramo extendido.
  const { rows: pendientes } = await queryFn(`
    SELECT 1 FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = $2
      AND validado = FALSE
      AND (gps_valido = FALSE OR es_remoto = TRUE OR extension_sin_responder = TRUE)
    LIMIT 1
  `, [empleadoId, fecha]);
  if (pendientes.length > 0) return 0;

  // Obtener todos los movimientos del día ordenados
  const { rows: movs } = await queryFn(`
    SELECT tipo, hora FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = $2
    ORDER BY hora ASC
  `, [empleadoId, fecha]);

  if (movs.length === 0) return 0;

  let totalMinutos = 0;
  let horaEntrada = null;
  let enAlmuerzo = false;
  let horaAlmuerzo = null;

  for (const m of movs) {
    switch (m.tipo) {
      case 'ingreso':
      case 'regreso_almuerzo':
      case 'inicio_jornada_remota':
        horaEntrada = new Date(m.hora);
        enAlmuerzo = false;
        break;

      case 'salida_almuerzo':
        if (horaEntrada) {
          totalMinutos += (new Date(m.hora) - horaEntrada) / 60000;
          horaEntrada = null;
          enAlmuerzo = true;
        }
        break;

      // 'salida_externa' y 'regreso_externo' ya no cortan el tramo: toda salida
      // externa es por motivos laborales (visita a cliente, gestión, trámite),
      // así que el tiempo afuera cuenta como horas trabajadas igual que si
      // hubiera seguido en oficina. Decisión confirmada por Rogelio 11/09/2026.
      // Se siguen registrando como movimientos (para el mapa del día, las
      // notificaciones push y los reportes de "día trabajado afuera"), solo
      // que ya no afectan este cálculo.
      case 'salida_externa':
      case 'regreso_externo':
        break;

      case 'egreso':
      case 'fin_jornada_remota':
        if (horaEntrada) {
          totalMinutos += (new Date(m.hora) - horaEntrada) / 60000;
          horaEntrada = null;
        }
        break;
    }
  }

  // Tramo todavía abierto (no fichó egreso) — solo si se pidió explícitamente
  if (contarAbierta && horaEntrada) {
    totalMinutos += (new Date() - horaEntrada) / 60000;
  }

  return Math.round((totalMinutos / 60) * 100) / 100;
}

// ─── Calcular horas extra del período ────────────────────────────────────────
async function calcularHorasExtra(empleadoId, anio, mes) {
  const { rows: [emp] } = await db.query(`
    SELECT e.*, emp.convenio_id
    FROM public.empleados e
    JOIN public.empleadores emp ON emp.id = e.empleador_id
    WHERE e.id = $1
  `, [empleadoId]);

  if (!emp) return null;

  const { rows: [conv] } = await db.query(
    'SELECT * FROM public.convenios WHERE id = $1',
    [emp.convenio_id]
  );

  // Obtener banco de horas del mes
  const { rows: [bh] } = await db.query(`
    SELECT * FROM public.banco_horas
    WHERE empleado_id = $1 AND anio = $2 AND mes = $3
  `, [empleadoId, anio, mes]);

  if (!bh) return { horasExtra: 0, importeExtra50: 0, importeExtra100: 0 };

  const horasExtra = Math.max(0, bh.horas_extra);
  const salario   = Number(emp.salario_base) || 0;
  const horasMes  = bh.horas_convenio || (conv.horas_semanales / 5 * 22); // estimado
  const valorHora = horasMes > 0 ? salario / horasMes : 0;

  // Simplificación: 50% días hábiles, 100% feriados/domingo
  // El cálculo detallado por día requiere consultar cada movimiento
  const extra50  = horasExtra * valorHora * (1 + conv.recargo_extra_habitual / 100);
  const extra100 = 0; // Se calcula en detalle por el reporte

  return {
    horasExtra,
    valorHora: Math.round(valorHora * 100) / 100,
    importeEstimado: Math.round(extra50 * 100) / 100,
  };
}

// ─── Verificar límites Decreto 484/2000 ──────────────────────────────────────
async function verificarLimitesExtra(empleadoId, convenioId) {
  const { rows: [conv] } = await db.query(
    'SELECT * FROM public.convenios WHERE id = $1', [convenioId]
  );

  const hoy   = new Date();
  const anio  = hoy.getFullYear();
  const mes   = hoy.getMonth() + 1;

  // Horas extra de hoy
  const { rows: [hoyRow] } = await db.query(`
    SELECT COALESCE(SUM(
      CASE WHEN tipo = 'egreso' THEN
        EXTRACT(EPOCH FROM (hora - lag(hora) OVER (ORDER BY hora))) / 3600
      ELSE 0 END
    ), 0) as horas
    FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = CURRENT_DATE AND es_hora_extra = TRUE
  `, [empleadoId]);

  // Horas extra del mes
  const { rows: [mesRow] } = await db.query(`
    SELECT COALESCE(horas_extra, 0) as horas
    FROM public.banco_horas
    WHERE empleado_id = $1 AND anio = $2 AND mes = $3
  `, [empleadoId, anio, mes]);

  // Horas extra del año
  const { rows: [anioRow] } = await db.query(`
    SELECT COALESCE(SUM(horas_extra), 0) as horas
    FROM public.banco_horas
    WHERE empleado_id = $1 AND anio = $2
  `, [empleadoId, anio]);

  return {
    hoy:  { actuales: Number(hoyRow?.horas || 0),  limite: conv.max_hs_extra_dia },
    mes:  { actuales: Number(mesRow?.horas || 0),  limite: conv.max_hs_extra_mes },
    anio: { actuales: Number(anioRow?.horas || 0), limite: conv.max_hs_extra_anio },
    superaLimite:
      Number(hoyRow?.horas  || 0) >= conv.max_hs_extra_dia  ||
      Number(mesRow?.horas  || 0) >= conv.max_hs_extra_mes  ||
      Number(anioRow?.horas || 0) >= conv.max_hs_extra_anio,
  };
}

// ─── Tiempo libre pago del mes (18/12/2026) ──────────────────────────────────
// Por empleado: períodos sin horas esperadas (licencias pagas aprobadas y
// vacaciones / días particulares aprobados) y compensatorios (horas, por fecha).
async function tiempoLibreDelMes(client, empleadoIds, anio, mes) {
  const ids = empleadoIds.map(Number);
  const res = new Map(ids.map(id => [id, { periodos: [], compensaciones: [] }]));
  const finMes = "(make_date($2, $3, 1) + INTERVAL '1 month - 1 day')::date";
  const { rows: aus } = await client.query(`
    SELECT empleado_id, tipo, estado, descuenta_sueldo, fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin
    FROM public.ausencias
    WHERE empleado_id = ANY($1::int[]) AND estado = 'aprobada'
      AND fecha_inicio <= ${finMes} AND COALESCE(fecha_fin, fecha_inicio) >= make_date($2, $3, 1)
  `, [ids, anio, mes]);
  const svcAus = require('./ausenciasService');
  for (const a of aus) if (svcAus.esLicenciaPaga(a)) res.get(a.empleado_id)?.periodos.push(a);
  const { rows: vac } = await client.query(`
    SELECT empleado_id, fecha_inicio::text AS fecha_inicio, fecha_fin::text AS fecha_fin
    FROM public.vacaciones_tomadas
    WHERE empleado_id = ANY($1::int[]) AND estado = 'aprobada'
      AND fecha_inicio <= ${finMes} AND fecha_fin >= make_date($2, $3, 1)
  `, [ids, anio, mes]);
  for (const v of vac) res.get(v.empleado_id)?.periodos.push(v);
  const { rows: comp } = await client.query(`
    SELECT empleado_id, fecha::text AS fecha, horas_compensadas::float AS horas
    FROM public.compensaciones
    WHERE empleado_id = ANY($1::int[]) AND fecha BETWEEN make_date($2, $3, 1) AND ${finMes}
  `, [ids, anio, mes]);
  for (const c of comp) res.get(c.empleado_id)?.compensaciones.push({ fecha: c.fecha, horas: Number(c.horas) || 0 });
  return res;
}

// ─── Actualizar banco de horas del mes ───────────────────────────────────────
async function actualizarBancoHoras(empleadoId, fecha, client) {
  const d    = new Date(fecha);
  const anio = d.getFullYear();
  const mes  = d.getMonth() + 1;

  // Horas trabajadas en el mes
  const { rows: movDias } = await client.query(`
    SELECT DISTINCT fecha FROM public.movimientos
    WHERE empleado_id = $1
      AND EXTRACT(YEAR FROM fecha::DATE) = $2
      AND EXTRACT(MONTH FROM fecha::DATE) = $3
  `, [empleadoId, anio, mes]);

  let horasTrabajadas = 0;
  for (const { fecha: f } of movDias) {
    horasTrabajadas += await calcularHorasJornada(empleadoId, f, client);
  }

  // Licencias pagas, vacaciones y compensatorios aprobados del mes
  // (18/12/2026): esas horas no se esperan. Antes horas_ausencia se guardaba
  // pero no se restaba de nada: una licencia o unas vacaciones dejaban deuda,
  // y un compensatorio se descontaba dos veces.
  const libre = (await tiempoLibreDelMes(client, [empleadoId], anio, mes)).get(Number(empleadoId));
  const { rows: ferMes } = await client.query(
    `SELECT fecha::text AS f FROM public.feriados WHERE EXTRACT(YEAR FROM fecha) = $1 AND EXTRACT(MONTH FROM fecha) = $2`,
    [anio, mes]
  );

  // Calcular horas de convenio para el mes (días laborables × horas diarias)
  const { rows: [jc] } = await client.query(`
    SELECT jc.horas_diarias_objetivo, jc.dias_laborables
    FROM public.jornadas_config jc
    JOIN public.empleados e ON e.jornada_config_id = jc.id
    WHERE e.id = $1
  `, [empleadoId]);

  // Contar días laborables del mes según config del empleado
  const diasConvenio = await contarDiasLaborablesDelMes(
    anio, mes, jc?.dias_laborables || [1,2,3,4,5,6]
  );
  // Carga horaria mensual fija de convenio (convenios.horas_mensuales, 178hs
  // para EXIT desde 27/09/2026). Si no está cargada, se mantiene el cálculo
  // anterior (días laborables × horas diarias). Se lee con c.* para no romper
  // el fichaje si la columna todavía no se creó en la base.
  const { rows: [conv] } = await client.query(`
    SELECT c.* FROM public.convenios c
    JOIN public.empleadores emp ON emp.convenio_id = c.id
    JOIN public.empleados e ON e.empleador_id = emp.id
    WHERE e.id = $1
  `, [empleadoId]);
  const horasMensualesConv = Number(conv?.horas_mensuales);
  const horasConvenioMes = horasMensualesConv > 0
    ? horasMensualesConv
    : diasConvenio * (jc?.horas_diarias_objetivo || 8);
  // Cada día de licencia vale lo mismo que un día hábil del mes (178 / días
  // hábiles), igual que el saldo "a la fecha". horas_convenio guarda lo que
  // debía trabajar ese mes: el convenio menos las licencias.
  const diasLab = (jc?.dias_laborables || [1,2,3,4,5,6]).map(Number);
  const feriadosMes = new Set(ferMes.map(r => r.f));
  const diasHabMes = contarDiasHabiles(anio, mes, 31, diasLab, feriadosMes);
  const diasLic = require('./ausenciasService').diasLibresEnMes({ periodos: libre.periodos, anio, mes, diasLaborables: diasLab, feriados: feriadosMes });
  const horasComp = libre.compensaciones.reduce((s, c) => s + c.horas, 0);
  const horasAusencia = Math.round(((diasHabMes > 0 ? horasConvenioMes * diasLic / diasHabMes : 0) + horasComp) * 100) / 100;
  const horasConvenio = Math.max(0, Math.round((horasConvenioMes - horasAusencia) * 100) / 100);
  const horasExtra    = Math.max(0, horasTrabajadas - horasConvenio);

  await client.query(`
    INSERT INTO public.banco_horas
      (empleado_id, empleador_id, anio, mes, horas_convenio, horas_trabajadas, horas_extra, horas_ausencia)
    SELECT $1, empleador_id, $2, $3, $4, $5, $6, $7
    FROM public.empleados WHERE id = $1
    ON CONFLICT (empleado_id, anio, mes)
    DO UPDATE SET
      horas_convenio  = EXCLUDED.horas_convenio,
      horas_trabajadas = EXCLUDED.horas_trabajadas,
      horas_extra     = EXCLUDED.horas_extra,
      horas_ausencia  = EXCLUDED.horas_ausencia
  `, [empleadoId, anio, mes, horasConvenio, horasTrabajadas, horasExtra, horasAusencia]);
}

// ─── Jornada especial (01/10/2026) ───────────────────────────────────────────
// Día que no es de oficina normal: viaje/cliente, día no hábil, evento o
// horario partido. Mientras haya una vigente (pendiente o aprobada) no hay
// pregunta de egreso, ni aviso de 8 hs, ni cierre de las 20:00, ni rechazo
// por radio GPS; tiene su propio recordatorio y cierre de seguridad.
const TIPOS_JORNADA_ESPECIAL = {
  viaje:    'Viaje / trabajo en cliente',
  no_habil: 'Día no hábil (sábado, domingo o feriado)',
  evento:   'Evento, capacitación o reunión',
  partida:  'Horario partido (vuelve más tarde)',
};
const HORAS_EVENTO = { completo: 8, medio: 4 };

// Devuelve null si se puede cargar, o el motivo (texto) si no.
// hoy y fecha: 'YYYY-MM-DD'. El empleado carga de hoy a 30 días; el admin
// también puede cargar hacia atrás (hasta 62 días) para regularizar.
function validarJornadaEspecial({ tipo, alcance, motivo, fecha, hoy, esAdmin }) {
  if (!TIPOS_JORNADA_ESPECIAL[tipo]) return 'Elegí el tipo de jornada especial.';
  if (tipo === 'evento' && !HORAS_EVENTO[alcance]) return 'Indicá si el evento es de día completo o medio día.';
  if (String(motivo || '').trim().length < 5) return 'Escribí el motivo (queda registrado).';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha || '')) return 'Fecha inválida.';
  const dias = Math.round((Date.parse(fecha) - Date.parse(hoy)) / 86400000);
  if (dias > (esAdmin ? 60 : 30)) return `Se puede cargar hasta ${esAdmin ? 60 : 30} días adelante.`;
  if (dias < (esAdmin ? -62 : 0)) return esAdmin ? 'Solo se puede regularizar hasta 2 meses atrás.' : 'No se puede cargar una jornada especial de días anteriores — pedíselo al administrador.';
  return null;
}

// Horas que cuenta un día de evento aprobado: fijas, dure lo que dure. Medio
// día suma además lo fichado (ej. evento a la mañana y oficina a la tarde).
function horasEventoDelDia(alcance, horasFichadas) {
  if (alcance === 'completo') return HORAS_EVENTO.completo;
  return Math.round((HORAS_EVENTO.medio + Number(horasFichadas || 0)) * 100) / 100;
}

// Cuándo se le recuerda y cuándo se cierra sola una jornada especial que
// quedó abierta: hora estimada de fin + 1 h (recordatorio) y + 4 h (cierre);
// sin hora estimada, 14 h desde que empezó. Nunca pasa de las 23:55 de ese
// día (el cierre automático se guarda con la fecha del día).
// fecha 'YYYY-MM-DD', horaFinEstimada 'HH:MM[:SS]' o null, apertura: Date.
function horariosJornadaEspecial({ fecha, horaFinEstimada, apertura }) {
  const tope = new Date(`${fecha}T23:55:00-03:00`);
  let recordatorio = null;
  let cierre;
  if (horaFinEstimada) {
    const fin = new Date(`${fecha}T${String(horaFinEstimada).slice(0, 5)}:00-03:00`);
    recordatorio = new Date(Math.min(fin.getTime() + 3600000, tope.getTime()));
    cierre = new Date(fin.getTime() + 4 * 3600000);
  } else {
    cierre = apertura ? new Date(new Date(apertura).getTime() + 14 * 3600000) : tope;
  }
  if (cierre > tope) cierre = tope;
  return { recordatorio, cierre };
}

// Jornada especial de ese empleado y día (la última no anulada), o null.
// Si la tabla todavía no existe en la base, no rompe el fichaje.
async function jornadaEspecialDelDia(empleadoId, fecha, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  try {
    const { rows: [je] } = await queryFn(`
      SELECT * FROM public.jornadas_especiales
      WHERE empleado_id = $1 AND fecha = $2::date AND estado <> 'anulada'
      ORDER BY (estado IN ('pendiente','aprobada')) DESC, id DESC LIMIT 1
    `, [empleadoId, fecha]);
    return je || null;
  } catch (err) {
    if (err.code === '42P01') return null; // tabla todavía no creada
    throw err;
  }
}

// ─── Días hábiles del mes hasta un día dado (sin base de datos) ─────────────
// Cuenta del día 1 al día `hastaDia` inclusive los días de la semana
// laborables (1=lun…7=dom) que no son feriado (feriados: Set de 'YYYY-MM-DD').
function contarDiasHabiles(anio, mes, hastaDia, diasLaborables, feriados = new Set()) {
  let count = 0;
  for (let dia = 1; dia <= hastaDia; dia++) {
    const d = new Date(Date.UTC(anio, mes - 1, dia));
    if (d.getUTCMonth() !== mes - 1) break;
    const diaSemana = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
    const fecha = d.toISOString().split('T')[0];
    if (diasLaborables.includes(diaSemana) && !feriados.has(fecha)) count++;
  }
  return count;
}

// ─── Saldo del mes "a la fecha" ─────────────────────────────────────────────
// El banco guarda el balance contra las horas de convenio del mes completo
// (178), así que el día 1 todos figuraban con -178. Para mostrar y para pedir
// compensatorio se usa lo esperado HASTA AYER: convenio × días hábiles ya
// pasados / días hábiles del mes (hoy no cuenta todavía; lo trabajado hoy sí
// suma en cuanto se cierra cada tramo). Decisión 01/10/2026.
// diasLicencia: días hábiles ya pasados con licencia paga aprobada (no se
// esperan horas esos días; horasConvenio es el convenio completo, sin restar).
// horasLibres: horas de compensatorio de días ya pasados.
function balanceALaFecha({ horasConvenio, horasTrabajadas, anio, mes, dia, diasLaborables, feriados, diasLicencia = 0, horasLibres = 0 }) {
  const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
  const diasMes = contarDiasHabiles(anio, mes, ultimoDia, diasLaborables, feriados);
  const diasPasados = contarDiasHabiles(anio, mes, dia - 1, diasLaborables, feriados);
  const esperadas = diasMes > 0 ? Math.max(0, Number(horasConvenio) * Math.max(0, diasPasados - diasLicencia) / diasMes - Number(horasLibres)) : 0;
  const r2 = (n) => Math.round(n * 100) / 100;
  return { esperadas: r2(esperadas), balance: r2(Number(horasTrabajadas) - esperadas) };
}

async function contarDiasLaborablesDelMes(anio, mes, diasLaborables) {
  const primerDia = new Date(anio, mes - 1, 1);
  const ultimoDia = new Date(anio, mes, 0);
  let count = 0;

  for (let d = new Date(primerDia); d <= ultimoDia; d.setDate(d.getDate() + 1)) {
    const diaSemana = d.getDay() === 0 ? 7 : d.getDay(); // 1=lun...7=dom
    if (diasLaborables.includes(diaSemana)) {
      // Verificar que no sea feriado
      const fecha = d.toISOString().split('T')[0];
      const feriado = await esFeriado(fecha);
      if (!feriado) count++;
    }
  }
  return count;
}

// ─── Generar hash SHA-256 del movimiento (Ley 25.506) ───────────────────────
function generarHash(datos) {
  const crypto = require('crypto');
  const str = JSON.stringify(datos);
  return crypto.createHash('sha256').update(str).digest('hex');
}

// ─── Secuencia lógica válida de fichaje ──────────────────────────────────────
// Define qué tipo de movimiento puede registrarse a continuación según el
// último movimiento del día. Usamos null como clave para "todavía no fichó nada hoy".
const TRANSICIONES_FICHAJE = {
  null:                   ['ingreso', 'inicio_jornada_remota'],
  ingreso:                ['salida_almuerzo', 'salida_externa', 'egreso'],
  // Desde el almuerzo también se puede volver trabajando afuera (Externo) o
  // desde casa — ej. salió a almorzar a las 13 y a las 17 va directo a
  // medir a un cliente (Roberto, 30/09/2026: fuera del radio de la oficina
  // no tenía ningún fichaje posible y perdió la tarde).
  salida_almuerzo:        ['regreso_almuerzo', 'inicio_jornada_remota'],
  regreso_almuerzo:       ['salida_externa', 'egreso'],
  // Desde afuera se vuelve a la oficina o se termina ahí mismo (16/12/2026).
  salida_externa:         ['regreso_externo', 'egreso'],
  regreso_externo:        ['salida_externa', 'egreso'],
  // Reabrir jornada el mismo día en cualquier modalidad (oficina o
  // remoto/externo) tras haber cerrado antes — ej: cerró oficina a mediodía
  // y a la tarde sale de viaje a un cliente. Antes solo se permitía volver a
  // 'ingreso', lo cual bloqueaba con error a quien elegía Externo/Remoto en
  // el modal de "sin GPS" después de haber fichado egreso ese mismo día.
  egreso:                 ['ingreso', 'inicio_jornada_remota'],
  inicio_jornada_remota:  ['fin_jornada_remota'],
  fin_jornada_remota:     ['ingreso', 'inicio_jornada_remota'],
};

function tipoMovimientoPermitido(ultimoTipo, tipoNuevo) {
  // 'trabajo_feriado' es un flag informativo aparte, no forma parte de la secuencia de fichaje
  if (tipoNuevo === 'trabajo_feriado') return true;
  const permitidos = TRANSICIONES_FICHAJE[ultimoTipo || null] || [];
  return permitidos.includes(tipoNuevo);
}

// ─── Fichaje faltante cargado por el admin ───────────────────────────────────
// El admin intercala un fichaje que el empleado no pudo marcar (ej. el
// "Regreso almuerzo" de las 17). Tiene que encajar en la secuencia del día:
// con el fichaje anterior a esa hora Y con el siguiente, si lo hay.
const TIPOS_CARGA_MANUAL = [
  'ingreso', 'salida_almuerzo', 'regreso_almuerzo',
  'salida_externa', 'regreso_externo', 'egreso',
];
const NOMBRES_TIPO = {
  ingreso: 'Ingreso', egreso: 'Egreso',
  salida_almuerzo: 'Salida almuerzo', regreso_almuerzo: 'Regreso almuerzo',
  salida_externa: 'Salida externa', regreso_externo: 'Regreso de externo',
  inicio_jornada_remota: 'Inicio jornada remota/externa', fin_jornada_remota: 'Fin jornada remota/externa',
};

// Devuelve null si se puede cargar, o el motivo (texto para el admin) si no.
function validarFichajeManual({ anterior, tipo, siguiente }) {
  const n = (t) => `"${NOMBRES_TIPO[t] || t}"`;
  if (!TIPOS_CARGA_MANUAL.includes(tipo))
    return 'Ese tipo de fichaje no se puede cargar a mano.';
  if (!tipoMovimientoPermitido(anterior || null, tipo))
    return anterior
      ? `Antes de esa hora el último fichaje es ${n(anterior)}: no puede seguir un ${n(tipo)}.`
      : `${n(tipo)} no puede ser el primer fichaje del día.`;
  if (siguiente && !tipoMovimientoPermitido(tipo, siguiente))
    return `Después de esa hora ya hay un ${n(siguiente)}, que no puede ir después de un ${n(tipo)}.`;
  return null;
}

// ─── Último movimiento de hoy de un empleado ────────────────────────────────
async function obtenerUltimoMovimientoHoy(empleadoId, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const { rows } = await queryFn(`
    SELECT tipo, hora FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = CURRENT_DATE
    ORDER BY hora DESC LIMIT 1
  `, [empleadoId]);
  return rows[0] || null;
}

// ─── ¿Tiene jornada activa ahora mismo? (fichó ingreso/remoto y no cerró) ────
async function jornadaActivaHoy(empleadoId, client) {
  const ultimo = await obtenerUltimoMovimientoHoy(empleadoId, client);
  if (!ultimo) return false;
  return !['egreso', 'fin_jornada_remota'].includes(ultimo.tipo);
}

// ─── ¿Tiene jornada activa en una FECHA arbitraria? ──────────────────────────
// Igual que jornadaActivaHoy pero para cualquier fecha (no solo CURRENT_DATE).
// Se usa para permitir múltiples ciclos ingreso/egreso dentro del mismo día
// (ej: arrancar remoto, pasar a oficina con fin_jornada_remota + ingreso, y
// recién ahí cerrar con el egreso real) sin que un cierre intermedio de
// contexto sea confundido con el cierre final de la jornada.
async function jornadaActivaEnFecha(empleadoId, fecha, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const { rows } = await queryFn(`
    SELECT tipo FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = $2
    ORDER BY hora DESC LIMIT 1
  `, [empleadoId, fecha]);
  if (!rows[0]) return false;
  return !['egreso', 'fin_jornada_remota'].includes(rows[0].tipo);
}

// ─── ¿Fichó Ingreso (o inició jornada remota) en una fecha dada? ─────────────
// A diferencia de jornadaActivaHoy (estado EN ESTE INSTANTE), esto chequea si
// hubo fichaje ESE DÍA sin importar si ya cerró jornada. Se usa para validar
// acciones que pueden sincronizarse tarde por conexión offline (ej. un
// relevamiento de extintores cargado sin señal y sincronizado horas después,
// cuando el técnico ya fichó egreso) — así no se rechaza trabajo legítimo
// solo porque la sincronización llegó después de cerrar el día.
async function tuvoIngresoEnFecha(empleadoId, fecha, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const { rows } = await queryFn(`
    SELECT 1 FROM public.movimientos
    WHERE empleado_id = $1 AND fecha = $2
      AND tipo IN ('ingreso', 'inicio_jornada_remota')
    LIMIT 1
  `, [empleadoId, fecha]);
  return rows.length > 0;
}

// ─── ¿Tiene vacaciones o ausencia APROBADA para hoy? ─────────────────────────
async function tieneAusenciaOVacacionHoy(empleadoId, client) {
  const queryFn = client ? client.query.bind(client) : db.query.bind(db);
  const { rows } = await queryFn(`
    SELECT 1 FROM public.ausencias
    WHERE empleado_id = $1 AND estado = 'aprobada'
      AND CURRENT_DATE BETWEEN fecha_inicio AND fecha_fin
    UNION ALL
    SELECT 1 FROM public.vacaciones_tomadas
    WHERE empleado_id = $1 AND estado = 'aprobada'
      AND CURRENT_DATE BETWEEN fecha_inicio AND fecha_fin
    LIMIT 1
  `, [empleadoId]);
  return rows.length > 0;
}

module.exports = {
  tiempoLibreDelMes,
  esFeriado,
  fechaHoyArgentina,
  horaAhoraArgentina,
  estaEnVentanaExcepcional,
  horaEnVentanaExcepcional,
  tieneVisitaAutorizadaHoy,
  tieneVisitaPropiaHoy,
  validarHorarioRemoto,
  getJornadaConfig,
  calcularTardanza,
  calcularHorasJornada,
  calcularHorasExtra,
  verificarLimitesExtra,
  actualizarBancoHoras,
  generarHash,
  TRANSICIONES_FICHAJE,
  tipoMovimientoPermitido,
  TIPOS_CARGA_MANUAL,
  NOMBRES_TIPO,
  validarFichajeManual,
  contarDiasHabiles,
  balanceALaFecha,
  TIPOS_JORNADA_ESPECIAL,
  HORAS_EVENTO,
  validarJornadaEspecial,
  horasEventoDelDia,
  horariosJornadaEspecial,
  jornadaEspecialDelDia,
  obtenerUltimoMovimientoHoy,
  jornadaActivaHoy,
  jornadaActivaEnFecha,
  tuvoIngresoEnFecha,
  tieneAusenciaOVacacionHoy,
};
