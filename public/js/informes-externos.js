// ── INFORMES DE COLABORADORES EXTERNOS: archivo directo y revisión opcional (28/12/2026, pedido de Rogelio) ──
(function (global) {
  'use strict';
  const L = global.Lugares, esc = s => escHtml(String(s ?? ''));
  const CAMPO = 'width:100%;box-sizing:border-box;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg3);color:var(--text);font-family:var(--font);font-size:15px';
  const fecha = f => f ? f.slice(0, 10).split('-').reverse().join('/') : 'sin fecha';
  const ESTADO = { VALIDADO: ['Archivados', '--green'], RECIBIDO: ['Para completar', '--orange'], RECHAZADO: ['Devueltos', '--red'] };
  let lista = [], accesos = [], filtro = 'VALIDADO', X = null, urlPdf = null, clave = null;

  function caja(html) {
    let d = document.getElementById('modal-informes-ext');
    if (!d) {
      d = document.createElement('div');
      d.id = 'modal-informes-ext';
      d.style.cssText = 'position:fixed;inset:0;z-index:390;background:var(--bg);display:flex;flex-direction:column';
      d.onclick = tocar;
      document.body.appendChild(d);
    }
    d.innerHTML = html;
    return d;
  }
  const cabeza = (titulo, sub, volver) => `<div style="display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid var(--border);background:var(--bg2)"><button type="button" class="btn btn-secondary btn-sm" data-ie="${volver}" aria-label="Volver">←</button><div style="min-width:0"><b style="font-size:16px">${esc(titulo)}</b><div style="font-size:12px;color:var(--text2)">${esc(sub)}</div></div></div>`;
  const soltarPdf = () => { if (urlPdf) URL.revokeObjectURL(urlPdf); urlPdf = null; };
  function cerrar() { soltarPdf(); clave = null; X = null; document.getElementById('modal-informes-ext')?.remove(); }

  async function abrir() {
    caja(cabeza('Informes de colaboradores', 'Cargando…', 'cerrar'));
    try { [lista, accesos] = await Promise.all([api('/informes-externos'), api('/informes-externos/accesos')]); pintarLista(); }
    catch (e) { caja(cabeza('Informes de colaboradores', esErrorDeConexion(e) ? 'Sin señal: esta pantalla necesita conexión.' : e.message, 'cerrar')); }
  }

  function pintarLista() {
    X = null; soltarPdf();
    const n = k => lista.filter(i => i.estado === k).length;
    const filas = lista.filter(i => i.estado === filtro);
    caja(cabeza('Informes de colaboradores', 'Se leen y se archivan solos. Podés abrir y revisar el que quieras.', 'cerrar') + `<div style="overflow-y:auto;flex:1;padding:16px"><div style="max-width:760px;margin:0 auto">
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">${Object.entries(ESTADO).map(([k, [t]]) => `<button type="button" class="btn btn-sm ${filtro === k ? 'btn-primary' : 'btn-secondary'}" data-ie="filtro" data-v="${k}" aria-pressed="${filtro === k}">${t} (${n(k)})</button>`).join('')}
        <button type="button" class="btn btn-secondary btn-sm" data-ie="reporte">📊 Reporte mensual y anual</button><label class="btn btn-secondary btn-sm" style="cursor:pointer">+ Subir PDF<input type="file" accept="application/pdf,.pdf" multiple hidden id="ie-subir"></label></div>
      ${filas.map(i => {
        const des = (i.desvios || []).filter(d => d.estado !== 'NO_CORRESPONDE'), crit = des.filter(d => d.critico).length, pend = des.filter(d => d.estado === 'PENDIENTE').length;
        return `<button type="button" data-ie="ver" data-id="${i.id}" style="display:block;width:100%;text-align:left;background:var(--bg2);border:1px solid var(--border);border-radius:12px;padding:12px 14px;margin-bottom:8px;color:var(--text);font-family:var(--font);cursor:pointer">
          <span style="display:flex;justify-content:space-between;gap:8px;font-size:14px;font-weight:600"><span>${esc(fecha(i.fecha))} · ${esc(i.tipo || i.nombre_archivo || 'Informe sin leer')}</span>${i.total?.pct != null ? `<span>${i.total.pct} %</span>` : ''}</span>
          <span style="display:block;font-size:13px;margin:4px 0">${esc([i.sector, i.direccion].filter(Boolean).join(' · ') || 'Lugar sin leer')}</span>
          <span style="font-size:12px;color:var(--text2)">${esc(i.auditor || i.acceso || '')}${des.length ? ` · ${des.length} desvío${des.length > 1 ? 's' : ''}${crit ? `, ${crit} crítico${crit > 1 ? 's' : ''}` : ''}` : ''}${pend ? ` · <b style="color:var(--orange)">${pend} sin corregir</b>` : ''}${i.reemplaza_a && i.estado === 'RECIBIDO' ? ' · versión corregida de otro' : ''}${i.avisos && i.estado === 'RECIBIDO' ? ` · <b style="color:var(--orange)">${i.avisos} para revisar</b>` : ''}${i.estado === 'VALIDADO' ? i.archivado ? i.revisado ? ' · ✓ revisado' : '' : ' · <b style="color:var(--orange)">falta archivar, se reintenta solo</b>' : ''}</span></button>`;
      }).join('') || '<p style="color:var(--text2);padding:20px 0">No hay informes en esta lista.</p>'}
      <div style="border-top:1px solid var(--border);margin-top:20px;padding-top:16px"><b>Enlaces para subir informes</b>
        <p style="font-size:13px;color:var(--text2);margin:4px 0 10px">Cada colaborador entra con su enlace, sin usuario, y ve solo lo que subió.</p>
        ${clave ? `<div style="border:1px solid var(--accent);border-radius:12px;padding:12px;margin-bottom:10px"><div style="font-size:13px;margin-bottom:8px">Enlace de <b>${esc(clave.nombre)}</b>. Copialo ahora: por seguridad no se vuelve a mostrar.</div><input readonly aria-label="Enlace" value="${esc(location.origin + '/informes.html#' + clave.clave)}" style="${CAMPO};font-size:13px"><button type="button" class="btn btn-primary btn-sm" data-ie="copiar" style="margin-top:8px">Copiar enlace</button></div>` : ''}
        ${accesos.map(a => `<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;background:var(--bg2);border-radius:10px;padding:10px 12px;margin-bottom:6px"><span style="flex:1;font-size:14px;min-width:160px">${esc(a.nombre)}<span style="display:block;font-size:12px;color:var(--text2)">${a.ultimo_uso ? 'Último ingreso: ' + new Date(a.ultimo_uso).toLocaleDateString('es-AR') : 'Todavía no entró'}</span></span><button type="button" class="btn btn-secondary btn-sm" data-ie="renovar" data-id="${a.id}">Enlace nuevo</button><button type="button" class="btn btn-secondary btn-sm" data-ie="baja" data-id="${a.id}">Dar de baja</button></div>`).join('')}
        <div style="display:flex;gap:8px;margin-top:10px"><input type="text" id="ie-nombre" maxlength="80" aria-label="Nombre del colaborador" placeholder="Nombre del colaborador" style="${CAMPO}"><button type="button" class="btn btn-secondary btn-sm" data-ie="crear">Crear enlace</button></div></div></div></div>`);
    document.getElementById('ie-subir').onchange = e => subir([...e.target.files]);
  }

  async function subir(fs) {
    let nuevos = 0, repetidos = 0; const mal = [];
    for (const f of fs) {
      toast(`Subiendo ${nuevos + repetidos + mal.length + 1} de ${fs.length}…`, 'info');
      try { const r = await api('/informes-externos', { method: 'POST', body: f, espera: 180000, headers: { 'Content-Type': 'application/pdf', 'X-Nombre': encodeURIComponent(f.name.slice(0, 150)) } }); r.repetido ? repetidos++ : nuevos++; }
      catch (e) { mal.push(f.name + ': ' + e.message); }
    }
    await abrir();
    toast([`${nuevos} cargado${nuevos === 1 ? '' : 's'}`, repetidos && `${repetidos} ya estaba${repetidos > 1 ? 'n' : ''}`, ...mal].filter(Boolean).join(' · '), mal.length ? 'error' : 'success', 6000);
  }

  // Cliente del informe: por el nombre del comitente, sin acentos ni forma jurídica.
  function grupoDe(comitente, destinoId) {
    const pal = t => L.sinAcentos(t || '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(p => p.length > 3 && !/^(limitada|ltda|otros|srl)$/.test(p));
    const c = pal(comitente), gs = Establecimientos.grupos();
    if (destinoId) { const g = Establecimientos.grupoDe(destinoId); if (g) return g; }
    return c.length ? gs.find(g => { const n = pal(g.nombre); return n.length > 1 && n.every(p => c.includes(p)); }) || null : null;
  }

  async function ver(id) {
    caja(cabeza('Informe', 'Cargando…', 'lista'));
    try {
      await Establecimientos.cargar();
      const i = await api('/informes-externos/' + id);
      const r = await fetch(API + '/informes-externos/' + id + '/pdf', { headers: { Authorization: 'Bearer ' + STATE.token } });
      if (!r.ok) throw Error('No se pudo abrir el PDF');
      soltarPdf(); urlPdf = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: 'application/pdf' }));
      const d = i.datos || i.leido;
      X = { i, d: { ...d, moviles: d.moviles || [], desvios: (d.desvios || []).map(x => ({ ...x, estado: x.estado || (/corregid|solucionad|resuelt/i.test(x.accion || '') && !/no (se |fue |pudo )?(corregid|solucionad|resuelt|corrigi)/i.test(x.accion) ? 'CORREGIDO' : '') })) }, g: grupoDe(i.leido.comitente, i.destino_id), destino: i.destino_id || null };
      // El móvil ya conocido propone el sector.
      if (X.g && !X.d.sector) {
        const conocidos = L.movilesDe((_destinosCache || []).filter(x => X.g.items.some(y => y.id === x.id)));
        const m = X.d.moviles.map(n => conocidos.find(c => c.numero.toLowerCase() === n.toLowerCase())).find(c => c?.sector && c.destino_id);
        if (m) { X.d.sector = m.sector; X.destino = m.destino_id; X.propuesto = m.numero; }
      }
      pintarInforme();
    } catch (e) { caja(cabeza('Informe', e.message, 'lista')); }
  }

  const campo = (k, rot, extra = '') => `<label style="display:block;font-size:12px;color:var(--text2);margin-bottom:10px">${rot}<input data-c="${k}" value="${esc(Array.isArray(X.d[k]) ? X.d[k].join(' / ') : X.d[k])}" ${extra} style="${CAMPO};margin-top:4px"></label>`;
  function opcionesLugar() {
    const gs = X.g ? [X.g] : Establecimientos.grupos(), v = (id, s) => id + '|' + (s || ''), act = v(X.destino, X.d.sector);
    return `<option value="">${X.i.cliente_id ? 'Sin indicar' : 'Elegí…'}</option>` + gs.map(g => g.items.map(it => {
      const ops = [...it.sectores.map(s => [v(it.id, s), s]), [v(it.id, ''), 'Sin indicar el sector']];
      return `<optgroup label="${esc((X.g ? '' : g.nombre + ' · ') + it.corto)}">${ops.map(([k, t]) => `<option value="${esc(k)}" ${k === act ? 'selected' : ''}>${esc(t)}</option>`).join('')}</optgroup>`;
    }).join('')).join('');
  }
  function pintarInforme() {
    const { i, d } = X, l = i.leido, abierto = true, completar = i.estado === 'RECIBIDO', patente = d.moviles.some(m => !/^\d{1,4}$/.test(m));
    const ancho = innerWidth >= 900;
    const aviso = (t, c = '--orange') => `<div style="border:1px solid var(${c});border-radius:10px;padding:10px 12px;margin-bottom:10px;font-size:13px">${t}</div>`;
    caja(cabeza(l.tipo || i.nombre_archivo || 'Informe', [fecha(d.fecha), d.hora, l.auditor].filter(Boolean).join(' · '), 'lista') + `<div style="flex:1;display:flex;min-height:0">
      ${ancho ? `<iframe src="${urlPdf}#navpanes=0&view=FitH" title="PDF del informe" style="flex:1;border:0;background:#fff"></iframe>` : ''}
      <div id="ie-form" style="overflow-y:auto;padding:16px;${ancho ? 'width:460px;border-left:1px solid var(--border)' : 'flex:1'}">
      ${ancho ? '' : `<a class="btn btn-secondary" href="${urlPdf}" target="_blank" rel="noopener" style="display:block;text-align:center;margin-bottom:12px;text-decoration:none">📄 Ver el PDF</a>`}
      ${completar ? aviso(l.leido ? 'No reconocí de qué cliente es, o le falta la fecha o el tipo. Completalo y se archiva.' : 'No pude leer este PDF. Completá los datos y se archiva.') : i.estado === 'VALIDADO' ? aviso(i.archivado ? 'Archivado en la carpeta del cliente.' + (i.revisado_en ? ' Revisado el ' + new Date(i.revisado_en).toLocaleDateString('es-AR') + '.' : ' Revisarlo es opcional.') : 'Todavía no se pudo archivar: se reintenta solo cada 15 minutos.', i.archivado ? '--green' : '--orange') : i.estado === 'RECHAZADO' ? aviso('Devuelto. Motivo: ' + esc(i.motivo), '--red') : ''}
      ${abierto && i.reemplaza_a ? aviso('Es una versión corregida: reemplaza a la anterior de esa visita, que queda guardada pero no se cuenta.') : ''}
      ${abierto && l.avisos.length ? aviso('<b>Para revisar</b><ul style="margin:6px 0 0;padding-left:18px">' + l.avisos.map(a => `<li>${esc(a)}</li>`).join('') + '</ul>') : ''}
      ${l.leido ? `<div style="background:var(--bg2);border-radius:12px;padding:12px 14px;margin-bottom:14px"><b style="font-size:22px">${l.total.pct ?? '—'}${l.total.pct == null ? '' : ' %'}</b> <span style="font-size:13px;color:var(--text2)">de cumplimiento · ${l.total.cumple} cumple, ${l.total.no_cumple} no cumple, ${l.total.na} no aplica</span>
        <details style="margin-top:8px;font-size:13px"><summary style="cursor:pointer">Ver los ${l.total.cumple + l.total.no_cumple + l.total.na} puntos leídos</summary>${l.temas.map(t => `<div style="margin-top:10px;display:flex;justify-content:space-between;gap:8px"><b>${esc(t.tema)}</b><b>${t.pct == null ? 'N/A' : t.pct + ' %'}</b></div>${t.puntos.map(p => `<div style="display:flex;justify-content:space-between;gap:10px;padding:3px 0;color:${p.resultado === 'NC' ? 'var(--red)' : 'var(--text2)'}"><span>${esc(p.texto)}</span><span style="white-space:nowrap">${{ C: 'Cumple', NC: 'No cumple', NA: 'N/A' }[p.resultado]}</span></div>`).join('')}`).join('')}</details></div>` : ''}
      <fieldset ${abierto ? '' : 'disabled'} style="border:0;padding:0;margin:0;min-width:0">
      ${d.desvios.length ? `<div style="font-weight:700;margin-bottom:8px">Desvíos (${d.desvios.length})</div>` + d.desvios.map((x, k) => `<div style="border:1px solid ${x.critico ? 'var(--red)' : 'var(--border)'};border-radius:12px;padding:12px;margin-bottom:10px">
        <div style="font-size:14px;font-weight:600">${x.critico ? '<span style="color:var(--red)">Crítico · </span>' : ''}${esc(x.texto)}</div><div style="font-size:12px;color:var(--text2);margin:2px 0 8px">${esc([x.tema, x.observacion, x.fotos && 'Foto ' + x.fotos].filter(Boolean).join(' · '))}</div>
        ${/barbi(jo|quejo)/i.test(x.texto + x.observacion) ? '<div style="font-size:12px;color:var(--orange);margin-bottom:8px">Para EXIT el barbijo es obligatorio en altura. Si estaba a nivel del suelo, marcá «No corresponde».</div>' : ''}
        <div style="display:flex;gap:6px;flex-wrap:wrap">${[['PENDIENTE', 'Sin corregir'], ['CORREGIDO', 'Corregido'], ['NO_CORRESPONDE', 'No corresponde']].map(([v, t]) => `<button type="button" class="btn btn-sm ${x.estado === v ? 'btn-primary' : 'btn-secondary'}" data-ie="desvio" data-k="${k}" data-v="${v}" aria-pressed="${x.estado === v}">${t}</button>`).join('')}</div>
        <input data-accion="${k}" value="${esc(x.accion)}" maxlength="1000" aria-label="Acción correctiva" placeholder="Acción correctiva" style="${CAMPO};margin-top:8px;font-size:14px"></div>`).join('') : l.leido ? '<p style="font-size:14px;color:var(--text2)">El informe no registra desvíos.</p>' : ''}
      <label style="display:block;font-size:12px;color:var(--text2);margin-bottom:10px">Sector o establecimiento<select data-lugar style="${CAMPO};margin-top:4px">${opcionesLugar()}</select>${X.propuesto && d.sector ? `<span style="display:block;margin-top:4px">Propuesto por el móvil ${esc(X.propuesto)}.</span>` : !X.g && l.comitente ? `<span style="display:block;margin-top:4px">El informe dice «${esc(l.comitente)}».</span>` : ''}</label>
      ${campo('moviles', 'Móviles (separados por /)')}${patente ? '<div style="font-size:12px;color:var(--orange);margin:-4px 0 10px">Parece una patente. Si sabés el número interno, ponelo así suma con los demás.</div>' : ''}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">${campo('fecha', 'Fecha', 'type="date"')}${campo('hora', 'Hora', 'type="time"')}</div>
      ${campo('tipo', 'Tipo de trabajo')}${campo('direccion', 'Dirección')}
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:0 10px">${campo('responsable', 'Responsable de cuadrilla')}${campo('operarios', 'Operarios', 'inputmode="numeric"')}${campo('contratista', 'Contratista')}${campo('ot', 'Orden de trabajo')}</div>
      ${l.lat != null ? `<a href="https://www.google.com/maps?q=${Number(l.lat)},${Number(l.lng)}" target="_blank" rel="noopener noreferrer" style="color:var(--accent);font-size:14px;display:inline-block;margin-bottom:12px">📍 Ver el lugar en el mapa</a>` : ''}
      ${campo('nota', 'Nota interna (no la ve el colaborador)')}</fieldset>
      ${abierto ? `<button type="button" class="btn btn-primary" data-ie="validar" style="width:100%;margin-top:6px">${completar ? 'Guardar y archivar' : '✓ Guardar revisión'}</button>
        <details style="margin-top:14px"><summary style="cursor:pointer;font-size:14px;color:var(--text2)">Devolver el informe para que lo corrija</summary>${i.archivado ? '<p style="font-size:13px;color:var(--text2);margin:8px 0 0">Deja de contar en la estadística. El PDF ya archivado queda en la carpeta hasta que suba el corregido.</p>' : ''}<input id="ie-motivo" maxlength="500" aria-label="Motivo" placeholder="Motivo (lo ve quien lo subió)" style="${CAMPO};margin:8px 0"><button type="button" class="btn btn-secondary" data-ie="rechazar" style="width:100%">Devolver</button></details>` : ''}</div></div>`);
  }
  function tomar() {
    document.querySelectorAll('#ie-form [data-c]').forEach(e => { const k = e.dataset.c; X.d[k] = k === 'moviles' ? e.value.split(/\s*[/,;]\s*/).map(x => x.trim()).filter(Boolean) : e.value.trim(); });
    document.querySelectorAll('#ie-form [data-accion]').forEach(e => { X.d.desvios[e.dataset.accion].accion = e.value.trim(); });
    const s = document.querySelector('#ie-form [data-lugar]')?.value || '', p = s.indexOf('|');
    if (s !== (X.destino || '') + '|' + (X.d.sector || '')) X.propuesto = null;
    X.destino = p > 0 ? Number(s.slice(0, p)) : null; X.d.sector = p > 0 ? s.slice(p + 1) : '';
  }

  async function tocar(e) {
    const b = e.target.closest('[data-ie]');
    if (!b) return;
    const a = b.dataset.ie, id = b.dataset.id;
    if (a === 'cerrar') return cerrar();
    if (a === 'lista') return abrir();
    if (a === 'reporte') return ReporteColaboradores.abrir();
    if (a === 'filtro') { filtro = b.dataset.v; return pintarLista(); }
    if (a === 'ver') return ver(id);
    if (a === 'desvio') { tomar(); X.d.desvios[b.dataset.k].estado = b.dataset.v; const f = document.getElementById('ie-form'), y = f.scrollTop; [...f.querySelectorAll(`[data-ie="desvio"][data-k="${b.dataset.k}"]`)].forEach(z => { const on = z === b; z.setAttribute('aria-pressed', on); z.classList.toggle('btn-primary', on); z.classList.toggle('btn-secondary', !on); }); f.scrollTop = y; return; }
    if (a === 'copiar') { try { await navigator.clipboard.writeText(location.origin + '/informes.html#' + clave.clave); toast('Enlace copiado', 'success'); } catch { toast('Mantené apretado el enlace para copiarlo', 'info'); } return; }
    if (a === 'validar') { tomar(); if (!X.destino && !X.i.cliente_id) return toast('Elegí el sector o el establecimiento', 'error'); if (X.d.desvios.some(x => !x.estado)) return toast('Indicá en cada desvío si está corregido', 'error'); }
    if (a === 'renovar' && !confirm('El enlace anterior deja de funcionar. ¿Crear uno nuevo?')) return;
    if (a === 'baja' && !confirm('No va a poder subir más informes. Los que ya subió quedan guardados. ¿Dar de baja?')) return;
    b.disabled = true;
    try {
      const post = (r, body) => api('/informes-externos/' + r, { method: 'POST', body: JSON.stringify(body || {}) });
      if (a === 'validar') { const r = await post(X.i.id + '/revisar', { ...X.d, destino_id: X.destino }); toast(r.archivado ? 'Guardado' : 'Guardado. El archivo se reintenta solo.', 'success'); _destinosCache = []; await cargarDestinosCache(); return abrir(); }
      if (a === 'rechazar') { await post(X.i.id + '/rechazar', { motivo: document.getElementById('ie-motivo').value }); toast('Devuelto', 'success'); return abrir(); }
      if (a === 'crear') clave = await post('accesos', { nombre: document.getElementById('ie-nombre').value });
      if (a === 'renovar') clave = await post('accesos/' + id + '/renovar');
      if (a === 'baja') { await api('/informes-externos/accesos/' + id, { method: 'DELETE' }); clave = null; }
      accesos = await api('/informes-externos/accesos'); pintarLista();
    } catch (err) { b.disabled = false; toast(err.message, 'error'); }
  }
  global.InformesExternos = { abrir };
})(window);
