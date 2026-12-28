// Informes de visita de colaboradores externos (28/12/2026, pedido de Rogelio).
// El colaborador sigue con su propia app y sube acá el PDF desde un enlace personal, sin
// usuario: ve solo lo que subió él. El sistema lo lee; Dirección lo valida, y recién ahí
// se archiva en la carpeta del cliente (Sistema de Gestión) y cuenta para la estadística.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const db = require('../db');
const crm = require('../services/crmService');
const Informe = require('../services/informeExterno');
const Lugares = require('../../public/js/lugares.js');
const { auth, soloAdmin } = require('../middleware/auth');

const MAX_PDF = 25 * 1024 * 1024, MAX_POR_DIA = 60;
let tablas = null;
function asegurarTablas() {
  if (!tablas) tablas = db.query(`
    CREATE TABLE IF NOT EXISTS public.externos_accesos (
      id SERIAL PRIMARY KEY, empleador_id INTEGER NOT NULL, nombre TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE, activo BOOLEAN NOT NULL DEFAULT TRUE,
      creado_en TIMESTAMPTZ NOT NULL DEFAULT now(), ultimo_uso TIMESTAMPTZ);
    CREATE TABLE IF NOT EXISTS public.informes_externos (
      id SERIAL PRIMARY KEY, empleador_id INTEGER NOT NULL,
      acceso_id INTEGER REFERENCES public.externos_accesos(id) ON DELETE RESTRICT,
      nombre_archivo TEXT, sha256 TEXT NOT NULL, huella TEXT, visita TEXT, pdf BYTEA NOT NULL,
      estado TEXT NOT NULL DEFAULT 'RECIBIDO', leido JSONB NOT NULL, datos JSONB,
      destino_id INTEGER, fecha DATE, motivo TEXT, reemplaza_a INTEGER, raiz INTEGER,
      subido_en TIMESTAMPTZ NOT NULL DEFAULT now(), resuelto_en TIMESTAMPTZ, resuelto_por INTEGER,
      enviado_crm_en TIMESTAMPTZ, crm_documento_id TEXT, error_crm TEXT, intentos INTEGER NOT NULL DEFAULT 0,
      UNIQUE (empleador_id, sha256));
    CREATE INDEX IF NOT EXISTS informes_externos_estado_idx ON public.informes_externos (empleador_id, estado, fecha);`)
    .catch((e) => { tablas = null; throw e; });
  return tablas;
}
const ruta = (fn) => async (req, res) => {
  try { await asegurarTablas(); await fn(req, res); }
  catch (e) {
    if (!e.status) console.error('[INFORMES EXTERNOS]', e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error interno' });
  }
};
const falla = (status, msg) => Object.assign(new Error(msg), { status });
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const leerCuerpo = express.raw({ type: 'application/pdf', limit: MAX_PDF });
const pdfCrudo = (req, res, next) => leerCuerpo(req, res, (e) => (e ? res.status(e.status === 413 ? 413 : 400).json({ error: e.status === 413 ? 'El archivo pesa más de 25 MB' : 'No se pudo recibir el archivo' }) : next()));

// ── Colaborador: entra con la clave de su enlace (llega en un encabezado, no en la dirección) ──
async function conAcceso(req, res, next) {
  try {
    await asegurarTablas();
    const t = String(req.headers['x-acceso'] || '');
    const { rows: [a] } = /^[\w-]{40,60}$/.test(t)
      ? await db.query('UPDATE public.externos_accesos SET ultimo_uso = now() WHERE token_hash = $1 AND activo RETURNING id, empleador_id, nombre', [hash(t)]) : { rows: [] };
    if (!a) return res.status(401).json({ error: 'Este enlace ya no sirve. Pedile uno nuevo a EXIT.' });
    req.acceso = a;
    next();
  } catch (e) { console.error('[INFORMES EXTERNOS]', e.message); res.status(500).json({ error: 'Error interno' }); }
}

async function recibir({ empleadorId, accesoId, nombre, pdf }) {
  if (!Buffer.isBuffer(pdf) || pdf.length < 100 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') throw falla(400, 'El archivo no es un PDF');
  const sha = crypto.createHash('sha256').update(pdf).digest('hex');
  const leido = await Informe.leer(pdf);
  const huella = Informe.huella(leido), visita = Informe.visita(leido);
  const { rows: previos } = await db.query(
    `SELECT id, sha256, huella, visita, estado, raiz FROM public.informes_externos
      WHERE empleador_id = $1 AND (sha256 = $2 OR huella = $3 OR visita = $4) ORDER BY id DESC`, [empleadorId, sha, huella, visita]);
  // El mismo archivo no entra dos veces. El mismo contenido tampoco, salvo que se haya devuelto.
  const igual = previos.find((p) => p.sha256 === sha || (huella && p.huella === huella && p.estado !== 'RECHAZADO'));
  if (igual) return { repetido: true, devuelto: igual.estado === 'RECHAZADO' };
  const anterior = visita ? previos.find((p) => p.visita === visita && p.estado !== 'RECHAZADO') : null;
  const { rows: [r] } = await db.query(
    `INSERT INTO public.informes_externos (empleador_id, acceso_id, nombre_archivo, sha256, huella, visita, pdf, leido, fecha, reemplaza_a, raiz)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (empleador_id, sha256) DO NOTHING RETURNING id`,
    [empleadorId, accesoId || null, Informe.limpio(nombre, 200) || null, sha, huella, visita, pdf, JSON.stringify(leido), leido.fecha || null, anterior?.id || null, anterior ? anterior.raiz || anterior.id : null]);
  if (!r) return { repetido: true };
  return { id: r.id, correccion: !!anterior, leido: leido.leido, fecha: leido.fecha || null, tipo: leido.tipo || null, direccion: leido.direccion || null };
}
const nombreDe = (req) => { try { return decodeURIComponent(String(req.headers['x-nombre'] || '')); } catch { return ''; } };

router.get('/externo', conAcceso, ruta(async (req, res) => {
  const { rows } = await db.query(
    `SELECT nombre_archivo, estado, to_char(fecha, 'YYYY-MM-DD') AS fecha, leido->>'tipo' AS tipo, leido->>'direccion' AS direccion,
            CASE WHEN estado = 'RECHAZADO' THEN motivo END AS motivo, subido_en
       FROM public.informes_externos WHERE acceso_id = $1 AND estado <> 'REEMPLAZADO' ORDER BY id DESC LIMIT 60`, [req.acceso.id]);
  res.json({ nombre: req.acceso.nombre, informes: rows });
}));
router.post('/externo', conAcceso, pdfCrudo, ruta(async (req, res) => {
  const { rows: [n] } = await db.query("SELECT count(*)::int AS n FROM public.informes_externos WHERE acceso_id = $1 AND subido_en > now() - interval '1 day'", [req.acceso.id]);
  if (n.n >= MAX_POR_DIA) throw falla(429, `Se pueden subir hasta ${MAX_POR_DIA} informes por día. Seguí mañana con el resto.`);
  const r = await recibir({ empleadorId: req.acceso.empleador_id, accesoId: req.acceso.id, nombre: nombreDe(req), pdf: req.body });
  if (r.id) require('../services/pushService').pushAdmins(req.acceso.empleador_id, 'Informe para validar', `${req.acceso.nombre}: ${[r.fecha && r.fecha.split('-').reverse().join('/'), r.direccion].filter(Boolean).join(' · ') || 'nuevo informe'}`).catch(() => {});
  res.json(r);
}));

// ── Dirección ──
router.use(auth, soloAdmin);

router.get('/accesos', ruta(async (req, res) => {
  const { rows } = await db.query('SELECT id, nombre, activo, creado_en, ultimo_uso FROM public.externos_accesos WHERE empleador_id = $1 AND activo ORDER BY nombre', [req.user.empleadorId]);
  res.json(rows);
}));
// La clave se muestra una sola vez: en la base queda solo su huella.
router.post('/accesos', ruta(async (req, res) => {
  const nombre = Informe.limpio(req.body?.nombre, 80);
  if (!nombre) throw falla(400, 'Falta el nombre');
  const clave = crypto.randomBytes(32).toString('base64url');
  const { rows: [a] } = await db.query('INSERT INTO public.externos_accesos (empleador_id, nombre, token_hash) VALUES ($1,$2,$3) RETURNING id, nombre', [req.user.empleadorId, nombre, hash(clave)]);
  res.json({ ...a, clave });
}));
router.post('/accesos/:id/renovar', ruta(async (req, res) => {
  const clave = crypto.randomBytes(32).toString('base64url');
  const { rows: [a] } = await db.query('UPDATE public.externos_accesos SET token_hash = $3 WHERE id = $1 AND empleador_id = $2 AND activo RETURNING id, nombre', [Number(req.params.id) || 0, req.user.empleadorId, hash(clave)]);
  if (!a) throw falla(404, 'No existe ese acceso');
  res.json({ ...a, clave });
}));
router.delete('/accesos/:id', ruta(async (req, res) => {
  await db.query('UPDATE public.externos_accesos SET activo = FALSE WHERE id = $1 AND empleador_id = $2', [Number(req.params.id) || 0, req.user.empleadorId]);
  res.json({ ok: true });
}));

router.post('/', pdfCrudo, ruta(async (req, res) => {
  res.json(await recibir({ empleadorId: req.user.empleadorId, nombre: nombreDe(req), pdf: req.body }));
}));
router.get('/', ruta(async (req, res) => {
  const { rows } = await db.query(
    `SELECT i.id, i.estado, to_char(i.fecha, 'YYYY-MM-DD') AS fecha, i.nombre_archivo, i.motivo, i.subido_en, i.reemplaza_a,
            i.enviado_crm_en IS NOT NULL AS archivado, i.error_crm, a.nombre AS acceso,
            coalesce(i.datos, i.leido)->>'tipo' AS tipo, coalesce(i.datos, i.leido)->>'direccion' AS direccion, i.datos->>'sector' AS sector,
            i.leido->>'auditor' AS auditor, i.leido->'total' AS total, jsonb_array_length(i.leido->'avisos') AS avisos,
            coalesce(i.datos, i.leido)->'desvios' AS desvios
       FROM public.informes_externos i LEFT JOIN public.externos_accesos a ON a.id = i.acceso_id
      WHERE i.empleador_id = $1 AND i.estado <> 'REEMPLAZADO' ORDER BY (i.estado = 'RECIBIDO') DESC, i.fecha DESC NULLS FIRST, i.id DESC LIMIT 400`, [req.user.empleadorId]);
  res.json(rows);
}));
async function uno(req, campos) {
  const { rows: [i] } = await db.query(`SELECT ${campos} FROM public.informes_externos WHERE id = $1 AND empleador_id = $2`, [Number(req.params.id) || 0, req.user.empleadorId]);
  if (!i) throw falla(404, 'No existe ese informe');
  return i;
}
router.get('/:id', ruta(async (req, res) => {
  res.json(await uno(req, "id, estado, leido, datos, destino_id, motivo, nombre_archivo, reemplaza_a, subido_en, resuelto_en, enviado_crm_en IS NOT NULL AS archivado, error_crm"));
}));
router.get('/:id/pdf', ruta(async (req, res) => {
  const i = await uno(req, 'pdf');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="informe.pdf"', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' }).send(i.pdf);
}));

const ESTADOS_DESVIO = ['PENDIENTE', 'CORREGIDO', 'NO_CORRESPONDE'];
// Lo que confirma Dirección. Los desvíos son los del informe: se les pone estado y acción, no se borran.
function validarDatos(b, leido) {
  const t = (k, max = 200) => Informe.limpio(b?.[k], max);
  const d = { fecha: t('fecha', 10), hora: t('hora', 5), tipo: t('tipo', 120), direccion: t('direccion'), contratista: t('contratista'), ot: t('ot', 80), responsable: t('responsable', 120), sector: t('sector', 80), nota: t('nota', 1000) };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.fecha) || Number.isNaN(Date.parse(d.fecha + 'T12:00:00Z'))) throw falla(400, 'Revisá la fecha de la visita');
  if (Date.parse(d.fecha + 'T00:00:00Z') > Date.now() + 86400000) throw falla(400, 'La fecha de la visita es futura');
  if (!d.tipo) throw falla(400, 'Falta el tipo de trabajo');
  const op = b?.operarios === '' || b?.operarios == null ? null : Number(b.operarios);
  if (op !== null && (!Number.isInteger(op) || op < 0 || op > 500)) throw falla(400, 'Revisá la cantidad de operarios');
  d.operarios = op;
  d.moviles = Lugares.limpiarSectores(b?.moviles, 20);
  d.desvios = (leido.desvios || []).map((x, i) => {
    const m = (Array.isArray(b?.desvios) ? b.desvios : [])[i] || {};
    if (!ESTADOS_DESVIO.includes(m.estado)) throw falla(400, 'Indicá el estado de cada desvío');
    return { ...x, estado: m.estado, accion: Informe.limpio(m.accion, 1000) };
  });
  return d;
}

router.post('/:id/validar', ruta(async (req, res) => {
  const i = await uno(req, 'id, estado, leido, visita');
  if (i.estado !== 'RECIBIDO') throw falla(409, 'Ese informe ya fue resuelto');
  const datos = validarDatos(req.body, i.leido);
  const { rows: [dest] } = await db.query('SELECT id, nombre, moviles FROM public.destinos_externos WHERE id = $1 AND empleador_id = $2 AND activo IS NOT FALSE', [Number(req.body?.destino_id) || 0, req.user.empleadorId]);
  if (!dest) throw falla(400, 'Elegí el establecimiento o sector');
  const cx = await db.connect();
  try {
    await cx.query('BEGIN');
    const { rowCount } = await cx.query(
      `UPDATE public.informes_externos SET estado = 'VALIDADO', datos = $3, destino_id = $4, fecha = $5, motivo = NULL,
              resuelto_en = now(), resuelto_por = $6, enviado_crm_en = NULL, error_crm = NULL, intentos = 0
        WHERE id = $1 AND empleador_id = $2 AND estado = 'RECIBIDO'`,
      [i.id, req.user.empleadorId, JSON.stringify(datos), dest.id, datos.fecha, req.user.id]);
    if (!rowCount) throw falla(409, 'Ese informe ya fue resuelto');
    // Versión corregida de la misma visita: la anterior queda guardada, pero no se cuenta dos veces.
    if (i.visita) await cx.query("UPDATE public.informes_externos SET estado = 'REEMPLAZADO' WHERE visita = $1 AND empleador_id = $2 AND id <> $3 AND estado IN ('RECIBIDO','VALIDADO')", [i.visita, req.user.empleadorId, i.id]);
    // Los números internos nuevos quedan en la lista de móviles del cliente.
    const ya = new Set(Lugares.limpiarMoviles(dest.moviles, 500).map((m) => m.numero.toLowerCase()));
    const nuevos = datos.moviles.filter((m) => /^\d{1,4}$/.test(m) && !ya.has(m)).map((numero) => ({ numero, sector: datos.sector, destino_id: dest.id }));
    if (nuevos.length) await cx.query('UPDATE public.destinos_externos SET moviles = $1 WHERE id = $2', [JSON.stringify(Lugares.sumarMoviles(dest.moviles, nuevos)), dest.id]);
    await cx.query('COMMIT');
  } catch (e) { await cx.query('ROLLBACK').catch(() => {}); throw e; } finally { cx.release(); }
  await archivarPendientes().catch((e) => console.error('[INFORMES EXTERNOS] archivo:', e.message));
  const r = await uno(req, 'enviado_crm_en IS NOT NULL AS archivado, error_crm');
  res.json({ ok: true, ...r });
}));
router.post('/:id/rechazar', ruta(async (req, res) => {
  const motivo = Informe.limpio(req.body?.motivo, 500);
  if (!motivo) throw falla(400, 'Escribí el motivo: lo va a ver quien subió el informe');
  const { rowCount } = await db.query("UPDATE public.informes_externos SET estado = 'RECHAZADO', motivo = $3, resuelto_en = now(), resuelto_por = $4 WHERE id = $1 AND empleador_id = $2 AND estado = 'RECIBIDO'", [Number(req.params.id) || 0, req.user.empleadorId, motivo, req.user.id]);
  if (!rowCount) throw falla(409, 'Ese informe ya fue resuelto');
  res.json({ ok: true });
}));
// Vuelve a «para validar» conservando lo que se había completado.
router.post('/:id/reabrir', ruta(async (req, res) => {
  const { rowCount } = await db.query("UPDATE public.informes_externos SET estado = 'RECIBIDO', motivo = NULL, resuelto_en = NULL, resuelto_por = NULL WHERE id = $1 AND empleador_id = $2 AND estado IN ('VALIDADO','RECHAZADO')", [Number(req.params.id) || 0, req.user.empleadorId]);
  if (!rowCount) throw falla(409, 'Ese informe no se puede reabrir');
  res.json({ ok: true });
}));

// ── Archivo en la carpeta del cliente. Si el Sistema de Gestión no responde, se reintenta ──
let archivando = null;
function archivarPendientes() {
  archivando = archivando || (async () => {
    await asegurarTablas();
    const { rows } = await db.query(
      `SELECT i.id, coalesce(i.raiz, i.id) AS raiz, encode(i.pdf, 'base64') AS b64, i.datos, i.leido->>'auditor' AS auditor,
              to_char(i.fecha, 'YYYY-MM-DD') AS fecha, d.crm_establecimiento_id, d.nombre
         FROM public.informes_externos i JOIN public.destinos_externos d ON d.id = i.destino_id
        WHERE i.estado = 'VALIDADO' AND i.enviado_crm_en IS NULL AND i.intentos < 1000 ORDER BY i.intentos, i.id LIMIT 10`);
    for (const r of rows) {
      try {
        const x = await crm.enviarDocumento({
          origen: 'ASISTENCIAAR', origenId: 'informe-externo-' + r.raiz, carpeta: 'Informes de colaboradores',
          establecimientoId: r.crm_establecimiento_id, lugarTexto: [r.nombre, r.datos.direccion].filter(Boolean).join(' — ').slice(0, 200),
          fechaDocumento: r.fecha, numero: 'EXT-' + String(r.raiz).padStart(4, '0'), emitidoPor: r.auditor || null, enviadoA: null, medioEnvio: null, pdfBase64: r.b64,
        });
        await db.query('UPDATE public.informes_externos SET enviado_crm_en = now(), crm_documento_id = $2, error_crm = NULL, intentos = intentos + 1 WHERE id = $1', [r.id, x?.id || null]);
      } catch (e) { await db.query('UPDATE public.informes_externos SET error_crm = $2, intentos = intentos + 1 WHERE id = $1', [r.id, String(e.message).slice(0, 300)]); }
    }
  })().finally(() => { archivando = null; });
  return archivando;
}
setInterval(() => { archivarPendientes().catch((e) => console.error('[INFORMES EXTERNOS] reintento:', e.message)); }, 15 * 60 * 1000).unref();

module.exports = router;
module.exports.validarDatos = validarDatos;
