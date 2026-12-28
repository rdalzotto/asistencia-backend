// ── MENÚ DE ESTABLECIMIENTOS Y SECTORES DE UN CLIENTE (28/12/2026, pedido de Rogelio) ──
// Al elegir una empresa con varios establecimientos se abre un menú con dos entradas:
//   · «Por establecimiento»: se elige el lugar y aparecen todos sus sectores.
//   · «Por sector»: se elige el sector, de a uno, y dónde se lo encontró (vía pública
//     o su base). El informe va al responsable de ese sector.
// Si falta un sector se agrega ahí mismo, indicando de qué establecimiento depende.
// Los establecimientos y a qué cliente pertenecen salen del Sistema de Gestión; los
// sectores, de cada destino. Funciona sin señal con las copias del dispositivo.
(function (global) {
  'use strict';
  const L = global.Lugares;
  const esc = s => escHtml(s);
  let _grupos = [], M = null, _pedido = null;

  async function cargar() {
    await cargarDestinosCache();
    let crm = null;
    try { crm = await ARStorage.get('crm_establecimientos'); } catch (e) { /* sin copia */ }
    // Un solo pedido aunque se escriba rápido: los demás esperan la misma respuesta.
    if (!crm && navigator.onLine) crm = await (_pedido = _pedido || cargarCrmEstablecimientos().catch(() => null));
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
  const estilo = on => `border-radius:20px;padding:9px 14px;font-size:14px;cursor:pointer;font-family:var(--font);border:1px solid ${on ? 'var(--accent)' : 'var(--border)'};background:${on ? 'rgba(0,212,255,.25)' : 'transparent'};color:${on ? 'var(--accent)' : 'var(--text)'}`;
  function chip(id, tipo, sector, texto) {
    const on = M.marcas.has(clave(id, tipo, sector));
    return `<button type="button" data-m="${esc(clave(id, tipo, sector))}" aria-pressed="${on}" style="${estilo(on)}">${on ? '✓ ' : ''}${esc(texto || sector)}</button>`;
  }
  const rotulo = t => `<div style="font-size:12px;color:var(--text2);margin:12px 0 6px">${t}</div>`;
  const fila = h => `<div style="display:flex;flex-wrap:wrap;gap:8px">${h}</div>`;

  const marcaDe = (id, s) => ['calle', 'local'].map(t => clave(id, t, s)).find(k => M.marcas.has(k));
  function vistaSector(g) {
    return `<div style="font-size:12px;color:var(--text2)">${M.varios ? 'Marcá los sectores a visitar.' : 'Elegí el sector que estás visitando.'}</div>`
      + g.items.filter(i => i.sectores.length).map(i => rotulo('Depende de ' + esc(i.corto)) + fila(i.sectores.map(s => {
        const on = !!marcaDe(i.id, s);
        return `<button type="button" data-sector="${i.id}|${esc(s)}" aria-pressed="${on}" style="${estilo(on)}">${on ? '✓ ' : ''}${esc(s)}</button>`;
      }).join('')) + i.afuera.filter(s => marcaDe(i.id, s)).map(s => {
        const calle = M.marcas.has(clave(i.id, 'calle', s));
        return `<div style="border:1px solid var(--accent);border-radius:10px;padding:10px 12px;margin-top:10px"><div style="font-size:13px;margin-bottom:8px">¿Dónde está trabajando <b>${esc(s)}</b>?</div>
          <div style="display:flex;gap:8px">${[['calle', '🛣 En la vía pública', calle], ['local', '🏭 En ' + i.corto, !calle]].map(([t, txt, on]) => `<button type="button" data-donde="${esc(clave(i.id, t, s))}" aria-pressed="${on}" class="btn ${on ? 'btn-primary' : 'btn-secondary'} btn-sm" style="flex:1">${esc(txt)}</button>`).join('')}</div></div>`;
      }).join('')).join('');
  }
  function vistaLocal(g) {
    return g.items.map(i => {
      const n = [...M.marcas].filter(k => k.startsWith(i.id + '|local|')).length, abierto = M.abierto === i.id;
      return `<div style="border:1px solid ${n ? 'var(--accent)' : 'var(--border)'};border-radius:12px;margin-bottom:8px;background:var(--bg3)">
        <button type="button" data-abrir="${i.id}" aria-expanded="${abierto}" style="display:flex;width:100%;gap:10px;align-items:center;text-align:left;background:none;border:none;color:var(--text);padding:12px 14px;cursor:pointer;font-family:var(--font)">
          <span style="flex:1"><b style="font-size:15px">${esc(i.corto)}</b><span style="display:block;font-size:12px;color:var(--text2)">${esc([i.domicilio, i.sinPersonal ? 'sin personal permanente' : ''].filter(Boolean).join(' · '))}</span></span>
          ${n ? `<span style="font-size:12px;color:var(--accent)">${n} elegido${n === 1 ? '' : 's'}</span>` : ''}<span aria-hidden="true" style="color:var(--text2)">${abierto ? '▲' : '▼'}</span></button>
        ${abierto ? `<div style="padding:0 14px 14px">${fila(chip(i.id, 'local', '', 'Todo el establecimiento') + i.sectores.map(s => chip(i.id, 'local', s)).join(''))}
          ${STATE.rol === 'admin' ? `<button type="button" data-editar="${i.id}" class="btn btn-secondary btn-sm" style="margin-top:12px">✏️ Editar sectores y responsables</button>` : ''}</div>` : ''}</div>`;
    }).join('');
  }
  function pintar() {
    const caja = document.getElementById('menu-establecimientos');
    if (!caja) return;
    const g = _grupos.find(x => x.clienteId === M.clienteId);
    if (!g) return caja.remove();
    const arriba = caja.querySelector('[data-lista]')?.scrollTop || 0;
    caja.innerHTML = `<div style="background:var(--bg2);border-radius:16px;width:100%;max-width:560px;max-height:92vh;display:flex;flex-direction:column;overflow:hidden">
      <div style="padding:18px 18px 10px"><div style="font-size:17px;font-weight:700">¿Qué se visita?</div>
        <div style="font-size:12px;color:var(--text2);margin-top:2px">${esc(g.nombre)}</div></div>
      <div style="display:flex;gap:8px;padding:0 18px 12px">${[['local', '🏭 Por establecimiento'], ['sector', '👷 Por sector']].map(([v, t]) => `<button type="button" data-vista="${v}" aria-pressed="${M.vista === v}" class="btn ${M.vista === v ? 'btn-primary' : 'btn-secondary'}" style="flex:1;font-size:13px;padding:11px 8px">${t}</button>`).join('')}</div>
      <div data-lista style="overflow-y:auto;padding:0 18px 12px;flex:1">${M.vista === 'sector' ? vistaSector(g) : vistaLocal(g)}
        <button type="button" data-nuevo class="btn btn-secondary btn-sm" style="margin-top:14px">+ Agregar un sector</button></div>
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
  // varios: al programar se pueden marcar varios sectores de la calle; en la constancia, uno.
  function abrir(grupo, destinoId, alConfirmar, varios) {
    M = { clienteId: grupo.clienteId, abierto: destinoId ? Number(destinoId) : null, marcas: new Set(), alConfirmar, varios: !!varios, vista: 'local' };
    capa('menu-establecimientos', 900).onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.abrir) M.abierto = M.abierto === Number(b.dataset.abrir) ? null : Number(b.dataset.abrir);
      else if (b.dataset.vista) {
        // En la constancia es una cosa o la otra: cada informe va a su responsable.
        if (!M.varios && b.dataset.vista !== M.vista) M.marcas.clear();
        M.vista = b.dataset.vista;
      } else if (b.dataset.m !== undefined) { if (!M.marcas.delete(b.dataset.m)) M.marcas.add(b.dataset.m); }
      else if (b.dataset.sector !== undefined) {
        const [id, ...t] = b.dataset.sector.split('|');
        elegirSector(Number(id), t.join('|'));
      } else if (b.dataset.donde !== undefined) {
        const [id, , ...t] = b.dataset.donde.split('|');
        M.marcas.delete(marcaDe(Number(id), t.join('|'))); M.marcas.add(b.dataset.donde);
      } else if ('nuevo' in b.dataset) return sumarSector();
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

  // Los que trabajan afuera arrancan en la vía pública, que es donde se los suele encontrar.
  function elegirSector(id, sector) {
    const ya = marcaDe(id, sector);
    if (!M.varios) M.marcas.clear(); else M.marcas.delete(ya);
    const i = _grupos.flatMap(g => g.items).find(x => x.id === id);
    if (!ya) M.marcas.add(clave(id, i.afuera.includes(sector) ? 'calle' : 'local', sector));
  }

  // ── Agregar un sector que falta y de qué establecimiento depende (cualquier técnico) ──
  // Sin señal queda en el dispositivo y el servidor lo aprende al recibir la constancia.
  function sumarSector() {
    const g = _grupos.find(x => x.clienteId === M.clienteId), caja = capa('sumar-sector', 910);
    caja.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:20px;width:100%;max-width:440px">
      <div style="font-size:16px;font-weight:700;margin-bottom:14px">Agregar un sector</div>
      <div class="form-group"><label for="ss-nombre">Sector</label><input type="text" id="ss-nombre" maxlength="80" placeholder="Ej: Automotores" style="width:100%;box-sizing:border-box"></div>
      <div class="form-group"><label for="ss-base">Depende de</label><select id="ss-base" style="width:100%"><option value="">Elegí el establecimiento</option>${g.items.map(i => `<option value="${i.id}" ${i.id === M.abierto ? 'selected' : ''}>${esc(i.corto)}</option>`).join('')}</select></div>
      <label style="display:flex;gap:8px;align-items:center;font-size:13px;margin-bottom:18px"><input type="checkbox" id="ss-calle" style="width:auto;margin:0"> También trabaja en la vía pública</label>
      <div style="display:flex;gap:10px"><button type="button" class="btn btn-secondary" data-cerrar style="flex:1">Cancelar</button><button type="button" class="btn btn-primary" data-guardar style="flex:2">Agregar</button></div></div>`;
    caja.querySelector('#ss-nombre').focus();
    caja.onclick = async e => {
      const b = e.target.closest('button');
      if (!b) return;
      if ('cerrar' in b.dataset) return caja.remove();
      const nombre = L.limpiarSectores([caja.querySelector('#ss-nombre').value.replace(/[|,]/g, ' ')])[0], id = Number(caja.querySelector('#ss-base').value), calle = caja.querySelector('#ss-calle').checked;
      if (!nombre) return toast('Escribí el nombre del sector', 'error');
      if (!id) return toast('Elegí de qué establecimiento depende', 'error');
      const repetido = g.items.find(i => i.sectores.some(s => L.sinAcentos(s) === L.sinAcentos(nombre)));
      if (repetido) return toast('Ese sector ya está en ' + repetido.corto, 'info');
      const d = _destinosCache.find(x => x.id === id);
      d.sectores = [...(d.sectores || []), nombre];
      if (calle) d.sectores_detalle = { ...(d.sectores_detalle || {}), via_publica: [...(d.sectores_detalle?.via_publica || []), nombre] };
      caja.remove();
      try { await ARStorage.set('cache_destinos', _destinosCache); } catch (x) { /* sin almacenamiento */ }
      await cargar();
      M.abierto = id;
      if (M.vista === 'sector') elegirSector(id, nombre); else M.marcas.add(clave(id, 'local', nombre));
      pintar();
      try { await api('/constancias/sectores/' + id, { method: 'POST', body: JSON.stringify({ sectores: [nombre], via_publica: calle }) }); toast('Sector agregado ✓', 'success'); }
      catch (x) { toast('Sector agregado en este dispositivo; se guarda para todos al enviar la constancia', 'info', 5000); }
    };
  }

  // ── Sectores de un establecimiento (solo Dirección) ──
  function editar(id) {
    const i = _grupos.flatMap(g => g.items).find(x => x.id === id);
    if (!i) return;
    if (!navigator.onLine) return toast('Para editar los sectores hace falta señal', 'info');
    let filas = i.sectores.map(s => ({ nombre: s, afuera: i.afuera.includes(s), responsable: i.responsables[s.toLowerCase()] || '' })), sinPersonal = i.sinPersonal;
    const contactos = _grupos.find(g => g.items.includes(i)).contactos;
    const caja = capa('editar-sectores', 910);
    const leer = () => {
      filas = [...caja.querySelectorAll('[data-fila]')].map(f => ({ nombre: f.querySelector('[type=text]').value, afuera: f.querySelector('[type=checkbox]').checked, responsable: f.querySelector('select').value }));
      sinPersonal = caja.querySelector('#es-sin-personal').checked;
    };
    const dibujar = () => {
      caja.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:18px;width:100%;max-width:520px;max-height:92vh;overflow-y:auto">
        <div style="font-size:16px;font-weight:700;margin-bottom:4px">Sectores de ${esc(i.corto)}</div>
        <div style="font-size:12px;color:var(--text2);margin-bottom:12px">Tildá «Vía pública» en los que tienen acá la base y trabajan afuera. El informe se le propone al responsable del sector.${contactos.length ? '' : ' <b>Todavía no hay contactos cargados</b>: agregalos en «Contactos de planta» o en el Sistema de Gestión.'}</div>
        ${filas.map((f, k) => `<div data-fila style="border:1px solid var(--border);border-radius:10px;padding:10px;margin-bottom:8px"><div style="display:flex;gap:8px;align-items:center;margin-bottom:8px"><input type="text" aria-label="Sector" maxlength="80" value="${esc(f.nombre)}" style="flex:1;min-width:0">
          <label style="display:flex;gap:5px;align-items:center;font-size:12px;white-space:nowrap"><input type="checkbox" ${f.afuera ? 'checked' : ''} style="width:auto;margin:0"> Vía pública</label>
          <button type="button" data-quitar="${k}" aria-label="Quitar ${esc(f.nombre)}" style="background:none;border:none;color:var(--red);font-size:18px;cursor:pointer">✕</button></div>
          <select aria-label="Responsable de ${esc(f.nombre)}" style="width:100%"><option value="">Responsable: sin asignar</option>${contactos.map(c => `<option value="${esc(c.id)}" ${c.id === f.responsable ? 'selected' : ''}>${esc([c.nombre, c.cargo, c.establecimiento].filter(Boolean).join(' · '))}${c.email ? '' : ' (sin correo)'}</option>`).join('')}</select></div>`).join('')}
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
      if ('sumar' in b.dataset) { filas.push({ nombre: '', afuera: false, responsable: '' }); dibujar(); return [...caja.querySelectorAll('[type=text]')].pop().focus(); }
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
    }, true);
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

  // Visita programada con varios lugares: una constancia por cada uno, porque cada
  // informe va a su responsable. Se elige con cuál se empieza.
  function elegirLugar(lugares) {
    return new Promise(ok => {
      const d = capa('elegir-lugar', 900);
      d.innerHTML = `<div style="background:var(--bg2);border-radius:16px;padding:20px;width:100%;max-width:460px;max-height:90vh;overflow-y:auto">
        <div style="font-size:16px;font-weight:700">¿Cuál estás visitando ahora?</div>
        <div style="font-size:12px;color:var(--text2);margin:4px 0 14px">Conviene una constancia por cada uno: así cada responsable recibe la suya. Para los demás, volvé a la visita y elegí «Nueva».</div>
        ${lugares.map((l, k) => `<button type="button" class="btn btn-secondary" data-k="${k}" style="width:100%;margin-bottom:8px;text-align:left">${l.tipo === 'via_publica' ? '🛣' : '🏭'} ${esc(L.resumen([l]))}</button>`).join('')}
        <button type="button" data-k="todos" style="width:100%;background:none;border:none;color:var(--text2);padding:10px;cursor:pointer;font-family:var(--font)">Todos en una sola constancia</button></div>`;
      d.onclick = e => {
        const k = e.target.closest('[data-k]')?.dataset.k;
        if (k === undefined) return;
        d.remove(); ok(k === 'todos' ? lugares : [lugares[Number(k)]]);
      };
    });
  }

  // Logo del cliente para la constancia abierta: el del establecimiento o, si no
  // tiene, el de otro del mismo cliente. Sale de la copia del dispositivo, sin señal.
  async function ponerLogo() {
    if (CONST_STATE.logoCliente || CONST_STATE.logoQuitado) return;
    if (!_grupos.length) await cargar();
    const n = String(CONST_STATE.datos.establecimiento_sector || '').split(' — ')[0].split(' / ')[0].trim().toLowerCase();
    const id = Number(CONST_STATE.destinoId || (CONST_STATE.datos.lugares || []).find(l => l.destino_id)?.destino_id) || 0;
    const d = _destinosCache.find(x => x.id === id) || (n && _destinosCache.find(x => String(x.nombre || '').trim().toLowerCase() === n));
    if (!d) return;
    const hermanos = grupoDe(d.id)?.items.map(i => i.id) || [];
    CONST_STATE.logoCliente = d.logo_url || _destinosCache.find(x => x.logo_url && hermanos.includes(x.id))?.logo_url || null;
  }

  // Responsables de los sectores de la constancia abierta, para proponerlos al enviar.
  async function responsables() {
    if (!_grupos.length) await cargar();
    return L.responsablesDe(_grupos, CONST_STATE.datos.lugares);
  }
  const htmlResponsables = lista => lista.length ? `<div style="margin-bottom:16px"><div style="font-size:12px;color:var(--text2);font-weight:600;margin-bottom:8px;text-transform:uppercase">Responsables de los sectores visitados</div>
    ${lista.map(r => `<div style="background:var(--bg3);border-radius:8px;padding:8px 12px;margin-bottom:6px;font-size:13px"><b>${esc(r.sector)}</b>: ${r.nombre ? esc(r.nombre) + (r.emails.length ? '' : ' <span style="color:var(--orange)">(sin correo cargado)</span>') : '<span style="color:var(--orange)">sin responsable asignado</span>'}</div>`).join('')}</div>` : '';

  global.Establecimientos = { ponerLogo, elegirLugar, responsables, htmlResponsables, cargar, grupos: () => _grupos, grupoDe, grupoDeNombre, completar, paraEspontanea, limpiarEspontanea, lugaresEspontanea, paraVisita, paraConstancia, filasBuscador, abrir };
})(window);
