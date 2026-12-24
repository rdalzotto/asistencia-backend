// Reglas puras de las planillas de chequeo (sin base de datos): índice de
// cumplimiento, calificación, plazos sugeridos y validación de lo que envía la
// tablet. Se prueban con `npm test` (planillasService.test.js).

const RESULTADOS = ['C', 'NC', 'NA', 'NV'];
// Peso de cada ítem en el índice según su criticidad: un tractor sin antivuelco
// (crítico) pesa 3 veces lo que un espejo faltante (menor).
const PESO = { 1: 3, 2: 2, 3: 1 };
// Plazos sugeridos en días. Son criterio de EXIT, no de una norma: el informe lo aclara.
const PLAZO_DIAS = { 1: 0, 2: 30, 3: 90 };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function criticidadEfectiva(r) {
  const c = Number(r.criticidad);
  return c >= 1 && c <= 3 ? c : 2;
}

// Resume un conjunto de respuestas. Solo cuentan para el índice Cumple y No cumple;
// No aplica y No verificado se informan pero no lo afectan.
function resumir(respuestas) {
  const r = { total: 0, C: 0, NC: 0, NA: 0, NV: 0, nc_por_criticidad: { 1: 0, 2: 0, 3: 0 }, puntos: 0, puntos_max: 0 };
  for (const x of respuestas) {
    if (!RESULTADOS.includes(x.resultado)) continue;
    r.total++;
    r[x.resultado]++;
    if (x.resultado === 'C' || x.resultado === 'NC') {
      const peso = PESO[criticidadEfectiva(x)];
      r.puntos_max += peso;
      if (x.resultado === 'C') r.puntos += peso;
      else r.nc_por_criticidad[criticidadEfectiva(x)]++;
    }
  }
  r.indice = r.puntos_max ? Math.round((r.puntos / r.puntos_max) * 1000) / 10 : null;
  r.calificacion = calificar(r.indice, r.nc_por_criticidad[1]);
  return r;
}

// Con un crítico abierto la calificación nunca es mejor que "deficiente",
// aunque el porcentaje sea alto.
function calificar(indice, criticosAbiertos) {
  if (indice === null || indice === undefined) return 'sin_datos';
  if (criticosAbiertos > 0) return 'deficiente';
  if (indice >= 90) return 'satisfactorio';
  if (indice >= 75) return 'aceptable';
  return 'deficiente';
}

// respuestas con instancia_id; instancias con id, modulo_codigo, modulo_nombre, etiqueta.
function resumirRelevamiento(instancias, respuestas) {
  const porInstancia = new Map();
  for (const r of respuestas) {
    if (!porInstancia.has(r.instancia_id)) porInstancia.set(r.instancia_id, []);
    porInstancia.get(r.instancia_id).push(r);
  }
  const porModulo = new Map();
  for (const i of instancias) {
    const k = i.modulo_codigo;
    if (!porModulo.has(k)) porModulo.set(k, { modulo_codigo: k, modulo_nombre: i.modulo_nombre, instancias: 0, respuestas: [] });
    const m = porModulo.get(k);
    m.instancias++;
    m.respuestas.push(...(porInstancia.get(i.id) || []));
  }
  const modulos = [...porModulo.values()].map(m => {
    const { respuestas: rs, ...resto } = m;
    return { ...resto, ...resumir(rs) };
  });
  return { total: resumir(respuestas), modulos };
}

function sumarDias(fechaISO, dias) {
  const d = new Date(fechaISO + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

// Fecha sugerida de corrección a partir de la fecha de la visita (YYYY-MM-DD).
function plazoSugerido(criticidad, fechaVisitaISO) {
  const dias = PLAZO_DIAS[criticidad] ?? PLAZO_DIAS[2];
  return sumarDias(fechaVisitaISO, dias);
}

function esUuid(v) { return typeof v === 'string' && UUID_RE.test(v); }
const FOTOS_MAX = 20; // por ítem, módulo o seguimiento
function fotosValidas(f) { return Array.isArray(f) && f.length <= FOTOS_MAX && f.every(esUuid); }

// Valida el paquete que envía la tablet. Devuelve la lista de errores (vacía = OK).
function validarEnvio(p) {
  const errores = [];
  if (!p || typeof p !== 'object') return ['Envío vacío'];
  const rel = p.relevamiento;
  if (!rel || !esUuid(rel.id)) errores.push('Relevamiento sin id válido');
  if (rel && !rel.destino_id && !rel.establecimiento_texto) errores.push('Falta el establecimiento');
  if (rel && rel.nivel && !['B', 'A', 'C'].includes(rel.nivel)) errores.push('Nivel inválido');
  const instancias = Array.isArray(p.instancias) ? p.instancias : [];
  const idsInst = new Set();
  instancias.forEach((i, n) => {
    if (!esUuid(i.id)) errores.push(`Módulo ${n + 1}: id inválido`);
    if (!i.modulo_codigo) errores.push(`Módulo ${n + 1}: falta el código`);
    if (i.fotos && !fotosValidas(i.fotos)) errores.push(`Módulo ${n + 1}: fotos inválidas`);
    idsInst.add(i.id);
  });
  const respuestas = Array.isArray(p.respuestas) ? p.respuestas : [];
  respuestas.forEach((r, n) => {
    const q = `Respuesta ${n + 1}`;
    if (!esUuid(r.id)) errores.push(`${q}: id inválido`);
    if (!idsInst.has(r.instancia_id)) errores.push(`${q}: no pertenece a un módulo del envío`);
    if (!RESULTADOS.includes(r.resultado)) errores.push(`${q}: resultado inválido`);
    if (!r.item_texto || !String(r.item_texto).trim()) errores.push(`${q}: falta el texto del ítem`);
    if (r.resultado === 'NC' && ![1, 2, 3].includes(Number(r.criticidad))) errores.push(`${q}: un No cumple necesita criticidad`);
    if (r.fotos && !fotosValidas(r.fotos)) errores.push(`${q}: fotos inválidas`);
  });
  const segs = Array.isArray(p.seguimientos) ? p.seguimientos : [];
  segs.forEach((s, n) => {
    if (!esUuid(s.id)) errores.push(`Seguimiento ${n + 1}: id inválido`);
    if (!Number.isInteger(Number(s.accion_id))) errores.push(`Seguimiento ${n + 1}: acción inválida`);
    if (!['corregido', 'en_curso', 'sin_cambios', 'comentario'].includes(s.resultado)) errores.push(`Seguimiento ${n + 1}: resultado inválido`);
    if (s.fotos && !fotosValidas(s.fotos)) errores.push(`Seguimiento ${n + 1}: fotos inválidas`);
  });
  return errores;
}

// Cómo cambió un ítem entre la visita anterior y la actual.
// null = no comparable (falta alguno o es No aplica / No verificado).
function evolucion(antes, ahora) {
  const ok = r => r === 'C' || r === 'NC';
  if (!ok(antes) || !ok(ahora)) return null;
  if (antes === 'NC' && ahora === 'C') return 'mejoro';
  if (antes === 'C' && ahora === 'NC') return 'empeoro';
  return ahora === 'NC' ? 'sigue_nc' : 'sigue_c';
}

// Compara las respuestas de hoy con las anteriores de los MISMOS ítems.
// pares: [{ antes: {resultado, criticidad}, ahora: {resultado, criticidad} }]
// El índice de antes y el de ahora se calculan sobre los mismos ítems, para que la
// comparación sea justa aunque las visitas hayan cubierto temas distintos.
function comparar(pares) {
  const c = { comparables: 0, mejoro: 0, empeoro: 0, sigue_nc: 0, sigue_c: 0 };
  const antes = [], ahora = [];
  for (const p of pares) {
    const e = evolucion(p.antes?.resultado, p.ahora?.resultado);
    if (!e) continue;
    c.comparables++; c[e]++;
    const crit = p.ahora.criticidad ?? p.antes.criticidad;
    antes.push({ resultado: p.antes.resultado, criticidad: crit });
    ahora.push({ resultado: p.ahora.resultado, criticidad: crit });
  }
  c.indice_antes = resumir(antes).indice;
  c.indice_ahora = resumir(ahora).indice;
  return c;
}

// Qué pasa con una acción según lo verificado en una visita posterior.
function estadoTrasSeguimiento(estadoActual, resultado) {
  if (resultado === 'corregido') return 'verificada';
  if (estadoActual === 'propuesta' && resultado === 'en_curso') return 'acordada';
  return estadoActual;
}

// Texto del hallazgo para el plan de acción y los desvíos de la constancia.
function textoHallazgo(r) {
  const obs = (r.observacion || '').trim();
  return obs ? `${r.item_texto}. ${obs}` : r.item_texto;
}

// Perfil de un establecimiento tal como lo manda el sistema EXIT (CRM,
// /api/integracion/v1/establecimientos): lo pasa al formato de las
// actividades de la planilla y junta los temas (módulos) sugeridos.
// M0 (condiciones básicas) va siempre; con certificación se suma M15.
const FREC = { PERMANENTE: 'permanente', ESTACIONAL: 'estacional', EVENTUAL: 'eventual' };
function perfilDeEstablecimiento(est) {
  const acts = Array.isArray(est?.actividades) ? est.actividades : [];
  const actividades = acts.map(a => {
    const quien = [a.propia && 'personal propio', a.contratista && 'contratistas', a.tercero && 'tercero'].filter(Boolean);
    return {
      id: 'exit:' + a.codigo,
      actividad: a.nombre,
      rubro: a.rubro || null,
      modulo_codigo: (a.modulos || [])[0] || null,
      modulos: a.modulos || [],
      frecuencia: FREC[a.frecuencia] || 'permanente',
      contratista: a.contratista ? 'Sí' : null,
      quien: quien.join(' y '),
      observaciones: a.observaciones || null,
      origen: 'sistema_exit',
    };
  });
  const certificacion = est?.certificacionEstandar
    ? { estandar: est.certificacionEstandar, estado: est.certificacionEstado === 'CERTIFICADO' ? 'certificado' : 'en proceso' }
    : null;
  const sug = new Set(acts.length || certificacion ? ['M0'] : []);
  for (const a of acts) for (const m of a.modulos || []) sug.add(m);
  if (certificacion) sug.add('M15');
  return { actividades, certificacion, modulos_sugeridos: [...sug] };
}

// ── Checklists importados desde un archivo (24/12/2026) ─────────────────────
// Los checklists hechos para un cliente no van en el código: se importan desde
// un archivo y quedan en la base. Acá solo se revisa y se ordena el contenido.
const FORMATO_CHECKLIST = 'exit-checklist-v1';

function validarChecklistImportado(b) {
  const mal = error => ({ error });
  const txt = (v, max) => (v === undefined || v === null ? '' : String(v)).trim().slice(0, max);
  if (!b || b.formato !== FORMATO_CHECKLIST) return mal('El archivo no es un checklist de EXIT.');
  const rubro = txt(b.rubro, 30).toLowerCase();
  if (!/^[a-z_]+$/.test(rubro) || rubro === 'agro') return mal('El rubro del checklist no es válido.');
  if (!Array.isArray(b.modulos) || !b.modulos.length) return mal('El archivo no tiene temas.');
  if (b.modulos.length > 60) return mal('El archivo tiene demasiados temas.');
  const codigos = new Set(), modulos = [];
  for (const m of b.modulos) {
    const codigo = txt(m?.codigo, 12), nombre = txt(m?.nombre, 120);
    if (!codigo || !nombre) return mal('Hay un tema sin código o sin nombre.');
    if (codigos.has(codigo)) return mal(`El tema ${codigo} está repetido.`);
    codigos.add(codigo);
    if (!Array.isArray(m.items) || !m.items.length) return mal(`El tema ${codigo} no tiene puntos.`);
    if (m.items.length > 80) return mal(`El tema ${codigo} tiene demasiados puntos.`);
    const campos = [];
    for (const c of Array.isArray(m.campos) ? m.campos : []) {
      if (!/^[a-z_]+$/.test(txt(c?.clave, 30)) || !txt(c?.etiqueta, 120)) return mal(`El tema ${codigo} tiene un dato mal definido.`);
      if (!['texto', 'numero', 'opcion', 'si_no', 'gps'].includes(c.tipo)) return mal(`El tema ${codigo} tiene un dato de tipo desconocido.`);
      campos.push({ clave: txt(c.clave, 30), etiqueta: txt(c.etiqueta, 120), tipo: c.tipo, requerido: c.requerido === true,
        ...(c.tipo === 'opcion' ? { opciones: (c.opciones || []).map(o => txt(o, 80)).filter(Boolean) } : {}) });
    }
    if (m.repetible && !campos.some(c => c.clave === 'nombre')) return mal(`Al tema ${codigo} le falta el dato «nombre».`);
    const vistos = new Set(), items = [];
    for (const i of m.items) {
      const cod = txt(i?.codigo, 16), texto = txt(i?.texto, 400), criticidad = Number(i?.criticidad);
      if (!cod || !texto) return mal(`El tema ${codigo} tiene un punto sin código o sin texto.`);
      if (vistos.has(cod)) return mal(`El punto ${cod} está repetido.`);
      vistos.add(cod);
      if (![1, 2, 3].includes(criticidad)) return mal(`La criticidad del punto ${cod} no es válida.`);
      items.push({ codigo: cod, grupo: txt(i.grupo, 120) || null, texto, ref_normativa: txt(i.referencia, 200) || 'Buena práctica',
        tipo: ['L', 'BP', 'C'].includes(i.tipo) ? i.tipo : 'BP', criticidad, nivel: ['B', 'A', 'C'].includes(i.nivel) ? i.nivel : 'B',
        medida_sugerida: txt(i.medida, 400) || null, foto_obligatoria_nc: criticidad === 1, orden: items.length });
    }
    modulos.push({ codigo, nombre, descripcion: txt(m.descripcion, 400) || null, repetible: m.repetible === true,
      orden: Number.isInteger(m.orden) ? m.orden : 500 + modulos.length, campos, items });
  }
  const plantillas = [], pcods = new Set();
  for (const p of Array.isArray(b.plantillas) ? b.plantillas : []) {
    const codigo = txt(p?.codigo, 12), nombre = txt(p?.nombre, 120);
    if (!codigo || !nombre || pcods.has(codigo)) return mal('Hay una recorrida sin código, sin nombre o repetida.');
    pcods.add(codigo);
    const falta = (p.modulos || []).find(c => !codigos.has(c));
    if (falta || !(p.modulos || []).length) return mal(`La recorrida ${codigo} usa un tema que no está en el archivo.`);
    plantillas.push({ codigo, nombre, descripcion: txt(p.descripcion, 400) || null, nivel: ['B', 'A', 'C'].includes(p.nivel) ? p.nivel : 'B', modulos: [...new Set(p.modulos)] });
  }
  return { datos: { rubro, modulos, plantillas } };
}

module.exports = {
  FORMATO_CHECKLIST, validarChecklistImportado,
  perfilDeEstablecimiento,
  RESULTADOS, PESO, PLAZO_DIAS,
  resumir, calificar, resumirRelevamiento, plazoSugerido, validarEnvio,
  estadoTrasSeguimiento, textoHallazgo, esUuid, evolucion, comparar,
};
