const test = require('node:test');
const assert = require('node:assert');
const L = require('../public/js/lugares.js');

test('lugares: limpia, descarta lo inválido y no repite sectores', () => {
  const r = L.limpiar([{ tipo: 'establecimiento', nombre: '  Planta   1 ', sectores: ['Taller', 'taller', ''], lat: '', lng: '' },
    { tipo: 'otro' }, null, { tipo: 'via_publica', nombre: 'Esquina', lat: '-31.4', lng: '-58.02', precision: 8 }, { tipo: 'via_publica', lat: 200, lng: 1 }]);
  assert.strictEqual(r.length, 3);
  assert.deepStrictEqual([r[0].nombre, r[0].sectores, r[0].lat], ['Planta 1', ['Taller'], null]);
  assert.deepStrictEqual([r[1].lat, r[1].lng], [-31.4, -58.02]);
  assert.strictEqual(r[2].lat, null, 'coordenada imposible');
  assert.deepStrictEqual(L.limpiar('x'), []);
});

test('lugares: una etiqueta por sector y lugar', () => {
  const ls = [{ tipo: 'establecimiento', nombre: 'Planta 1', sectores: ['Taller', 'Depósito'] }, { tipo: 'via_publica', nombre: '', sectores: ['Obras'] }, { tipo: 'establecimiento', nombre: '' }];
  assert.deepStrictEqual(L.etiquetas(ls), [{ texto: 'Taller · Planta 1', sector: 'Taller' }, { texto: 'Depósito · Planta 1', sector: 'Depósito' }, { texto: 'Obras · Vía pública', sector: 'Obras' }]);
  assert.strictEqual(L.resumen(ls), 'Taller, Depósito · Planta 1 / Obras · Vía pública');
});

test('lugares: el informe escapa lo escrito y sale vacío si no hay nada', () => {
  assert.strictEqual(L.htmlInforme([]), '');
  assert.strictEqual(L.htmlInforme([{ tipo: 'establecimiento', nombre: '' }]), '');
  const h = L.htmlInforme([{ tipo: 'via_publica', nombre: '<b>x</b>', lat: -31.4, lng: -58.02, hora: '2026-12-24T12:05:00.000Z' }]);
  assert.ok(h.includes('24/12/2026 09:05'), 'hora argentina');
  assert.ok(!h.includes('<b>x</b>') && h.includes('-31.400000, -58.020000'));
});

test('lugares: reconoce la visita programada en la vía pública', () => {
  assert.ok(L.esViaPublica(L.VIA_PUBLICA));
  assert.ok(!L.esViaPublica('San Martín 100'));
});
