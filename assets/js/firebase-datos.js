/* Datos del blog y de las reseñas en Firebase (Firestore + Authentication, plan gratuito Spark: no se pausa).
   - Las páginas públicas leen con la API REST de Firestore (sin cargar el SDK): solo lo publicado, lo garantizan las reglas.
   - El panel (/admin) usa el SDK de Firebase (compat) para iniciar sesión y escribir.
   - Las fotos se guardan comprimidas dentro de Firestore (colección «fotos») y se citan como «foto:<id>».
   Colecciones: posts, fotos, resenas. Reglas: _herramientas/firestore.rules. */
(function(){
  const C = (window.BLOG_CONFIG || {}).firebase || {};
  const listo = !!(C.apiKey && C.projectId);
  const BASE = listo ? `https://firestore.googleapis.com/v1/projects/${C.projectId}/databases/(default)/documents` : '';

  // ---------- valores de la API REST → objetos normales ----------
  function valor(v){
    if (!v) return null;
    if ('stringValue' in v) return v.stringValue;
    if ('booleanValue' in v) return v.booleanValue;
    if ('integerValue' in v) return Number(v.integerValue);
    if ('doubleValue' in v) return v.doubleValue;
    if ('timestampValue' in v) return v.timestampValue;
    if ('nullValue' in v) return null;
    if ('arrayValue' in v) return (v.arrayValue.values || []).map(valor);
    if ('mapValue' in v) return campos(v.mapValue.fields);
    return null;
  }
  const campos = f => { const o = {}; for (const k in (f || {})) o[k] = valor(f[k]); return o; };
  const doc = d => ({ id: d.name.split('/').pop(), ...campos(d.fields) });
  const filtro = (campo, v) => ({ fieldFilter: { field: { fieldPath: campo }, op: 'EQUAL', value: typeof v === 'boolean' ? { booleanValue: v } : { stringValue: v } } });

  async function consulta(coleccion, filtros){
    const where = filtros.length === 1 ? filtros[0] : { compositeFilter: { op: 'AND', filters: filtros } };
    const r = await fetch(`${BASE}:runQuery?key=${C.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ structuredQuery: { from: [{ collectionId: coleccion }], where, limit: 300 } }) });
    if (!r.ok) throw new Error('firestore ' + r.status);
    return (await r.json()).filter(x => x.document).map(x => doc(x.document));
  }

  // ---------- lectura pública ----------
  const porFecha = (a, b) => String(b.publicado_en || '').localeCompare(String(a.publicado_en || ''));
  const publico = {
    listo,
    async postsPublicados(){ return (await consulta('posts', [filtro('estado', 'publicado')])).sort(porFecha); },
    async postPublicado(slug){ return (await consulta('posts', [filtro('slug', slug), filtro('estado', 'publicado')]))[0] || null; },
    async resenasVisibles(){ return (await consulta('resenas', [filtro('publicada', true)])).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))); }
  };

  // ---------- fotos: «foto:<id>» → imagen ----------
  const ES_FOTO = /^foto:([A-Za-z0-9_-]{6,40})$/;
  const VACIA = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  const cache = new Map();      // id → dataURL
  const deDato = new Map();     // dataURL → id (para guardar el texto del editor sin duplicar fotos)
  async function fotos(ids){
    const faltan = [...new Set(ids)].filter(id => !cache.has(id));
    for (let i = 0; i < faltan.length; i += 20){
      const tramo = faltan.slice(i, i + 20);
      try {
        const r = await fetch(`${BASE}:batchGet?key=${C.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ documents: tramo.map(id => `projects/${C.projectId}/databases/(default)/documents/fotos/${id}`) }) });
        if (!r.ok) continue;
        (await r.json()).forEach(x => { if (x.found){ const d = doc(x.found); if (/^data:image\/(jpeg|png|webp);base64,/.test(d.d || '')){ cache.set(d.id, d.d); deDato.set(d.d, d.id); } } });
      } catch (e){}
    }
    return cache;
  }
  // atributos de una <img> para una dirección guardada (https normal o «foto:<id>»)
  function src(url){
    const m = ES_FOTO.exec(url || '');
    if (!m) return `src="${String(url || '').replace(/"/g, '&quot;')}"`;
    return cache.has(m[1]) ? `src="${cache.get(m[1])}" data-foto="${m[1]}" data-ok="1"` : `src="${VACIA}" data-foto="${m[1]}"`;
  }
  // cualquier <img data-foto> que aparezca en la página se rellena sola
  let pendiente = false;
  async function resolver(){
    pendiente = false;
    const imgs = [...document.querySelectorAll('img[data-foto]:not([data-ok])')]; if (!imgs.length || !listo) return;
    await fotos(imgs.map(i => i.dataset.foto));
    imgs.forEach(i => { const d = cache.get(i.dataset.foto); if (d){ i.src = d; i.dataset.ok = '1'; } });
  }
  const programar = () => { if (!pendiente){ pendiente = true; requestAnimationFrame(resolver); } };
  new MutationObserver(programar).observe(document.documentElement, { childList: true, subtree: true });
  programar();

  window.YDB = { ...publico, ES_FOTO, VACIA, src, fotos, cache, deDato };

  // ---------- panel (solo si está cargado el SDK de Firebase) ----------
  if (!(listo && window.firebase && firebase.initializeApp)) return;
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(C);
  const auth = app.auth(), db = app.firestore();
  auth.languageCode = 'es';
  const ahora = () => new Date().toISOString();
  const nuevoId = () => db.collection('x').doc().id;
  const lista = q => q.get().then(s => s.docs.map(d => ({ id: d.id, ...d.data() })));

  const admin = {
    auth,
    entrar: (email, pass) => auth.signInWithEmailAndPassword(email, pass),
    salir: () => auth.signOut(),
    // el correo trae un botón «Continuar» que vuelve al panel; si el dominio no está autorizado en Firebase, se envía sin él
    recordar: (email) => auth.sendPasswordResetEmail(email, { url: location.origin + location.pathname })
      .catch(e => { if (e && /unauthorized-continue-uri|invalid-continue-uri/.test(e.code || '')) return auth.sendPasswordResetEmail(email); throw e; }),
    alCambiarSesion: fn => auth.onAuthStateChanged(fn),
    // es administradora si las reglas le dejan leer todos los artículos
    async esAdmin(){ try { await db.collection('posts').limit(1).get(); return true; } catch (e){ return false; } },

    nuevoId,
    async posts(){ return (await lista(db.collection('posts'))).sort((a, b) => String(b.actualizado || '').localeCompare(String(a.actualizado || ''))); },
    async post(id){ const d = await db.collection('posts').doc(id).get(); return d.exists ? { id: d.id, ...d.data() } : null; },
    async slugLibre(slug, id){ const s = await db.collection('posts').where('slug', '==', slug).get(); return s.docs.every(d => d.id === id); },
    async guardarPost(id, datos, nuevo){
      const ref = db.collection('posts').doc(id), t = ahora();
      const previo = nuevo ? null : (await ref.get()).data() || {};
      const fila = { ...datos, actualizado: t };
      if (nuevo) fila.creado = t;
      if (datos.estado === 'publicado' && !(previo && previo.publicado_en)) fila.publicado_en = t;
      await ref.set(fila, { merge: !nuevo });
      return { id, ...(previo || {}), ...fila };
    },
    async borrarPost(id){
      const fs = await db.collection('fotos').where('post', '==', id).get();
      await Promise.all(fs.docs.map(d => d.ref.delete()));
      await db.collection('posts').doc(id).delete();
    },
    // guarda una foto (Blob JPEG) y devuelve «foto:<id>»
    async subirFoto(blob, postId){
      const dataURL = await new Promise((ok, mal) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = mal; r.readAsDataURL(blob); });
      if (dataURL.length > 1000000) throw new Error('La foto ocupa demasiado. Prueba con otra o recórtala.');
      const id = nuevoId();
      await db.collection('fotos').doc(id).set({ d: dataURL, post: postId, creado: ahora() });
      cache.set(id, dataURL); deDato.set(dataURL, id);
      return 'foto:' + id;
    },
    // borra las fotos de un artículo que ya no aparecen en él
    async limpiarFotos(p){
      try {
        const usado = [p.portada_url, ...(p.galeria || []).map(g => g.url), p.contenido, p.contenido_en].filter(Boolean).join(' ');
        const fs = await db.collection('fotos').where('post', '==', p.id).get();
        await Promise.all(fs.docs.filter(d => !usado.includes('foto:' + d.id)).map(d => d.ref.delete()));
      } catch (e){}
    },

    async resenas(){ return (await lista(db.collection('resenas'))).sort((a, b) => String(b.fecha).localeCompare(String(a.fecha))); },
    guardarResena: (id, fila) => id ? db.collection('resenas').doc(id).set(fila, { merge: true }) : db.collection('resenas').add({ ...fila, creado: ahora() }),
    borrarResena: id => db.collection('resenas').doc(id).delete()
  };
  window.YDB.admin = admin;
})();
