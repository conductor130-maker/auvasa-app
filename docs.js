/* Documentos: guarda PDF en el dispositivo y léelos dentro de la app (visor propio basado en pdf.js) */
(function () {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const kb = n => n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const fecha = t => new Date(t).toLocaleDateString('es');
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ---------- almacenamiento (IndexedDB): 'meta' = datos de cada PDF, 'blob' = el PDF, 'carpetas' = carpetas ---------- */
let dbp = null;
const db = () => dbp || (dbp = new Promise((ok, ko) => {
  const r = indexedDB.open('auvasa-docs', 2);
  r.onupgradeneeded = e => {
    const d = r.result;
    if (e.oldVersion < 1) { d.createObjectStore('meta', { keyPath: 'id', autoIncrement: true }); d.createObjectStore('blob'); }
    if (e.oldVersion < 2) d.createObjectStore('carpetas', { keyPath: 'id', autoIncrement: true });
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = null; ko(r.error); };
}));
const fin = t => new Promise((ok, ko) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error); });
const pedir = rq => new Promise((ok, ko) => { rq.onsuccess = () => ok(rq.result); rq.onerror = () => ko(rq.error); });
async function todos(st) { const d = await db(); return pedir(d.transaction(st).objectStore(st).getAll()); }
async function blobDe(id) { const d = await db(); return pedir(d.transaction('blob').objectStore('blob').get(id)); }
async function guardarVarios(st, arr) { const d = await db(), t = d.transaction(st, 'readwrite'); arr.forEach(x => t.objectStore(st).put(x)); return fin(t); }
const guardarMeta = m => guardarVarios('meta', [m]);
async function nuevoDoc(m, blob) {
  const d = await db(), t = d.transaction(['meta', 'blob'], 'readwrite');
  const rq = t.objectStore('meta').add(m); rq.onsuccess = () => t.objectStore('blob').put(blob, rq.result);
  return fin(t);
}
async function nuevaCarpetaDB(c) { const d = await db(), t = d.transaction('carpetas', 'readwrite'); const rq = t.objectStore('carpetas').add(c); await fin(t); return rq.result; }
async function borrarVarios(docIds, carpIds) {
  const d = await db(), t = d.transaction(['meta', 'blob', 'carpetas'], 'readwrite');
  docIds.forEach(i => { t.objectStore('meta').delete(i); t.objectStore('blob').delete(i); });
  carpIds.forEach(i => t.objectStore('carpetas').delete(i));
  return fin(t);
}

/* ---------- pantalla de documentos (carpetas, orden propio de cada usuario) ---------- */
let lista = [], carpetas = [], carpetaActual = null, ordenando = false, enlazado = false, avisoT = null, hojaOps = [];
const ultimas = new Map();   // última posición de lectura (en memoria) mientras se confirma el guardado en la base de datos
const modoOrden = () => { try { return localStorage.getItem('dc_orden') || 'manual'; } catch (_) { return 'manual'; } };
const ord = x => x.orden != null ? x.orden : (x.date || 0);
const hijosC = p => carpetas.filter(c => (c.parent == null ? null : c.parent) === p);
const hijosD = p => lista.filter(m => (m.carpeta == null ? null : m.carpeta) === p);
function ordenar(arr, modo) {
  const a = arr.slice();
  if (modo === 'az') a.sort((x, y) => x.name.localeCompare(y.name, 'es', { numeric: true }));
  else if (modo === 'reciente') a.sort((x, y) => (y.date || 0) - (x.date || 0));
  else a.sort((x, y) => ord(x) - ord(y) || x.id - y.id);
  return a;
}
function ruta(id) { const r = []; let c = carpetas.find(x => x.id === id), n = 0; while (c && n++ < 50) { r.unshift(c); c = carpetas.find(x => x.id === c.parent); } return r; }
function descendientes(id) { const out = [id]; for (let i = 0; i < out.length; i++) carpetas.forEach(c => { if (c.parent === out[i] && !out.includes(c.id)) out.push(c.id); }); return out; }
const rutaTexto = id => id == null ? 'Documentos' : ruta(id).map(c => c.name).join(' › ');

function aviso(txt, error) {
  const el = $('#dc-aviso'); if (!el) return; clearTimeout(avisoT);
  el.innerHTML = txt ? '<div class="dc-msg-top' + (error ? ' dc-err' : '') + '">' + txt + '</div>' : '';
  if (txt) avisoT = setTimeout(() => { el.innerHTML = ''; }, 7000);
}
function acciones(k, i, n, plano) {
  if (ordenando && !plano) return '<button data-a="sube"' + (i === 0 ? ' disabled' : '') + ' title="Subir">▲</button><button data-a="baja"' + (i === n - 1 ? ' disabled' : '') + ' title="Bajar">▼</button>';
  return '<button data-a="menu" title="Más opciones">⋮</button>';
}
function filaCarpeta(c, plano, i, n) {
  const hijos = hijosC(c.id).length + hijosD(c.id).length;
  return '<div class="dc-item dc-carpeta" data-k="c" data-id="' + c.id + '"><div class="dc-ico">📁</div><div class="dc-info"><b>' + esc(c.name) + '</b><small>' +
    (plano ? 'en ' + esc(rutaTexto(c.parent)) + ' · ' : '') + hijos + (hijos === 1 ? ' elemento' : ' elementos') + '</small></div>' + acciones('c', i, n, plano) + '</div>';
}
function filaDoc(m, plano, i, n) {
  return '<div class="dc-item" data-k="d" data-id="' + m.id + '"><div class="dc-ico">📄</div><div class="dc-info"><b>' + esc(m.name) + '</b><small>' +
    (plano ? 'en ' + esc(rutaTexto(m.carpeta == null ? null : m.carpeta)) + ' · ' : '') + kb(m.size) + (m.pages ? ' · ' + m.pages + ' págs' : '') + ' · ' + fecha(m.date) + '</small></div>' + acciones('d', i, n, plano) + '</div>';
}
async function render() {
  const el = $('#dc-lista'); if (!el) return;
  try { [lista, carpetas] = await Promise.all([todos('meta'), todos('carpetas')]); }
  catch (_) { el.innerHTML = '<p class="dc-vacio">Este navegador no permite guardar documentos aquí (¿navegación privada?).</p>'; return; }
  lista.forEach(m => { const u = ultimas.get(m.id); if (u) { m.last = u.last; if (u.pages) m.pages = u.pages; } });
  if (carpetaActual != null && !carpetas.some(c => c.id === carpetaActual)) carpetaActual = null;
  const modo = modoOrden(); if (modo !== 'manual') ordenando = false;
  $('#dc-orden').value = modo; $('#dc-ordenar').textContent = ordenando ? '✔ Listo' : '↕ Ordenar'; $('#dc-ordenar').classList.toggle('dc-on', ordenando);
  const txt = norm($('#dc-buscar').value.trim()); let h = '';
  if (txt) {
    const cs = ordenar(carpetas.filter(c => norm(c.name).includes(txt)), 'az'), ds = ordenar(lista.filter(m => norm(m.name).includes(txt)), 'az');
    h = cs.map(c => filaCarpeta(c, true)).join('') + ds.map(m => filaDoc(m, true)).join('');
    if (!cs.length && !ds.length) h = '<p class="dc-vacio">Nada coincide con la búsqueda.</p>';
  } else {
    if (carpetaActual != null) h += '<div class="dc-ruta"><button data-ir="">📚 Documentos</button>' + ruta(carpetaActual).map((c, i, r) => ' › ' + (i === r.length - 1 ? '<b>' + esc(c.name) + '</b>' : '<button data-ir="' + c.id + '">' + esc(c.name) + '</button>')).join('') + '</div>';
    const cs = ordenar(hijosC(carpetaActual), modo), ds = ordenar(hijosD(carpetaActual), modo);
    h += cs.map((c, i) => filaCarpeta(c, false, i, cs.length)).join('') + ds.map((m, i) => filaDoc(m, false, i, ds.length)).join('');
    if (!cs.length && !ds.length) h += '<p class="dc-vacio">' + (carpetaActual != null ? 'Esta carpeta está vacía.<br>Pulsa <b>＋ Añadir PDF</b> para guardar aquí un documento.' : (lista.length || carpetas.length ? '' : 'Todavía no has guardado ningún PDF.<br>Pulsa <b>＋ Añadir PDF</b> o crea una <b>📁 carpeta</b> para organizarlos.')) + '</p>';
  }
  el.innerHTML = h;
  const total = lista.reduce((s, m) => s + m.size, 0);
  $('#dc-resumen').textContent = lista.length ? lista.length + ' documento' + (lista.length > 1 ? 's' : '') + ' · ' + kb(total) + ' guardados en este dispositivo. Cada usuario tiene sus propias carpetas y su orden. Si borras los datos del navegador, se pierden.' : 'Los PDF y carpetas que añadas se guardan en este dispositivo y se pueden leer sin conexión.';
}
function irCarpeta(id) {
  carpetaActual = id; ordenando = false; $('#dc-buscar').value = '';
  history.pushState({ pantalla: 'pantalla-documentos', tab: 'mis', carpeta: id }, '', '#pantalla-documentos'); render(); window.scrollTo(0, 0);
}
async function anadir(files) {
  let ok = 0; const mal = [], base = Date.now();
  for (const f of files) {
    let cab = ''; try { cab = await f.slice(0, 1024).text(); } catch (_) {}
    if (!/%PDF/.test(cab)) { mal.push(f.name); continue; }
    try { await nuevoDoc({ name: f.name.replace(/\.pdf$/i, ''), size: f.size, date: Date.now(), orden: base + ok, carpeta: carpetaActual, pages: null, last: null }, f.slice(0, f.size, 'application/pdf')); ok++; }
    catch (_) { aviso('No se pudo guardar «' + esc(f.name) + '». Puede que no quede espacio en el dispositivo.', true); return render(); }
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) {}
  await render();
  const partes = []; if (ok) partes.push(ok + (ok > 1 ? ' documentos añadidos' : ' documento añadido') + (carpetaActual != null ? ' a «' + esc(rutaTexto(carpetaActual)) + '»' : '')); if (mal.length) partes.push('no es un PDF: ' + mal.map(esc).join(', '));
  aviso(partes.join(' · '), !ok && mal.length > 0);
}
function descargar(blob, nombre) {
  const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nombre.replace(/\.pdf$/i, '') + '.pdf';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
async function compartir(blob, nombre) {
  const f = new File([blob], nombre.replace(/\.pdf$/i, '') + '.pdf', { type: 'application/pdf' });
  try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: nombre }); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  descargar(blob, nombre);
}

/* hoja de opciones que sube desde abajo */
function cerrarHoja() { const h = $('#dc-hoja'); if (h) h.classList.add('oculto'); }
function hoja(titulo, ops) {
  let h = $('#dc-hoja');
  if (!h) {
    h = document.createElement('div'); h.id = 'dc-hoja'; h.className = 'dc-hoja oculto';
    h.innerHTML = '<div class="dc-hoja-fondo"></div><div class="dc-hoja-caja"><div class="dc-hoja-tit"></div><div class="dc-hoja-lista"></div><button class="dc-hoja-x">Cancelar</button></div>';
    document.body.appendChild(h);
    h.addEventListener('click', e => {
      if (e.target.classList.contains('dc-hoja-fondo') || e.target.classList.contains('dc-hoja-x')) return cerrarHoja();
      const b = e.target.closest('button[data-i]'); if (b && !b.disabled) { const f = hojaOps[+b.dataset.i].f; cerrarHoja(); f(); }
    });
  }
  hojaOps = ops; $('.dc-hoja-tit', h).textContent = titulo;
  $('.dc-hoja-lista', h).innerHTML = ops.map((o, i) => '<button data-i="' + i + '"' + (o.off ? ' disabled' : '') + (o.peligro ? ' class="dc-peligro"' : '') + '>' + esc(o.t) + '</button>').join('');
  h.classList.remove('oculto');
}

/* acciones sobre carpetas y documentos */
const buscar = (k, id) => k === 'c' ? carpetas.find(x => x.id === id) : lista.find(x => x.id === id);
async function nuevaCarpeta() {
  const n = prompt('Nombre de la carpeta nueva' + (carpetaActual != null ? ' (dentro de «' + rutaTexto(carpetaActual) + '»)' : '') + ':'); if (!n || !n.trim()) return;
  await nuevaCarpetaDB({ name: n.trim(), parent: carpetaActual, orden: Date.now(), date: Date.now() }); await render();
}
async function renombrar(k, id) {
  const x = buscar(k, id); if (!x) return; const n = prompt('Nuevo nombre:', x.name);
  if (n && n.trim() && n.trim() !== x.name) { x.name = n.trim(); await guardarVarios(k === 'c' ? 'carpetas' : 'meta', [x]); render(); }
}
async function eliminar(k, id) {
  const x = buscar(k, id); if (!x) return;
  if (k === 'd') { if (confirm('¿Eliminar «' + x.name + '» de este dispositivo?')) { await borrarVarios([id], []); render(); } return; }
  const cs = descendientes(id), ds = lista.filter(m => cs.includes(m.carpeta == null ? null : m.carpeta));
  if (!confirm('¿Eliminar la carpeta «' + x.name + '»' + (ds.length ? ' y los ' + ds.length + ' documento' + (ds.length > 1 ? 's' : '') + ' que contiene' : '') + '?')) return;
  await borrarVarios(ds.map(m => m.id), cs); if (cs.includes(carpetaActual)) carpetaActual = null; render();
}
async function mover(k, id, destino) {
  const x = buscar(k, id); if (!x) return;
  if (k === 'c') x.parent = destino; else x.carpeta = destino; x.orden = Date.now();
  await guardarVarios(k === 'c' ? 'carpetas' : 'meta', [x]); await render();
  aviso('«' + esc(x.name) + '» movido a «' + esc(rutaTexto(destino)) + '»');
}
function elegirDestino(k, id) {
  const x = buscar(k, id); if (!x) return; const actual = (k === 'c' ? x.parent : x.carpeta); const act = actual == null ? null : actual;
  const fuera = k === 'c' ? descendientes(id) : [], ops = [{ t: '📚 Documentos (inicio)' + (act === null ? '  ✓' : ''), off: act === null, f: () => mover(k, id, null) }];
  (function rec(p, n) { ordenar(hijosC(p), 'az').forEach(c => { if (fuera.includes(c.id)) return; const aqui = act === c.id; ops.push({ t: '\u00a0\u00a0'.repeat(n) + '📁 ' + c.name + (aqui ? '  ✓' : ''), off: aqui, f: () => mover(k, id, c.id) }); rec(c.id, n + 1); }); })(null, 0);
  hoja('Mover «' + x.name + '» a…', ops);
}
function menu(k, id) {
  const x = buscar(k, id); if (!x) return;
  if (k === 'd') hoja(x.name, [
    { t: '📖 Abrir', f: () => abrirDoc(id) }, { t: '✏️ Cambiar nombre', f: () => renombrar('d', id) }, { t: '📂 Mover a otra carpeta…', f: () => elegirDestino('d', id) },
    { t: '⬇ Guardar o compartir', f: async () => { const b = await blobDe(id); if (b) compartir(b, x.name); } }, { t: '🗑️ Eliminar', peligro: true, f: () => eliminar('d', id) }]);
  else hoja('📁 ' + x.name, [
    { t: '📂 Abrir carpeta', f: () => irCarpeta(id) }, { t: '✏️ Cambiar nombre', f: () => renombrar('c', id) }, { t: '📂 Mover a otra carpeta…', f: () => elegirDestino('c', id) },
    { t: '🗑️ Eliminar carpeta', peligro: true, f: () => eliminar('c', id) }]);
}
async function reordenar(k, id, dir) {
  const s = ordenar(k === 'c' ? hijosC(carpetaActual) : hijosD(carpetaActual), 'manual'), i = s.findIndex(x => x.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= s.length) return;
  [s[i], s[j]] = [s[j], s[i]]; s.forEach((x, n) => { x.orden = n + 1; });
  await guardarVarios(k === 'c' ? 'carpetas' : 'meta', s); render();
}
function enlazar() {
  if (enlazado) return; enlazado = true;
  $('#dc-add').addEventListener('change', e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) anadir(fs); });
  $('#dc-nueva').addEventListener('click', nuevaCarpeta);
  $('#dc-buscar').addEventListener('input', render);
  $('#dc-orden').addEventListener('change', e => { try { localStorage.setItem('dc_orden', e.target.value); } catch (_) {} render(); });
  $('#dc-ordenar').addEventListener('click', () => { if (modoOrden() !== 'manual') { try { localStorage.setItem('dc_orden', 'manual'); } catch (_) {} } ordenando = !ordenando; render(); });
  $('#dc-lista').addEventListener('click', e => {
    const cr = e.target.closest('[data-ir]'); if (cr) { irCarpeta(cr.dataset.ir === '' ? null : +cr.dataset.ir); return; }
    const b = e.target.closest('button[data-a]'), it = e.target.closest('.dc-item'); if (!it) return;
    const k = it.dataset.k, id = +it.dataset.id;
    if (b) { if (b.disabled) return; const a = b.dataset.a; if (a === 'menu') menu(k, id); else reordenar(k, id, a === 'sube' ? -1 : 1); }
    else if (ordenando) return;
    else if (k === 'c') irCarpeta(id); else abrirDoc(id);
  });
}
window.docsInit = function (nueva) {   // nueva = se entra desde otra pantalla (empieza en el inicio); si no, se vuelve atrás y se conserva carpeta y pestaña
  enlazar(); enlazarC(); const st = history.state, vuelve = !nueva && st && st.pantalla === 'pantalla-documentos';
  carpetaActual = vuelve && st.carpeta != null ? st.carpeta : null; cpath = vuelve && st.cpath ? st.cpath : ''; ordenando = false;
  setTab(vuelve && st.tab ? st.tab : tabGuardada(), false);
};

/* ---------- documentos compartidos: los sube el administrador al repositorio (carpeta «documentos») y los ven todos ---------- */
const REPO_LIBRO = 'libro_horarios.pdf', CACHE_DOCS = 'auvasa-docs-compartidos', TTL = 15 * 60e3;
let tab = 'comp', arbol = null, arbolT = 0, arbolAviso = '', cpath = '', cEnlazado = false, copias = new Set(), filasC = [];
const tabGuardada = () => { try { return localStorage.getItem('dc_tab') || 'comp'; } catch (_) { return 'comp'; } };
const DIR = () => (window.DOCS_REPO && window.DOCS_REPO.dir) || 'documentos';
const repoInfo = () => { const o = window.DOCS_REPO || {}; return { owner: o.owner || location.hostname.split('.')[0], repo: o.repo || location.pathname.split('/')[1] || '' }; };
const dirDe = r => r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : '';
const limpio = n => (n.replace(/\.pdf$/i, '').replace(/^\s*\d{1,3}(?:\s*[-_.)]\s*|\s+)(?=[^\d\s])/, '').replace(/_/g, ' ').trim()) || n;   // «01 Reglamento_interno.pdf» → «Reglamento interno»
const urlDe = e => new URL(e.p.split('/').map(encodeURIComponent).join('/'), document.baseURI).href + '?v=' + String(e.s || '0').slice(0, 10);
const leerArbolCache = () => { try { const c = JSON.parse(localStorage.getItem('dc_arbol')); return c && c.arbol; } catch (_) { return null; } };
async function cargarArbol(forzar) {
  let cache = null; try { cache = JSON.parse(localStorage.getItem('dc_arbol')); } catch (_) {}
  if (!forzar && cache && Date.now() - cache.t < TTL) return { arbol: cache.arbol, t: cache.t, origen: 'cache' };
  const R = repoInfo(), dir = DIR(); let motivo = '';
  for (const ref of ['HEAD', 'main', 'master']) {
    try {
      const r = await fetch('https://api.github.com/repos/' + R.owner + '/' + R.repo + '/git/trees/' + ref + '?recursive=1', { headers: { Accept: 'application/vnd.github+json' } });
      if (r.status === 404) continue;
      if (r.status === 403 || r.status === 429) { motivo = 'GitHub limita las consultas por ahora.'; break; }
      if (!r.ok) { motivo = 'Error ' + r.status + ' al consultar la lista.'; break; }
      const j = await r.json(), arr = (j.tree || []).filter(e => e.path === REPO_LIBRO || e.path.startsWith(dir + '/')).map(e => ({ p: e.path, t: e.type === 'tree' ? 't' : 'b', s: e.sha, z: e.size || 0 }));
      const t = Date.now(); try { localStorage.setItem('dc_arbol', JSON.stringify({ t, arbol: arr })); } catch (_) {}
      return { arbol: arr, t, origen: 'red' };
    } catch (_) { motivo = 'Sin conexión.'; break; }
  }
  if (cache && cache.arbol) return { arbol: cache.arbol, t: cache.t, origen: 'cache', aviso: (motivo || 'No se encontró el repositorio.') + ' Se muestra la última lista guardada.' };
  const err = new Error(motivo); err.mensaje = motivo || 'No se encontró el repositorio. Revisa la configuración.'; throw err;
}
function parsear(arr) {
  const dir = DIR(), carp = new Set(), archivos = []; let libro = null;
  const padres = r => { for (let p = dirDe(r); p; p = dirDe(p)) carp.add(p); };
  arr.forEach(e => {
    if (e.p === REPO_LIBRO) { libro = Object.assign({}, e, { rel: REPO_LIBRO, carpeta: '', nombre: 'Libro de horarios 2026', fijo: true }); return; }
    const rel = e.p.slice(dir.length + 1); if (!rel) return;
    if (e.t === 't') { carp.add(rel); padres(rel); }
    else if (/\.pdf$/i.test(rel)) { archivos.push(Object.assign({}, e, { rel, carpeta: dirDe(rel), nombre: limpio(rel.split('/').pop()) })); padres(rel); }
  });
  return { carp: Array.from(carp), archivos, libro };
}
const vistos = () => { try { return JSON.parse(localStorage.getItem('dc_vistos')); } catch (_) { return null; } };
function marcarVisto(e) { const v = vistos() || {}; v[e.p] = e.s; try { localStorage.setItem('dc_vistos', JSON.stringify(v)); } catch (_) {} }
function inicializarVistos() { if (vistos() || !arbol) return; const v = {}; arbol.archivos.concat(arbol.libro ? [arbol.libro] : []).forEach(a => { v[a.p] = a.s; }); try { localStorage.setItem('dc_vistos', JSON.stringify(v)); } catch (_) {} }
function estado(e) { const v = vistos(); if (!v) return ''; return v[e.p] === undefined ? 'nuevo' : v[e.p] !== e.s ? 'act' : ''; }
async function refrescarCopias() { copias = new Set(); try { const c = await caches.open(CACHE_DOCS); (await c.keys()).forEach(r => copias.add(r.url)); } catch (_) {} }
async function limpiarCopias() {
  if (!arbol) return; try { const c = await caches.open(CACHE_DOCS), ok = new Set(arbol.archivos.concat(arbol.libro ? [arbol.libro] : []).map(urlDe));
    for (const r of await c.keys()) if (!ok.has(r.url)) { await c.delete(r); copias.delete(r.url); } } catch (_) {}
}
async function blobCompartido(e, silencio) {
  const url = urlDe(e); let c = null;
  try { c = await caches.open(CACHE_DOCS); const h = await c.match(url); if (h) { if (!silencio) marcarVisto(e); return await h.blob(); } } catch (_) {}
  let r; try { r = await fetch(url); } catch (_) { throw { mensaje: 'Sin conexión, y este documento todavía no está guardado en el móvil.' }; }
  if (!r.ok) throw { mensaje: r.status === 404 ? 'El documento todavía se está publicando o ya no existe. Prueba en 1–2 minutos y pulsa ↻ Actualizar.' : 'No se pudo descargar el documento (error ' + r.status + ').' };
  try { if (c) { await c.put(url, r.clone()); copias.add(url); } } catch (_) {}
  if (!silencio) marcarVisto(e); return r.blob();
}
function abrirCompartido(e, page) {
  let last = null; try { last = JSON.parse(localStorage.getItem('dc_last_' + e.p)); } catch (_) {}
  return abrirVisor({ titulo: e.nombre, lastKey: 'dc_last_' + e.p, last, page, getBlob: () => blobCompartido(e) });
}
function filaCompartida(e, plano) {
  const i = filasC.push({ k: 'd', e }) - 1, st = estado(e), off = copias.has(urlDe(e));
  return '<div class="dc-item' + (e.fijo ? ' dc-fijo' : '') + '" data-ix="' + i + '"><div class="dc-ico">' + (e.fijo ? '📘' : '📄') + '</div><div class="dc-info"><b>' + esc(e.nombre) + '</b><small>' +
    (plano ? 'en ' + esc(e.carpeta ? e.carpeta.split('/').map(limpio).join(' › ') : 'Documentos') + ' · ' : '') + (e.z ? kb(e.z) : 'PDF') +
    (st === 'nuevo' ? ' · <span class="dc-badge">🆕 Nuevo</span>' : st === 'act' ? ' · <span class="dc-badge dc-badge-act">↻ Actualizado</span>' : '') + (off ? ' · ✓ sin conexión' : '') + '</small></div><button data-a="menu" title="Más opciones">⋮</button></div>';
}
function filaCarpetaC(rel, plano) {
  const i = filasC.push({ k: 'c', rel }) - 1, n = arbol.carp.filter(c => dirDe(c) === rel).length + arbol.archivos.filter(a => a.carpeta === rel).length;
  const nuevo = arbol.archivos.some(a => (a.carpeta === rel || a.carpeta.startsWith(rel + '/')) && estado(a));
  return '<div class="dc-item dc-carpeta" data-ix="' + i + '"><div class="dc-ico">📁</div><div class="dc-info"><b>' + esc(limpio(rel.split('/').pop())) + (nuevo ? ' <span class="dc-badge">🆕</span>' : '') + '</b><small>' +
    (plano ? 'en ' + esc(dirDe(rel) ? dirDe(rel).split('/').map(limpio).join(' › ') : 'Documentos') + ' · ' : '') + n + (n === 1 ? ' elemento' : ' elementos') + '</small></div></div>';
}
const natural = (a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
async function renderC(forzar) {
  const lista = $('#dc-c-lista'); if (!lista) return;
  if (!arbol || forzar || Date.now() - arbolT > TTL) {
    if (!arbol || forzar) lista.innerHTML = '<p class="dc-vacio">Cargando lista de documentos…</p>';
    try { const r = await cargarArbol(forzar); arbol = parsear(r.arbol); arbolT = r.t; arbolAviso = r.aviso || ''; await refrescarCopias(); inicializarVistos(); if (r.origen === 'red') limpiarCopias(); }
    catch (err) {
      if (arbol) { arbolAviso = err.mensaje || ''; } else {
        filasC = []; const libro = { p: REPO_LIBRO, s: '0', z: 0, nombre: 'Libro de horarios 2026', fijo: true, carpeta: '' };
        lista.innerHTML = '<p class="dc-vacio">No se pudo cargar la lista de documentos compartidos.<br>' + esc(err.mensaje || 'Comprueba la conexión.') + '</p>' + filaCompartida(libro, false); $('#dc-c-nota').textContent = ''; return;
      }
    }
  }
  filasC = []; const txt = norm($('#dc-c-buscar').value.trim()); let h = '';
  if (txt) {
    const cs = arbol.carp.filter(c => norm(limpio(c.split('/').pop())).includes(txt)).sort(natural), ds = arbol.archivos.filter(a => norm(a.nombre).includes(txt)).sort((a, b) => natural(a.rel, b.rel));
    h = (arbol.libro && norm(arbol.libro.nombre).includes(txt) ? filaCompartida(arbol.libro, false) : '') + cs.map(c => filaCarpetaC(c, true)).join('') + ds.map(a => filaCompartida(a, true)).join('');
    if (!h) h = '<p class="dc-vacio">Nada coincide con la búsqueda.</p>';
  } else {
    if (cpath && !arbol.carp.includes(cpath)) cpath = '';
    if (cpath) h += '<div class="dc-ruta"><button data-cp="">📚 Documentos</button>' + cpath.split('/').map((s, i, r) => ' › ' + (i === r.length - 1 ? '<b>' + esc(limpio(s)) + '</b>' : '<button data-cp="' + encodeURIComponent(r.slice(0, i + 1).join('/')) + '">' + esc(limpio(s)) + '</button>')).join('') + '</div>';
    else if (arbol.libro) h += filaCompartida(arbol.libro, false);
    h += arbol.carp.filter(c => dirDe(c) === cpath).sort(natural).map(c => filaCarpetaC(c, false)).join('') + arbol.archivos.filter(a => a.carpeta === cpath).sort((a, b) => natural(a.rel, b.rel)).map(a => filaCompartida(a, false)).join('');
    if (!arbol.carp.length && !arbol.archivos.length && !arbol.libro) h = '<p class="dc-vacio">Todavía no hay documentos compartidos.<br><small>Quien administra la app los añade subiendo PDF a la carpeta «' + esc(DIR()) + '» del repositorio.</small></p>';
    else if (cpath && !h.includes('dc-item')) h += '<p class="dc-vacio">Esta carpeta está vacía.</p>';
  }
  lista.innerHTML = h;
  const mins = Math.max(0, Math.round((Date.now() - arbolT) / 60000)), tot = arbol.archivos.length + (arbol.libro ? 1 : 0);
  $('#dc-c-nota').textContent = tot + ' documento' + (tot === 1 ? '' : 's') + ' compartido' + (tot === 1 ? '' : 's') + ' · lista actualizada ' + (mins < 1 ? 'ahora mismo' : 'hace ' + mins + ' min') + (arbolAviso ? ' · ' + arbolAviso : '');
}
function irC(path) {
  cpath = path; $('#dc-c-buscar').value = '';
  history.pushState({ pantalla: 'pantalla-documentos', tab: 'comp', cpath: path }, '', '#pantalla-documentos'); renderC(); window.scrollTo(0, 0);
}
async function guardarTodo() {
  if (!arbol) return; const todos = arbol.archivos.concat(arbol.libro ? [arbol.libro] : []), falta = todos.filter(a => !copias.has(urlDe(a)));
  if (!falta.length) return aviso('✓ Todos los documentos compartidos ya están guardados en el móvil.');
  if (!confirm('Se descargarán ' + falta.length + ' documento' + (falta.length > 1 ? 's' : '') + ' (' + kb(falta.reduce((s, a) => s + (a.z || 0), 0)) + ') para leerlos sin conexión. ¿Seguir?')) return;
  let n = 0, mal = 0; for (const a of falta) { aviso('Descargando ' + (n + 1) + ' de ' + falta.length + '…'); try { await blobCompartido(a, true); } catch (_) { mal++; } n++; }
  await renderC(); aviso(mal ? 'Descargados ' + (n - mal) + ' de ' + falta.length + '. Algunos fallaron: comprueba la conexión e inténtalo de nuevo.' : '✓ Listo: ' + n + ' documento' + (n > 1 ? 's' : '') + ' guardado' + (n > 1 ? 's' : '') + ' para leer sin conexión.', !!mal);
}
function menuC(e) {
  const url = urlDe(e), off = copias.has(url);
  hoja(e.nombre, [{ t: '📖 Abrir', f: () => abrirCompartido(e).then(() => renderC()) },
    off ? { t: '🗑️ Quitar la copia sin conexión', f: async () => { try { await (await caches.open(CACHE_DOCS)).delete(url); } catch (_) {} copias.delete(url); renderC(); } }
        : { t: '⬇ Guardar para leer sin conexión', f: async () => { aviso('Descargando…'); try { await blobCompartido(e, true); aviso('✓ Guardado para leer sin conexión.'); } catch (x) { aviso(x.mensaje || 'No se pudo descargar.', true); } renderC(); } },
    { t: '📤 Compartir o descargar', f: async () => { try { compartir(await blobCompartido(e), e.nombre); } catch (x) { aviso(x.mensaje || 'No se pudo descargar.', true); } } }]);
}
function enlazarC() {
  if (cEnlazado) return; cEnlazado = true;
  $('#dc-t-comp').addEventListener('click', () => setTab('comp', true)); $('#dc-t-mis').addEventListener('click', () => setTab('mis', true));
  $('#dc-c-buscar').addEventListener('input', () => renderC()); $('#dc-c-act').addEventListener('click', () => renderC(true)); $('#dc-c-todo').addEventListener('click', guardarTodo);
  $('#dc-c-lista').addEventListener('click', ev => {
    const cp = ev.target.closest('[data-cp]'); if (cp) return irC(decodeURIComponent(cp.dataset.cp));
    const it = ev.target.closest('.dc-item'); if (!it) return; const f = filasC[+it.dataset.ix]; if (!f) return;
    if (f.k === 'c') return irC(f.rel);
    if (ev.target.closest('button[data-a="menu"]')) menuC(f.e); else abrirCompartido(f.e).then(() => renderC());
  });
}
function setTab(t, guardar) {
  tab = t === 'mis' ? 'mis' : 'comp'; if (guardar) { try { localStorage.setItem('dc_tab', tab); } catch (_) {} }
  $('#dc-t-comp').classList.toggle('dc-tab-on', tab === 'comp'); $('#dc-t-mis').classList.toggle('dc-tab-on', tab === 'mis');
  $('#dc-panel-comp').hidden = tab !== 'comp'; $('#dc-panel-mis').hidden = tab !== 'mis';
  if (tab === 'comp') renderC(); else render();
}

/* ---------- visor de PDF ---------- */
let V = null, abierto = false, ficha = 0, libp = null, visor = null;
function cargarLib() {
  return libp || (libp = import('./pdfjs.min.mjs').then(m => { m.GlobalWorkerOptions.workerSrc = new URL('./pdfjs.worker.min.mjs', document.baseURI).href; return m; }).catch(e => { libp = null; throw e; }));
}
function crearVisor() {
  if (visor) return;
  visor = document.createElement('div'); visor.id = 'dc-visor'; visor.className = 'dc-visor oculto';
  visor.innerHTML = '<div class="dc-barra"><button id="dc-cerrar" aria-label="Cerrar">✕</button><div id="dc-tit" class="dc-tit"></div><button id="dc-ext" title="Abrir con otra app o compartir">↗</button></div>' +
    '<div class="dc-barra dc-barra2"><button id="dc-menos" aria-label="Alejar">−</button><span id="dc-zoom" class="dc-zoom">100%</span><button id="dc-mas" aria-label="Acercar">+</button><span class="dc-sp"></span>' +
    '<span class="dc-pag">Pág.</span><input id="dc-ir" class="dc-ir" type="number" min="1" inputmode="numeric"><span id="dc-tot" class="dc-pag"></span></div>' +
    '<div id="dc-scroll" class="dc-scroll"><div id="dc-paginas" class="dc-paginas"></div></div><div id="dc-msg" class="dc-msg"></div>';
  document.body.appendChild(visor);
  const s = $('#dc-scroll');
  $('#dc-cerrar').onclick = () => { if (abierto) history.back(); };
  $('#dc-ext').onclick = () => { if (V && V.blob) compartir(V.blob, V.o.titulo); };
  visor.addEventListener('click', e => { if (e.target.id === 'dc-ext2' && V && V.blob) compartir(V.blob, V.o.titulo); });
  const centro = () => [s.clientWidth / 2, s.clientHeight / 2];
  $('#dc-mas').onclick = () => V && V.pdf && setZoom(V.z * 1.25, ...centro());
  $('#dc-menos').onclick = () => V && V.pdf && setZoom(V.z / 1.25, ...centro());
  $('#dc-ir').addEventListener('change', e => { if (V && V.pdf) irPag(+e.target.value); });
  let raf = 0; s.addEventListener('scroll', () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; actualizar(); }); }, { passive: true });
  window.addEventListener('keydown', e => { if (abierto && e.key === 'Escape') history.back(); });
  window.addEventListener('resize', () => { if (abierto && V && V.pdf) { layout(); schedule(); } });
  s.addEventListener('wheel', e => { if (!e.ctrlKey || !V || !V.pdf) return; e.preventDefault(); const r = s.getBoundingClientRect(); setZoom(V.z * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  // pellizco con dos dedos y doble toque para ampliar / volver al ancho de pantalla
  let pin = null, tap = null, ult = null, pend = null, rafP = 0;
  const aplicar = () => { rafP = 0; if (pend) { setZoom(pend.z, pend.fx, pend.fy); pend = null; } };
  const finPellizco = () => { if (rafP) { cancelAnimationFrame(rafP); } aplicar(); pin = null; if (V) V.pinch = false; schedule(); };
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  s.addEventListener('touchstart', e => {
    if (!V || !V.pdf) return;
    if (e.touches.length === 2) { pin = { d: dist(e.touches), z: V.z }; V.pinch = true; tap = null; if (e.cancelable) e.preventDefault(); }
    else if (e.touches.length === 1) { pin = null; tap = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: e.timeStamp }; }
  }, { passive: false });
  s.addEventListener('touchmove', e => {
    if (tap && e.touches.length === 1 && Math.hypot(e.touches[0].clientX - tap.x, e.touches[0].clientY - tap.y) > 10) tap = null;
    if (!pin || e.touches.length !== 2 || !V) return; e.preventDefault();
    const r = s.getBoundingClientRect(), t = e.touches;
    pend = { z: pin.z * dist(t) / pin.d, fx: (t[0].clientX + t[1].clientX) / 2 - r.left, fy: (t[0].clientY + t[1].clientY) / 2 - r.top };
    if (!rafP) rafP = requestAnimationFrame(aplicar);
  }, { passive: false });
  s.addEventListener('touchend', e => {
    if (pin && e.touches.length < 2) finPellizco();
    if (pin) return;
    if (!tap || !V || !V.pdf || e.timeStamp - tap.t > 300) { tap = null; return; }
    const ahora = { x: tap.x, y: tap.y, t: e.timeStamp }; tap = null;
    if (ult && ahora.t - ult.t < 400 && Math.hypot(ahora.x - ult.x, ahora.y - ult.y) < 40) {
      const r = s.getBoundingClientRect(); setZoom(V.z < 1.6 ? 2.5 : 1, ahora.x - r.left, ahora.y - r.top); ult = null;
    } else ult = ahora;
  }, { passive: true });
  s.addEventListener('touchcancel', () => { tap = null; if (pin) finPellizco(); }, { passive: true });
  window.addEventListener('popstate', () => { if (abierto) ocultar(); });
}
function msg(h) { const m = $('#dc-msg'); m.innerHTML = h || ''; m.style.display = h ? '' : 'none'; }
function mostrar() { visor.classList.remove('oculto'); document.body.classList.add('dc-bloqueo'); history.pushState({ visor: true }, '', '#visor'); abierto = true; }
function ocultar() { if (!abierto) return; guardarPos(); limpiar(); visor.classList.add('oculto'); document.body.classList.remove('dc-bloqueo'); abierto = false; ficha++; }
function limpiar() {
  if (!V) return; const v = V; V = null;
  v.tareas.forEach(t => { try { t.cancel(); } catch (_) {} });
  try { v.pdf && v.pdf.destroy(); } catch (_) {}
  $('#dc-paginas').replaceChildren();
}
function guardarPos() {
  if (!V || !V.pdf) return; const pos = { page: V.cur, zoom: +V.z.toFixed(2) };
  if (V.o.meta) { V.o.meta.last = pos; V.o.meta.pages = V.n; ultimas.set(V.o.meta.id, { last: pos, pages: V.n }); guardarMeta(V.o.meta).catch(() => {}); }
  else if (V.o.lastKey) { try { localStorage.setItem(V.o.lastKey, JSON.stringify(pos)); } catch (_) {} }
}
function layout() {
  const s = $('#dc-scroll'); const pw = Math.max(200, s.clientWidth - 12) * V.z; V.pw = pw;
  $('#dc-paginas').style.setProperty('--pw', pw + 'px');
  let y = 8; for (let i = 0; i < V.n; i++) { V.tops[i] = y; V.hs[i] = pw * V.r[i]; y += V.hs[i] + 8; }
  $('#dc-zoom').textContent = Math.round(V.z * 100) + '%';
}
function idxAt(y) { let a = 0, b = V.n - 1; while (a < b) { const m = (a + b + 1) >> 1; if (V.tops[m] <= y) a = m; else b = m - 1; } return a; }
function actualizar() {
  if (!V || !V.pdf) return; const s = $('#dc-scroll');
  const c = idxAt(s.scrollTop + s.clientHeight * 0.35) + 1;
  if (c !== V.cur) { V.cur = c; $('#dc-ir').value = c; }
  schedule();
}
function irPag(p) { p = clamp(Math.round(p) || 1, 1, V.n); $('#dc-scroll').scrollTop = V.tops[p - 1] - 6; V.cur = p; $('#dc-ir').value = p; schedule(); }
function setZoom(nz, fx, fy) {
  nz = clamp(nz, 0.5, 5); if (!V || !V.pdf || Math.abs(nz - V.z) < 0.005) return;
  const s = $('#dc-scroll'), r = nz / V.z, cx = s.scrollLeft + fx, cy = s.scrollTop + fy;
  V.z = nz; layout(); s.scrollLeft = cx * r - fx; s.scrollTop = cy * r - fy; actualizar();
}
function schedule() {
  if (!V || !V.pdf || V.corriendo || V.pinch) return; const v = V; v.corriendo = true;
  (async () => {
    try {
      while (V === v && !v.pinch) {
        const s = $('#dc-scroll'), h = s.clientHeight, top = s.scrollTop, clave = v.pw.toFixed(1);
        const a = idxAt(top - h), b = idxAt(top + h * 2), mid = idxAt(top + h / 2);
        const lejos = [idxAt(top - h * 2.5), idxAt(top + h * 3.5)];
        v.rend.forEach((_, i) => { if (i < lejos[0] || i > lejos[1]) { v.pg[i].replaceChildren(); v.rend.delete(i); const t = v.tareas.get(i); if (t) try { t.cancel(); } catch (_) {} } });
        let mejor = -1, dm = 1e9;
        for (let i = a; i <= b; i++) if (v.rend.get(i) !== clave) { const d = Math.abs(i - mid); if (d < dm) { dm = d; mejor = i; } }
        if (mejor < 0) break;
        try { await dibujar(mejor, v); } catch (_) { v.rend.set(mejor, clave); }
      }
    } finally { if (V === v) v.corriendo = false; }
  })();
}
async function dibujar(i, v) {
  const wrap = v.pg[i], clave = v.pw.toFixed(1), page = await v.pdf.getPage(i + 1); if (V !== v) return;
  const vp1 = page.getViewport({ scale: 1 }), ratio = vp1.height / vp1.width;
  if (Math.abs(ratio - v.r[i]) > 0.01) { v.r[i] = ratio; wrap.style.setProperty('--r', ratio); layout(); }
  let scale = v.pw / vp1.width * Math.min(window.devicePixelRatio || 1, 2.5), vp = page.getViewport({ scale });
  const MAX = 12e6; if (vp.width * vp.height > MAX) { scale *= Math.sqrt(MAX / (vp.width * vp.height)); vp = page.getViewport({ scale }); }
  const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const task = page.render({ canvas: c, viewport: vp }); v.tareas.set(i, task);
  try { await task.promise; }
  catch (e) { if (e && e.name === 'RenderingCancelledException') return; throw e; }
  finally { v.tareas.delete(i); }
  if (V !== v) return; wrap.replaceChildren(c); v.rend.set(i, clave); page.cleanup();
}
async function abrirVisor(o) {
  crearVisor(); const mi = ++ficha; limpiar(); $('#dc-paginas').replaceChildren();
  $('#dc-tit').textContent = o.titulo; $('#dc-tot').textContent = ''; $('#dc-ir').value = ''; $('#dc-zoom').textContent = '100%';
  msg('Cargando…'); if (!abierto) mostrar();
  let blob; try { blob = await o.getBlob(); if (!blob) throw 0; } catch (e) { if (mi === ficha) msg(e && e.mensaje ? e.mensaje : 'No se pudo cargar el documento.'); return; }
  if (mi !== ficha) return;
  const v = V = { o, blob, pdf: null, n: 0, r: [], tops: [], hs: [], pg: [], z: 1, pw: 0, cur: 1, rend: new Map(), tareas: new Map(), corriendo: false };
  try {
    const lib = await cargarLib();
    const pdf = await lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
    if (mi !== ficha) { pdf.destroy(); return; }
    v.pdf = pdf; v.n = pdf.numPages;
  } catch (e) {
    if (mi !== ficha) return;
    msg((e && e.name === 'PasswordException' ? 'Este PDF tiene contraseña y no se puede abrir aquí.' : 'No se pudo abrir el PDF dentro de la app.') + '<br><button id="dc-ext2">Abrir con otra app</button>'); return;
  }
  const medir = async i => { const p = await v.pdf.getPage(i); const [x0, y0, x1, y1] = p.view, w = x1 - x0, h = y1 - y0; return (p.rotate % 180) ? w / h : h / w; };
  try {
    if (v.n <= 400) { for (let i = 1; i <= v.n; i += 40) { const lote = []; for (let k = i; k < Math.min(i + 40, v.n + 1); k++) lote.push(medir(k)); (await Promise.all(lote)).forEach((r, j) => { v.r[i - 1 + j] = r; }); } }
    else { const r0 = await medir(1); for (let i = 0; i < v.n; i++) v.r[i] = r0; }
  } catch (_) { if (mi !== ficha) return; msg('No se pudo leer el documento.'); return; }
  if (mi !== ficha) return;
  const cont = $('#dc-paginas'), fr = document.createDocumentFragment();
  for (let i = 0; i < v.n; i++) { const d = document.createElement('div'); d.className = 'dc-pg'; d.style.setProperty('--r', v.r[i]); d.dataset.n = i + 1; v.pg.push(d); fr.appendChild(d); }
  cont.appendChild(fr);
  const last = o.last || {}; v.z = clamp(+last.zoom || 1, 0.5, 5);
  $('#dc-tot').textContent = '/ ' + v.n; $('#dc-ir').max = v.n; msg('');
  layout(); const p = clamp(Math.round(o.page || last.page || 1), 1, v.n); v.cur = p; $('#dc-ir').value = p;
  $('#dc-scroll').scrollLeft = 0; $('#dc-scroll').scrollTop = v.tops[p - 1] - 6; actualizar();
  if (o.meta && o.meta.pages !== v.n) { o.meta.pages = v.n; guardarMeta(o.meta).catch(() => {}); }
}
function abrirDoc(id) {
  const m = lista.find(x => x.id === id); if (!m) return;
  abrirVisor({ titulo: m.name, meta: m, last: m.last, getBlob: () => blobDe(id) });
}
window.docsAbrirLibro = function (page) {   // también sirve para abrir el libro en una página concreta desde otras pantallas
  const c = leerArbolCache(), e = c && c.find(x => x.p === REPO_LIBRO);
  return abrirCompartido({ p: REPO_LIBRO, s: e ? e.s : '0', z: e ? e.z : 0, nombre: 'Libro de horarios 2026' }, page);
};
})();
