// ── MENÚ DE ESTABLECIMIENTOS Y SECTORES DE UN CLIENTE (28/12/2026, pedido de Rogelio) ──
// Al elegir una empresa con varios establecimientos se abre un solo menú con todos
// y sus sectores. Cada sector se puede marcar de dos maneras:
//   · «En el lugar»: se revisan las condiciones de seguridad del local.
//   · «En la vía pública»: solo los que tienen ahí la base pero trabajan afuera.
// Los establecimientos y a qué cliente pertenecen salen del Sistema de Gestión; los
// sectores, de cada destino. Funciona sin señal con las copias del dispositivo.
(function (global) {
  'use strict';
  const L = global.Lugares;
  const esc = s => escHtml(s);
  let _grupos = [], M = null, _pedido = false;

  async function cargar() {
    await cargarDestinosCache();
    let crm = null;
    try { crm = await ARStorage.get('crm_establecimientos'); } catch (e) { /* sin copia */ }
    if (!crm && navigator.onLine && !_pedido) { _pedido = true; try { crm = await cargarCrmEstablecimientos(); } catch (e) { /* sin Sistema de Gestión */ } }
    _grupos = L.agrupar(_destinosCache, crm?.establecimientos);
    return _grupos;
  }
  const grupoDe = destinoId => _grupos.find(g => g.items.some(i => i.id === Number(destinoId))) || null;
  const grupoDeNombre = nombre => {
    const n = String(nombre || '').split(' — ')[0].split(' / ')[0].trim().toLowerCase();
    return n ? _grupos.find(g => g.items.some(i => i.nombre.trim().toLowerCase() === n)) || null : null;
  };
  // Las visitas guardan el nombre del destino, no su número: se completa por el nombre.
  const completar = destinos => (destinos || []).map(d => {
    const i = grupoDeNombre(d.cliente_nombre)?.items.find(x => x.nombre.trim().toLowerCase() === String(d.cliente_nombre).trim().toLowerCase());
    return i ? { ...d, destino_id: i.id, corto: i.corto } : d;
  });
  // Clientes que coinciden con lo escrito, para ofrecer el menú en el buscador.
  function buscar(q) {
    const t = L.sinAcentos(q);
    return t.length < 3 ? [] : _grupos.filter(g => L.sinAcentos(g.nombre + ' ' + g.items.map(i => i.nombre).join(' ')).includes(t));
  }

  const clave = (id, tipo, sector) => [id, tipo, sector || ''].join('|');
  function chip(id, tipo, sector, texto) {
    const on = M.marcas.has(clave(id, tipo, sector));
    return `<button type="button" data-m="${esc(clave(id, tipo, sector))}" aria-pressed="${on}" style="border-radius:20px;padding:9px 14px;font-size:14px;cursor:pointer;font-family:var(--font);border:1px solid ${on ? 'var(--accent)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,.25)' : 'transparent'};color:${on ? 'var(--accent)' : 'var(--text)'}">${on ? '✓ ' : ''}${esc(texto || sector)}</button>`;
  }
  const rotulo = t => `<div style="font-size:12px;color:var(--text2);margin:12px 0 6px">${t}</div>`;
  const fila = h => `<div style="display:flex;flex-wrap:wrap;gap:8px">${h}</div>`;

  function pintar() {
    const caja = document.getElementById('menu-establecimientos');
    if (!caja) return;
    const g = _grupos.find(x => x.clienteId === M.clienteId);
    if (!g) return caja.remove();
    const arriba = caja.querySelector('[data-lista]')?.scrollTop || 0;
    caja.innerHTML = `<div style="background:var(--bg2);border-radius:16px;width:100%;max-width:560px;max-height:92vh;display:flex;flex-direction:column;overflow:hidden">
      <div style="padding:18px 18px 10px"><div style="font-size:17px;font-weight:700">¿Qué se visita?</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px">${esc(g.nombre)}</div></div>
      <div data-lista style="overflow-y:auto;padding:0 18px;flex:1">${g.items.map(i => {
        const n = [...M.marcas].filter(k => k.startsWith(i.id + '|')).length, abierto = M.abierto === i.id;
        return `<div style="border:1px solid ${n ? 'var(--accent)' : 'var(--border)'};border-radius:12px;margin-bottom:8px;background:var(--bg3)">
          <button type="button" data-abrir="${i.id}" aria-expanded="${abierto}" style="display:flex;width:100%;gap:10px;align-items:center;text-align:left;background:none;border:none;color:var(--text);padding:12px 14px;cursor:pointer;font-family:var(--font)">
            <span style="flex:1"><b style="font-size:15px">${esc(i.corto)}</b><span style="display:block;font-size:12px;color:var(--text2)">${esc([i.domicilio, i.sinPersonal ? 'sin personal permanente' : ''].filter(Boolean).join(' · '))}</span></span>
            ${n ? `<span style="font-size:12px;color:var(--accent)">${n} elegido${n === 1 ? '' : 's'}</span>` : ''}<span aria-hidden="true" style="color:var(--text2)">${abierto ? '▲' : '▼'}</span></button>
          ${abierto ? `<div style="padding:0 14px 14px">
            ${i.afuera.length ? rotulo('En la vía pública: sectores que tienen acá su base') + fila(i.afuera.map(s => chip(i.id, 'calle', s)).join('')) : ''}
            ${rotulo('En el lugar: condiciones de seguridad del local')}${fila(chip(i.id, 'local', '', 'Todo el establecimiento') + i.sectores.map(s => chip(i.id, 'local', s)).join(''))}
            ${STATE.rol === 'admin' ? `<button type="button" data-editar="${i.id}" class="btn btn-secondary btn-sm" style="margin-top:12px">✏️ Editar sectores</button>` : ''}</div>` : ''}</div>`;
      }).join('')}</div>
      <div style="display:flex;gap:10px;padding:14px 18px;border-top:1px solid var(--border)"><button type="button" class="btn btn-secondary" data-cerrar style="flex:1">Cancelar</button>
        <button type="button" class="btn btn-primary" data-listo style="flex:2" ${M.marcas.size ? '' : 'disabled'}>${M.marcas.size ? `Agregar (${M.marcas.size})` : 'Elegí al menos uno'}</button></div></div>`;
    caja.querySelector('[data-lista]').scrollTop = arriba;
  }

  function capa(id, z) {
    document.getElementById(id)?.remove();
    const d = document.createElement('div');
    d.id = id;
    d.style.cssText = `position:fixed;inset:0;z-index:${z};background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;padding:12px`;
    document.body.appendChild(d);
    return d;
  }

  // alConfirmar(lugares, principal, grupo): principal = destino del primer elegido.
  function abrir(grupo, destinoId, alConfirmar) {
    M = { clienteId: grupo.clienteId, abierto: destinoId ? Number(destinoId) : null, marcas: new Set(), alConfirmar };
    capa('menu-establecimientos', 900).onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.abrir) M.abierto = M.abierto === Number(b.dataset.abrir) ? null : Number(b.dataset.abrir);
      else if (b.dataset.m !== undefined) { if (!M.marcas.delete(b.dataset.m)) M.marcas.add(b.dataset.m); }
      else if (b.dataset.editar) return editar(Number(b.dataset.editar));
      else if ('cerrar' in b.dataset) return document.getElementById('menu-establecimientos').remove();
      else if ('listo' in b.dataset) {
        const g = _grupos.find(x => x.clienteId === M.clienteId);
        const marcas = [...M.marcas].map(k => { const [id, tipo, ...s] = k.split('|'); return { id: Number(id), tipo, sector: s.join('|') }; });
        document.getElementById('menu-establecimientos').remove();
        return M.alConfirmar(L.desdeMarcas(g, marcas), g.items.find(i => i.id === marcas[0].id), g);
      }
      pintar();
    };
    pintar();
  }

  // ── Sectores de un establecimiento (solo Dirección) ──
  function editar(id) {
    const i = _grupos.flatMap(g => g.items).find(x => x.id === id);
    if (!i) return;
    if (!navigator.onLine) return toast('Para editar los sectores hace falta señal', 'info');
    let filas = i.sectores.map(s => ({ nombre: s, afuera: i.afuera.includes(s) })), sinPersonal = i.sinPersonal;
    const caja = capa('editar-sectores', 910);
    const leer = () => {
      filas = [...caja.querySelectorAll('[data-fila]')].map(f => ({ nombre: f.querySelector('[type=text]').value, afuera: f.querySelector('[type=checkbox]').checked }));
      sinPersonal = caja.querySelector('#es-sin-personal').checked;
    };
    const dibujar = () => {
      caja.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:18px;width:100%;max-width:520px;max-height:92vh;overflow-y:auto">
        <div style="font-size:16px;font-weight:700;margin-bottom:4px">Sectores de ${esc(i.corto)}</div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:12px">Tildá «Vía pública» en los que tienen acá la base y trabajan afuera.</div>
        ${filas.map((f, k) => `<div data-fila style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="text" aria-label="Sector" maxlength="80" value="${esc(f.nombre)}" style="flex:1;min-width:0">
          <label style="display:flex;gap:5px;align-items:center;font-size:12px;white-space:nowrap"><input type="checkbox" ${f.afuera ? 'checked' : ''} style="width:auto;margin:0"> Vía pública</label>
          <button type="button" data-quitar="${k}" aria-label="Quitar ${esc(f.nombre)}" style="background:none;border:none;color:var(--red);font-size:18px;cursor:pointer">✕</button></div>`).join('')}
        <button type="button" data-sumar class="btn btn-secondary btn-sm">+ Sector</button>
        <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin:16px 0"><input type="checkbox" id="es-sin-personal" ${sinPersonal ? 'checked' : ''} style="width:auto;margin:0"> No tiene personal permanente</label>
        <div style="display:flex;gap:10px"><button type="button" class="btn btn-secondary" data-cerrar style="flex:1">Cancelar</button><button type="button" class="btn btn-primary" data-guardar style="flex:2">Guardar</button></div></div>`;
    };
    caja.onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if ('cerrar' in b.dataset) return caja.remove();
      leer();
      if (b.dataset.quitar !== undefined) { filas.splice(Number(b.dataset.quitar), 1); return dibujar(); }
      if ('sumar' in b.dataset) { filas.push({ nombre: '', afuera: false }); dibujar(); return [...caja.querySelectorAll('[type=text]')].pop().focus(); }
      if (!('guardar' in b.dataset)) return;
      b.disabled = true;
      try {
        const r = await api('/constancias/sectores/' + id, { method: 'PUT', body: JSON.stringify({ sectores: filas, sin_personal: sinPersonal }) });
        const d = _destinosCache.find(x => x.id === id);
        if (d) Object.assign(d, r);
        try { await ARStorage.set('cache_destinos', _destinosCache); } catch (x) { /* sin almacenamiento */ }
        await cargar();
        // Lo elegido que ya no existe se desmarca.
        const n = _grupos.flatMap(g => g.items).find(x => x.id === id);
        for (const k of [...(M?.marcas || [])]) {
          const [kid, tipo, ...s] = k.split('|'), sector = s.join('|');
          if (Number(kid) === id && sector && !(tipo === 'calle' ? n.afuera : n.sectores).includes(sector)) M.marcas.delete(k);
        }
        caja.remove(); pintar(); toast('Sectores guardados ✓', 'success');
      } catch (x) { b.disabled = false; toast('No se pudieron guardar los sectores', 'error'); }
    };
    dibujar();
  }

  // ── Constancia espontánea ──
  let elegidos = null; // { nombre, lugares }
  function resumenEspontanea() {
    const e = document.getElementById('espontanea-lugares');
    if (e) e.innerHTML = elegidos ? `<div style="background:var(--bg3);border:1px solid var(--accent);border-radius:10px;padding:10px 12px;margin:-6px 0 14px;font-size:13px">${elegidos.lugares.map(l => (l.tipo === 'via_publica' ? '🛣 ' : '🏭 ') + esc(L.resumen([l]))).join('<br>')}</div>` : '';
  }
  function limpiarEspontanea() { elegidos = null; resumenEspontanea(); }
  function paraEspontanea(clienteId, destinoId) {
    const g = _grupos.find(x => x.clienteId === clienteId);
    if (!g) return;
    document.getElementById('espontanea-sugerencias').style.display = 'none';
    abrir(g, destinoId, (lugares, p) => {
      const calle = lugares.every(l => l.tipo === 'via_publica');
      elegidos = { nombre: p.nombre, lugares };
      document.getElementById('espontanea-establecimiento').value = p.nombre;
      // Si todo es en la calle, la dirección es la del frente: la pone el técnico.
      document.getElementById('espontanea-direccion').value = calle ? '' : p.domicilio || '';
      document.getElementById('espontanea-localidad').value = p.localidad || '';
      resumenEspontanea();
    });
  }
  const lugaresEspontanea = nombre => elegidos && elegidos.nombre === nombre ? elegidos.lugares : null;

  // ── Programar visita: un destino por establecimiento y otro por lo que es en la calle ──
  function paraVisita(clienteId, destinoId) {
    const g = _grupos.find(x => x.clienteId === clienteId);
    if (!g) return;
    document.getElementById('vis-dest-sugerencias').style.display = 'none';
    abrir(g, destinoId, lugares => {
      visDestinos.push(...L.aDestinos(g, lugares));
      for (const c of ['buscar', 'nombre', 'id', 'domicilio', 'motivo']) document.getElementById('vis-dest-' + c).value = '';
      renderizarDestinosVisita();
    });
  }

  // Renglón que encabeza las sugerencias de los dos buscadores.
  function filasBuscador(q, funcion) {
    return buscar(q).map(g => `<div data-c="${esc(g.clienteId)}" onclick="Establecimientos.${funcion}(this.dataset.c)" style="padding:12px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--border);background:rgba(0,212,255,.1)"><div style="font-weight:700;color:var(--accent)">🏢 ${esc(g.nombre)}</div><div style="font-size:12px;color:var(--text2)">Elegir entre sus ${g.items.length} establecimientos y sectores</div></div>`).join('');
  }

  // ── Paso 1 de la constancia ──
  function paraConstancia() {
    const g = grupoDe(CONST_STATE.destinoId) || grupoDeNombre(CONST_STATE.datos.establecimiento_sector);
    if (!g) return;
    abrir(g, null, lugares => Lugares.sumar(lugares));
  }

  global.Establecimientos = { cargar, grupos: () => _grupos, grupoDe, grupoDeNombre, completar, paraEspontanea, limpiarEspontanea, lugaresEspontanea, paraVisita, paraConstancia, filasBuscador, abrir };
})(window);
