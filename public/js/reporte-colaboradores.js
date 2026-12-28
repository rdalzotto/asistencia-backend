// ── REPORTE MENSUAL Y ANUAL de las visitas informadas por colaboradores (28/12/2026) ──
// El cálculo es puro (se prueba en Node); el PDF se dibuja con jsPDF, con membrete.
// Se cuenta lo archivado; lo devuelto o reemplazado por una versión corregida, no.
(function (raiz) {
  'use strict';
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const corto = t => String(t || '').split(':')[0].trim();
  const pct = (c, nc) => (c + nc ? Math.round((c / (c + nc)) * 100) : null);
  const dos = n => String(n).padStart(2, '0');

  // tipo 'mes' | 'anio'. Devuelve el período y el anterior, en fechas AAAA-MM-DD.
  function periodo(tipo, anio, mes) {
    if (tipo === 'anio') return { tipo, anio, desde: `${anio}-01-01`, hasta: `${anio}-12-31`, antesDesde: `${anio - 1}-01-01`, antesHasta: `${anio - 1}-12-31`, titulo: `Año ${anio}`, antes: `año ${anio - 1}` };
    const fin = (a, m) => `${a}-${dos(m)}-${dos(new Date(Date.UTC(a, m, 0)).getUTCDate())}`;
    const [pa, pm] = mes === 1 ? [anio - 1, 12] : [anio, mes - 1];
    return { tipo, anio, mes, desde: `${anio}-${dos(mes)}-01`, hasta: fin(anio, mes), antesDesde: `${pa}-${dos(pm)}-01`, antesHasta: fin(pa, pm), titulo: MESES[mes - 1][0].toUpperCase() + MESES[mes - 1].slice(1) + ' ' + anio, antes: MESES[pm - 1] + (pa === anio ? '' : ' ' + pa) };
  }

  // Un «no cumple» que Dirección marcó «No corresponde» pasa a no aplicar.
  function puntosDe(i) {
    const fuera = new Set((i.datos.desvios || []).filter(d => d.estado === 'NO_CORRESPONDE').map(d => norm(d.tema) + '|' + norm(d.texto)));
    return (i.temas || []).flatMap(t => t.puntos.map(p => ({ tema: corto(t.tema), texto: p.texto, critico: p.critico, resultado: p.resultado === 'NC' && fuera.has(norm(t.tema) + '|' + norm(p.texto)) ? 'NA' : p.resultado })));
  }
  function contar(lista, etiqueta) {
    const m = new Map();
    for (const x of lista) for (const e of [].concat(etiqueta(x) ?? [])) if (e) { const k = norm(e); if (!m.has(k)) m.set(k, { nombre: e, n: 0 }); m.get(k).n++; }
    return [...m.values()].sort((a, b) => b.n - a.n || a.nombre.localeCompare(b.nombre, 'es', { numeric: true }));
  }
  function totales(informes) {
    const puntos = informes.flatMap(puntosDe), c = puntos.filter(p => p.resultado === 'C').length, nc = puntos.filter(p => p.resultado === 'NC').length;
    const desvios = informes.flatMap(i => (i.datos.desvios || []).filter(d => d.estado !== 'NO_CORRESPONDE').map(d => ({ ...d, informe: i })));
    return { visitas: informes.length, dias: new Set(informes.map(i => i.fecha)).size, cumple: c, no_cumple: nc, pct: pct(c, nc), desvios: desvios.length,
      criticos: desvios.filter(d => d.critico).length, pendientes: desvios.filter(d => d.estado === 'PENDIENTE').length, criticosPendientes: desvios.filter(d => d.critico && d.estado === 'PENDIENTE').length, _puntos: puntos, _desvios: desvios };
  }
  function resumir(todos, per) {
    const en = (a, b) => todos.filter(i => i.fecha >= a && i.fecha <= b).sort((x, y) => (x.fecha + (x.datos.hora || '')).localeCompare(y.fecha + (y.datos.hora || '')));
    const actual = en(per.desde, per.hasta), { _puntos, _desvios, ...tot } = totales(actual), { _puntos: _p, _desvios: _d, ...antes } = totales(en(per.antesDesde, per.antesHasta));
    const temas = new Map();
    for (const p of _puntos) { if (!temas.has(p.tema)) temas.set(p.tema, { nombre: p.tema, c: 0, nc: 0 }); if (p.resultado === 'C') temas.get(p.tema).c++; if (p.resultado === 'NC') temas.get(p.tema).nc++; }
    const rep = new Map();
    for (const d of _desvios) { const k = norm(d.texto); if (!rep.has(k)) rep.set(k, { nombre: d.texto, tema: corto(d.tema), critico: false, n: 0, pendientes: 0 }); const r = rep.get(k); r.n++; r.critico = r.critico || d.critico; if (d.estado === 'PENDIENTE') r.pendientes++; }
    return {
      periodo: per, total: tot, antes: antes.visitas ? antes : null,
      auditores: contar(actual, i => i.auditor).map(x => x.nombre),
      tipos: contar(actual, i => i.datos.tipo), sectores: contar(actual, i => i.datos.sector || 'Sin indicar'), moviles: contar(actual, i => i.datos.moviles),
      temas: [...temas.values()].map(t => ({ ...t, pct: pct(t.c, t.nc) })), repetidos: [...rep.values()].sort((a, b) => b.n - a.n || b.critico - a.critico),
      criticos: _desvios.filter(d => d.critico && d.estado === 'PENDIENTE').map(d => ({ fecha: d.informe.fecha, lugar: d.informe.datos.direccion, sector: d.informe.datos.sector, texto: d.texto, detalle: [d.observacion, d.accion && 'Acción: ' + d.accion].filter(Boolean).join('. ') })),
      visitas: actual.map(i => { const t = totales([i]); return { id: i.id, fecha: i.fecha, hora: i.datos.hora, tipo: i.datos.tipo, sector: i.datos.sector, direccion: i.datos.direccion, moviles: i.datos.moviles || [], pct: t.pct, desvios: t.desvios, criticos: t.criticos, lat: i.lat, lng: i.lng }; }),
      meses: per.tipo === 'anio' ? MESES.map((m, k) => { const x = totales(actual.filter(i => Number(i.fecha.slice(5, 7)) === k + 1)); return { nombre: m.slice(0, 3), visitas: x.visitas, pct: x.pct, desvios: x.desvios }; }) : null,
      sinPlanilla: actual.filter(i => !(i.temas || []).length).length, sinSector: actual.filter(i => !i.datos.sector).length,
    };
  }

  // ── PDF ──
  function pdf(jsPDF, r, { empresa, logoExit, logoCliente } = {}) {
    const d = new jsPDF({ unit: 'mm', format: 'a4' }), W = 210, H = 297, M = 15, A = W - 2 * M;
    const TINTA = [28, 39, 51], GRIS = [90, 104, 117], LINEA = [217, 224, 230], VERDE = [10, 127, 58], PISTA = [232, 238, 234], ROJO = [170, 30, 20];
    // Las fuentes del PDF no tienen todos los signos: lo que falta se reemplaza.
    const t = s => String(s ?? '').replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/[–—]/g, '-').replace(/[^\x20-\xFF\n]/g, '');
    let y = 0;
    const letra = (tam, peso = 'normal', color = TINTA) => { d.setFont('helvetica', peso); d.setFontSize(tam); d.setTextColor(...color); };
    const imagen = (src, x, yy, w, h, der) => { try { const p = d.getImageProperties(src), k = Math.min(w / p.width, h / p.height), iw = p.width * k, ih = p.height * k; d.addImage(src, p.fileType, der ? x - iw : x, yy + (h - ih) / 2, iw, ih); } catch (e) { /* sin logo */ } };
    function cabeza() { if (logoExit) imagen(logoExit, M, 10, 100, 14); if (logoCliente) imagen(logoCliente, W - M, 8, 32, 18, true); d.setDrawColor(...VERDE); d.setLineWidth(0.6); d.line(M, 28, W - M, 28); y = 36; }
    const lugar = h => { if (y + h > H - 20) { d.addPage(); cabeza(); } };
    const titulo = (s, nota, h = 24) => { lugar(h); y += 4; letra(12, 'bold'); d.text(t(s), M, y); y += 5; if (nota) { letra(8.5, 'normal', GRIS); const l = d.splitTextToSize(t(nota), A); d.text(l, M, y); y += l.length * 3.8 + 0.8; } y += 1; };
    // Barras horizontales: una sola serie, con su valor escrito al lado.
    function barras(filas, max, valor, x = M, ancho = A, etiqueta = 62) {
      const largo = ancho - etiqueta - 30;
      for (const f of filas) {
        letra(9); const l = d.splitTextToSize(t(f.nombre), etiqueta - 3).slice(0, 2), alto = Math.max(6.4, l.length * 3.8 + 2);
        lugar(alto); letra(9); d.text(l, x, y + 1); // si cambió de hoja, y ya es la nueva
        const v = f.v ?? f.n;
        d.setFillColor(...PISTA); d.rect(x + etiqueta, y - 2, largo, 3.6, 'F');
        if (v) { d.setFillColor(...VERDE); const w = Math.max(1.2, largo * v / max); d.roundedRect(x + etiqueta, y - 2, w, 3.6, Math.min(0.9, w / 2), 0.9, 'F'); d.rect(x + etiqueta, y - 2, Math.min(0.9, w / 2), 3.6, 'F'); }
        letra(9, 'bold'); d.text(t(valor(f)), x + etiqueta + largo + 2.5, y + 1); y += alto;
      }
      y += 2;
    }
    function tabla(cols, filas) {
      const xs = []; cols.reduce((x, c) => (xs.push(x), x + c.w), M);
      const cab = () => { d.setFillColor(238, 242, 245); d.rect(M, y - 4, A, 6.4, 'F'); letra(8, 'bold'); cols.forEach((c, k) => d.text(t(c.t), c.der ? xs[k] + c.w - 2 : xs[k] + 1.5, y, { align: c.der ? 'right' : 'left' })); y += 6.2; };
      lugar(20); cab();
      for (const f of filas) {
        letra(8.3); const cel = cols.map((c, k) => d.splitTextToSize(t(f[k]), c.w - 3)), alto = Math.max(...cel.map(c => c.length)) * 3.6 + 2.2;
        if (y + alto > H - 20) { d.addPage(); cabeza(); y += 2; cab(); }
        cel.forEach((c, k) => { const mal = cols[k].rojo?.(f); letra(8.3, mal ? 'bold' : 'normal', mal ? ROJO : TINTA); d.text(c, cols[k].der ? xs[k] + cols[k].w - 2 : xs[k] + 1.5, y, { align: cols[k].der ? 'right' : 'left' }); });
        y += alto; d.setDrawColor(...LINEA); d.setLineWidth(0.2); d.line(M, y - 3.6, W - M, y - 3.6);
      }
      y += 2;
    }
    const f = s => s.split('-').reverse().join('/'), T = r.total, B = r.antes, es = (n, s, p = s + 's') => `${n} ${n === 1 ? s : p}`;

    cabeza();
    letra(17, 'bold'); d.text(t(r.periodo.tipo === 'anio' ? 'Resumen anual de visitas de seguridad' : 'Reporte mensual de visitas de seguridad'), M, y); y += 6.5;
    letra(10.5, 'normal', GRIS); for (const s of [[empresa, r.periodo.titulo].filter(Boolean).join(' · '), r.auditores.length ? 'Visitas realizadas por ' + r.auditores.join(', ') : ''].filter(Boolean)) { const l = d.splitTextToSize(t(s), A); d.text(l, M, y); y += l.length * 4.8; } y += 3;

    // Números principales, con el período anterior como referencia.
    const dif = (a, b, u = '') => b == null || a == null ? '' : a === b ? 'Igual que en ' + r.periodo.antes : `${b}${u} en ${r.periodo.antes}`;
    const num = [[T.visitas, 'visitas', B ? dif(T.visitas, B.visitas) : `en ${es(T.dias, 'día')}`], [T.pct == null ? '-' : T.pct + ' %', 'de cumplimiento', B ? dif(T.pct, B.pct, ' %') : ''], [T.desvios, T.desvios === 1 ? 'desvío' : 'desvíos', `${es(T.criticos, 'crítico')}`], [T.pendientes, 'sin corregir', `${es(T.criticosPendientes, 'crítico')}`]];
    num.forEach(([n, a, b], k) => { const x = M + k * (A / 4); if (k) { d.setDrawColor(...LINEA); d.setLineWidth(0.3); d.line(x - 3, y, x - 3, y + 17); } letra(20, 'bold', k === 3 && T.criticosPendientes ? ROJO : TINTA); d.text(t(n), x, y + 7); letra(9); d.text(t(a), x, y + 12); letra(8, 'normal', GRIS); d.text(t(b), x, y + 16.2); });
    y += 24;
    if (!T.visitas) { letra(10); d.text('No hay visitas archivadas en este período.', M, y); }
    else {
      if (r.meses) {
        const con = r.meses.map((m, k) => ({ ...m, k })), max = Math.max(...con.map(m => m.visitas), 1);
        titulo('Mes a mes', 'Visitas por mes. Debajo, el cumplimiento de cada mes.', 58); const alto = 26, paso = A / 12, base = y + alto + 2;
        for (const m of con) { const x = M + m.k * paso, h = alto * m.visitas / max, w = paso - 5; if (h) { d.setFillColor(...VERDE); const rad = Math.min(1, h / 2); d.roundedRect(x + 2.5, base - h, w, h, rad, rad, 'F'); d.rect(x + 2.5, base - Math.min(rad, h / 2), w, Math.min(rad, h / 2), 'F'); letra(8.5, 'bold'); d.text(String(m.visitas), x + paso / 2, base - h - 1.5, { align: 'center' }); } letra(8.5, 'normal', GRIS); d.text(m.nombre, x + paso / 2, base + 4.5, { align: 'center' }); letra(8.5); d.text(m.pct == null ? '-' : m.pct + ' %', x + paso / 2, base + 9, { align: 'center' }); }
        d.setDrawColor(...LINEA); d.setLineWidth(0.3); d.line(M, base, W - M, base); y = base + 14;
      }
      const junto = v => Math.min(200, 16 + v.length * 8); // el título y sus barras, en la misma hoja
      const mv = v => Math.max(...v.map(x => x.n));
      titulo('Tipo de trabajo visitado', '', junto(r.tipos)); barras(r.tipos, mv(r.tipos), x => es(x.n, 'visita'));
      titulo('Sector visitado', '', junto(r.sectores)); barras(r.sectores, mv(r.sectores), x => es(x.n, 'visita'));
      const tm = r.temas.filter(x => x.pct != null);
      if (tm.length) { titulo('Cumplimiento por tema', 'Puntos que cumplen sobre los que se pudieron verificar. Los que no aplican no se cuentan.', junto(tm)); barras(tm.map(x => ({ ...x, v: x.pct })), 100, x => `${x.pct} %  (${x.c} de ${x.c + x.nc})`); }
      if (r.criticos.length) { titulo('Desvíos críticos sin corregir'); tabla([{ t: 'Fecha', w: 20 }, { t: 'Lugar', w: 50 }, { t: 'Desvío', w: 60 }, { t: 'Detalle', w: 50 }], r.criticos.map(c => [f(c.fecha), [c.sector, c.lugar].filter(Boolean).join(' - '), c.texto, c.detalle || 'Sin detalle'])); }
      if (r.repetidos.length) { const top = r.repetidos.slice(0, 10); titulo('Desvíos más frecuentes', r.repetidos.length > 10 ? `Los 10 primeros de ${r.repetidos.length}.` : ''); tabla([{ t: 'Desvío', w: 92 }, { t: 'Tema', w: 42 }, { t: 'Veces', w: 18, der: true }, { t: 'Sin corregir', w: 28, der: true }], top.map(x => [(x.critico ? 'Crítico: ' : '') + x.nombre, x.tema, x.n, x.pendientes])); }
      titulo('Detalle de las visitas', '', 30); tabla([{ t: 'Fecha', w: 20 }, { t: 'Tipo de trabajo', w: 45 }, { t: 'Sector', w: 27 }, { t: 'Dirección', w: 41 }, { t: 'Móvil', w: 17 }, { t: 'Cumpl.', w: 14, der: true }, { t: 'Desvíos', w: 16, der: true }],
        r.visitas.map(v => [f(v.fecha), v.tipo, v.sector || 'Sin indicar', v.direccion || '-', v.moviles.join(', ') || '-', v.pct == null ? '-' : v.pct + ' %', v.desvios]));
      if (r.sinPlanilla) { lugar(8); letra(8.5, 'normal', GRIS); d.text(t(`${es(r.sinPlanilla, 'visita')} sin planilla legible: se ${r.sinPlanilla === 1 ? 'cuenta' : 'cuentan'} como visita, pero no en el cumplimiento.`), M, y); }
    }
    const n = d.internal.getNumberOfPages();
    for (let k = 1; k <= n; k++) { d.setPage(k); letra(7.5, 'normal', GRIS); d.text(t(`EXIT S.A. · Elaborado a partir de los informes de visita archivados · ${new Date().toLocaleDateString('es-AR')}`), M, H - 10); d.text(`Página ${k} de ${n}`, W - M, H - 10, { align: 'right' }); }
    return d;
  }

  const publico = { MESES, periodo, resumir, pdf };
  if (typeof module !== 'undefined' && module.exports) { module.exports = publico; return; }

  // ── Pantalla ──
  const esc = s => escHtml(String(s ?? '')), CAMPO = 'padding:9px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg3);color:var(--text);font-family:var(--font);font-size:14px;max-width:100%';
  let F = null, datos = null, url = null, vuelta = 0;
  async function abrir() {
    const hoy = new Date();
    F = { tipo: 'mes', anio: hoy.getFullYear(), mes: hoy.getMonth() + 1, cliente: '', auditor: '' };
    let e = document.getElementById('modal-reporte-ext');
    if (!e) { e = document.createElement('div'); e.id = 'modal-reporte-ext'; e.style.cssText = 'position:fixed;inset:0;z-index:391;background:var(--bg);display:flex;flex-direction:column'; document.body.appendChild(e); }
    e.innerHTML = `<div style="display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--border);background:var(--bg2)"><button type="button" class="btn btn-secondary btn-sm" id="rc-volver" aria-label="Volver">←</button><b style="font-size:16px">Reporte de visitas de colaboradores</b></div>
      <div id="rc-filtros" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border)"></div><div id="rc-cuerpo" style="flex:1;min-height:0;overflow-y:auto" aria-live="polite"></div>`;
    e.querySelector('#rc-volver').onclick = cerrar;
    e.querySelector('#rc-filtros').onchange = ev => { const k = ev.target.dataset.f; F[k] = k === 'anio' || k === 'mes' ? Number(ev.target.value) : ev.target.value; cargar(k !== 'cliente' && k !== 'auditor'); };
    try { await Establecimientos.cargar(); } catch (x) { /* sin logo del cliente */ }
    await cargar(true);
  }
  function cerrar() { if (url) URL.revokeObjectURL(url); url = null; vuelta++; document.getElementById('modal-reporte-ext')?.remove(); }
  function filtros(clientes, auditores) {
    const op = (v, t, s) => `<option value="${esc(v)}" ${String(v) === String(s) ? 'selected' : ''}>${esc(t)}</option>`, a = new Date().getFullYear();
    document.getElementById('rc-filtros').innerHTML = `<select data-f="tipo" aria-label="Período" style="${CAMPO}">${op('mes', 'Mensual', F.tipo)}${op('anio', 'Anual', F.tipo)}</select>
      ${F.tipo === 'mes' ? `<select data-f="mes" aria-label="Mes" style="${CAMPO}">${MESES.map((m, k) => op(k + 1, m, F.mes)).join('')}</select>` : ''}<select data-f="anio" aria-label="Año" style="${CAMPO}">${[a, a - 1, a - 2].map(x => op(x, x, F.anio)).join('')}</select>
      ${clientes.length > 1 ? `<select data-f="cliente" aria-label="Cliente" style="${CAMPO}">${op('', 'Todos los clientes', F.cliente)}${clientes.map(c => op(c.id, c.nombre, F.cliente)).join('')}</select>` : ''}
      ${auditores.length > 1 ? `<select data-f="auditor" aria-label="Colaborador" style="${CAMPO}">${op('', 'Todos los colaboradores', F.auditor)}${auditores.map(c => op(c, c, F.auditor)).join('')}</select>` : ''}
      ${url ? '<button type="button" class="btn btn-primary btn-sm" id="rc-bajar">⬇ Descargar PDF</button>' : ''}`;
  }
  async function cargar(pedir) {
    const yo = ++vuelta, cuerpo = document.getElementById('rc-cuerpo'), per = periodo(F.tipo, F.anio, F.mes);
    try {
      if (pedir) { if (!datos) cuerpo.innerHTML = '<p style="padding:16px">Cargando…</p>'; datos = await api(`/informes-externos/reporte?desde=${per.antesDesde}&hasta=${per.hasta}`); }
      if (yo !== vuelta) return;
      const clientes = [...new Map(datos.filter(i => i.cliente_id).map(i => [i.cliente_id, { id: i.cliente_id, nombre: i.cliente || 'Sin nombre' }])).values()], auditores = [...new Set(datos.map(i => i.auditor).filter(Boolean))].sort();
      if (!clientes.some(c => c.id === F.cliente)) F.cliente = ''; if (!auditores.includes(F.auditor)) F.auditor = '';
      const unico = F.cliente || (clientes.length === 1 && datos.every(i => i.cliente_id) ? clientes[0].id : '');
      const r = resumir(datos.filter(i => (!F.cliente || i.cliente_id === F.cliente) && (!F.auditor || i.auditor === F.auditor)), per);
      const g = Establecimientos.grupos().find(x => x.clienteId === unico), logo = g && (_destinosCache || []).find(x => x.logo_url && g.items.some(i => i.id === x.id))?.logo_url;
      const empresa = clientes.find(c => c.id === unico)?.nombre || (clientes.length > 1 ? 'Todos los clientes' : '');
      if (url) URL.revokeObjectURL(url); url = null;
      if (!r.total.visitas) { filtros(clientes, auditores); cuerpo.innerHTML = `<p style="padding:16px;color:var(--text2)">No hay informes archivados en ${esc(per.tipo === 'anio' ? per.anio : per.titulo.toLowerCase())}.</p>`; return; }
      const doc = pdf(window.jspdf.jsPDF, r, { empresa, logoExit: EXIT_LOGO_ACTUAL || EXIT_LOGO_DEFAULT, logoCliente: logo });
      url = URL.createObjectURL(doc.output('blob'));
      filtros(clientes, auditores);
      const nombre = ['Reporte de visitas', per.titulo, empresa].filter(Boolean).join(' - ').replace(/[\\/:*?"<>|]/g, '').slice(0, 120) + '.pdf';
      document.getElementById('rc-bajar').onclick = () => doc.save(nombre);
      const aviso = r.sinSector ? `<div style="padding:10px 16px;font-size:13px;color:var(--orange)">${r.sinSector} visita${r.sinSector > 1 ? 's' : ''} sin sector. Podés completarlo abriendo el informe.</div>` : '';
      if (innerWidth >= 900) { cuerpo.style.cssText = 'flex:1;min-height:0;display:flex;flex-direction:column'; cuerpo.innerHTML = aviso + `<iframe src="${url}#navpanes=0&view=FitH" title="Reporte" style="flex:1;border:0;background:#fff"></iframe>`; }
      else cuerpo.innerHTML = aviso + `<div style="padding:16px"><div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">${[[r.total.visitas, 'visitas'], [r.total.pct == null ? '—' : r.total.pct + ' %', 'de cumplimiento'], [r.total.desvios, 'desvíos'], [r.total.criticosPendientes, 'críticos sin corregir']].map(([n, x]) => `<div style="background:var(--bg2);border-radius:12px;padding:14px"><b style="font-size:24px">${n}</b><div style="font-size:13px;color:var(--text2)">${x}</div></div>`).join('')}</div><a class="btn btn-secondary" href="${url}" target="_blank" rel="noopener" style="display:block;text-align:center;margin-top:14px;text-decoration:none">📄 Ver el reporte completo</a></div>`;
    } catch (e) { if (yo === vuelta && cuerpo) cuerpo.innerHTML = `<p style="padding:16px">${esc(esErrorDeConexion(e) ? 'Sin señal: el reporte necesita conexión.' : e.message)}</p>`; }
  }
  raiz.ReporteColaboradores = { ...publico, abrir };
})(typeof window !== 'undefined' ? window : globalThis);
