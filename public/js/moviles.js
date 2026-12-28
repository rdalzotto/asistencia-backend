// ── MÓVILES EN UN FRENTE DE TRABAJO (28/12/2026, pedido de Rogelio) ──────────
// En la vía pública el personal se mueve en vehículos con número interno. En un
// mismo frente puede haber varios, de distintos sectores. Cada móvil se carga una
// vez y queda en el cliente para elegirlo por su número la próxima, también sin señal.
(function (global) {
  'use strict';
  const L = global.Lugares, esc = s => escHtml(s);
  const CAMPO = 'padding:12px 14px;border-radius:10px;border:1px solid var(--border);background:var(--bg3);color:var(--text);font-family:var(--font);font-size:15px';
  const lista = i => (CONST_STATE.datos.lugares[i].moviles = CONST_STATE.datos.lugares[i].moviles || []);
  const grupo = l => Establecimientos.grupoDe(l.destino_id) || Establecimientos.grupoDe(CONST_STATE.destinoId) || Establecimientos.grupoDeNombre(CONST_STATE.datos.establecimiento_sector);
  function empresa(l) {
    const n = String(CONST_STATE.datos.establecimiento_sector || '').split(' — ')[0].trim().toLowerCase();
    return (_destinosCache || []).find(d => d.id === Number(l.destino_id || CONST_STATE.destinoId)) || (_destinosCache || []).find(d => String(d.nombre || '').trim().toLowerCase() === n) || null;
  }
  const destinos = l => { const g = grupo(l), e = empresa(l); return g ? (_destinosCache || []).filter(d => g.items.some(i => i.id === d.id)) : e ? [e] : []; };

  function html(l, i) {
    if (l.tipo !== 'via_publica') return '';
    const ms = l.moviles || [];
    return `<div style="border-top:1px solid var(--border);margin-top:12px;padding-top:10px"><div style="font-size:12px;color:var(--text2);margin-bottom:8px">Móviles en el lugar</div>
      ${ms.map((m, k) => `<div style="display:flex;align-items:center;gap:8px;background:var(--bg2);border-radius:8px;padding:8px 10px;margin-bottom:6px"><button type="button" onclick="Moviles.abrir(${i},${k})" style="flex:1;text-align:left;background:none;border:none;color:var(--text);font-family:var(--font);font-size:13px;cursor:pointer;padding:0"><b>🚚 ${esc(L.nombreMovil(m))}</b>${m.sector ? ' · ' + esc(m.sector) : ''}<span style="display:block;font-size:12px;color:var(--text2)">${esc([m.tipo, ...m.equipos].filter(Boolean).join(', ') || 'Tocá para completar')}</span></button>
        <button type="button" onclick="Moviles.quitar(${i},${k})" aria-label="Quitar ${esc(L.nombreMovil(m))}" style="background:none;border:none;color:var(--red);font-size:18px;cursor:pointer">✕</button></div>`).join('')}
      <button type="button" class="btn btn-secondary btn-sm" onclick="Moviles.abrir(${i})">+ Móvil</button></div>`;
  }
  function repintar() { guardarDatosPasoActual(); renderConstanciaPaso(); guardarConstanciaTrasAccion(); }
  function quitar(i, k) { lista(i).splice(k, 1); repintar(); }

  function abrir(i, k) {
    guardarDatosPasoActual();
    const l = CONST_STATE.datos.lugares[i], ya = k === undefined ? null : lista(i)[k], g = grupo(l);
    let f = ya ? { ...ya, equipos: [...ya.equipos] } : { numero: '', tipo: '', equipos: [], sector: (l.sectores || [])[0] || '' };
    const presentes = new Set((l.moviles || []).filter(m => m !== ya).map(m => m.numero.toLowerCase()));
    const conocidos = L.movilesDe(destinos(l)).filter(m => !presentes.has(m.numero.toLowerCase()))
      .sort((a, b) => (l.sectores || []).includes(b.sector) - (l.sectores || []).includes(a.sector) || a.numero.localeCompare(b.numero, 'es', { numeric: true }));
    document.getElementById('modal-movil')?.remove();
    const d = document.createElement('div');
    d.id = 'modal-movil';
    d.style.cssText = 'position:fixed;inset:0;z-index:900;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:12px';
    const chip = (attr, v, on) => `<button type="button" data-${attr}="${esc(v)}" aria-pressed="${on}" style="border-radius:20px;padding:9px 13px;font-size:13px;cursor:pointer;font-family:var(--font);border:1px solid ${on ? 'var(--accent)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,.25)' : 'transparent'};color:${on ? 'var(--accent)' : 'var(--text)'}">${on ? '✓ ' : ''}${esc(v)}</button>`;
    const rot = t => `<div style="font-size:12px;color:var(--text2);margin:14px 0 6px">${t}</div>`, fila = h => `<div style="display:flex;flex-wrap:wrap;gap:8px">${h}</div>`;
    const sectores = g ? g.items.filter(x => x.sectores.length).map(x => `<optgroup label="${esc(x.corto)}">${x.sectores.map(s => `<option ${s === f.sector ? 'selected' : ''}>${esc(s)}</option>`).join('')}</optgroup>`).join('')
      : (l.sectores || []).map(s => `<option ${s === f.sector ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const dibujar = () => {
      d.innerHTML = `<div style="background:var(--bg2);border-radius:16px;width:100%;max-width:480px;max-height:92vh;display:flex;flex-direction:column;overflow:hidden"><div style="padding:18px;overflow-y:auto;flex:1">
        <div style="font-size:16px;font-weight:700">${ya ? 'Corregir móvil' : 'Agregar móvil'}</div>
        ${!ya && conocidos.length ? rot('Ya cargados: tocá uno') + fila(conocidos.slice(0, 40).map(m => chip('conocido', m.numero, m.numero === f.numero)).join('')) : ''}
        ${rot('Número interno')}<input type="text" id="mv-numero" aria-label="Número interno" maxlength="30" value="${esc(f.numero)}" placeholder="Ej: 24" style="width:100%;box-sizing:border-box;${CAMPO}">
        ${rot('Tipo')}${fila(L.TIPOS_MOVIL.map(t => chip('tipo', t, f.tipo === t)).join(''))}
        ${rot('Equipado con')}${fila(L.EQUIPOS_MOVIL.map(t => chip('equipo', t, f.equipos.includes(t))).join(''))}
        ${sectores ? rot('Sector') + `<select id="mv-sector" aria-label="Sector" style="width:100%;${CAMPO}"><option value="">Sin indicar</option>${sectores}</select>` : ''}</div>
        <div style="display:flex;gap:10px;padding:14px 18px;border-top:1px solid var(--border)"><button type="button" class="btn btn-secondary" data-cerrar style="flex:1">Cancelar</button><button type="button" class="btn btn-primary" data-listo style="flex:2">${ya ? 'Guardar' : 'Agregar'}</button></div></div>`;
      if (d.querySelector('#mv-sector')) d.querySelector('#mv-sector').value = f.sector;
    };
    d.onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if ('cerrar' in b.dataset) return d.remove();
      f.numero = d.querySelector('#mv-numero').value.replace(/\s+/g, ' ').trim();
      f.sector = d.querySelector('#mv-sector')?.value || '';
      const arriba = d.querySelector('div>div').scrollTop;
      if (b.dataset.conocido !== undefined) { const m = conocidos.find(x => x.numero === b.dataset.conocido); f = { ...m, equipos: [...m.equipos] }; }
      else if (b.dataset.tipo) f.tipo = f.tipo === b.dataset.tipo ? '' : b.dataset.tipo;
      else if (b.dataset.equipo) f.equipos = f.equipos.includes(b.dataset.equipo) ? f.equipos.filter(x => x !== b.dataset.equipo) : [...f.equipos, b.dataset.equipo];
      else if ('listo' in b.dataset) return guardar();
      dibujar(); d.querySelector('div>div').scrollTop = arriba;
    };
    function guardar() {
      if (!f.numero) return toast('Escribí el número interno del móvil', 'error');
      if (presentes.has(f.numero.toLowerCase())) return toast('Ese móvil ya está en este lugar', 'info');
      const base = g?.items.find(x => x.sectores.includes(f.sector)), id = base?.id || empresa(l)?.id;
      const m = { numero: f.numero, tipo: f.tipo, equipos: f.equipos, sector: f.sector, ...(id ? { destino_id: id } : {}) };
      if (ya) lista(i)[k] = m; else lista(i).push(m);
      // El sector del móvil también está en el frente: su responsable recibe el informe.
      if (m.sector && !(l.sectores || []).includes(m.sector)) l.sectores = [...(l.sectores || []), m.sector];
      const dest = (_destinosCache || []).find(x => x.id === id);
      if (dest) { dest.moviles = L.sumarMoviles(dest.moviles, [m]); ARStorage.set('cache_destinos', _destinosCache).catch(() => {}); }
      d.remove(); repintar();
    }
    document.body.appendChild(d);
    dibujar();
  }
  global.Moviles = { html, abrir, quitar };
})(window);
