// Eliminar constancias (15/12/2026): rutas reales y control de sesión real; la
// base se reemplaza por una en memoria. No usa red ni datos reales.
const { test, beforeEach } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');
process.env.JWT_SECRET = 'solo-para-esta-prueba';

const usuarios = { 1: { rol: 'admin', activo: true }, 2: { rol: 'empleado', activo: true } };
let constancias;
const consultas = [];
const dbFalsa = { query: async (sql, p = []) => {
  consultas.push(sql);
  if (sql.includes('FROM public.usuarios')) return { rows: [usuarios[p[0]]].filter(Boolean) };
  const una = () => constancias.filter((c) => c.id === Number(p[0]) && c.empleador_id === p[1]);
  if (sql.startsWith('SELECT id, numero_informe, estado, eliminada_en')) return { rows: una() };
  if (sql.startsWith('SELECT 1 FROM public.constancias')) return { rows: una().filter((c) => c.eliminada_en) };
  if (sql.includes('FOR UPDATE')) return { rows: una() };
  if (sql.includes('SET eliminada_en = NOW()')) { const c = una()[0]; c.eliminada_en = new Date(); c.eliminada_por = p[2]; c.eliminada_motivo = p[3]; return { rows: [] }; }
  return { rows: [] };
}, connect: async () => ({ query: (sql, p) => dbFalsa.query(sql, p), release() {} }) };
const ruta = require.resolve('../db');
require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: dbFalsa };
const router = require('./constancias');

function pedir(method, url, usuario, body) {
  return new Promise((ok, mal) => {
    const headers = usuario ? { authorization: 'Bearer ' + jwt.sign({ id: usuario, empleadorId: 1, empleadoId: usuario, rol: usuarios[usuario].rol }, process.env.JWT_SECRET) } : {};
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { ok({ code: this.code, body: b }); } };
    router.handle({ method, url, path: url, headers, body, query: {} }, res, (e) => (e ? mal(e) : ok({ code: 404 })));
  });
}
beforeEach(() => {
  constancias = [
    { id: 1, empleador_id: 1, numero_informe: 'VIS-2026-0001', estado: 'borrador' },
    { id: 2, empleador_id: 1, numero_informe: 'VIS-2026-0002', estado: 'enviada' },
    { id: 3, empleador_id: 2, numero_informe: 'VIS-2026-0001', estado: 'borrador' },
  ];
  consultas.length = 0;
});

test('solo el administrador elimina', async () => {
  assert.equal((await pedir('DELETE', '/1', null, {})).code, 401);
  assert.equal((await pedir('DELETE', '/1', 2, {})).code, 403);
  assert.ok(!constancias[0].eliminada_en);
});
test('se archiva con quién y por qué, sin borrar la fila; repetir no falla', async () => {
  assert.equal((await pedir('DELETE', '/1', 1, { motivo: ' era una prueba ' })).code, 200);
  assert.equal(constancias.length, 3);
  assert.deepEqual([constancias[0].eliminada_por, constancias[0].eliminada_motivo], [1, 'era una prueba']);
  assert.equal((await pedir('DELETE', '/1', 1, {})).code, 200);
  assert.ok(!consultas.some((s) => /DELETE FROM public\.constancias\b/.test(s)));
});
test('una enviada pide motivo', async () => {
  assert.equal((await pedir('DELETE', '/2', 1, {})).code, 400);
  assert.equal((await pedir('DELETE', '/2', 1, { motivo: 'cargada por error' })).code, 200);
});
test('no toca la de otra empresa ni un id inválido', async () => {
  assert.equal((await pedir('DELETE', '/3', 1, {})).code, 404);
  assert.equal((await pedir('DELETE', '/abc', 1, {})).code, 400);
});
test('eliminada: no se abre ni se guarda (410)', async () => {
  await pedir('DELETE', '/1', 1, {});
  assert.equal((await pedir('GET', '/1', 1)).code, 410);
  assert.equal((await pedir('POST', '/1/guardar-completo', 1, {})).code, 410);
  assert.equal((await pedir('POST', '/2/guardar-completo', 1, {})).code, 200);
});
test('la lista y la búsqueda por visita no traen eliminadas', async () => {
  await pedir('GET', '/', 1);
  assert.ok(consultas.some((s) => s.includes('c.eliminada_en IS NULL')));
  await pedir('POST', '/', 1, { visita_id: 5 });
  assert.ok(consultas.some((s) => s.includes('visita_id = $1') && s.includes('eliminada_en IS NULL')));
});

test('guardar: con transacción y sobre la constancia bloqueada; otra empresa no', async () => {
  consultas.length = 0;
  assert.equal((await pedir('POST', '/1/guardar-completo', 2, { selecciones: { tipo_visita: [{ item_id: 4 }] } })).code, 200);
  const i = (t) => consultas.findIndex((s) => s.includes(t));
  assert.ok(i('BEGIN') >= 0 && i('FOR UPDATE') > i('BEGIN') && i('DELETE FROM public.constancia_selecciones') > i('FOR UPDATE') && i('COMMIT') > i('INSERT INTO public.constancia_selecciones'));
  assert.equal((await pedir('POST', '/3/guardar-completo', 2, { selecciones: { tipo_visita: [{ item_id: 4 }] } })).code, 404);
  assert.equal((await pedir('POST', '/2/guardar-completo', 2, {})).code, 403);
});

test('sectores: solo Dirección los edita y se valida lo recibido', async () => {
  const b = { sectores: [{ nombre: 'Redes', afuera: true }], sin_personal: false };
  assert.equal((await pedir('PUT', '/sectores/12', 2, b)).code, 403);
  assert.equal((await pedir('PUT', '/sectores/x', 1, b)).code, 400);
  assert.equal((await pedir('PUT', '/sectores/12', 1, {})).code, 400);
  assert.equal((await pedir('PUT', '/sectores/12', 1, b)).code, 404);
  assert.ok(consultas.some((q) => q.includes('SET sectores = $1, sectores_detalle = $2 WHERE id = $3 AND empleador_id = $4')));
});

test('sectores: un técnico puede agregar uno y queda marcado si trabaja en la vía pública', async () => {
  const original = dbFalsa.query, guardado = [];
  dbFalsa.query = async (sql, p) => sql.startsWith('SELECT id, sectores') ? { rows: [{ id: 12, sectores: ['Redes'], sectores_detalle: { sin_personal: false, via_publica: ['Redes'] } }] }
    : sql.startsWith('UPDATE public.destinos_externos') ? (guardado.push(JSON.parse(p[0])), { rows: [] }) : original(sql, p);
  try {
    assert.deepEqual((await pedir('POST', '/sectores/12', 2, { sectores: ['Automotores'] })).body.sectores, ['Redes', 'Automotores']);
    assert.deepEqual(guardado, [['Redes', 'Automotores']]);
    guardado.length = 0;
    await pedir('POST', '/sectores/12', 2, { sectores: ['Poda', 'redes'], via_publica: true });
    assert.deepEqual(guardado, [['Redes', 'Poda'], { sin_personal: false, via_publica: ['Redes', 'Poda'] }]);
  } finally { dbFalsa.query = original; }
});
