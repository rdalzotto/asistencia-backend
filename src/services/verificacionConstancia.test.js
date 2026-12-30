const test = require('node:test');
const assert = require('node:assert');
const db = require.resolve('../db');
require.cache[db] = { id: db, filename: db, loaded: true, exports: { query: async () => ({ rows: [] }) } }; // sin base
const V = require('./verificacionConstancia');

test('código de la constancia: se acepta como lo escriba la persona y se rechaza lo que no es', () => {
  for (let i = 0; i < 200; i++) { const c = V.nuevo(); assert.strictEqual(V.normalizar(c), c); }
  for (const t of ['cv-ab23-cd45', ' CV AB23 CD45 ', 'ab23cd45', 'CVAB23CD45']) assert.strictEqual(V.normalizar(t), 'CV-AB23-CD45');
  for (const t of ['', null, 'CV-AB10-CD45', 'CV-AB23', 'EXIT-AB23-CD45', "CV-AB23-CD45' OR 1=1"]) assert.strictEqual(V.normalizar(t), null);
});
