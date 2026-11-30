/* Documentos: guarda PDF en el dispositivo y léelos dentro de la app (visor propio basado en pdf.js) */
(function () {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const kb = n => n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const fecha = t => new Date(t).toLocaleDateString('es');
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/* ---------- LISTA DE DOCUMENTOS DEL REPOSITORIO ---------- */
/* Añade aquí todos los PDFs que subas a GitHub. 
   El campo "archivo" debe coincidir EXACTAMENTE con el nombre del archivo en GitHub. */
const docsRepositorio = [
  { id: 'libro', nombre: 'Libro de horarios 2026', archivo: 'libro_horarios.pdf', desc: 'Del repositorio · se actualiza al subir libro_horarios.pdf', icono: '📘' },
  { id: 'convenio', nombre: 'Convenio', archivo: 'Convenio.pdf', desc: 'Documento oficial del convenio', icono: '📄' },
   { id: 'convenio', nombre: 'Convenio', archivo: 'Convenio.pdf', desc: 'Documento oficial del convenio', icono: '📄' },
   { id: 'otro', nombre: 'Otro Documento', archivo: 'Como_agregar_documentos.pdf', desc: 'Descripción', icono: '📑' }
  // Para añadir otro, pon una coma al final de la línea anterior y añade otra igual:
  // { id: 'otro', nombre: 'Otro Documento', archivo: 'otro.pdf', desc: 'Descripción', icono: '📑' }
];

/* ---------- almacenamiento (IndexedDB): 'meta' = datos pequeños, 'blob' = el PDF ---------- */
let dbp = null;
const db = () => dbp || (dbp = new Promise((ok, ko) => {
  const r = indexedDB.open('auvasa-docs', 1);
  r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('meta', { keyPath: 'id', autoIncrement: true }); d.createObjectStore('blob'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { dbp = null; ko(r.error); };
}));
const fin = t => new Promise((ok, ko) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => ko(t.error); });
const pedir = rq => new Promise((ok, ko) => { rq.onsuccess = () => ok(rq.result); rq.onerror = () => ko(rq.error); });
async function metaTodos() { const d = await db(); return pedir(d.transaction('meta').objectStore('meta').getAll()); }
async function blobDe(id) { const d = await db(); return pedir(d.transaction('blob').objectStore('blob').get(id)); }
async function guardarMeta(m) { const d = await db(); const t = d.transaction('meta', 'readwrite'); t.objectStore('meta').put(m); return fin(t); }
async function nuevoDoc(m, blob) {
  const d = await db(), t = d.transaction(['meta', 'blob'], 'readwrite');
  const rq = t.objectStore('meta').add(m); rq.onsuccess = () => t.objectStore('blob').put(blob, rq.result);
  return fin(t);
}
async function borrarDoc(id) { const d = await db(), t = d.transaction(['meta', 'blob'], 'readwrite'); t.objectStore('meta').delete(id); t.objectStore('blob').delete(id); return fin(t); }

/* ---------- pantalla de documentos ---------- */
let lista = [], enlazado = false, avisoT = null;
const ultimas = new Map();   // última posición de lectura (en memoria) mientras se confirma el guardado en la base de datos
function aviso(txt, error) {
  const el = $('#dc-aviso'); if (!el) return; clearTimeout(avisoT);
  el.innerHTML = txt ? '<div class="dc-msg-top' + (error ? ' dc-err' : '') + '">' + txt + '</div>' : '';
  if (txt) avisoT = setTimeout(() => { el.innerHTML = ''; }, 7000);
}
async function render() {
  const el = $('#dc-lista'); if (!el) return;
  try { lista = await metaTodos(); }
  catch (_) { el.innerHTML = '<p class="dc-vacio">Este navegador no permite guardar documentos aquí (¿navegación privada?).</p>'; return; }
  lista.forEach(m => { const u = ultimas.get(m.id); if (u) { m.last = u.last; if (u.pages) m.pages = u.pages; } });
  const txt = norm($('#dc-buscar').value.trim()), orden = $('#dc-orden').value;
  const vis = lista.filter(m => !txt || norm(m.name).includes(txt));
  vis.sort(orden === 'reciente' ? (a, b) => b.date - a.date : (a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
  
  let h = '';
  // 1. Pintamos los documentos del repositorio
  docsRepositorio.forEach(doc => {
    if (!txt || norm(doc.nombre + ' ' + doc.desc).includes(txt)) {
      h += '<div class="dc-item dc-fijo" data-id="' + doc.id + '"><div class="dc-ico">' + doc.icono + '</div><div class="dc-info"><b>' + doc.nombre + '</b><small>' + doc.desc + '</small></div></div>';
    }
  });

  // 2. Pintamos los documentos locales (los que sube el usuario)
  h += vis.map(m => '<div class="dc-item" data-id="' + m.id + '"><div class="dc-ico">📄</div><div class="dc-info"><b>' + esc(m.name) + '</b><small>' + kb(m.size) + (m.pages ? ' · ' + m.pages + ' págs' : '') + ' · ' + fecha(m.date) + '</small></div>' +
    '<button data-a="ren" title="Cambiar nombre">✏️</button><button data-a="dl" title="Guardar o compartir">⬇</button><button data-a="del" title="Eliminar">🗑️</button></div>').join('');

  const totalDocs = vis.length + docsRepositorio.length;
  if (totalDocs === 0) h += '<p class="dc-vacio">' + (lista.length || docsRepositorio.length ? 'Ningún documento coincide con la búsqueda.' : 'Todavía no has guardado ningún PDF.<br>Pulsa <b>＋ Añadir PDF</b> para guardar el primero.') + '</p>';
  
  el.innerHTML = h;
  const total = lista.reduce((s, m) => s + m.size, 0);
  $('#dc-resumen').textContent = lista.length ? lista.length + ' documento' + (lista.length > 1 ? 's' : '') + ' · ' + kb(total) + ' guardados en este dispositivo. Si borras los datos del navegador, se pierden.' : 'Los PDF que añadas se guardan en este dispositivo y se pueden leer sin conexión.';
}
async function anadir(files) {
  let ok = 0; const mal = [];
  for (const f of files) {
    let cab = ''; try { cab = await f.slice(0, 1024).text(); } catch (_) {}
    if (!/%PDF/.test(cab)) { mal.push(f.name); continue; }
    try { await nuevoDoc({ name: f.name.replace(/\.pdf$/i, ''), size: f.size, date: Date.now(), pages: null, last: null }, f.slice(0, f.size, 'application/pdf')); ok++; }
    catch (_) { aviso('No se pudo guardar «' + esc(f.name) + '». Puede que no quede espacio en el dispositivo.', true); return render(); }
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (_) {}
  await render();
  const partes = []; if (ok) partes.push(ok + (ok > 1 ? ' documentos añadidos' : ' documento añadido')); if (mal.length) partes.push('no es un PDF: ' + mal.map(esc).join(', '));
  aviso(partes.join(' · '), !ok && mal.length > 0);
}
function descargar(blob, nombre) {
  const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nombre.replace(/\.pdf$/i, '') + '.pdf';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
}
async function compartir(blob, nombre) {
  const f = new File([blob], nombre.replace(/\.pdf$/i, '') + '.pdf', { type: 'application/pdf' });
  try { if (navigator.canShare && navigator.canShare({ files: [f] })) { await navigator.share({ files: [f], title: nombre }); return; } } catch (e) { if (e && e.name === 'AbortError') return; }
  descargar(blob, nombre);
}
async function accion(a, id) {
  const m = lista.find(x => x.id === id); if (!m) return;
  if (a === 'ren') { const n = prompt('Nuevo nombre del documento:', m.name); if (n && n.trim() && n.trim() !== m.name) { m.name = n.trim(); await guardarMeta(m); render(); } }
  else if (a === 'del') { if (confirm('¿Eliminar «' + m.name + '» de este dispositivo?')) { await borrarDoc(id); render(); } }
  else if (a === 'dl') { const b = await blobDe(id); if (b) compartir(b, m.name); }
}
function enlazar() {
  if (enlazado) return; enlazado = true;
  $('#dc-add').addEventListener('change', e => { const fs = Array.from(e.target.files || []); e.target.value = ''; if (fs.length) anadir(fs); });
  $('#dc-buscar').addEventListener('input', render); $('#dc-orden').addEventListener('change', render);
  $('#dc-lista').addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'), it = e.target.closest('.dc-item'); if (!it) return;
    const id = it.dataset.id === 'libro' || docsRepositorio.find(d => d.id === it.dataset.id) ? it.dataset.id : +it.dataset.id;
    if (b) accion(b.dataset.a, id); else abrirDoc(id);
  });
}
window.docsInit = function () { enlazar(); render(); };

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
  let blob; try { blob = await o.getBlob(); if (!blob) throw 0; } catch (_) { if (mi === ficha) msg('No se pudo cargar el documento.'); return; }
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
  if (id === 'libro') return window.docsAbrirLibro();
  if (docsRepositorio.find(d => d.id === id)) return window.docsAbrirDocRepo(id);
  
  const m = lista.find(x => x.id === id); if (!m) return;
  abrirVisor({ titulo: m.name, meta: m, last: m.last, getBlob: () => blobDe(id) });
}

// Mantenemos esta función por si la usas en otro sitio
window.docsAbrirLibro = function (page) {
  return window.docsAbrirDocRepo('libro', page);
};

// NUEVA FUNCIÓN PARA ABRIR CUALQUIER DOCUMENTO DEL REPOSITORIO
window.docsAbrirDocRepo = function (docId, page) {
  const doc = docsRepositorio.find(d => d.id === docId);
  if (!doc) return;
  
  let last = null; 
  try { last = JSON.parse(localStorage.getItem('dc_last_' + doc.id)); } catch (_) {}
  
  return abrirVisor({ 
    titulo: doc.nombre, 
    lastKey: 'dc_last_' + doc.id, 
    last, 
    page, 
    getBlob: async () => { 
      const r = await fetch('./' + doc.archivo); 
      if (!r.ok) throw 0; 
      return r.blob(); 
    } 
  });
};

})();
