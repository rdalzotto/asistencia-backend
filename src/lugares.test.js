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

// ── Menú de establecimientos (28/12/2026) ──
const DEST = [{ id: 1, nombre: 'Coop Central II', domicilio: 'Chile 1', localidad: 'Concordia', sectores: ['Almacenes', 'Redes', 'Obras'], sectores_detalle: { via_publica: ['redes', 'Obras'] } },
  { id: 2, nombre: 'Coop Archivo', sectores_detalle: { sin_personal: true } }, { id: 3, nombre: 'Otra' }];
const CRM = [{ destino_id: 1, nombre: 'Central II', cliente: { id: 'c1', razonSocial: 'COOPERATIVA' } }, { destino_id: 2, nombre: 'Archivo', cliente: { id: 'c1', razonSocial: 'COOPERATIVA' } }, { destino_id: 3, nombre: 'Planta', cliente: { id: 'c2', razonSocial: 'OTRA' } }];

test('menú: agrupa por cliente y separa los que trabajan afuera', () => {
  const g = L.agrupar(DEST, CRM);
  assert.strictEqual(g.length, 1, 'con un solo establecimiento no hay menú');
  assert.deepStrictEqual(g[0].items.map(i => [i.corto, i.afuera, i.sinPersonal]), [['Archivo', [], true], ['Central II', ['Redes', 'Obras'], false]]);
  assert.deepStrictEqual(L.agrupar(DEST, null), []);
});
test('menú: local en un lugar, cada frente de calle en el suyo, y no se repite al sumar', () => {
  const [g] = L.agrupar(DEST, CRM);
  const ls = L.desdeMarcas(g, [{ id: 1, tipo: 'local', sector: 'Almacenes' }, { id: 1, tipo: 'local', sector: 'Redes' }, { id: 1, tipo: 'calle', sector: 'Redes' }, { id: 1, tipo: 'calle', sector: 'Obras' }, { id: 2, tipo: 'local', sector: '' }]);
  assert.strictEqual(L.resumen(ls), 'Almacenes, Redes · Central II / Redes · Vía pública / Obras · Vía pública / Archivo');
  assert.deepStrictEqual(L.limpiar(ls).map(l => [l.destino_id, l.base]), [[1, undefined], [1, 'Central II'], [1, 'Central II'], [2, undefined]]);
  assert.strictEqual(L.unir(ls, L.desdeMarcas(g, [{ id: 1, tipo: 'local', sector: 'Obras' }])).length, 4);
  const dest = L.aDestinos(g, L.desdeMarcas(g, [{ id: 1, tipo: 'local', sector: 'Almacenes' }, { id: 1, tipo: 'calle', sector: 'Redes' }, { id: 1, tipo: 'calle', sector: 'Obras' }]));
  assert.deepStrictEqual(dest.map(d => d.motivo), ['Sectores: Almacenes', 'Sectores: Redes, Obras']);
  const v = L.desdeVisita(dest);
  assert.deepStrictEqual(v.map(l => [l.tipo, l.sectores]), [['establecimiento', ['Almacenes']], ['via_publica', ['Redes']], ['via_publica', ['Obras']]]);
  assert.deepStrictEqual(L.desdeVisita([{ cliente_nombre: 'X', domicilio: 'Calle 1', motivo: 'Control' }]), []);
  assert.strictEqual(L.desdeVisita([{ cliente_nombre: 'X', domicilio: L.VIA_PUBLICA }]).length, 1);
});
test('responsable: cada sector propone el suyo, y avisa si falta', () => {
  const dest = [{ ...DEST[0], sectores_detalle: { via_publica: ['Redes'], responsables: { redes: 'k1' } } }, DEST[1]];
  const crm = CRM.map((e, n) => n === 1 ? { ...e, contactos: [{ id: 'k1', nombre: 'Jefe', email: 'a@x.com; b@x.com' }] } : e);
  const g = L.agrupar(dest, crm);
  assert.deepStrictEqual(L.responsablesDe(g, [{ tipo: 'via_publica', sectores: ['Redes'], destino_id: 1 }, { tipo: 'establecimiento', nombre: 'Central II', sectores: ['Redes', 'Obras'], destino_id: 1 }]),
    [{ sector: 'Redes', nombre: 'Jefe', emails: ['a@x.com', 'b@x.com'] }, { sector: 'Obras', nombre: '', emails: [] }]);
  assert.deepStrictEqual(L.responsablesDe(g, [{ tipo: 'via_publica', sectores: ['Redes'] }]), []);
});

test('móviles: varios sectores en un frente, catálogo por número y planilla por móvil', () => {
  const g = L.agrupar([{ ...DEST[0], sectores_detalle: { via_publica: ['Redes', 'Obras'], responsables: { obras: 'k1' } } }, { ...DEST[1], sectores: ['FO'], sectores_detalle: { responsables: { fo: 'k2' } } }],
    [{ ...CRM[0], contactos: [{ id: 'k1', nombre: 'A', email: 'a@x.com' }, { id: 'k2', nombre: 'B', email: 'b@x.com' }] }, CRM[1]]);
  const ls = L.limpiar([{ tipo: 'via_publica', nombre: 'Esquina', destino_id: 1, sectores: ['Obras', 'FO'], moviles: [{ numero: ' 24 ', tipo: 'Camión grúa', equipos: ['Hidrogrúa', 'hidrogrúa'], sector: 'Obras', destino_id: 1 }, { numero: '24' }, { numero: 'Partner 3', sector: 'FO', destino_id: 2 }, { tipo: 'x' }] },
    { tipo: 'establecimiento', nombre: 'P', moviles: [{ numero: '1' }] }]);
  assert.deepStrictEqual(ls[0].moviles.map(m => m.numero), ['24', 'Partner 3']);
  assert.deepStrictEqual(ls[0].moviles[0].equipos, ['Hidrogrúa']);
  assert.strictEqual(ls[1].moviles, undefined);
  assert.deepStrictEqual(L.movilesConLugar(ls), [{ etiqueta: 'Móvil 24', lugar: 'Obras · Esquina' }, { etiqueta: 'Partner 3', lugar: 'FO · Esquina' }]);
  assert.deepStrictEqual(L.responsablesDe(g, ls).map(r => r.nombre), ['A', 'B'], 'cada sector con el responsable de su establecimiento');
  assert.match(L.htmlInforme(ls), /Móvil 24 \(Obras\): Camión grúa, Hidrogrúa/);
  const c = L.sumarMoviles(L.sumarMoviles([], [{ numero: '24', tipo: 'Camión' }], '2026-01-01'), [{ numero: '24', tipo: 'Camión grúa' }, { numero: '7' }], '2026-02-01');
  assert.deepStrictEqual(c.map(m => [m.numero, m.tipo]), [['24', 'Camión grúa'], ['7', '']]);
  assert.deepStrictEqual(L.movilesDe([{ moviles: [{ numero: '9', tipo: 'viejo', visto: '2026-01-01' }] }, { moviles: [{ numero: '9', tipo: 'nuevo', visto: '2026-03-01' }] }]).map(m => m.tipo), ['nuevo']);
});

test('localidad: completa la tilde y la provincia, sin tocar el nombre ni lo que no conoce', () => {
  assert.strictEqual(L.empresaCompleta('Establecimientos La Negra — R.Nac. N°14 KM 188,5, Colon'), 'Establecimientos La Negra — R.Nac. N°14 KM 188,5, Colón, Entre Ríos');
  assert.strictEqual(L.empresaCompleta('X — R.Nac. N°14 KM 125,5, C. del Uruguay'), 'X — R.Nac. N°14 KM 125,5, Concepción del Uruguay, Entre Ríos');
  assert.strictEqual(L.empresaCompleta('X — Pellegrini 247 — Federación'), 'X — Pellegrini 247 — Federación, Entre Ríos');
  assert.strictEqual(L.empresaCompleta('X — Concordia'), 'X — Concordia, Entre Ríos');
  for (const t of ['Colon', 'CORRER S.A. - Colon', 'X — Ruta 1, Colón, Entre Ríos', 'X — Calle 1, Rosario', 'X — Colonia Yeruá', 'X — R.Nac. N°14 KM 192', '']) assert.strictEqual(L.empresaCompleta(t), t);
  assert.strictEqual(L.direccionCompleta('Colonia Mabragaña, Depto. Colón'), 'Colonia Mabragaña, Depto. Colón, Entre Ríos');
  assert.strictEqual(L.direccionCompleta(null), '');
});
