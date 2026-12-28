// Agentes, clases de fuego y capacidades de los extintores (28/12/2026).
const { test } = require('node:test');
const assert = require('node:assert');
const C = require('../public/js/extintores-clases.js');

test('están los agentes pedidos, con su clase de fuego y su unidad', () => {
  assert.deepStrictEqual(['Espuma', 'Agua', 'K', 'L', 'D'].map((c) => [C.nombreDe(c), C.capacidades(c)[0]]), [
    ['Espuma AFFF (AB)', '6 L'], ['Agua bajo presión (A)', '10 L'], ['Acetato de potasio (K)', '2.5 L'], ['Para baterías de litio (L)', '1 L'], ['Polvo especial para metales (D)', '5 kg']]);
});
test('el halogenado se ofrece como HCFC 123, con el mismo código de siempre', () => {
  assert.strictEqual(C.nombreDe('HCFC'), 'Halogenado HCFC 123 (ABC)');
  assert.ok(C.agentes([]).includes('HCFC'));
});
test('lo cargado antes, sin unidad, sigue siendo kg', () => {
  assert.strictEqual(C.conUnidad('10'), '10 kg');
  assert.strictEqual(C.verCapacidad('2.5 L'), '2,5 L');
  assert.ok(C.capacidades('ABC', [], '4').includes('4 kg'), 'una medida vieja no se pierde');
});
test('agente y capacidad nuevos quedan para la próxima vez', () => {
  const a = C.armarAgente(' Agua  desmineralizada (niebla) ', ['C', 'A']);
  assert.strictEqual(a, 'Agua desmineralizada niebla (AC)');
  const usados = [{ clase: a, capacidad: C.armarCapacidad('9,5', 'L') }];
  assert.ok(C.agentes(usados).includes(a));
  assert.deepStrictEqual(C.capacidades(a, usados), ['9.5 L']);
  assert.strictEqual(C.armarAgente('espuma afff', 'AB'), 'Espuma', 'si ya existe, no se repite');
  for (const f of [() => C.armarAgente('', 'A'), () => C.armarAgente('X', ''), () => C.armarCapacidad('0', 'kg'), () => C.armarCapacidad('diez', 'kg')]) assert.throws(f);
});
test('al cambiar de agente se adecuan la capacidad y el manómetro', () => {
  const e = { clase: 'ABC', capacidad: '10', checks: { manometro: '' } };
  C.cambiarAgente(e, 'CO2');
  assert.deepStrictEqual([e.capacidad, e.checks.manometro], ['10', 'na']);
  C.cambiarAgente(e, 'K', [e]);
  assert.deepStrictEqual([e.capacidad, e.checks.manometro], ['', ''], '10 kg no es una medida de clase K');
  e.checks.manometro = 'nok'; C.cambiarAgente(e, 'CO2');
  assert.strictEqual(e.checks.manometro, 'nok', 'lo que ya revisó el técnico no se pisa');
});
