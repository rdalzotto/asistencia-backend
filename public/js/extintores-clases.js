// ── AGENTES EXTINTORES, CLASES DE FUEGO Y CAPACIDADES (28/12/2026, pedido de Rogelio) ──
// Los códigos son los mismos de EXIT Riesgos y del Sistema de Gestión. Lo que no está se
// agrega desde la pantalla: el agente se guarda como «Nombre (AB)» y la capacidad con su
// unidad («6 L»). Las capacidades viejas, sin unidad, son kg.
(function (raiz) {
  'use strict';
  const FUEGOS = { A: 'sólidos comunes', B: 'líquidos y gases inflamables', C: 'equipos eléctricos con tensión', D: 'metales combustibles', K: 'aceites y grasas de cocina', L: 'baterías de litio' };
  const POLVO = ['1', '2.5', '5', '10', '25', '50', '70', '100'];
  // sin: puntos del control que ese extintor no lleva.
  const AGENTES = {
    ABC: { nombre: 'Polvo químico', fuegos: 'ABC', unidad: 'kg', medidas: POLVO },
    BC: { nombre: 'Polvo químico', fuegos: 'BC', unidad: 'kg', medidas: POLVO },
    CO2: { nombre: 'Dióxido de carbono CO2', fuegos: 'BC', unidad: 'kg', medidas: ['2', '3.5', '5', '7', '10'], sin: ['manometro'], nota: 'El CO2 no lleva manómetro: ese punto queda en «No aplica».' },
    HCFC: { nombre: 'Halogenado HCFC 123', fuegos: 'ABC', unidad: 'kg', medidas: ['1', '2.5', '5', '10'] },
    Agua: { nombre: 'Agua bajo presión', fuegos: 'A', unidad: 'L', medidas: ['10', '50', '100'], nota: 'No usar en equipos eléctricos con tensión.' },
    Espuma: { nombre: 'Espuma AFFF', fuegos: 'AB', unidad: 'L', medidas: ['6', '9', '10', '50', '100', '150'], nota: 'No usar en equipos eléctricos con tensión.' },
    K: { nombre: 'Acetato de potasio', fuegos: 'K', unidad: 'L', medidas: ['2.5', '6', '10', '25'] },
    D: { nombre: 'Polvo especial para metales', fuegos: 'D', unidad: 'kg', medidas: ['5', '10', '25', '50'], nota: 'Cada metal necesita su agente: controlá en la etiqueta que sirva para el que hay en el lugar.' },
    L: { nombre: 'Para baterías de litio', fuegos: 'L', unidad: 'L', medidas: ['1', '2', '6', '9'] },
  };
  const limpio = (s, n) => String(s ?? '').replace(/[()<>"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

  function describir(clase) {
    const a = AGENTES[clase];
    if (a) return { ...a, propio: false };
    const m = String(clase || '').match(/^(.+) \(([ABCDKL]+)\)$/);
    return { nombre: m ? m[1] : String(clase || ''), fuegos: m ? m[2] : '', unidad: 'kg', medidas: [], propio: true };
  }
  const nombreDe = clase => { const d = describir(clase); return d.nombre ? d.nombre + (d.fuegos ? ` (${d.fuegos})` : '') : 'Sin agente'; };
  const fuegosDe = clase => [...describir(clase).fuegos].map(f => `${f}: ${FUEGOS[f]}`).join(' · ');
  const conUnidad = v => { const s = String(v ?? '').trim(); return /^[\d.,]+$/.test(s) ? s.replace(',', '.') + ' kg' : s; };
  const verCapacidad = v => conUnidad(v).replace('.', ',');

  // Agente nuevo: nombre y clases de fuego, en el orden de siempre.
  function armarAgente(nombre, fuegos) {
    const n = limpio(nombre, 60), f = Object.keys(FUEGOS).filter(x => [...(fuegos || [])].includes(x)).join('');
    if (!n) throw new Error('Escribí el agente extintor');
    if (!f) throw new Error('Marcá para qué clases de fuego sirve');
    const igual = Object.keys(AGENTES).find(k => AGENTES[k].fuegos === f && AGENTES[k].nombre.toLowerCase() === n.toLowerCase());
    return igual || `${n} (${f})`;
  }
  function armarCapacidad(numero, unidad) {
    const s = String(numero ?? '').trim().replace(',', '.'), n = Number(s);
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(s) || !(n > 0)) throw new Error('Escribí la capacidad en números, por ejemplo 2,5');
    return `${n} ${unidad === 'L' ? 'L' : 'kg'}`;
  }
  const unicos = l => [...new Set(l.filter(Boolean))];
  // usados: [{ clase, capacidad }] ya cargados antes, en este u otros dispositivos.
  const agentes = (usados, actual) => unicos([...Object.keys(AGENTES), ...(usados || []).map(u => u.clase).filter(c => /\([ABCDKL]+\)$/.test(c || '')), actual]);
  function capacidades(clase, usados, actual) {
    const d = describir(clase), orden = v => (/L$/.test(v) ? 10000 : 0) + parseFloat(v);
    return unicos([...d.medidas.map(m => `${m} ${d.unidad}`), ...(usados || []).filter(u => u.clase === clase).map(u => conUnidad(u.capacidad)), conUnidad(actual)]).sort((a, b) => orden(a) - orden(b));
  }
  // Al cambiar el agente: la capacidad que no corresponde se borra, y los puntos que
  // ese extintor no lleva pasan a «No aplica» (o vuelven a quedar sin revisar).
  function cambiarAgente(ext, clase, usados) {
    const antes = describir(ext.clase).sin || [], ahora = describir(clase).sin || [];
    const sirve = capacidades(clase, usados).includes(conUnidad(ext.capacidad)); // antes de cambiarlo: usados puede incluir a este mismo
    ext.clase = clase; ext.checks = ext.checks || {};
    for (const p of antes) if (!ahora.includes(p) && ext.checks[p] === 'na') ext.checks[p] = '';
    for (const p of ahora) if (!ext.checks[p]) ext.checks[p] = 'na';
    if (!sirve) ext.capacidad = '';
    return ext;
  }

  const publico = { FUEGOS, AGENTES, describir, nombreDe, fuegosDe, conUnidad, verCapacidad, armarAgente, armarCapacidad, agentes, capacidades, cambiarAgente };
  if (typeof module !== 'undefined' && module.exports) module.exports = publico;
  else raiz.Clases = publico;
})(typeof window !== 'undefined' ? window : globalThis);
