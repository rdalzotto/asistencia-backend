// Firma del cliente a distancia (30/12/2026, pedido de Rogelio): si el responsable se fue o
// está en otro sector, se le manda un enlace; lee la constancia en su celular y firma con el
// dedo, o pide un cambio. La versión corregida se ve en el mismo enlace. El enlace vence a los
// 7 días, solo muestra esa constancia y deja de servir al firmar. Queda guardada cada versión
// (las mismas páginas del PDF, con su huella), qué cambio se pidió y cuál firmó.
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const push = require('../services/pushService');
const { asegurarTablas, contenido, hash } = require('../services/firmaConstancia');
const { auth } = require('../middleware/auth');

const router = express.Router();
const DIAS = 7, MAX_PAGINAS = 40, MAX_VERSIONES = 20;

const falla = (status, msg) => Object.assign(new Error(msg), { status });
const ruta = (fn) => async (req, res) => {
  try { await asegurarTablas(); res.set('Cache-Control', 'no-store'); await fn(req, res); }
  catch (e) {
    if (!e.status) console.error('[FIRMA A DISTANCIA]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error interno', ...(e.motivo && { motivo: e.motivo }) });
  }
};
const texto = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
async function transaccion(fn) {
  const cx = await db.connect();
  try { await cx.query('BEGIN'); const r = await fn(cx); await cx.query('COMMIT'); return r; }
  catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
}

// ── Desde la app (con usuario) ──
async function propia(req) {
  const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0;
  const { rows: [c] } = await db.query('SELECT id, numero_informe FROM public.constancias WHERE id = $1 AND empleador_id = $2 AND eliminada_en IS NULL', [id, req.user.empleadorId]);
  if (!c) throw falla(404, 'Constancia no encontrada');
  return c;
}
function hojas(req) {
  const paginas = Array.isArray(req.body?.paginas) ? req.body.paginas : [];
  if (!paginas.length || paginas.length > MAX_PAGINAS || !paginas.every((p) => typeof p === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(p)))
    throw falla(400, 'No se pudo armar la constancia para firmar');
  return JSON.stringify(paginas);
}
const ANULAR = 'UPDATE public.constancia_firmas_remotas SET anulada_en = now(), paginas = NULL WHERE constancia_id = $1 AND firmada_en IS NULL AND anulada_en IS NULL';

// Lo que falta: firmas sin contestar, cambios pedidos y firmadas sin mandar. El técnico ve lo suyo.
router.get('/pendientes', auth, ruta(async (req, res) => {
  const p = [req.user.empleadorId], suyas = req.user.rol === 'empleado' ? ' AND (c.empleado_id = $2 OR f.pedida_por = $3)' : '';
  if (suyas) p.push(req.user.empleadoId || 0, req.user.id || 0);
  const { rows } = await db.query(`
    SELECT DISTINCT ON (c.id) c.id, c.visita_id, c.numero_informe, c.establecimiento_sector, c.estado, f.nombre, f.contenido, f.vista_en, f.vence_en,
           f.vence_en < now() AS vencida, f.firmada_en, f.cambio_pedido, f.email, f.pedida_por = ${Number(req.user.id) || 0} AS mia, f.firmada_en > now() - interval '15 days' AS reciente
      FROM public.constancia_firmas_remotas f JOIN public.constancias c ON c.id = f.constancia_id
     WHERE c.empleador_id = $1 AND c.eliminada_en IS NULL AND f.anulada_en IS NULL${suyas}
     ORDER BY c.id, f.id DESC`, p);
  const { rows: enPersona } = await db.query("SELECT DISTINCT constancia_id AS id FROM public.constancia_firmas WHERE tipo = 'cliente' AND firma_svg IS NOT NULL AND constancia_id = ANY($1::int[])", [rows.map((r) => r.id)]);
  const firmadas = new Set(enPersona.map((x) => x.id)), out = [];
  for (const { contenido: huella, reciente, estado, ...r } of rows) {
    let situacion;
    if (r.firmada_en) { if (!reciente || estado === 'enviada' || !firmadas.has(r.id)) continue; situacion = 'firmada'; }
    else if (firmadas.has(r.id)) continue;
    else if (huella !== await contenido(db, r.id)) situacion = 'corregida';
    else situacion = r.cambio_pedido ? 'cambio' : r.vencida ? 'vencida' : r.vista_en ? 'vista' : 'esperando';
    out.push({ ...r, situacion });
  }
  const orden = ['cambio', 'corregida', 'vencida', 'firmada', 'vista', 'esperando'];
  res.json(out.sort((a, b) => orden.indexOf(a.situacion) - orden.indexOf(b.situacion) || b.id - a.id));
}));

router.get('/constancia/:id', auth, ruta(async (req, res) => {
  const c = await propia(req);
  const { rows: [p] } = await db.query(`SELECT id, nombre, cargo, email, version, version_en, pedida_en, vence_en, vista_en, firmada_en, cambio_pedido, cambio_en, vence_en < now() AS vencida, contenido
    FROM public.constancia_firmas_remotas WHERE constancia_id = $1 AND anulada_en IS NULL ORDER BY id DESC LIMIT 1`, [c.id]);
  if (!p) return res.json({ pedido: null });
  const { rows: previas } = await db.query('SELECT version, version_en, vista_en, cambio_pedido, cambio_en FROM public.constancia_firma_versiones WHERE pedido_id = $1 ORDER BY version', [p.id]);
  const { contenido: antes, id, ...pedido } = p;
  res.json({ pedido: { ...pedido, previas, cambio: !p.firmada_en && antes !== await contenido(db, c.id) } });
}));

router.post('/constancia/:id', auth, ruta(async (req, res) => {
  const c = await propia(req);
  const nombre = texto(req.body?.nombre, 120), cargo = texto(req.body?.cargo, 120);
  if (nombre.length < 3) throw falla(400, 'Escribí el nombre de quien firma');
  const json = hojas(req), clave = crypto.randomBytes(32).toString('base64url');
  const p = await transaccion(async (cx) => {
    await cx.query('SELECT 1 FROM public.constancias WHERE id = $1 FOR UPDATE', [c.id]);
    const { rows: [f] } = await cx.query("SELECT 1 FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = 'cliente' AND firma_svg IS NOT NULL", [c.id]);
    if (f) throw falla(409, 'Esta constancia ya está firmada por el cliente');
    await cx.query(ANULAR, [c.id]); // un solo enlace vivo por constancia
    return (await cx.query(`INSERT INTO public.constancia_firmas_remotas (constancia_id, empleador_id, token_hash, nombre, cargo, contenido, paginas, paginas_sha256, pedida_por, vence_en)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(days => $10)) RETURNING vence_en`,
      [c.id, req.user.empleadorId, hash(clave), nombre, cargo || null, await contenido(cx, c.id), json, hash(json), req.user.id || null, DIAS])).rows[0];
  });
  res.json({ clave, vence_en: p.vence_en, numero: c.numero_informe });
}));

// Versión corregida, o el mismo pedido con más plazo: quien firma sigue usando su enlace.
router.post('/constancia/:id/version', auth, ruta(async (req, res) => {
  const c = await propia(req), json = hojas(req);
  const p = await transaccion(async (cx) => {
    await cx.query('SELECT 1 FROM public.constancias WHERE id = $1 FOR UPDATE', [c.id]);
    const { rows: [p] } = await cx.query('SELECT * FROM public.constancia_firmas_remotas WHERE constancia_id = $1 AND anulada_en IS NULL ORDER BY id DESC LIMIT 1 FOR UPDATE', [c.id]);
    if (!p || p.firmada_en) throw falla(409, p ? 'La constancia ya fue firmada' : 'Primero pedí la firma');
    if (p.version >= MAX_VERSIONES) throw falla(409, 'Son demasiadas versiones con el mismo enlace: anulá el pedido y creá otro');
    await cx.query(`INSERT INTO public.constancia_firma_versiones (pedido_id, version, contenido, paginas, paginas_sha256, version_en, vista_en, cambio_pedido, cambio_en)
      SELECT id, version, contenido, paginas, paginas_sha256, version_en, vista_en, cambio_pedido, cambio_en FROM public.constancia_firmas_remotas WHERE id = $1`, [p.id]);
    return (await cx.query(`UPDATE public.constancia_firmas_remotas SET version = version + 1, version_en = now(), contenido = $2, paginas = $3, paginas_sha256 = $4,
      vista_en = NULL, cambio_pedido = NULL, cambio_en = NULL, vence_en = now() + make_interval(days => $5) WHERE id = $1 RETURNING nombre, version, vence_en`,
      [p.id, await contenido(cx, c.id), json, hash(json), DIAS])).rows[0];
  });
  res.json({ ...p, numero: c.numero_informe });
}));

router.delete('/constancia/:id', auth, ruta(async (req, res) => {
  const c = await propia(req);
  await db.query(ANULAR, [c.id]);
  res.json({ ok: true });
}));

// ── Quien firma: entra con la clave de su enlace (llega en un encabezado, no en la dirección) ──
async function pedidoDe(cx, req, bloquear) {
  const t = String(req.headers['x-firma'] || '');
  const { rows: [p] } = /^[\w-]{40,60}$/.test(t) ? await cx.query(`
    SELECT f.*, f.vence_en < now() AS vencida, c.numero_informe, c.establecimiento_sector, c.eliminada_en,
      EXISTS (SELECT 1 FROM public.constancia_firmas x WHERE x.constancia_id = c.id AND x.tipo = 'cliente' AND x.firma_svg IS NOT NULL) AS en_persona
      FROM public.constancia_firmas_remotas f JOIN public.constancias c ON c.id = f.constancia_id
     WHERE f.token_hash = $1${bloquear ? ' FOR UPDATE' : ''}`, [hash(t)]) : { rows: [] };
  if (!p || p.anulada_en || p.eliminada_en) throw falla(404, 'Este enlace ya no sirve. Pedile uno nuevo a EXIT.');
  if (p.firmada_en || p.en_persona) throw falla(409, 'Esta constancia ya está firmada. No hace falta hacer nada más.');
  if (p.vencida) throw falla(410, 'Este enlace venció. Avisale a EXIT para que te lo habilite de nuevo.');
  if (p.contenido !== await contenido(cx, p.constancia_id)) throw Object.assign(falla(409, 'EXIT está corrigiendo la constancia. Cuando esté lista te avisa y la ves en este mismo enlace.'), { motivo: 'corrigiendo' });
  if (bloquear && Number(req.body?.version) !== p.version) throw Object.assign(falla(409, 'EXIT actualizó la constancia recién. Leé la versión nueva antes de seguir.'), { motivo: 'version' });
  return p;
}
const empresa = (p) => String(p.establecimiento_sector || '').split(' — ')[0];

router.get('/publico', ruta(async (req, res) => {
  const p = await pedidoDe(db, req);
  if (!p.vista_en) await db.query('UPDATE public.constancia_firmas_remotas SET vista_en = now() WHERE id = $1 AND version = $2', [p.id, p.version]);
  const { rows: previas } = await db.query('SELECT version, cambio_pedido, cambio_en FROM public.constancia_firma_versiones WHERE pedido_id = $1 AND cambio_pedido IS NOT NULL ORDER BY version', [p.id]);
  res.json({ numero: p.numero_informe, empresa: empresa(p), nombre: p.nombre, cargo: p.cargo || '', email: p.email || '', vence_en: p.vence_en, paginas: p.paginas, version: p.version, cambio: p.cambio_pedido, previas });
}));

router.post('/publico/cambio', ruta(async (req, res) => {
  const cambio = String(req.body?.texto ?? '').trim().slice(0, 1000);
  if (cambio.length < 5) throw falla(400, 'Escribí qué hay que corregir');
  const p = await transaccion(async (cx) => {
    const p = await pedidoDe(cx, req, true);
    if (p.cambio_pedido) throw falla(409, 'Ya habías pedido un cambio. EXIT lo está viendo.');
    await cx.query('UPDATE public.constancia_firmas_remotas SET cambio_pedido = $2, cambio_en = now() WHERE id = $1', [p.id, cambio]);
    return p;
  });
  res.json({ ok: true });
  await push.avisarUsuario(p.pedida_por, { tipo: 'firma_cambio', titulo: '✏ Pidieron un cambio en ' + p.numero_informe, cuerpo: `${p.nombre} (${empresa(p)}): ${cambio.slice(0, 200)}` });
}));

router.post('/publico', ruta(async (req, res) => {
  const nombre = texto(req.body?.nombre, 120), cargo = texto(req.body?.cargo, 120), dni = String(req.body?.dni ?? '').replace(/[.\s]/g, ''), firma = String(req.body?.firma || ''), email = texto(req.body?.email, 200);
  if (nombre.length < 3 || !cargo) throw falla(400, 'Completá tu nombre y tu cargo');
  if (!/^\d{7,8}$/.test(dni)) throw falla(400, 'Revisá el DNI: son 7 u 8 números');
  if (email && !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) throw falla(400, 'Revisá el correo');
  if (req.body?.conforme !== true) throw falla(400, 'Falta marcar que leíste la constancia');
  if (firma.length > 700000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(firma)) throw falla(400, 'No se pudo leer la firma. Probá de nuevo.');
  const p = await transaccion(async (cx) => {
    // Bloquea el pedido y la constancia: dos toques seguidos no firman dos veces.
    const p = await pedidoDe(cx, req, true);
    await cx.query("DELETE FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = 'cliente'", [p.constancia_id]);
    await cx.query("INSERT INTO public.constancia_firmas (constancia_id, tipo, nombre_apellido, cargo, firma_svg, dni, a_distancia) VALUES ($1,'cliente',$2,$3,$4,$5,TRUE)", [p.constancia_id, nombre, cargo, firma, dni]);
    const ip = texto(String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress, 60);
    await cx.query('UPDATE public.constancia_firmas_remotas SET firmada_en = now(), nombre = $2, cargo = $3, ip = $4, dispositivo = $5, email = $6 WHERE id = $1', [p.id, nombre, cargo, ip, texto(req.headers['user-agent'], 300), email || null]);
    await cx.query("UPDATE public.constancias SET estado = 'completada' WHERE id = $1 AND estado = 'borrador'", [p.constancia_id]);
    return p;
  });
  res.json({ ok: true, numero: p.numero_informe });
  await push.avisarUsuario(p.pedida_por, { tipo: 'firma_hecha', titulo: '✍ Firmaron ' + p.numero_informe, cuerpo: `${nombre} firmó la constancia de ${empresa(p)}.` });
}));

module.exports = router;
