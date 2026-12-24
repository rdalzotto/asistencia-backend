const test = require('node:test');
const assert = require('node:assert');
const F = require('./firmantesService');
const D = [{ id: 1, nombre: 'Empresa Uno' }, { id: 2, nombre: 'Empresa Dós' }];

test('firmantes: encuentra la empresa por el nombre de la constancia', () => {
  assert.strictEqual(F.destinoPorNombre(D, 'empresa uno — Calle 1, Ciudad').id, 1);
  assert.strictEqual(F.destinoPorNombre(D, 'Empresa Dos / Empresa Uno').id, 2);
  assert.strictEqual(F.destinoPorNombre(D, 'Empresa'), null);
  assert.strictEqual(F.destinoPorNombre(D, ''), null);
});

test('firmantes: sin repetidos, el último primero, con su cargo actual y sin los dados de baja', () => {
  const l = F.armarLista(D, [
    { lugar: 'Empresa Uno', nombre_apellido: 'Ana  Pérez', cargo: 'Supervisora', fecha: '2026-01-01' },
    { lugar: 'Empresa Uno — X', nombre_apellido: 'ana perez', cargo: 'Jefa', fecha: '2026-03-01' },
    { lugar: 'Empresa Uno', nombre_apellido: 'Luis Gómez', cargo: 'Capataz', fecha: '2026-02-01', dni: '1' },
    { lugar: 'Empresa Uno', nombre_apellido: 'De Baja', cargo: 'x', fecha: '2026-05-01' },
    { lugar: 'Otra', nombre_apellido: 'Nadie', cargo: 'x', fecha: '2026-05-01' },
  ], [{ destino_id: 1, nombre_apellido: 'De baja', activo: false }, { destino_id: 2, nombre_apellido: 'Eva', cargo: 'Dueña', activo: true, creado_en: '2025-01-01' }]);
  assert.deepStrictEqual(l, [
    { destino_id: 1, nombre_apellido: 'ana perez', cargo: 'Jefa' },
    { destino_id: 1, nombre_apellido: 'Luis Gómez', cargo: 'Capataz' },
    { destino_id: 2, nombre_apellido: 'Eva', cargo: 'Dueña' }]);
});
