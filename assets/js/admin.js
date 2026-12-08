/* Panel privado del blog (/admin). Todo en español.
   Seguridad: inicio de sesión de Firebase + reglas de Firestore (solo la cuenta de la clienta puede escribir).
   La contraseña olvidada se cambia en la página segura de Firebase (el enlace del correo NO abre el panel).
   Requiere: blog-config.js, Firebase compat (app, auth, firestore), firebase-datos.js, DOMPurify, Quill y blog.js. */
(function(){
  const $ = s => document.querySelector(s);
  const app = $('#app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const aviso = (m, malo) => { const t = $('#toast'); t.textContent = m; t.className = 'toast show' + (malo ? ' bad' : ''); clearTimeout(aviso.t); aviso.t = setTimeout(() => t.className = 'toast', 4200); };
  const Y = window.YDB || {}, A = Y.admin;
  const img = u => Y.src ? Y.src(u) : `src="${esc(u)}"`;

  if (!A){
    app.innerHTML = `<div class="card narrow"><h1>Panel de mi blog</h1><p>El blog todavía no está conectado a su base de datos. Falta rellenar <code>assets/js/blog-config.js</code> con los datos de Firebase.</p></div>`;
    return;
  }
  let posts = [], filtro = 'todas', editando = null, quill = null, quillEn = null, sucio = false;

  addEventListener('beforeunload', e => { if (sucio){ e.preventDefault(); e.returnValue = ''; } });

  // ---------------- sesión ----------------
  const errorAcceso = e => ({
    'auth/invalid-credential': 'Correo o contraseña incorrectos.', 'auth/wrong-password': 'Correo o contraseña incorrectos.', 'auth/user-not-found': 'Correo o contraseña incorrectos.',
    'auth/invalid-email': 'El correo electrónico no es válido.', 'auth/user-disabled': 'Esta cuenta está desactivada. Avisa a TESSEN.',
    'auth/too-many-requests': 'Demasiados intentos seguidos. Espera unos minutos o pulsa «¿Has olvidado tu contraseña?».',
    'auth/network-request-failed': 'No hay conexión a internet. Revísala y vuelve a intentarlo.'
  }[e && e.code] || 'No se ha podido entrar. Inténtalo de nuevo en unos minutos.');
  function login(msg){
    sucio = false; $('#who').innerHTML = '';
    app.innerHTML = `<form class="card narrow" id="fLogin" autocomplete="on">
      <h1>Panel de mi blog</h1><p class="muted">Entra con tu correo y tu contraseña.</p>
      ${msg ? `<p class="msg">${esc(msg)}</p>` : ''}
      <label>Correo electrónico<input type="email" name="email" required autocomplete="username"></label>
      <label>Contraseña<input type="password" name="pass" required autocomplete="current-password" minlength="6"></label>
      <button class="btn btn-dark" type="submit">Entrar</button>
      <button class="link" type="button" id="olvido">¿Has olvidado tu contraseña?</button>
    </form>`;
    $('#fLogin').addEventListener('submit', async e => {
      e.preventDefault(); const f = e.target, b = f.querySelector('[type=submit]'); b.disabled = true; b.textContent = 'Entrando…';
      try { await A.entrar(f.email.value.trim(), f.pass.value); }   // al entrar, alCambiarSesion abre el panel
      catch (err){ b.disabled = false; b.textContent = 'Entrar'; aviso(errorAcceso(err), true); }
    });
    $('#olvido').addEventListener('click', async () => {
      const email = $('#fLogin').email.value.trim();
      if (!email){ aviso('Escribe primero tu correo electrónico.', true); return; }
      try { await A.recordar(email); aviso('Si el correo es el de tu cuenta, te llegará un enlace para crear una contraseña nueva. Revisa también la carpeta de spam.'); }
      catch (err){ aviso(err && err.code === 'auth/too-many-requests' ? 'Ya se ha pedido hace poco. Espera unos minutos y vuelve a intentarlo.' : err && err.code === 'auth/invalid-email' ? 'El correo electrónico no es válido.' : 'No se ha podido enviar el correo. Inténtalo más tarde o avisa a TESSEN.', true); }
    });
  }
  async function entrar(user){
    if (!user){ login(); return; }
    app.innerHTML = '<p class="muted" style="text-align:center">Cargando…</p>';
    if (!(await A.esAdmin())){ await A.salir(); login('Esta cuenta no tiene permiso para gestionar el blog.'); return; }
    $('#who').innerHTML = `<span>${esc(user.email)}</span><button class="link" id="salir">Cerrar sesión</button>`;
    $('#salir').addEventListener('click', async () => { if (sucio && !confirm('Tienes cambios sin guardar. ¿Salir igualmente?')) return; sucio = false; await A.salir(); });
    panel();
  }

  // ---------------- listado ----------------
  const ETQ = { publicado: 'Publicada', borrador: 'Borrador', retirado: 'Retirada' };
  const f = iso => iso ? new Date(iso).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  async function panel(){
    sucio = false; editando = null;
    app.innerHTML = `${pestanas('blog')}<div class="top"><div><h1>Panel de mi blog</h1><p class="muted">Escribe, guarda borradores y publica cuando quieras.</p></div>
      <button class="btn btn-dark" id="nueva">+ Nueva publicación</button></div>
      <div class="filtros" role="tablist">${['todas','publicado','borrador','retirado'].map(k => `<button data-f="${k}" class="${filtro === k ? 'on' : ''}">${{ todas: 'Todas', publicado: 'Publicadas', borrador: 'Borradores', retirado: 'Retiradas' }[k]}</button>`).join('')}</div>
      <div id="lista"><p class="muted">Cargando…</p></div>`;
    $('#nueva').addEventListener('click', () => editor(null));
    enlazarPestanas();
    app.querySelectorAll('[data-f]').forEach(b => b.addEventListener('click', () => { filtro = b.dataset.f; panel(); }));
    let data;
    try { data = await A.posts(); } catch (e){ $('#lista').innerHTML = '<p class="msg">No se han podido cargar las publicaciones.</p>'; return; }
    posts = data;
    const vis = posts.filter(p => filtro === 'todas' || p.estado === filtro);
    $('#lista').innerHTML = vis.length ? '<div class="pp-grid">' + vis.map(p => `
      <article class="pp-card">
        <button class="pp-cov" data-ed="${p.id}" aria-label="Editar ${esc(p.titulo)}">${p.portada_url ? `<img ${img(p.portada_url)} alt="" loading="lazy">` : '<svg aria-hidden="true"><use href="#i-bell"/></svg>'}</button>
        <div class="pp-body">
          <span class="est est-${p.estado}">${ETQ[p.estado]}</span>
          <b>${esc(p.titulo)}</b>
          <small>${p.estado === 'publicado' ? 'Publicada el ' + f(p.publicado_en) : 'Última edición: ' + f(p.actualizado)}</small>
        </div>
        <div class="pp-acc">
          ${p.estado === 'publicado' ? `<a class="link" href="../blog/articulo/?a=${encodeURIComponent(p.slug)}" target="_blank" rel="noopener">Ver</a>` : ''}
          <button class="link" data-ed="${p.id}">Editar</button>
          <button class="link bad" data-del="${p.id}">Eliminar</button>
        </div>
      </article>`).join('') + '</div>' : `<div class="empty">${filtro === 'todas' ? 'Todavía no hay publicaciones. Pulsa «Nueva publicación» para escribir la primera.' : 'No hay publicaciones en este apartado.'}</div>`;
    app.querySelectorAll('[data-ed]').forEach(b => b.addEventListener('click', async () => {
      let p = null; try { p = await A.post(b.dataset.ed); } catch (e){}
      if (!p){ aviso('No se ha podido abrir la publicación.', true); return; }
      await Y.fotos(fotosDe(p)); editor(p);
    }));
    app.querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => eliminar(posts.find(p => p.id === b.dataset.del))));
  }

  // ---------------- pestañas Blog / Reseñas ----------------
  const pestanas = act => `<nav class="pp-tabs" aria-label="Secciones del panel"><button data-tab="blog" class="${act === 'blog' ? 'on' : ''}">Blog</button><button data-tab="resenas" class="${act === 'resenas' ? 'on' : ''}">Reseñas de Google</button></nav>`;
  function enlazarPestanas(){
    app.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
      if (b.classList.contains('on')) return;
      if (sucio && !confirm('Tienes cambios sin guardar. ¿Salir igualmente?')) return;
      b.dataset.tab === 'blog' ? panel() : resenas();
    }));
  }

  // ---------------- reseñas ----------------
  const PIDE_RESENA = 'https://search.google.com/local/writereview?placeid=ChIJJVc_jzINUYQRdqEV_XrRHJI';
  const ESTR = n => '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n);
  const fDia = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  async function resenas(){
    sucio = false; editando = null;
    app.innerHTML = `${pestanas('resenas')}<div class="top"><div><h1>Reseñas de Google</h1><p class="muted">Copia aquí las reseñas que te dejen en Google y aparecerán en la web, en «Opiniones», justo antes de Contacto.</p></div>
      <button class="btn btn-dark" id="nuevaRes">+ Nueva reseña</button></div>
      <div class="rs-pide"><div><b>Enlace para pedir reseñas</b><p class="muted">Mándaselo a tus clientes por WhatsApp o email al terminar un servicio: les abre directamente la ventana para puntuarte en Google.</p><code>${PIDE_RESENA}</code></div>
        <button class="btn btn-light" id="copiarPide" type="button">Copiar enlace</button></div>
      <div id="rsForm"></div>
      <div id="lista"><p class="muted">Cargando…</p></div>`;
    enlazarPestanas();
    $('#nuevaRes').addEventListener('click', () => formResena(null));
    $('#copiarPide').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(PIDE_RESENA); aviso('Enlace copiado. Pégalo en WhatsApp o en un email.'); }
      catch (e){ prompt('Copia el enlace:', PIDE_RESENA); }
    });
    let lst;
    try { lst = await A.resenas(); } catch (e){ $('#lista').innerHTML = '<p class="msg">No se han podido cargar las reseñas. Revisa tu conexión.</p>'; return; }
    $('#lista').innerHTML = lst.length ? '<div class="rs-grid">' + lst.map(r => `
      <article class="rs-card${r.publicada ? '' : ' oculta'}">
        <div class="rs-top"><span class="rs-st" aria-label="${r.estrellas} estrellas">${ESTR(r.estrellas)}</span><span class="est ${r.publicada ? 'est-publicado' : 'est-retirado'}">${r.publicada ? 'Visible en la web' : 'Oculta'}</span></div>
        <p class="rs-txt">${esc(r.texto)}</p>
        ${r.texto_en ? '<small class="rs-en">Con versión en inglés</small>' : '<small class="rs-en no">Sin versión en inglés (se verá en español)</small>'}
        <div class="rs-quien"><b>${esc(r.nombre)}</b><small>${fDia(r.fecha)}</small></div>
        <div class="pp-acc">
          <button class="link" data-red="${r.id}">Editar</button>
          <button class="link" data-rvis="${r.id}">${r.publicada ? 'Ocultar' : 'Mostrar en la web'}</button>
          <button class="link bad" data-rdel="${r.id}">Eliminar</button>
        </div>
      </article>`).join('') + '</div>'
      : `<div class="empty">Todavía no hay reseñas. Mientras tanto, la web invita a los visitantes a dejar la primera en Google.<br>Cuando recibas una, pulsa «Nueva reseña» y cópiala aquí.</div>`;
    const buscar = id => lst.find(r => r.id === id);
    app.querySelectorAll('[data-red]').forEach(b => b.addEventListener('click', () => formResena(buscar(b.dataset.red))));
    app.querySelectorAll('[data-rvis]').forEach(b => b.addEventListener('click', async () => {
      const r = buscar(b.dataset.rvis);
      try { await A.guardarResena(r.id, { publicada: !r.publicada }); } catch (e){ aviso('No se ha podido cambiar.', true); return; }
      aviso(r.publicada ? 'Reseña oculta: ya no se ve en la web.' : 'Reseña visible en la web.'); resenas();
    }));
    app.querySelectorAll('[data-rdel]').forEach(b => b.addEventListener('click', async () => {
      const r = buscar(b.dataset.rdel);
      if (!confirm(`¿Eliminar la reseña de «${r.nombre}» para siempre?\n\nSi solo quieres quitarla de la web, pulsa «Ocultar».`)) return;
      try { await A.borrarResena(r.id); } catch (e){ aviso('No se ha podido eliminar.', true); return; }
      aviso('Reseña eliminada.'); resenas();
    }));
  }
  function formResena(r){
    const hoy = new Date().toISOString().slice(0, 10);
    const box = $('#rsForm');
    box.innerHTML = `<form class="card rs-form" id="fRes">
      <h2>${r ? 'Editar reseña' : 'Nueva reseña'}</h2>
      <p class="muted">Cópiala tal cual aparece en Google (nombre, estrellas y texto).</p>
      <div class="rs-fila">
        <label>Nombre de quien la escribe<input name="nombre" required maxlength="80" value="${esc(r ? r.nombre : '')}" placeholder="Ej.: Laura M."></label>
        <label>Estrellas<select name="estrellas">${[5,4,3,2,1].map(n => `<option value="${n}"${(r ? r.estrellas : 5) === n ? ' selected' : ''}>${ESTR(n)} (${n})</option>`).join('')}</select></label>
        <label>Fecha<input type="date" name="fecha" required max="${hoy}" value="${r ? r.fecha : hoy}"></label>
      </div>
      <label>Texto de la reseña (español)<textarea name="texto" required maxlength="2000" rows="4">${esc(r ? r.texto : '')}</textarea></label>
      <label>Texto en inglés <span class="muted">(opcional: si lo dejas vacío, en la web en inglés se verá en español)</span><textarea name="texto_en" maxlength="2000" rows="3">${esc(r && r.texto_en ? r.texto_en : '')}</textarea></label>
      <label class="rs-chk"><input type="checkbox" name="publicada"${!r || r.publicada ? ' checked' : ''}> Mostrar en la web</label>
      <div class="rs-btns"><button class="btn btn-dark" type="submit">Guardar reseña</button><button class="link" type="button" id="cancRes">Cancelar</button></div>
    </form>`;
    const fm = $('#fRes');
    fm.querySelectorAll('input,textarea,select').forEach(i => i.addEventListener('input', () => sucio = true));
    $('#cancRes').addEventListener('click', () => { if (sucio && !confirm('¿Descartar los cambios?')) return; sucio = false; box.innerHTML = ''; });
    fm.addEventListener('submit', async e => {
      e.preventDefault();
      const fila = { nombre: fm.nombre.value.trim(), estrellas: +fm.estrellas.value, fecha: fm.fecha.value, texto: fm.texto.value.trim(), texto_en: fm.texto_en.value.trim() || null, publicada: fm.publicada.checked };
      if (!fila.nombre || !fila.texto){ aviso('Faltan el nombre o el texto.', true); return; }
      const b = fm.querySelector('[type=submit]'); b.disabled = true;
      try { await A.guardarResena(r ? r.id : null, fila); } catch (e){ b.disabled = false; aviso('No se ha podido guardar la reseña.', true); return; }
      b.disabled = false;
      sucio = false; aviso(fila.publicada ? 'Reseña guardada y visible en la web.' : 'Reseña guardada (oculta).'); resenas();
    });
    box.scrollIntoView({ behavior: 'smooth', block: 'start' }); fm.nombre.focus({ preventScroll: true });
  }

  // tras guardar: borra del almacén las fotos de este artículo que ya no se usan (portada cambiada, fotos quitadas…)
  const limpiarFotos = p => A.limpiarFotos(p);
  // todas las fotos («foto:<id>») que usa un artículo: portada, galería y las que van dentro del texto
  const fotosDe = p => [p.portada_url, ...(p.galeria || []).map(g => g.url), ...String((p.contenido || '') + (p.contenido_en || '')).match(/foto:[A-Za-z0-9_-]+/g) || []]
    .map(u => { const m = Y.ES_FOTO.exec(u || ''); return m && m[1]; }).filter(Boolean);

  async function eliminar(p){
    if (!confirm(`¿Eliminar «${p.titulo}» para siempre?\n\nSe borrarán el texto y sus fotos. Esta acción no se puede deshacer.\nSi solo quieres quitarla de la web, ábrela y pulsa «Retirar».`)) return;
    try { await A.borrarPost(p.id); } catch (e){ aviso('No se ha podido eliminar.', true); return; }
    aviso('Publicación eliminada.'); panel();
  }

  // ---------------- fotos ----------------
  const TIPOS = ['image/jpeg', 'image/png', 'image/webp'];
  async function comprimir(file){
    if (!TIPOS.includes(file.type)) throw new Error('Solo se admiten fotos JPG, PNG o WEBP.');
    if (file.size > 25 * 1024 * 1024) throw new Error('La foto pesa demasiado (máximo 25 MB).');
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const blob = await ajustar(c);
    if (!blob) throw new Error('No se ha podido preparar la foto.');
    return blob;
  }
  // baja la calidad poco a poco hasta que la foto quepa en la base de datos (≈700 KB)
  async function ajustar(c){
    for (const q of [.85, .78, .7, .62, .55]){
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', q));
      if (b && b.size <= 700 * 1024) return b;
    }
    return null;
  }
  // portada: la clienta la encuadra en un recuadro 3:2 (la misma forma que en la web) y se guarda a alta calidad
  function recortar(file){
    return new Promise((resolve, reject) => {
      if (!TIPOS.includes(file.type)) return reject(new Error('Solo se admiten fotos JPG, PNG o WEBP.'));
      if (file.size > 25 * 1024 * 1024) return reject(new Error('La foto pesa demasiado (máximo 25 MB).'));
      const url = URL.createObjectURL(file), img = new Image();
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('No se ha podido abrir la foto.')); };
      img.onload = () => {
        const ov = document.createElement('div'); ov.className = 'crop';
        ov.innerHTML = `<div class="crop-c"><h2>Encuadra la portada</h2><p class="muted">Arrastra la foto para colocarla y usa la barra para acercarla. Así se verá en la web.</p>
          <div class="crop-box"><img alt="" draggable="false"></div>
          <label class="crop-z">Zoom<input type="range" min="1" max="3" step="0.01" value="1"></label>
          <div class="row-b"><button class="btn btn-line" type="button" data-c="no">Cancelar</button><button class="btn btn-dark" type="button" data-c="si">Usar esta portada</button></div></div>`;
        document.body.appendChild(ov); document.body.style.overflow = 'hidden';
        const box = ov.querySelector('.crop-box'), im = box.querySelector('img'), zoom = ov.querySelector('input');
        im.src = url;
        const W = () => box.clientWidth, H = () => box.clientHeight;
        let z = 1, x = 0, y = 0;
        const base = () => Math.max(W() / img.naturalWidth, H() / img.naturalHeight);
        const pinta = () => {
          const s = base() * z, w = img.naturalWidth * s, h = img.naturalHeight * s;
          x = Math.min(0, Math.max(W() - w, x)); y = Math.min(0, Math.max(H() - h, y));
          im.style.width = w + 'px'; im.style.height = h + 'px'; im.style.transform = `translate(${x}px,${y}px)`;
        };
        const centro = () => { const s = base() * z; x = (W() - img.naturalWidth * s) / 2; y = (H() - img.naturalHeight * s) / 2; pinta(); };
        centro();
        zoom.addEventListener('input', () => { // acercar manteniendo el centro del recuadro
          const s0 = base() * z, cx = (W() / 2 - x) / s0, cy = (H() / 2 - y) / s0;
          z = +zoom.value; const s1 = base() * z; x = W() / 2 - cx * s1; y = H() / 2 - cy * s1; pinta();
        });
        let arr = null;
        box.addEventListener('pointerdown', e => { arr = { px: e.clientX, py: e.clientY, x, y }; box.setPointerCapture(e.pointerId); });
        box.addEventListener('pointermove', e => { if (!arr) return; x = arr.x + e.clientX - arr.px; y = arr.y + e.clientY - arr.py; pinta(); });
        box.addEventListener('pointerup', () => arr = null);
        const fin = (blob) => { ov.remove(); document.body.style.overflow = ''; URL.revokeObjectURL(url); resolve(blob); };
        ov.querySelector('[data-c="no"]').addEventListener('click', () => fin(null));
        ov.querySelector('[data-c="si"]').addEventListener('click', async () => {
          const s = base() * z, sx = -x / s, sy = -y / s, sw = W() / s, sh = H() / s;
          const ow = Math.round(Math.min(1800, sw)), oh = Math.round(ow * 2 / 3);  // nunca se amplía más que el original
          const c = document.createElement('canvas'); c.width = ow; c.height = oh;
          const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, sx, sy, sw, sh, 0, 0, ow, oh);
          fin(await ajustar(c));
        });
      };
      img.src = url;
    });
  }
  async function subir(file, id){
    const blob = file.__listo ? file : await comprimir(file);
    try { return await A.subirFoto(blob, id); }
    catch (e){ throw new Error(e && /ocupa/.test(e.message) ? e.message : 'No se ha podido subir la foto.'); }
  }
  const elegir = (multiple) => new Promise(r => { const i = document.createElement('input'); i.type = 'file'; i.accept = TIPOS.join(','); i.multiple = !!multiple; i.onchange = () => r([...i.files]); i.click(); });

  // ---------------- editor ----------------
  const slugDe = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'articulo';
  function editor(p){
    const nuevo = !p;
    p = p || { id: A.nuevoId(), titulo: '', subtitulo: '', descripcion: '', portada_url: '', portada_alt: '', contenido: '', galeria: [], estado: 'borrador' };
    editando = { ...p, galeria: Array.isArray(p.galeria) ? p.galeria.slice() : [], nuevo };
    app.innerHTML = `<div class="top"><div><button class="link" id="volver">← Volver al panel</button><h1>${nuevo ? 'Nueva publicación' : 'Editar publicación'}</h1>
        <p class="muted">Estado: <span class="est est-${p.estado}">${ETQ[p.estado]}</span></p></div></div>
      <div class="ed">
        <section class="idioma">
          <h2 class="id-h"><span class="flag">ES</span>Textos en español <span class="opt">· obligatorio</span></h2>
          <label>Título del artículo<input id="eTit" maxlength="160" value="${esc(p.titulo)}" placeholder="Por ejemplo: Una tarde en velero frente a Barcelona"></label>
          <label><span>Subtítulo <span class="opt">(opcional)</span></span><input id="eSub" maxlength="240" value="${esc(p.subtitulo)}"></label>
          <label><span>Descripción breve <span class="opt">(sale en el listado del blog y en Google)</span></span><textarea id="eDes" maxlength="320" rows="3">${esc(p.descripcion)}</textarea><small class="cnt" id="cDes"></small></label>
          <div class="fld"><span class="lbl">Texto del artículo</span><div id="eCont"></div>
            <small class="muted">Usa la barra para poner títulos, negritas, cursivas, listas, enlaces o añadir una foto en medio del texto.</small></div>
        </section>
        <section class="idioma ingles">
          <h2 class="id-h"><span class="flag">EN</span>Texts in English <span class="opt">· opcional</span><span class="est" id="enEstado"></span></h2>
          <p class="muted">Escribe aquí la versión en inglés. Quien vea la web en inglés leerá esta versión. <b>Si lo dejas vacío</b>, verá el artículo en español. Si lo rellenas, pon al menos el título y el texto.</p>
          <label>Title<input id="eTitEn" maxlength="160" value="${esc(p.titulo_en)}" placeholder="E.g.: A sunset sail off Barcelona"></label>
          <label><span>Subtitle <span class="opt">(opcional)</span></span><input id="eSubEn" maxlength="240" value="${esc(p.subtitulo_en)}"></label>
          <label><span>Short description <span class="opt">(listado del blog y Google)</span></span><textarea id="eDesEn" maxlength="320" rows="3">${esc(p.descripcion_en)}</textarea><small class="cnt" id="cDesEn"></small></label>
          <div class="fld"><span class="lbl">Article text</span><div id="eContEn"></div></div>
        </section>
        <section class="idioma comun">
          <h2 class="id-h">Común a los dos idiomas</h2>
          <label><span>Palabras clave <span class="opt">(separadas por comas; sirven para buscar en el blog. Ej.: velero, Barcelona, aniversario)</span></span><input id="eTags" maxlength="300" value="${esc((p.etiquetas || []).join(', '))}"></label>
          <div class="fld"><span class="lbl">Imagen de portada</span>
            <div class="cover" id="eCov">${p.portada_url ? `<img ${img(p.portada_url)} alt="">` : '<span>Sin portada</span>'}</div>
            <div class="row-b"><button class="btn btn-line" id="bCov" type="button">${p.portada_url ? 'Cambiar portada' : 'Elegir portada'}</button>${p.portada_url ? '<button class="link bad" id="qCov" type="button">Quitar</button>' : ''}</div>
            <label><span>Descripción de la foto en español <span class="opt">(para personas con discapacidad visual y para Google)</span></span><input id="eAlt" maxlength="200" value="${esc(p.portada_alt)}"></label>
            <label><span>Photo description in English <span class="opt">(opcional)</span></span><input id="eAltEn" maxlength="200" value="${esc(p.portada_alt_en)}"></label></div>
        <div class="fld"><span class="lbl">Fotografías adicionales <span class="opt">(se muestran en un carrusel dentro del artículo)</span></span>
          <div class="gal" id="eGal"></div><button class="btn btn-line" id="bGal" type="button">+ Añadir fotografías</button></div>
        <div class="fld"><span class="lbl">Estado</span><div class="estado">
          ${['borrador','publicado'].concat(p.estado === 'retirado' ? ['retirado'] : []).map(k => `<label class="chip"><input type="radio" name="est" value="${k}" ${p.estado === k ? 'checked' : ''}><span>${{ borrador: 'Borrador (solo lo ves tú)', publicado: 'Publicado (visible en la web)', retirado: 'Retirado (oculto, sin borrar)' }[k]}</span></label>`).join('')}</div></div>
        </section>
      </div>
      <div class="bar">
        <button class="btn btn-line" id="bBor" type="button">Guardar borrador</button>
        <button class="btn btn-line" id="bPrev" type="button">Vista previa</button>
        ${p.estado === 'publicado' ? '<button class="btn btn-line" id="bRet" type="button">Retirar de la web</button><button class="btn btn-dark" id="bPub" type="button">Guardar cambios</button>' : '<button class="btn btn-dark" id="bPub" type="button">Publicar</button>'}
      </div>`;
    $('#volver').addEventListener('click', () => { if (!sucio || confirm('Tienes cambios sin guardar. ¿Salir sin guardar?')) panel(); });
    const barra = { container: [[{ header: [2, 3, false] }], ['bold', 'italic', 'underline'], ['blockquote', { list: 'ordered' }, { list: 'bullet' }], ['link', 'image'], ['clean']], handlers: { image: function(){ fotoEnTexto(this.quill); } } };
    quill = new Quill('#eCont', { theme: 'snow', placeholder: 'Escribe aquí tu anécdota…', modules: { toolbar: barra } });
    quillEn = new Quill('#eContEn', { theme: 'snow', placeholder: 'Write the English version here (optional)…', modules: { toolbar: barra } });
    if (p.contenido) quill.clipboard.dangerouslyPasteHTML(window.BLOG.limpiar(p.contenido));
    if (p.contenido_en) quillEn.clipboard.dangerouslyPasteHTML(window.BLOG.limpiar(p.contenido_en));
    const estadoEn = () => { const lleno = $('#eTitEn').value.trim() && quillEn.getText().trim(), algo = $('#eTitEn').value.trim() || $('#eSubEn').value.trim() || $('#eDesEn').value.trim() || quillEn.getText().trim();
      const e = $('#enEstado'); e.className = 'est ' + (lleno ? 'st-publicado' : algo ? 'st-borrador' : 'st-retirado'); e.textContent = lleno ? 'Completo' : algo ? 'A medias' : 'Vacío'; };
    [quill, quillEn].forEach(q => q.on('text-change', () => { sucio = true; estadoEn(); }));
    ['#eTitEn', '#eSubEn', '#eDesEn'].forEach(id => $(id).addEventListener('input', estadoEn)); estadoEn();
    app.querySelectorAll('.ed input, .ed textarea').forEach(i => i.addEventListener('input', () => sucio = true));
    [['#eDes', '#cDes'], ['#eDesEn', '#cDesEn']].forEach(([t, c]) => { const cuenta = () => $(c).textContent = `${$(t).value.length} / 320`; cuenta(); $(t).addEventListener('input', cuenta); });
    pintarGaleria(); sucio = false;

    $('#bCov').addEventListener('click', async () => {
      const [file] = await elegir(false); if (!file) return;
      try {
        const blob = await recortar(file); if (!blob) return;
        blob.__listo = true;
        aviso('Subiendo portada…'); editando.portada_url = await subir(blob, editando.id); $('#eCov').innerHTML = `<img ${img(editando.portada_url)} alt="">`; sucio = true; aviso('Portada lista.'); }
      catch (e){ aviso(e.message, true); }
    });
    const q = $('#qCov'); if (q) q.addEventListener('click', () => { editando.portada_url = ''; $('#eCov').innerHTML = '<span>Sin portada</span>'; sucio = true; });
    $('#bGal').addEventListener('click', async () => {
      const files = await elegir(true); if (!files.length) return;
      for (const file of files){
        if (editando.galeria.length >= 30){ aviso('Máximo 30 fotografías por artículo.', true); break; }
        try { aviso('Subiendo fotografías…'); editando.galeria.push({ url: await subir(file, editando.id), alt: '' }); sucio = true; pintarGaleria(); }
        catch (e){ aviso(e.message, true); }
      }
      aviso('Fotografías añadidas.');
    });
    $('#bBor').addEventListener('click', () => guardar('borrador'));
    $('#bPub').addEventListener('click', () => guardar('publicado'));
    const r = $('#bRet'); if (r) r.addEventListener('click', () => { if (confirm('El artículo dejará de verse en la web, pero no se borra. Podrás volver a publicarlo cuando quieras.')) guardar('retirado'); });
    $('#bPrev').addEventListener('click', vistaPrevia);
    app.querySelectorAll('input[name=est]').forEach(i => i.addEventListener('change', () => sucio = true));
  }
  async function fotoEnTexto(q){
    const [file] = await elegir(false); if (!file) return;
    try { aviso('Subiendo foto…'); const ref = await subir(file, editando.id); const r = q.getSelection(true); q.insertEmbed(r ? r.index : q.getLength(), 'image', Y.cache.get(ref.slice(5)), 'user'); aviso('Foto añadida.'); }
    catch (e){ aviso(e.message, true); }
  }
  function pintarGaleria(){
    const g = $('#eGal');
    g.innerHTML = editando.galeria.map((x, i) => `<figure><img ${img(x.url)} alt=""><button type="button" data-q="${i}" aria-label="Quitar foto">×</button></figure>`).join('') || '<span class="muted">Sin fotografías adicionales.</span>';
    g.querySelectorAll('[data-q]').forEach(b => b.addEventListener('click', () => { editando.galeria.splice(+b.dataset.q, 1); sucio = true; pintarGaleria(); }));
  }
  const aRef = html => { const t = document.createElement('template'); t.innerHTML = html; const d = t.content;
    d.querySelectorAll('img').forEach(i => { const s = i.getAttribute('src') || ''; if (/^data:/.test(s)){ const id = Y.deDato.get(s); if (id) i.setAttribute('src', 'foto:' + id); else i.remove(); } });
    return t.innerHTML; };
  // fotos pegadas directamente en el texto (no subidas con el botón): se suben antes de guardar
  async function subirPegadas(q){
    for (const i of [...q.root.querySelectorAll('img')]){
      const s = i.getAttribute('src') || '';
      if (!/^data:image\//.test(s) || Y.deDato.has(s)) continue;
      try { const blob = await (await fetch(s)).blob(); const ref = await subir(blob, editando.id); i.setAttribute('src', Y.cache.get(ref.slice(5))); }
      catch (e){ i.remove(); }
    }
  }
  function datos(){
    return {
      titulo: $('#eTit').value.trim(), subtitulo: $('#eSub').value.trim() || null, descripcion: $('#eDes').value.trim() || null,
      portada_url: editando.portada_url || null, portada_alt: $('#eAlt').value.trim() || null,
      contenido: window.BLOG.limpiar(aRef(quill.root.innerHTML === '<p><br></p>' ? '' : quill.root.innerHTML), true),
      titulo_en: $('#eTitEn').value.trim() || null, subtitulo_en: $('#eSubEn').value.trim() || null, descripcion_en: $('#eDesEn').value.trim() || null,
      portada_alt_en: $('#eAltEn').value.trim() || null,
      contenido_en: quillEn.getText().trim() ? window.BLOG.limpiar(aRef(quillEn.root.innerHTML), true) : null,
      galeria: editando.galeria.map(g => ({ url: g.url, alt: g.alt || '' })),
      etiquetas: [...new Set($('#eTags').value.split(',').map(s => s.trim().replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean))].slice(0, 12)
    };
  }
  async function guardar(estado){
    await subirPegadas(quill); await subirPegadas(quillEn);
    const d = datos();
    if (!d.titulo){ aviso('Escribe un título antes de guardar.', true); $('#eTit').focus(); return; }
    const algoEn = d.titulo_en || d.subtitulo_en || d.descripcion_en || d.contenido_en;
    if (estado === 'publicado' && algoEn && !(d.titulo_en && d.contenido_en)){ aviso('Versión en inglés a medias: pon el título y el texto en inglés, o deja vacío el bloque English.', true); return; }
    if (estado === 'publicado' && !d.contenido){ aviso('El artículo está vacío: escribe el contenido antes de publicarlo.', true); return; }
    if (estado === 'publicado' && !d.portada_url && !confirm('El artículo no tiene imagen de portada. ¿Publicarlo igualmente?')) return;
    const fila = { ...d, estado };
    let res;
    try {
      // dirección del artículo (slug): se fija la primera vez y no cambia, para no romper enlaces compartidos
      let slug = editando.slug;
      if (!slug){ const base = slugDe(d.titulo); slug = base; for (let n = 2; n < 30 && !(await A.slugLibre(slug, editando.id)); n++) slug = `${base.slice(0, 76)}-${n}`; }
      res = { data: await A.guardarPost(editando.id, { ...fila, slug }, editando.nuevo) };
    } catch (e){ aviso('No se ha podido guardar. Revisa tu conexión e inténtalo de nuevo.', true); return; }
    sucio = false;
    limpiarFotos(res.data);
    aviso({ borrador: 'Borrador guardado.', publicado: '¡Publicado! Ya se ve en la web.', retirado: 'Retirado de la web. Sigue guardado en Retiradas.' }[estado]);
    editor(res.data);
  }
  function vistaPrevia(){
    const d = datos();
    const ov = document.createElement('div'); ov.className = 'pp-preview';
    const art = { ...d, publicado_en: editando.publicado_en || new Date().toISOString() };
    ov.innerHTML = `<div class="prev-bar"><b>Vista previa</b> · así se verá en la web
      <span class="prev-l"><button type="button" data-pl="es" class="on">Español</button><button type="button" data-pl="en">English</button></span>
      <button class="btn btn-light" type="button" data-cerrar>Cerrar</button></div><article class="bp"></article>`;
    const pinta = l => { ov.querySelector('.bp').innerHTML = window.BLOG.articuloHTML(art, '../', l); ov.querySelectorAll('[data-pl]').forEach(b => b.classList.toggle('on', b.dataset.pl === l)); ov.querySelectorAll('.bp a').forEach(a => a.addEventListener('click', e => e.preventDefault())); };
    ov.querySelectorAll('[data-pl]').forEach(b => b.addEventListener('click', () => pinta(b.dataset.pl))); pinta('es');
    document.body.appendChild(ov); document.body.style.overflow = 'hidden';
    const cerrar = () => { ov.remove(); document.body.style.overflow = ''; };
    ov.querySelector('[data-cerrar]').addEventListener('click', cerrar);
    addEventListener('keydown', function k(e){ if (e.key === 'Escape'){ cerrar(); removeEventListener('keydown', k); } });
  }

  A.alCambiarSesion(entrar);
})();
