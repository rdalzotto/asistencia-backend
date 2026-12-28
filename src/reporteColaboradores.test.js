// Reporte de colaboradores (28/12/2026): cálculo con informes inventados.
const { test } = require('node:test');
const assert = require('node:assert');
const R = require('../public/js/reporte-colaboradores.js');

const P = (texto, resultado, critico = false) => ({ texto, resultado, critico });
const inf = (id, fecha, datos = {}, temas = [{ tema: 'EPP: detalle', puntos: [P('Casco', 'C', true), P('Guantes', 'NA')] }]) => ({ id, fecha, auditor: 'Prueba', temas, datos: { hora: '09:00', tipo: 'MT', sector: 'Redes', direccion: 'Calle ' + id, moviles: ['59'], desvios: [], ...datos } });
const NC = [{ tema: 'EPP: detalle', puntos: [P('Casco', 'NC', true), P('Guantes', 'C'), P('Botas', 'C'), P('Lentes', 'C')] }];
const desvio = (estado) => [{ tema: 'EPP: detalle', texto: 'Casco', critico: true, estado, accion: '', observacion: '' }];

test('períodos: enero compara con diciembre anterior y febrero bisiesto', () => {
  const e = R.periodo('mes', 2027, 1);
  assert.deepStrictEqual([e.desde, e.hasta, e.antesDesde, e.antesHasta, e.titulo, e.antes], ['2027-01-01', '2027-01-31', '2026-12-01', '2026-12-31', 'Enero 2027', 'diciembre 2026']);
  assert.strictEqual(R.periodo('mes', 2028, 2).hasta, '2028-02-29');
  assert.strictEqual(R.periodo('anio', 2026).antesHasta, '2025-12-31');
});
test('cuenta el mes, compara con el anterior y junta los desvíos repetidos', () => {
  const r = R.resumir([inf(1, '2026-11-30'), inf(2, '2026-12-03', { desvios: desvio('PENDIENTE') }, NC), inf(3, '2026-12-03', { desvios: desvio('CORREGIDO'), sector: '' }, NC), inf(4, '2026-12-31'), inf(5, '2027-01-01')], R.periodo('mes', 2026, 12));
  assert.deepStrictEqual(r.total, { visitas: 3, dias: 2, cumple: 7, no_cumple: 2, pct: 78, desvios: 2, criticos: 2, pendientes: 1, criticosPendientes: 1 });
  assert.strictEqual(r.antes.visitas, 1);
  assert.deepStrictEqual(r.repetidos, [{ nombre: 'Casco', tema: 'EPP', critico: true, n: 2, pendientes: 1 }]);
  assert.deepStrictEqual(r.sectores, [{ nombre: 'Redes', n: 2 }, { nombre: 'Sin indicar', n: 1 }]);
  assert.strictEqual(r.criticos.length, 1);
  assert.strictEqual(r.sinSector, 1);
});
test('«No corresponde» no cuenta como desvío ni baja el cumplimiento', () => {
  const r = R.resumir([inf(1, '2026-12-03', { desvios: desvio('NO_CORRESPONDE') }, NC)], R.periodo('mes', 2026, 12));
  assert.deepStrictEqual([r.total.pct, r.total.desvios, r.total.cumple, r.total.no_cumple], [100, 0, 3, 0]);
});
test('una visita sin planilla cuenta como visita, no en el cumplimiento; el año trae los 12 meses', () => {
  const r = R.resumir([inf(1, '2026-03-05'), inf(2, '2026-12-03', {}, [])], R.periodo('anio', 2026));
  assert.deepStrictEqual([r.total.visitas, r.total.pct, r.sinPlanilla, r.antes], [2, 100, 1, null]);
  assert.deepStrictEqual(r.meses.filter((m) => m.visitas).map((m) => [m.nombre, m.visitas, m.pct]), [['mar', 1, 100], ['dic', 1, null]]);
});
