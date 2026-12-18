// recalculoBancoInicio.js — Al arrancar el servidor, recalcula el banco de
// horas de cada empleado activo desde el arranque limpio
// (empleadores.fecha_inicio_registros) hasta el mes actual (18/12/2026).
//
// Motivo: desde este cambio, licencias pagas, vacaciones y compensatorios se
// descuentan de las horas esperadas del mes. Los meses pasados (ej. noviembre)
// no se recalculaban solos porque nadie ficha en ellos. Si un mes cambia y el
// reporte ya estaba firmado, la firma se anula y el empleado recibe el aviso
// de volver a firmar (mismo circuito que cualquier corrección).
// Es idempotente: si nada cambió, no toca firmas ni avisa a nadie.
const db = require('../db');
const jornada = require('./jornadaService');
const firmas = require('./reporteFirmasService');

function mesesDesde(inicio, hasta) {
  const res = [];
  let [a, m] = inicio.split('-').map(Number);
  const [ah, mh] = hasta.split('-').map(Number);
  while (a < ah || (a === ah && m <= mh)) {
    res.push(`${a}-${String(m).padStart(2, '0')}`);
    m++; if (m > 12) { m = 1; a++; }
  }
  return res;
}

async function recalcularBancosDesdeInicio() {
  const hoy = jornada.fechaHoyArgentina();
  const { rows: emps } = await db.query(`
    SELECT e.id, e.nombre, COALESCE(emp.fecha_inicio_registros, date_trunc('month', NOW() - INTERVAL '2 months'))::date::text AS inicio
    FROM public.empleados e JOIN public.empleadores emp ON emp.id = e.empleador_id
    WHERE e.activo IS NOT FALSE
  `);
  let cambios = 0;
  for (const e of emps) {
    for (const ym of mesesDesde(e.inicio.slice(0, 7), hoy.slice(0, 7))) {
      try {
        const [anio, mes] = ym.split('-').map(Number);
        const leer = async () => (await db.query(
          'SELECT horas_convenio::float hc, horas_ausencia::float ha, horas_trabajadas::float ht FROM public.banco_horas WHERE empleado_id = $1 AND anio = $2 AND mes = $3',
          [e.id, anio, mes])).rows[0];
        const antes = await leer();
        await jornada.actualizarBancoHoras(e.id, `${ym}-15`, db);
        const despues = await leer();
        if (JSON.stringify(antes) !== JSON.stringify(despues)) {
          cambios++;
          console.log(`[BANCO] Recalculado ${e.nombre} (${e.id}) ${ym}: ${JSON.stringify(antes)} → ${JSON.stringify(despues)}`);
          await firmas.revisarFirmasTrasCambio(e.id, [`${ym}-15`], null,
            'Se descontaron de las horas del mes las vacaciones, licencias y compensatorios aprobados');
        }
      } catch (err) {
        console.error(`[BANCO] Error recalculando empleado ${e.id} ${ym}:`, err.message);
      }
    }
  }
  console.log(`[BANCO] Recálculo al iniciar terminado: ${cambios} mes(es) cambiaron`);
}

module.exports = { recalcularBancosDesdeInicio, mesesDesde };
