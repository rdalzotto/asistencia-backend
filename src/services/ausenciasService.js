// ausenciasService.js — Reglas de avisos de ausencia (28/09/2026)
//
// Pedido de Rogelio: que el aviso de una ausencia quede registrado en el
// sistema (fecha, hora y por qué canal llegó), que el certificado se suba a
// la app, y que el sistema pregunte si alguien no fichó ni avisó.
// Funciones puras (sin base): se prueban con `npm test`.

// Cuánto después de la hora de entrada se pregunta "¿qué pasa hoy?" si no
// hay ingreso ni aviso. Hasta VENTANA_SIN_INGRESO_MIN después ya no se avisa
// (si el servidor estuvo caído a esa hora, no tiene sentido avisar a la tarde).
const MARGEN_SIN_INGRESO_MIN = 30;
const VENTANA_SIN_INGRESO_MIN = 240;

// Plazo para subir el certificado o comprobante, desde que se carga la ausencia.
// Fallecimiento: 7 días (18/12/2026, pedido de Rogelio: en un duelo no se
// apura a nadie con 48 hs ni con recordatorios diarios).
const PLAZO_CERTIFICADO_HORAS = 48;
const PLAZO_CERTIFICADO_HORAS_POR_TIPO = { licencia_fallecimiento: 7 * 24 };
// En fallecimiento el recordatorio diario recién empieza cuando faltan 2 días.
const RECORDATORIO_FALLECIMIENTO_HORAS_ANTES = 48;

// Licencias especiales (Ley de Contrato de Trabajo, art. 158): días corridos
// que se sugieren al cargarla. Se pueden cambiar a mano (el convenio puede dar
// más). Fallecimiento depende del parentesco.
const DIAS_LICENCIA = {
  licencia_matrimonio: 10,
  licencia_nacimiento: 2,
  licencia_examen: 2,
};
const PARENTESCOS = {
  padre_madre: { texto: 'Padre o madre', dias: 3 },
  conyuge:     { texto: 'Cónyuge o conviviente', dias: 3 },
  hijo:        { texto: 'Hijo o hija', dias: 3 },
  hermano:     { texto: 'Hermano o hermana', dias: 1 },
  otro:        { texto: 'Otro familiar', dias: null },
};

// Ausencias que no generan deuda de horas cuando están aprobadas: licencias
// pagas y enfermedad con certificado. Si el admin marcó "descuenta sueldo",
// cuentan como falta. Trámite, emergencia y enfermedad sin certificado se
// recuperan o compensan como hasta ahora.
const TIPOS_LICENCIA_PAGA = new Set([
  'enfermedad_certificada',
  'licencia_matrimonio',
  'licencia_nacimiento',
  'licencia_fallecimiento',
  'licencia_examen',
]);

// Tipos que exigen un comprobante: certificado médico o la documentación de la
// licencia especial (acta, constancia de examen, etc.).
const TIPOS_CON_COMPROBANTE = new Set([
  'enfermedad_certificada',
  'licencia_matrimonio',
  'licencia_nacimiento',
  'licencia_fallecimiento',
  'licencia_examen',
]);

// Cómo le llegó el aviso al empleador cuando lo carga un admin a nombre del
// empleado ("me avisó anoche por WhatsApp").
const CANALES_AVISO = ['whatsapp', 'telefono', 'personal', 'email', 'otro'];

// Archivos aceptados para el certificado (foto del celular o PDF).
const TIPOS_ARCHIVO = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const MAX_ARCHIVO_BYTES = 8 * 1024 * 1024;

// Condición SQL de "certificado vigente" de la ausencia `a` (alias `c` para
// ausencia_certificados): los subidos antes de que el admin lo observara
// ("Pedir otro certificado") no cuentan.
const SQL_CERTIFICADO_VIGENTE =
  "c.ausencia_id = a.id AND c.subido_en > COALESCE(a.certificado_observado_en, '-infinity'::timestamptz)";

// Motivo obligatorio al pedir otro certificado (lo lee el empleado).
function validarObservacion(motivo) {
  const texto = typeof motivo === 'string' ? motivo.trim() : '';
  if (!texto) return { ok: false, error: 'Escribí por qué no sirve el certificado' };
  if (texto.length > 500) return { ok: false, error: 'El motivo admite hasta 500 caracteres' };
  return { ok: true, motivo: texto };
}

function requiereComprobante(tipo) {
  return TIPOS_CON_COMPROBANTE.has(tipo);
}

function plazoCertificadoHoras(tipo) {
  return PLAZO_CERTIFICADO_HORAS_POR_TIPO[tipo] || PLAZO_CERTIFICADO_HORAS;
}

function venceCertificado(desde = new Date(), tipo = null) {
  return new Date(desde.getTime() + plazoCertificadoHoras(tipo) * 60 * 60 * 1000);
}

// Días corridos sugeridos para el tipo (y parentesco en fallecimiento); null = sin sugerencia.
function diasSugeridos(tipo, parentesco) {
  if (tipo === 'licencia_fallecimiento') return PARENTESCOS[parentesco]?.dias ?? null;
  return DIAS_LICENCIA[tipo] ?? null;
}

// 'YYYY-MM-DD' + días corridos sugeridos → fecha "hasta" (inclusive).
function fechaFinSugerida(fechaInicio, tipo, parentesco) {
  const dias = diasSugeridos(tipo, parentesco);
  if (!dias || !/^\d{4}-\d{2}-\d{2}$/.test(fechaInicio || '')) return null;
  const d = new Date(`${fechaInicio}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias - 1);
  return d.toISOString().slice(0, 10);
}

function esLicenciaPaga(a) {
  return !!a && a.estado === 'aprobada' && TIPOS_LICENCIA_PAGA.has(a.tipo) && a.descuenta_sueldo !== true;
}

// Días hábiles del mes (1..hastaDia) cubiertos por licencias pagas aprobadas.
// Un día cubierto por dos ausencias (ej. cargada dos veces) cuenta una sola vez.
function diasLicenciaEnMes({ ausencias, ...resto }) {
  return diasLibresEnMes({ periodos: (ausencias || []).filter(esLicenciaPaga), ...resto });
}

// Días hábiles del mes (1..hastaDia) cubiertos por cualquiera de los períodos
// (licencias pagas y vacaciones ya filtradas). Superpuestos cuentan una vez.
function diasLibresEnMes({ periodos, anio, mes, hastaDia = 31, diasLaborables = [1, 2, 3, 4, 5, 6], feriados = new Set() }) {
  const dias = new Set();
  const fecha = (v) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);
  for (const a of periodos || []) {
    const ini = fecha(a.fecha_inicio), fin = fecha(a.fecha_fin || a.fecha_inicio);
    for (let dia = 1; dia <= hastaDia; dia++) {
      const d = new Date(Date.UTC(anio, mes - 1, dia));
      if (d.getUTCMonth() !== mes - 1) break;
      const f = d.toISOString().slice(0, 10);
      const ds = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
      if (f >= ini && f <= fin && diasLaborables.map(Number).includes(ds) && !feriados.has(f)) dias.add(f);
    }
  }
  return dias.size;
}

// 'HH:MM' o 'HH:MM:SS' -> minutos desde medianoche; null si no hay hora.
function minutosDe(hora) {
  if (!hora) return null;
  const [h, m] = String(hora).split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
  return h * 60 + m;
}

// Hora de entrada esperada para un día (1=lun ... 7=dom, como jornadas_por_dia
// y dias_laborables). Si el empleado tiene horario propio para ese día, manda
// ese (y si esa fila no tiene hora, ese día no trabaja). Si no, la jornada
// general, solo en sus días laborables. Jornada partida: la hora de la mañana.
function horaIngresoDelDia({ diaSemana, porDia, general }) {
  if (porDia) {
    return porDia.hora_ingreso || porDia.hora_man_inicio || null;
  }
  if (!general) return null;
  const dias = Array.isArray(general.dias_laborables) ? general.dias_laborables.map(Number) : [1, 2, 3, 4, 5, 6];
  if (!dias.includes(Number(diaSemana))) return null;
  return general.hora_ingreso || general.hora_maniana_inicio || null;
}

// ¿Corresponde preguntar ahora? Entre ingreso + margen y el fin de la ventana.
function debeAvisarSinIngreso(minAhora, horaIngreso) {
  const ingreso = minutosDe(horaIngreso);
  if (ingreso === null) return false;
  return minAhora >= ingreso + MARGEN_SIN_INGRESO_MIN && minAhora <= ingreso + VENTANA_SIN_INGRESO_MIN;
}

// Día de la semana (1=lun ... 7=dom) de una fecha 'YYYY-MM-DD'.
function diaSemanaDe(fechaStr) {
  const d = new Date(`${fechaStr}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

// Validación del alta de una ausencia. `esAdmin` habilita cargarla a nombre
// de un empleado, y en ese caso el canal por el que avisó es obligatorio.
function validarAusencia(body, { esAdmin }) {
  const tipo = typeof body.tipo === 'string' ? body.tipo : '';
  const fechaInicio = typeof body.fecha_inicio === 'string' ? body.fecha_inicio : '';
  const fechaFin = typeof body.fecha_fin === 'string' && body.fecha_fin ? body.fecha_fin : fechaInicio;
  if (!tipo || !/^\d{4}-\d{2}-\d{2}$/.test(fechaInicio)) return { ok: false, error: 'Datos incompletos' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaFin) || fechaFin < fechaInicio) {
    return { ok: false, error: 'La fecha "hasta" no puede ser anterior a "desde"' };
  }

  const aNombreDe = body.empleado_id !== undefined && body.empleado_id !== null && body.empleado_id !== '';
  if (aNombreDe && !esAdmin) return { ok: false, error: 'Solo un administrador carga ausencias a nombre de otro' };

  let canal = 'app';
  let avisoRecibidoEn = null;
  if (aNombreDe) {
    if (!CANALES_AVISO.includes(body.canal_aviso)) {
      return { ok: false, error: 'Indicá por dónde avisó (WhatsApp, teléfono, en persona, email u otro)' };
    }
    canal = body.canal_aviso;
    if (body.aviso_recibido_en) {
      const d = new Date(body.aviso_recibido_en);
      if (Number.isNaN(d.getTime())) return { ok: false, error: 'La fecha y hora del aviso no es válida' };
      if (d.getTime() > Date.now() + 5 * 60 * 1000) return { ok: false, error: 'El aviso no puede ser en el futuro' };
      avisoRecibidoEn = d;
    }
  }

  let parentesco = null;
  if (tipo === 'licencia_fallecimiento' && body.parentesco) {
    if (!PARENTESCOS[body.parentesco]) return { ok: false, error: 'Parentesco no válido' };
    parentesco = body.parentesco;
  }

  return {
    ok: true,
    datos: {
      tipo,
      parentesco,
      aprobarYa: aNombreDe && body.aprobar === true,
      fechaInicio,
      fechaFin,
      empleadoId: aNombreDe ? Number(body.empleado_id) : null,
      canal,
      avisoRecibidoEn,
      descripcion: typeof body.descripcion === 'string' && body.descripcion.trim() ? body.descripcion.trim() : null,
      requiereComprobante: requiereComprobante(tipo),
    },
  };
}

function validarArchivo(archivo) {
  if (!archivo) return { ok: false, error: 'Falta el archivo' };
  if (!TIPOS_ARCHIVO.has(archivo.mimetype)) return { ok: false, error: 'Subí una foto (JPG, PNG, HEIC) o un PDF' };
  if (archivo.size > MAX_ARCHIVO_BYTES) return { ok: false, error: 'El archivo supera los 8 MB' };
  return { ok: true };
}

module.exports = {
  MARGEN_SIN_INGRESO_MIN,
  VENTANA_SIN_INGRESO_MIN,
  PLAZO_CERTIFICADO_HORAS,
  RECORDATORIO_FALLECIMIENTO_HORAS_ANTES,
  DIAS_LICENCIA,
  PARENTESCOS,
  TIPOS_LICENCIA_PAGA,
  plazoCertificadoHoras,
  diasSugeridos,
  fechaFinSugerida,
  esLicenciaPaga,
  diasLicenciaEnMes,
  diasLibresEnMes,
  CANALES_AVISO,
  MAX_ARCHIVO_BYTES,
  SQL_CERTIFICADO_VIGENTE,
  validarObservacion,
  requiereComprobante,
  venceCertificado,
  minutosDe,
  horaIngresoDelDia,
  debeAvisarSinIngreso,
  diaSemanaDe,
  validarAusencia,
  validarArchivo,
};
