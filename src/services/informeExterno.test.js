// Lector del informe de visita de un colaborador externo (28/12/2026): textos inventados
// con las mismas posiciones que imprime su app. No usa archivos ni datos reales.
const { test } = require('node:test');
const assert = require('node:assert');
const I = require('./informeExterno');

const T = (pag, x, y, t, s) => ({ pag, x, y, t, s });
function informe(cambios = {}, extra = []) {
  const c = { fecha: '03/12/2026 08:44 h', pct: '50%', accion: 'inmediatamente corregido', ...cambios };
  const items = [
    T(1, 40, 757, 14, 'INFORME DE VISITA DE HIGIENE Y SEGURIDAD'), T(1, 40, 740, 10.5, '2) Intervenciones en MT'),
    T(1, 43, 720, 6.8, 'COMITENTE'), T(1, 43, 708, 9.5, 'Empresa de Prueba Ltda.'), T(1, 300, 720, 6.8, 'EMPRESA / CONTRATISTA'), T(1, 300, 708, 9.5, '—'),
    T(1, 43, 693, 6.8, 'FECHA Y HORA'), T(1, 43, 681, 9.5, c.fecha), T(1, 300, 693, 6.8, 'DIRECCIÓN'), T(1, 300, 681, 9.5, 'Una calle muy larga que sigue'), T(1, 300, 670, 9.5, 'en otro renglón'),
    T(1, 43, 639, 6.8, 'OPERARIOS'), T(1, 43, 627, 9.5, '5'), T(1, 300, 639, 6.8, 'MÓVIL / HIDROGRÚA'), T(1, 300, 627, 9.5, c.movil || '61 / ab 123cd'),
    T(1, 43, 612, 6.8, 'AUDITOR'), T(1, 43, 600, 9.5, 'Lic. Prueba'), T(1, 43, 584, 6.8, 'UBICACIÓN'), T(1, 43, 572, 9.5, '-31.5103, -58.1339 (±38 m) · Zona'), T(1, 478, 572, 8.5, 'Ver en Google Maps'),
    T(1, 52, 547, 11, 'RESULTADO DE LA VISITA'), T(1, 52, 310, 11, 'DESVÍOS DETECTADOS'), T(1, 45, 293, 9.8, 'EPP'), T(1, 514, 293, 9, '1 desvío'),
    T(1, 58, 277, 6.5, 'CRÍTICO'), T(1, 96, 276, 9.5, 'Casco colocado'), T(1, 51, 263, 9, 'Observación: no lo tenía'), T(1, 51, 252, 9, 'puesto'), T(1, 51, 240, 9, 'Acción correctiva: ' + c.accion),
    T(1, 52, 175, 11, 'CHECKLIST COMPLETO'), T(1, 45, 158, 9.3, 'EPP'), T(1, 531, 158, 9.3, c.pct),
    T(1, 45, 142, 8.8, 'Casco colocado [crítico]'), T(1, 505, 142, 8.8, 'No cumple'), T(1, 45, 126, 8.8, 'Un punto con un texto que no entra'), T(1, 518, 126, 8.8, 'Cumple'), T(1, 45, 116, 8.8, 'en un solo renglón'),
    T(1, 40, 16, 7.3, 'Visita HyS · pie'), T(1, 511, 16, 7.3, 'Página 1 de 2'),
    T(2, 45, 757, 8.8, 'Anteojos'), T(2, 535, 757, 8.8, 'N/A'), T(2, 45, 736, 9.3, 'Orden'), T(2, 534, 736, 9.3, 'N/A'), T(2, 45, 720, 8.8, 'Residuos'), T(2, 535, 720, 8.8, 'N/A'),
    T(2, 52, 247, 11, 'CONFORMIDAD'), T(2, 106, 105, 9, 'Lic. Prueba'), T(2, 95, 83, 8, 'Auditor HyS'), T(2, 403, 105, 9, 'Una Persona'), T(2, 405, 94, 8, 'DNI 2'), T(2, 382, 83, 8, 'Responsable de la cuadrilla'),
  ];
  items.splice(items.findIndex((i) => i.s === 'CONFORMIDAD'), 0, ...extra);
  return I.interpretar({ items, paginas: 2 });
}

test('lee los datos, los puntos entre hojas y los desvíos', () => {
  const d = informe();
  assert.deepStrictEqual([d.fecha, d.hora, d.tipo, d.contratista, d.operarios, d.lat, d.lng], ['2026-12-03', '08:44', 'Intervenciones en MT', '', 5, -31.5103, -58.1339]);
  assert.strictEqual(d.direccion, 'Una calle muy larga que sigue en otro renglón');
  assert.deepStrictEqual(d.moviles, ['61', 'ab 123cd']);
  assert.deepStrictEqual(d.temas.map((t) => [t.tema, t.pct, t.puntos.length]), [['EPP', 50, 3], ['Orden', null, 1]]);
  assert.deepStrictEqual(d.temas[0].puntos[0], { texto: 'Casco colocado', resultado: 'NC', critico: true });
  assert.strictEqual(d.temas[0].puntos[1].texto, 'Un punto con un texto que no entra en un solo renglón');
  assert.deepStrictEqual(d.total, { cumple: 1, no_cumple: 1, na: 2, pct: 50 });
  assert.deepStrictEqual(d.desvios, [{ tema: 'EPP', texto: 'Casco colocado', critico: true, observacion: 'no lo tenía puesto', accion: 'inmediatamente corregido', fotos: '' }]);
  assert.deepStrictEqual(d.firmas.map((f) => f.nombre), ['Lic. Prueba', 'Una Persona'], 'aunque falte el DNI');
  assert.strictEqual(d.responsable, 'Una Persona', 'si está vacío, lo toma de la firma');
  assert.deepStrictEqual(d.avisos, []);
});
test('avisa cuando los números no cierran o falta algo; no inventa', () => {
  assert.match(informe({ pct: '80%' }).avisos.join(), /dice 80 %.*dan 50 %/);
  const d = informe({ fecha: 'sin dato' });
  assert.strictEqual(d.fecha, '');
  assert.match(d.avisos.join(), /fecha/);
});
test('otro formato queda sin leer, con aviso', async () => {
  const d = I.interpretar({ items: [T(1, 10, 10, 10, 'Otra cosa')], paginas: 1 });
  assert.strictEqual(d.leido, false);
  assert.strictEqual(I.huella(d), null);
  assert.strictEqual((await I.leer(Buffer.from('%PDF-1.3 roto'))).leido, false);
});
test('repetidos: igual contenido, igual huella; corregido, misma visita y otra huella', () => {
  const a = informe(), b = informe(), c = informe({ accion: 'se entregó barbijo' });
  assert.strictEqual(I.huella(a), I.huella(b));
  assert.notStrictEqual(I.huella(a), I.huella(c));
  assert.strictEqual(I.visita(a), I.visita(c));
});

test('el número interno con la patente al lado queda como número interno', () => {
  assert.deepStrictEqual(informe({ movil: '67 NXR 607 / 12 AC 123 BD' }).moviles, ['67', '12']);
  assert.deepStrictEqual(informe({ movil: 'NXR 607' }).moviles, ['NXR 607']);
});
test('un punto crítico sin responder se avisa y no se cuenta', () => {
  const d = informe({}, [T(2, 45, 704, 8.8, 'Área delimitada [crítico]'), T(2, 545, 704, 8.8, '—')]);
  assert.deepStrictEqual(d.total, { cumple: 1, no_cumple: 1, na: 2, pct: 50 });
  assert.deepStrictEqual(d.sin_responder, [{ texto: 'Área delimitada', critico: true }]);
  assert.ok(d.avisos.some((a) => a.includes('«Área delimitada» (crítico)')));
});
