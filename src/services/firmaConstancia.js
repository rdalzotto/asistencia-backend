// Firma del cliente en la constancia (30/12/2026, pedido de Rogelio): la firma vale para
// lo que la persona tuvo a la vista. Acá está cómo se sabe si la constancia cambió.
const crypto = require('crypto');
const db = require('../db');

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
    ALTER TABLE public.constancia_firmas ADD COLUMN IF NOT EXISTS a_distancia BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE public.constancia_firmas_remotas ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE public.constancia_firmas_remotas ADD COLUMN IF NOT EXISTS version_en TIMESTAMPTZ NOT NULL DEFAULT now();
    ALTER TABLE public.constancia_firmas_remotas ADD COLUMN IF NOT EXISTS cambio_pedido TEXT;
    ALTER TABLE public.constancia_firmas_remotas ADD COLUMN IF NOT EXISTS cambio_en TIMESTAMPTZ;
    ALTER TABLE public.constancia_firmas_remotas ADD COLUMN IF NOT EXISTS email TEXT;
    CREATE TABLE IF NOT EXISTS public.constancia_firma_versiones (
      pedido_id INTEGER NOT NULL REFERENCES public.constancia_firmas_remotas(id) ON DELETE RESTRICT, version INTEGER NOT NULL,
      contenido TEXT NOT NULL, paginas JSONB, paginas_sha256 TEXT NOT NULL, version_en TIMESTAMPTZ, vista_en TIMESTAMPTZ,
      cambio_pedido TEXT, cambio_en TIMESTAMPTZ, PRIMARY KEY (pedido_id, version));`)
    .catch((e) => { tablas = null; throw e; });
  return tablas;
}
asegurarTablas().catch((e) => console.error('[FIRMA A DISTANCIA] no se pudo preparar la tabla:', e.message));

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

// Huella de lo escrito en la constancia. Sin identificadores (cambian en cada guardado)
// ni la ubicación, que la tablet toma sola. conAnexos=false deja afuera las planillas
// anexadas: se pueden sumar después de una firma hecha en persona.
async function contenido(cx, id, conAnexos = true) {
  const { rows: [r] } = await cx.query(`
    SELECT jsonb_build_object(
      'c', (SELECT jsonb_build_array(c.establecimiento_sector, c.hora_inicio, c.hora_fin, c.observaciones_generales,
              (SELECT jsonb_agg(l - 'lat' - 'lng' - 'precision' - 'hora') FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c.lugares) = 'array' THEN c.lugares ELSE '[]'::jsonb END) l),
              CASE WHEN $2::boolean THEN NULLIF(c.anexos, '[]'::jsonb) END, CASE WHEN $2::boolean THEN c.capacitacion->'origen_id' END) FROM public.constancias c WHERE c.id = $1),
      's', (SELECT jsonb_agg(DISTINCT to_jsonb(s) - 'id') FROM public.constancia_selecciones s WHERE s.constancia_id = $1),
      'p', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.id) FROM public.constancia_personal s WHERE s.constancia_id = $1),
      'e', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.id) FROM public.constancia_equipos s WHERE s.constancia_id = $1),
      'a', (SELECT jsonb_agg(jsonb_build_array(NULLIF(s.verificaciones, ''), NULLIF(s.indicaciones, ''), NULLIF(s.charla, ''), NULLIF(s.documentacion, ''))) FROM public.constancia_acciones s WHERE s.constancia_id = $1),
      'd', (SELECT jsonb_agg(to_jsonb(s) - 'id' ORDER BY s.numero) FROM public.constancia_desvios s WHERE s.constancia_id = $1)
    )::text AS t`, [id, conAnexos]);
  return hash(r.t);
}

/** Firma del cliente que ya cierra la constancia: a distancia, o en persona con la constancia finalizada. */
async function firmaQueCierra(cx, id, estado) {
  const { rows: [f] } = await cx.query("SELECT nombre_apellido, a_distancia FROM public.constancia_firmas WHERE constancia_id = $1 AND tipo = 'cliente' AND firma_svg IS NOT NULL ORDER BY id DESC LIMIT 1", [id]);
  return f && (f.a_distancia || (estado && estado !== 'borrador')) ? f : null;
}

/** La firma anterior deja de valer, pero no se borra: queda como antecedente. */
async function quitarFirma(cx, id) {
  await cx.query("UPDATE public.constancia_firmas SET tipo = 'cliente_anulada' WHERE constancia_id = $1 AND tipo = 'cliente'", [id]);
  await cx.query("UPDATE public.constancias SET estado = 'borrador' WHERE id = $1", [id]);
}

// Situación del último pedido de firma de la constancia «c», para las listas.
const PEDIDO_VIVO = `(SELECT CASE WHEN f.cambio_pedido IS NOT NULL THEN 'cambio' ELSE 'esperando' END FROM public.constancia_firmas_remotas f
  WHERE f.constancia_id = c.id AND f.firmada_en IS NULL AND f.anulada_en IS NULL
    AND NOT EXISTS (SELECT 1 FROM public.constancia_firmas x WHERE x.constancia_id = c.id AND x.tipo = 'cliente' AND x.firma_svg IS NOT NULL) ORDER BY f.id DESC LIMIT 1)`;

module.exports = { asegurarTablas, contenido, firmaQueCierra, quitarFirma, hash, PEDIDO_VIVO };
