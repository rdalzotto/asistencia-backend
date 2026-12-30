// Una constancia por cliente o sector de la visita (30/12/2026).
const { test } = require('node:test');
const assert = require('node:assert');
const V = require('../public/js/constancias-visita.js');
const L = require('../public/js/lugares.js');

const dos = [{ cliente_nombre: 'Cliente Uno', domicilio: 'Ruta 14' }, { cliente_nombre: 'Cliente Dos', domicilio: 'Calle 2' }];

test('dos clientes: dos constancias, cada una con el suyo', () => {
  const us = V.unidades(dos);
  assert.deepStrictEqual(us.map((u) => u.nombre), ['Cliente Uno', 'Cliente Dos']);
  const c = { numero_informe: 'A', establecimiento_sector: 'Cliente Dos — Calle 2' };
  const r = V.repartir(us, [c]);
  assert.deepStrictEqual(r.filas.map((f) => f.constancias.length), [0, 1]);
  assert.strictEqual(r.otras.length, 0);
});
test('varios sectores del mismo cliente: una por sector', () => {
  const us = V.unidades([{ cliente_nombre: 'Coop C2', destino_id: 12, domicilio: 'Chile', motivo: 'Sectores: Almacenes, Laboratorio' }, { cliente_nombre: 'Coop C2', destino_id: 12, domicilio: L.VIA_PUBLICA, motivo: 'Sectores: Redes' }]);
  assert.deepStrictEqual(us.map((u) => [u.sector, u.via]), [['Almacenes', false], ['Laboratorio', false], ['Redes', true]]);
  assert.deepStrictEqual(L.desdeVisita([us[1].destino]).map((l) => l.sectores), [['Laboratorio']]);
  const r = V.repartir(us, [{ destino_id: 12, lugares: [{ tipo: 'establecimiento', nombre: 'C2', sectores: ['Laboratorio'] }] }]);
  assert.deepStrictEqual(r.filas.map((f) => f.constancias.length), [0, 1, 0]);
});
test('una constancia que nombraba a los dos no se le asigna a ninguno', () => {
  const r = V.repartir(V.unidades(dos), [{ establecimiento_sector: 'Cliente Uno / Cliente Dos' }]);
  assert.strictEqual(r.otras.length, 1);
});
test('el informe solo lleva los destinos de su cliente', () => {
  assert.deepStrictEqual(V.propios(dos, 'Cliente Dos — Calle 2, Colón').map((d) => d.cliente_nombre), ['Cliente Dos']);
  assert.deepStrictEqual(V.propios(dos, 'Cliente Uno / Cliente Dos'), []);
  assert.strictEqual(V.propios([dos[0]], 'Planta Norte').length, 1);
});
test('misma actividad con otro cliente: se copia lo que se repite y nada propio', () => {
  const c = V.copia({ hora_inicio: '08:00:00', establecimiento_sector: 'Cliente Uno', lugares: [{}], firmas: [{ tipo: 'cliente' }], desvios: [{ titulo: 'x' }],
    selecciones: [{ categoria: 'actividad', item_id: 71 }, { categoria: 'frente_trabajo', item_id: 5, nivel_riesgo: 'ALTO', verificacion: { tareas: [1] } }], acciones: { id: 897, constancia_id: 39, verificaciones: 'Plan' } });
  assert.deepStrictEqual(c, { datos: { hora_inicio: '08:00:00' }, selecciones: { actividad: [{ item_id: 71, texto_libre: null, normativa_frente: null }], frente_trabajo: [{ item_id: 5, texto_libre: null, normativa_frente: null }] },
    acciones: { verificaciones: 'Plan', indicaciones: '', charla: '', documentacion: '' } });
  // La hecha sin señal guarda los datos en otra forma.
  assert.deepStrictEqual(V.copia({ datos: { hora_fin: '10:00' }, selecciones: { actividad: [{ item_id: 1 }] } }).datos, { hora_fin: '10:00' });
});
