// Eliminar una visita (15/12/2026): ruta real, base en memoria.
const { test } = require('node:test');
const assert = require('node:assert');
let activa, falla, sqls;
const query = async (sql) => {
  sqls.push(sql);
  if (sql.includes('SELECT numero_informe')) return { rows: activa ? [{ numero_informe: 'VIS-2026-0031' }] : [] };
  if (sql.startsWith('DELETE FROM public.visitas') && falla) throw Object.assign(new Error('fk'), falla);
  return { rows: [] };
};
let sueltos = 0;
const ruta = require.resolve('../db');
require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: { query: async () => ({ rows: [] }), connect: async () => { sueltos++; return { query, release: () => { sueltos--; } }; } } };
const router = require('./visitas');
const capa = router.stack.find((l) => l.route?.path === '/:id' && l.route.methods.delete);
const borrar = capa.route.stack.at(-1).handle;
const llamar = async () => {
  sqls = []; let r;
  const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { r = { code: this.code, ...b }; } };
  await borrar({ params: { id: '44' }, user: { empleadorId: 1 } }, res);
  assert.equal(sueltos, 0);
  return r;
};

test('suelta las constancias archivadas y borra la visita', async () => {
  activa = false; falla = null;
  assert.equal((await llamar()).ok, true);
  const suelta = sqls.findIndex((s) => s.includes('SET visita_id = NULL'));
  assert.ok(suelta > 0 && sqls[suelta].includes('eliminada_en IS NOT NULL'));
  assert.ok(sqls[suelta + 1].startsWith('DELETE FROM public.visitas'));
  assert.equal(sqls.at(-1), 'COMMIT');
});
test('con una constancia vigente no borra y dice cuál', async () => {
  activa = true; falla = null;
  const r = await llamar();
  assert.equal(r.code, 409);
  assert.match(r.error, /VIS-2026-0031/);
  assert.ok(!sqls.some((s) => s.startsWith('DELETE')));
});
test('si hay otros datos atados, deshace todo y lo explica', async () => {
  activa = false; falla = { code: '23503', table: 'chk_relevamientos' };
  const r = await llamar();
  assert.equal(r.code, 409);
  assert.match(r.error, /chk_relevamientos/);
  assert.equal(sqls.at(-1), 'ROLLBACK');
});
