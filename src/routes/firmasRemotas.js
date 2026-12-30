// Firma del cliente a distancia (30/12/2026, pedido de Rogelio): cuando el responsable
// ya no está, se le manda un enlace; lee la constancia en su celular y firma con el dedo.
// El enlace sirve una sola vez, vence a los 7 días y solo muestra esa constancia. Queda
// guardado lo que leyó (las mismas páginas del PDF, con su huella), cuándo firmó y desde
// dónde. Si la constancia cambió después de pedir la firma, no se puede firmar.
const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const { auth } = require('../middleware/auth');

const router = express.Router();
const DIAS = 7, MAX_PAGINAS = 40;
let tablas = null;
function asegurarTablas() {
  if (!tablas) tablas = db.query(`
    CREATE TABLE IF NOT EXISTS public.constancia_firmas_remotas (
      id SERIAL PRIMARY KEY, constancia_id INTEGER NOT NULL REFERENCES public.constancias(id) ON DELETE RESTRICT,
      empleador_id INTEGER NOT NULL, token_hash TEXT NOT NULL UNIQUE, nombre TEXT NOT NULL, cargo TEXT,
      contenido TEXT NOT NULL, paginas JSONB, paginas_sha256 TEXT NOT NULL,
      pedida_por INTEGER, pedida_en TIMESTAMPTZ NOT NULL DEFAULT now(), vence_en TIMESTAMPTZ NOT NULL,
      vista_en TIMESTAMPTZ, firmada_en TIMESTAMPTZ, anulada_en TIMESTAMPTZ, ip TEXT, dispositivo TEXT);
    CREATE INDEX IF NOT EXISTS constancia_firmas_remotas_idx ON public.constancia_firmas_remotas (constancia_id);
    ALTER TABLE public.constancia_firmas ADD COLUMN IF NOT EXISTS a_distancia BOOLEAN NOT NULL DEFAULT FALSE;`)
    .catch((e) => { tablas = null; throw e; });
  return tablas;
}
asegurarTablas().catch((e) => console.error('[FIRMA A DISTANCIA] no se pudo preparar la tabla:', e.message));

const falla = (status, msg) => Object.assign(new Error(msg), { status });
const ruta = (fn) => async (req, res) => {
  try { await asegurarTablas(); res.set('Cache-Control', 'no-store'); await fn(req, res); }
  catch (e) {
    if (!e.status) console.error('[FIRMA A DISTANCIA]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error interno' });
  }
};
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const texto = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

// Huella de lo escrito en la constancia. Sin identificadores (cambian en cada guardado)
// ni la ubicación, que la tablet toma sola.
async function contenido(cx, id) {
  const { rows: [r] } = await cx.query(`
    SELECT jsonb_build_object(
      'c', (SELECT jsonb_build_array(c.establecimiento_sector, c.hora_inicio, c.hora_fin, c.observaciones_generales,
              (SELECT jsonb_agg(l - 'lat' - 'lng' - 'precision' - 'hora') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.lugares) = 'array' THEN c.lugares ELSE '[]'::jsonb END) l),
              NULLIF(c.anexos, '[]'::jsonb), c.capacitacion->'origen_id') FROM public.constancias c WHERE c.id = $1),
      's', (SELECT jsonb_agg(DISTINCT to_jsonb(s) - 'id') FROM public.constancia_selecciones s WHERE s.constancia_id = $1),
      'p', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.id) FROM public.constancia_personal s WHERE s.constancia_id = $1),
      'e', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.id) FROM public.constancia_equipos s WHERE s.constancia_id = $1),
      'a', (SELECT jsonb_agg(jsonb_build_array(NULLIF(s.verificaciones, ''), NULLIF(s.indicaciones, ''), NULLIF(s.charla, ''), NULLIF(s.documentacion, ''))) FROM public.constancia_acciones s WHERE s.constancia_id = $1),
      'd', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.numero) FROM public.constancia_desvios s WHERE s.constancia_id = $1)
    )::text AS t`, [id]);
  return hash(r.t);
}

// ── Desde la app (con usuario) ──
async function propia(req) {
  const id = /^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0;
  const { rows: [c] } = await db.query('SELECT id, numero_informe FROM public.constancias WHERE id = $1 AND empleador_id = $2 AND eliminada_en IS NULL', [id, req.user.empleadorId]);
  if (!c) throw falla(404, 'Constancia no encontrada');
  return c;
}
const ANULAR = 'UPDATE public.constancia_firmas_remotas SET anulada_en = now(), paginas = NULL WHERE constancia_id = $1 AND firmada_en IS NULL AND anulada_en IS NULL';

router.get('/constancia/:id', auth, ruta(async (req, res) => {
  const c = await propia(req);
  const { rows: [p] } = await db.query(`SELECT nombre, cargo, pedida_en, vence_en, vista_en, firmada_en, vence_en < now() AS vencida, contenido
    FROM public.constancia_firmas_remotas WHERE constancia_id = $1 AND anulada_en IS NULL ORDER BY id DESC LIMIT 1`, [c.id]);
  if (!p) return res.json({ pedido: null });
  const { contenido: antes, ...pedido } = p;
  res.json({ pedido: { ...pedido, cambio: !p.firmada_en && antes !== await contenido(db, c.id) } });
}));

router.post('/constancia/:id', auth, ruta(async (req, res) => {
  const c = await propia(req);
  const nombre = texto(req.body?.nombre, 120), cargo = texto(req.body?.cargo, 120);
  if (nombre.length < 3) throw falla(400, 'Escribí el nombre de quien firma');
  const paginas = Array.isArray(req.body?.paginas) ? req.body.paginas : [];
  if (!paginas.length || paginas.length > MAX_PAGINAS || !paginas.every((p) => typeof p === 'string' && /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(p)))
    throw falla(400, 'No se pudo armar la constancia para firmar');
  const clave = crypto.randomBytes(32).toString('base64url'), json = JSON.stringify(paginas);
  const cx = await db.connect();
  try {
    await cx.query('BEGIN');
    await cx.query('SELECT 1 FROM public.constancias WHERE id = $1 FOR UPDATE', [c.id]);
    await cx.query(ANULAR, [c.id]); // un solo enlace vivo por constancia
    const { rows: [p] } = await cx.query(`INSERT INTO public.constancia_firmas_remotas (constancia_id, empleador_id, token_hash, nombre, cargo, contenido, paginas, paginas_sha256, pedida_por, vence_en)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9, now() + make_interval(days => $10)) RETURNING vence_en`,
      [c.id, req.user.empleadorId, hash(clave), nombre, cargo || null, await contenido(cx, c.id), json, hash(json), req.user.id || null, DIAS]);
    await cx.query('COMMIT');
    res.json({ clave, vence_en: p.vence_en, numero: c.numero_informe });
  } catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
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
  if (p.vencida) throw falla(410, 'Este enlace venció. Pedile uno nuevo a EXIT.');
  if (p.contenido !== await contenido(cx, p.constancia_id)) throw falla(409, 'EXIT modificó la constancia después de mandarte este enlace. Pedile uno nuevo.');
  return p;
}

router.get('/publico', ruta(async (req, res) => {
  const p = await pedidoDe(db, req);
  if (!p.vista_en) await db.query('UPDATE public.constancia_firmas_remotas SET vista_en = now() WHERE id = $1', [p.id]);
  res.json({ numero: p.numero_informe, empresa: String(p.establecimiento_sector || '').split(' — ')[0], nombre: p.nombre, cargo: p.cargo || '', vence_en: p.vence_en, paginas: p.paginas });
}));

router.post('/publico', ruta(async (req, res) => {
  const nombre = texto(req.body?.nombre, 120), cargo = texto(req.body?.cargo, 120), dni = String(req.body?.dni ?? '').replace(/[.\s]/g, ''), firma = String(req.body?.firma || '');
  if (nombre.length < 3 || !cargo) throw falla(400, 'Completá tu nombre y tu cargo');
  if (!/^\d{7,8}$/.test(dni)) throw falla(400, 'Revisá el DNI: son 7 u 8 números');
  if (req.body?.conforme !== true) throw falla(400, 'Falta marcar que leíste la constancia');
  if (firma.length > 700000 || !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(firma)) throw falla(400, 'No se pudo leer la firma. Probá de nuevo.');
  const cx = await db.connect();
  try {
    await cx.query('BEGIN');
    // Bloquea el pedido y la constancia: dos toques seguidos no firman dos veces.
    const p = await pedidoDe(cx, req, true);
    await cx.query("DELETE FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = 'cliente'", [p.constancia_id]);
    await cx.query("INSERT INTO public.constancia_firmas (constancia_id, tipo, nombre_apellido, cargo, firma_svg, dni, a_distancia) VALUES ($1,'cliente',$2,$3,$4,$5,TRUE)", [p.constancia_id, nombre, cargo, firma, dni]);
    const ip = texto(String(req.headers['x-forwarded-for'] || '').split(',')[0] || req.socket?.remoteAddress, 60);
    await cx.query('UPDATE public.constancia_firmas_remotas SET firmada_en = now(), nombre = $2, cargo = $3, ip = $4, dispositivo = $5 WHERE id = $1', [p.id, nombre, cargo, ip, texto(req.headers['user-agent'], 300)]);
    await cx.query('COMMIT');
    res.json({ ok: true, numero: p.numero_informe });
  } catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
}));

module.exports = router;
