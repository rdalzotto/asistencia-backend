// QR de la constancia de visita (30/12/2026, pedido de Rogelio): quien la recibe escanea el
// código y ve si la emitió EXIT, si está firmada y si su PDF es el original. La dirección va
// impresa en papel: /v/<código> no puede dejar de responder nunca.
const crypto = require('crypto');
const db = require('../db');
const { empresaCompleta } = require('../../public/js/lugares.js');
const { asegurarTablas, contenido, hash } = require('./firmaConstancia');

const ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // sin 0/O, 1/I/L
const FORMATO = new RegExp(`^CV-[${ALFABETO}]{4}-[${ALFABETO}]{4}$`);
const parte = () => Array.from({ length: 4 }, () => ALFABETO[crypto.randomInt(ALFABETO.length)]).join('');
const nuevo = () => `CV-${parte()}-${parte()}`;
/** Como lo escriba la persona: minúsculas, espacios o sin guiones. */
function normalizar(t) {
  const m = String(t ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^(?:CV)?(.{4})(.{4})$/);
  const c = m ? `CV-${m[1]}-${m[2]}` : '';
  return FORMATO.test(c) ? c : null;
}

let tablas = null;
function asegurar() {
  if (!tablas) tablas = asegurarTablas().then(() => db.query(`
    ALTER TABLE public.constancias ADD COLUMN IF NOT EXISTS codigo_verificacion TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS constancias_codigo_verificacion_idx ON public.constancias (codigo_verificacion);
    CREATE TABLE IF NOT EXISTS public.constancia_pdf_huellas (
      constancia_id INTEGER NOT NULL REFERENCES public.constancias(id) ON DELETE RESTRICT, sha256 TEXT NOT NULL,
      contenido TEXT NOT NULL, creado_en TIMESTAMPTZ NOT NULL DEFAULT now(), PRIMARY KEY (constancia_id, sha256));`))
    .catch((e) => { tablas = null; throw e; });
  return tablas;
}
asegurar().catch((e) => console.error('[QR CONSTANCIA] no se pudo preparar la tabla:', e.message));

/** El código de la constancia: se crea la primera vez y no cambia más. */
async function codigoDe(id) {
  await asegurar();
  for (let i = 0; i < 5; i++) {
    try {
      const { rows: [r] } = await db.query('UPDATE public.constancias SET codigo_verificacion = COALESCE(codigo_verificacion, $2) WHERE id = $1 RETURNING codigo_verificacion AS c', [id, nuevo()]);
      return r?.c || null;
    } catch (e) { if (e.code !== '23505') throw e; } // código repetido: se prueba con otro
  }
  return null;
}
const urlDe = (codigo, host) => `https://${process.env.RAILWAY_PUBLIC_DOMAIN || host}/v/${codigo}`;

// Lo escrito más la firma del cliente: un PDF anterior a la firma no es el definitivo.
async function situacion(id) {
  const { rows: [f] } = await db.query("SELECT md5(firma_svg) AS m FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = 'cliente' AND firma_svg IS NOT NULL ORDER BY id DESC LIMIT 1", [id]);
  return hash(await contenido(db, id) + (f?.m || ''));
}
/** Anota la huella de un PDF que salió del sistema. */
async function anotar(id, sha256) {
  if (!/^[0-9a-f]{64}$/.test(String(sha256))) throw Object.assign(new Error('Huella inválida'), { status: 400 });
  await asegurar();
  await db.query('INSERT INTO public.constancia_pdf_huellas (constancia_id, sha256, contenido) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [id, sha256, await situacion(id)]);
}

/** Lo que ve cualquiera que tenga el código: carátula, sin DNI, firmas ni contenido. */
async function verificar(texto) {
  const codigo = normalizar(texto);
  if (!codigo) return null;
  await asegurar();
  const { rows: [c] } = await db.query(`
    SELECT c.id, c.numero_informe, c.establecimiento_sector, c.creado_en, c.eliminada_en, trim(coalesce(e.nombre, '') || ' ' || coalesce(e.apellido, '')) AS tecnico
      FROM public.constancias c LEFT JOIN public.empleados e ON e.id = c.empleado_id WHERE c.codigo_verificacion = $1`, [codigo]);
  if (!c) return null;
  const base = { codigo, numero: c.numero_informe };
  if (c.eliminada_en) return { ...base, estado: 'ANULADA' };
  const { rows: firmas } = await db.query("SELECT tipo, nombre_apellido, cargo, firmado_en, a_distancia FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo IN ('cliente','cliente_anulada') AND firma_svg IS NOT NULL ORDER BY id DESC", [c.id]);
  const f = firmas.find((x) => x.tipo === 'cliente'), ahora = await situacion(c.id);
  const { rows: pdfs } = await db.query('SELECT sha256, contenido, creado_en FROM public.constancia_pdf_huellas WHERE constancia_id = $1', [c.id]);
  return {
    ...base, estado: f ? 'FIRMADA' : firmas.length ? 'EN_CORRECCION' : 'SIN_FIRMA',
    empresa: (f ? c.establecimiento_sector : empresaCompleta(c.establecimiento_sector)) || null, // como sale en el PDF
    fecha: c.creado_en, tecnico: c.tecnico || null,
    firma: f ? { nombre: f.nombre_apellido, cargo: f.cargo, fecha: f.firmado_en, a_distancia: f.a_distancia } : null,
    pdfs: pdfs.map((p) => ({ huella: p.sha256, fecha: p.creado_en, vigente: p.contenido === ahora })),
  };
}

module.exports = { normalizar, nuevo, codigoDe, urlDe, anotar, verificar };
