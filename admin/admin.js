/* Chick Buck — website dashboard (SEO).
   Talks to the Vercel function at /api/dashboard. No build step needed. */
(() => {
  'use strict';

  const API = '/api/dashboard';
  const TOKEN_KEY = 'cbDashboardToken';
  const SITE_ORIGINS = ['https://chickbuck.com/', 'https://www.chickbuck.com/'];
  const LIMITS = { title: 60, description: 160, alt: 125 };
  const IDEAL = { width: 1200, height: 630 };

  const state = { user: null, images: null };

  // ─── Small helpers ──────────────────────────────────────────
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtBytes = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  // A website picture is kept as its path (asset/image/x.jpg). A link to
  // chickbuck.com is turned back into that path.
  const toImagePath = (value) => {
    if (!value) return '';
    const origin = SITE_ORIGINS.find((o) => value.toLowerCase().startsWith(o));
    if (!origin) return value;
    try { return decodeURIComponent(value.slice(origin.length).split(/[?#]/)[0]); } catch { return value; }
  };
  const imageSrc = (value) => (/^https:\/\//i.test(value) ? value : `/${value.split('/').map(encodeURIComponent).join('/')}`);
  const imageType = (value) => (value.match(/\.(jpe?g|png|webp)(?:[?#]|$)/i)?.[1] || '').toUpperCase().replace('JPEG', 'JPG');

  function readStore(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function writeStore(key, value) {
    try { value === null ? localStorage.removeItem(key) : localStorage.setItem(key, value); } catch { /* private mode */ }
  }

  function toast(message, type = '') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    $('#toasts').append(el);
    setTimeout(() => el.remove(), 5000);
  }

  // ─── API ────────────────────────────────────────────────────
  async function api(action, { body, params = {} } = {}) {
    const token = readStore(TOKEN_KEY);
    const query = new URLSearchParams({ action, ...params });
    let response;
    try {
      response = await fetch(`${API}?${query}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      $('#liveDot')?.classList.add('offline');
      throw new Error('Cannot connect. Check the internet connection.');
    }
    $('#liveDot')?.classList.remove('offline');
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && action !== 'login') {
      signOut('Your session ended. Please sign in again.');
      throw new Error(data.error || 'Please sign in again');
    }
    if (!response.ok) {
      if (response.status === 404 && !data.error) throw new Error('The dashboard only works on the live website (chickbuck.com/dashboard).');
      throw new Error(data.error || `Request failed (${response.status})`);
    }
    return data;
  }

  // ─── Sign in / out ──────────────────────────────────────────
  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button', form);
    $('#loginError').textContent = '';
    button.disabled = true;
    try {
      const data = await api('login', { body: { username: form.username.value.trim(), password: form.password.value } });
      writeStore(TOKEN_KEY, data.token);
      form.reset();
      await start();
    } catch (error) {
      $('#loginError').textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  function signOut(message) {
    writeStore(TOKEN_KEY, null);
    state.user = null;
    closePicker();
    $('#app').hidden = true;
    $('#loginScreen').hidden = false;
    $('#loginError').textContent = message || '';
  }
  $('#logoutBtn').addEventListener('click', () => signOut());
  $('#menuBtn').addEventListener('click', () => $('#app').classList.add('menu-open'));
  $('#scrim').addEventListener('click', () => $('#app').classList.remove('menu-open'));

  async function start() {
    if (!readStore(TOKEN_KEY)) {
      signOut();
      return;
    }
    try {
      state.user = (await api('me')).user;
    } catch (error) {
      if (readStore(TOKEN_KEY)) signOut(error.message);
      return;
    }
    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    $('#whoAmI').innerHTML = `${esc(state.user.username)}<small>Signed in</small>`;
    route();
  }

  // ─── Navigation ─────────────────────────────────────────────
  const VIEWS = { content: { title: 'Page content', open: () => openEditor() }, seo: { title: 'SEO', open: () => loadSeo() } };

  function route() {
    if (!state.user) return;
    const requested = location.hash.slice(1);
    const view = VIEWS[requested] ? requested : 'content';
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    $$('.view').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
    $('#viewTitle').textContent = VIEWS[view].title;
    $('#app').classList.remove('menu-open');
    VIEWS[view].open();
  }
  window.addEventListener('hashchange', route);

  // ─── Page content editor ────────────────────────────────────
  // The real page is shown in a frame. Each plain-text piece the server
  // marked (data-cb-edit="N") becomes typeable; changes are sent back as
  // { id, original, text } so they land in exactly the right place.
  const PAGES = [
    ['index.html', 'Home'], ['mainmenu.html', 'Menu'], ['order.html', 'Order online'], ['about.html', 'About'],
    ['contact.html', 'Contact'], ['privacy.html', 'Privacy policy'], ['terms.html', 'Terms'], ['cookies.html', 'Cookies']
  ];
  const editor = { page: null, html: '', texts: {}, edits: new Map(), loading: false, run: 0 };
  const squash = (text) => String(text || '').replace(/[\s ]+/g, ' ').trim();

  $('#contentPage').innerHTML = PAGES.map(([page, label]) => `<option value="${page}">${esc(label)}</option>`).join('');

  const confirmDiscard = () => !editor.edits.size
    || window.confirm(`You have ${editor.edits.size} unsaved change${editor.edits.size === 1 ? '' : 's'} on this page. Throw them away?`);

  function renderEditorStatus() {
    const count = editor.edits.size;
    $('#contentStatus').textContent = editor.loading ? '' : count ? `${count} change${count === 1 ? '' : 's'} not saved` : 'No changes';
    $('#contentStatus').classList.toggle('pending', count > 0);
    $('#contentSave').disabled = !count;
    $('#contentUndo').disabled = !count;
  }

  async function openEditor(page = editor.page || PAGES[0][0], { force = false } = {}) {
    if (editor.page === page && editor.html && !force) return;
    editor.page = page;
    editor.loading = true;
    editor.edits.clear();
    $('#contentPage').value = page;
    $('#editorLoading').hidden = false;
    $('#editorLoading').textContent = 'Loading page…';
    renderEditorStatus();
    try {
      const data = await api('pageEditor', { params: { page } });
      if (editor.page !== page) return;
      editor.html = data.html;
      editor.texts = data.texts;
      showInFrame();
    } catch (error) {
      $('#editorLoading').textContent = error.message;
      editor.loading = false;
    }
  }

  function showInFrame() {
    editor.edits.clear();
    editor.loading = true;
    renderEditorStatus();
    const frame = $('#editorFrame');
    const run = ++editor.run;
    // Start editing as soon as the text is ready; pictures and videos can
    // keep loading in the background.
    const waitForText = () => {
      if (run !== editor.run) return;
      const doc = frame.contentDocument;
      // A document already set up is the previous page still showing.
      if (doc && !doc.cbReady && doc.URL === 'about:srcdoc' && doc.readyState !== 'loading' && doc.querySelector('[data-cb-edit]')) {
        setUpFrame(doc, run);
      } else {
        setTimeout(waitForText, 100);
      }
    };
    frame.srcdoc = editor.html;
    setTimeout(waitForText, 50);
  }

  function setUpFrame(doc, run) {
    if (!doc || doc.cbReady || run !== editor.run) return;
    doc.cbReady = true;
    const style = doc.createElement('style');
    style.textContent = `
      [data-cb-edit] { outline: 1px dashed rgba(196,0,0,.45) !important; outline-offset: 2px; cursor: text !important; }
      [data-cb-edit]:hover, [data-cb-edit]:focus { outline: 2px solid #c40000 !important; }
      [data-cb-edit].cb-changed { outline: 2px solid #12805c !important; background: rgba(18,128,92,.12) !important; }
      [data-cb-edit].cb-locked { outline: 1px dashed rgba(120,120,120,.6) !important; cursor: not-allowed !important; }
      .cookie-consent-banner { display: none !important; }`;
    doc.head.append(style);

    // Text the site's scripts write (the seasonal banner is filled from
    // seasonal-settings.js on every visit) would undo an edit, so lock it.
    const lockIfChangedByScript = () => {
      doc.querySelectorAll('[data-cb-edit]').forEach((el) => {
        if (editor.edits.has(el.dataset.cbEdit) || el.classList.contains('cb-locked')) return;
        if (el.closest('[data-seasonal-slide]') || squash(el.textContent) !== editor.texts[el.dataset.cbEdit]) {
          el.contentEditable = 'false';
          el.classList.add('cb-locked');
          el.title = "This text is set by the website's settings, not here.";
        }
      });
    };
    doc.querySelectorAll('[data-cb-edit]').forEach((el) => {
      el.contentEditable = 'plaintext-only';
      if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
      el.spellcheck = true;
    });
    lockIfChangedByScript();
    setTimeout(lockIfChangedByScript, 2500);

    // Links, buttons and forms must not take you away from the editor.
    doc.addEventListener('click', (event) => {
      if (event.target.closest('a[href], [data-cb-edit]')) event.preventDefault();
    }, true);
    doc.addEventListener('submit', (event) => event.preventDefault(), true);

    doc.addEventListener('keydown', (event) => {
      const el = event.target.closest?.('[data-cb-edit]');
      if (!el) return;
      if (event.key === 'Enter') event.preventDefault();
      if (event.key === ' ' && el.closest('button, a')) {
        event.preventDefault();
        doc.execCommand('insertText', false, ' ');
      }
    }, true);
    doc.addEventListener('paste', (event) => {
      if (!event.target.closest?.('[data-cb-edit]')) return;
      event.preventDefault();
      doc.execCommand('insertText', false, squash(event.clipboardData.getData('text/plain')));
    }, true);
    doc.addEventListener('input', (event) => {
      const el = event.target.closest?.('[data-cb-edit]');
      if (!el) return;
      const id = el.dataset.cbEdit;
      const text = squash(el.textContent);
      if (text === editor.texts[id]) editor.edits.delete(id);
      else editor.edits.set(id, text);
      el.classList.toggle('cb-changed', editor.edits.has(id));
      renderEditorStatus();
    }, true);

    $('#editorLoading').hidden = true;
    editor.loading = false;
    renderEditorStatus();
  }

  $('#contentPage').addEventListener('change', (event) => {
    if (!confirmDiscard()) {
      event.target.value = editor.page;
      return;
    }
    editor.edits.clear();
    openEditor(event.target.value);
  });
  $('#contentUndo').addEventListener('click', () => {
    if (confirmDiscard()) showInFrame();
  });
  $('#deviceButtons').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-width]');
    if (!button) return;
    $$('#deviceButtons button').forEach((b) => b.classList.toggle('active', b === button));
    $('#editorFrame').style.width = button.dataset.width ? `${button.dataset.width}px` : '';
  });

  $('#contentSave').addEventListener('click', async () => {
    const edits = [...editor.edits].map(([id, text]) => ({ id: Number(id), original: editor.texts[id], text }));
    if (edits.some((edit) => !edit.text)) {
      toast('One of the changed texts is empty. Type something, or undo the change.', 'error');
      return;
    }
    const button = $('#contentSave');
    button.disabled = true;
    button.textContent = 'Publishing…';
    try {
      const result = await api('saveContent', { params: { page: editor.page }, body: { edits } });
      toast(result.changed
        ? `Saved ${edits.length} change${edits.length === 1 ? '' : 's'}. The website updates in about a minute.`
        : 'Nothing changed: the website already has this text.');
      editor.edits.clear();
      await openEditor(editor.page, { force: true });
    } catch (error) {
      toast(error.message, 'error');
      renderEditorStatus();
    } finally {
      button.textContent = 'Save and publish';
    }
  });

  window.addEventListener('beforeunload', (event) => {
    if (editor.edits.size) event.preventDefault();
  });

  // ─── SEO ────────────────────────────────────────────────────
  async function siteImages() {
    if (!state.images) state.images = (await api('images')).images;
    return state.images;
  }

  async function loadSeo(openPage) {
    const list = $('#seoList');
    if (!list.children.length) list.innerHTML = '<div class="card empty">Loading pages…</div>';
    let data;
    try {
      data = await api('pages');
    } catch (error) {
      list.innerHTML = `<div class="card empty">${esc(error.message)}</div>`;
      return;
    }
    list.innerHTML = data.pages.map(seoCard).join('');
    data.pages.forEach((p) => {
      const card = $(`.seo-card[data-page="${CSS.escape(p.page)}"]`, list);
      if (card && p.seo) setUpSeoCard(card, p);
    });
    if (openPage) {
      const card = $(`.seo-card[data-page="${CSS.escape(openPage)}"]`, list);
      if (card) card.open = true;
    }
  }

  function seoCard(p) {
    if (!p.seo) {
      return `<div class="card seo-card"><h2>${esc(p.label)}</h2><p class="muted note">Could not load ${esc(p.page)}. Refresh to try again.</p></div>`;
    }
    const seo = p.seo;
    const pageName = p.page === 'index.html' ? '' : ` › ${p.page.replace('.html', '')}`;
    const pageUrl = p.page === 'index.html' ? '/' : `/${p.page}`;
    return `<details class="card seo-card" data-page="${esc(p.page)}">
      <summary>
        <span class="seo-thumb">${seo.ogImage ? `<img alt="" loading="lazy" src="${esc(imageSrc(toImagePath(seo.ogImage)))}">` : ''}</span>
        <span class="seo-summary-text"><h2>${esc(p.label)}</h2><span class="muted mono">${esc(p.page)}</span></span>
      </summary>

      <div class="previews">
        <div>
          <h3>Google</h3>
          <div class="serp">
            <div class="serp-url">chickbuck.com${esc(pageName)}</div>
            <div class="serp-title" data-preview="title"></div>
            <div class="serp-desc" data-preview="description"></div>
          </div>
          <p class="note"><a href="${esc(pageUrl)}" target="_blank" rel="noopener">Open this page ↗</a></p>
        </div>
        <div>
          <h3>WhatsApp / Facebook share</h3>
          <div class="share-card">
            <div class="share-img" data-preview="image"></div>
            <div class="share-body">
              <div class="share-domain">CHICKBUCK.COM</div>
              <div class="share-title" data-preview="title"></div>
              <div class="share-desc" data-preview="description"></div>
            </div>
          </div>
        </div>
      </div>

      <form class="form seo-form" novalidate>
        <label>Page title <span class="counter" data-count="title"></span>
          <input name="title" maxlength="120" value="${esc(seo.title)}"></label>
        <label>Description (shown under the title in Google) <span class="counter" data-count="description"></span>
          <textarea name="description" rows="3" maxlength="300">${esc(seo.description)}</textarea></label>

        <fieldset class="image-field">
          <legend>Share image</legend>
          <div class="image-row">
            <div class="image-preview" data-preview="image"></div>
            <div class="image-info">
              <div class="image-path mono" data-image="path"></div>
              <dl class="image-facts" data-image="facts"></dl>
              <ul class="image-advice" data-image="advice"></ul>
              <div class="form-actions">
                <button class="btn btn-ghost btn-sm" type="button" data-action="pick">Choose from website pictures</button>
                <button class="btn btn-ghost btn-sm" type="button" data-action="remove">Remove</button>
              </div>
            </div>
          </div>
          <label>Or paste an image link <input name="ogImage" maxlength="500" placeholder="https://…" value="${esc(toImagePath(seo.ogImage))}"></label>
          <label>Image description (for Google and screen readers) <span class="counter" data-count="alt"></span>
            <input name="ogImageAlt" maxlength="200" placeholder="e.g. Chick Buck broasted chicken bucket with fries" value="${esc(seo.ogImageAlt)}"></label>
        </fieldset>

        <p class="form-error" role="alert"></p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Save and publish</button></div>
      </form>
    </details>`;
  }

  function setUpSeoCard(card, page) {
    const form = $('form', card);
    const image = { width: null, height: null, token: 0 };

    const updateText = () => {
      [['title', form.title.value], ['description', form.description.value], ['alt', form.ogImageAlt.value]].forEach(([field, value]) => {
        const counter = $(`[data-count="${field}"]`, card);
        counter.textContent = `${value.length} / ${LIMITS[field]} recommended`;
        counter.classList.toggle('over', value.length > LIMITS[field]);
      });
      $$('[data-preview="title"]', card).forEach((el) => { el.textContent = form.title.value || 'No title'; });
      $$('[data-preview="description"]', card).forEach((el) => { el.textContent = form.description.value || 'No description'; });
    };

    // Loads the picture to learn its real size, then shows its details and
    // advice for WhatsApp and Facebook previews.
    const updateImage = async () => {
      const value = form.ogImage.value.trim();
      const token = ++image.token;
      image.width = null;
      image.height = null;
      const facts = $('[data-image="facts"]', card);
      const advice = $('[data-image="advice"]', card);
      $('[data-image="path"]', card).textContent = value || 'No share image chosen';
      $('[data-action="remove"]', card).hidden = !value;
      if (!value) {
        $$('[data-preview="image"]', card).forEach((el) => { el.innerHTML = '<span class="no-image">No image</span>'; });
        facts.innerHTML = '';
        advice.innerHTML = '<li class="warn">Without an image, shared links show only text.</li>';
        return;
      }
      const src = imageSrc(value);
      $$('[data-preview="image"]', card).forEach((el) => { el.innerHTML = `<img alt="" src="${esc(src)}">`; });
      facts.innerHTML = '<dt>Size</dt><dd>Checking…</dd>';

      const loaded = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = src;
      });
      if (token !== image.token) return;

      const local = (await siteImages().catch(() => [])).find((i) => i.path === value);
      const type = imageType(value);
      if (!loaded) {
        facts.innerHTML = '<dt>Size</dt><dd>Could not open this image</dd>';
        advice.innerHTML = '<li class="bad">The link does not open as a picture. Check it, or choose a website picture.</li>';
        return;
      }
      image.width = loaded.width;
      image.height = loaded.height;
      const ratio = loaded.width / loaded.height;
      facts.innerHTML = `
        <dt>Size</dt><dd>${loaded.width} × ${loaded.height} px</dd>
        <dt>Type</dt><dd>${esc(type || 'Unknown')}</dd>
        ${local ? `<dt>File</dt><dd>${esc(fmtBytes(local.bytes))}</dd>` : ''}
        <dt>Shape</dt><dd>${ratio > 1.7 && ratio < 2.1 ? 'Wide (good for sharing)' : ratio > 1.1 ? 'Landscape' : ratio > 0.9 ? 'Square' : 'Tall'}</dd>`;
      const tips = [];
      if (loaded.width < 600 || loaded.height < 315) tips.push(['bad', 'Too small: Facebook and WhatsApp may show it as a tiny thumbnail. Use at least 1200 × 630.']);
      else if (loaded.width < IDEAL.width) tips.push(['warn', `Works, but ${IDEAL.width} × ${IDEAL.height} px looks sharper.`]);
      if (ratio < 1.7 || ratio > 2.1) tips.push(['warn', 'Not a wide picture: the edges will be cropped. The best shape is 1200 × 630 px.']);
      if (local && local.bytes > 600 * 1024) tips.push(['warn', `Large file (${fmtBytes(local.bytes)}): WhatsApp may skip the preview. Keep it under 600 KB.`]);
      if (type === 'WEBP') tips.push(['warn', 'Some apps do not show WEBP previews. JPG or PNG is safer.']);
      if (!form.ogImageAlt.value.trim()) tips.push(['warn', 'Add an image description below.']);
      if (!tips.length) tips.push(['good', 'Good share image.']);
      advice.innerHTML = tips.map(([cls, text]) => `<li class="${cls}">${esc(text)}</li>`).join('');
    };

    updateText();
    card.addEventListener('toggle', () => { if (card.open && !image.token) updateImage(); });
    form.addEventListener('input', (event) => {
      updateText();
      if (event.target.name === 'ogImage') {
        clearTimeout(image.timer);
        image.timer = setTimeout(updateImage, 400);
      }
    });
    $('[data-action="remove"]', card).addEventListener('click', () => {
      form.ogImage.value = '';
      updateImage();
    });
    $('[data-action="pick"]', card).addEventListener('click', () => openPicker((path) => {
      form.ogImage.value = path;
      updateImage();
    }));

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const error = $('.form-error', form);
      const button = $('button[type=submit]', form);
      error.textContent = '';
      button.disabled = true;
      button.textContent = 'Publishing…';
      try {
        if (form.ogImage.value.trim() && !image.width) await updateImage();
        const result = await api('save', {
          params: { page: page.page },
          body: {
            title: form.title.value.trim(),
            description: form.description.value.trim(),
            ogImage: form.ogImage.value.trim(),
            ogImageAlt: form.ogImageAlt.value.trim(),
            ogImageWidth: image.width,
            ogImageHeight: image.height
          }
        });
        toast(result.changed
          ? `Saved. ${page.label} page will be updated on the website in about a minute.`
          : 'Nothing changed: the website already has these details.');
        await loadSeo(page.page);
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
        button.textContent = 'Save and publish';
      }
    });
  }

  // ─── Picture picker ─────────────────────────────────────────
  let onPick = null;

  async function openPicker(callback) {
    onPick = callback;
    $('#picker').hidden = false;
    $('#pickerBackdrop').hidden = false;
    $('#pickerSearch').value = '';
    $('#pickerGrid').innerHTML = '<div class="empty">Loading pictures…</div>';
    try {
      await siteImages();
      renderPicker();
      $('#pickerSearch').focus();
    } catch (error) {
      $('#pickerGrid').innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    }
  }

  function renderPicker() {
    const words = $('#pickerSearch').value.toLowerCase().split(/\s+/).filter(Boolean);
    const matches = state.images.filter((i) => words.every((w) => i.path.toLowerCase().includes(w)));
    $('#pickerCount').textContent = `${matches.length} pictures`;
    $('#pickerGrid').innerHTML = matches.length
      ? matches.map((i) => `<button type="button" class="picker-item" data-path="${esc(i.path)}" title="${esc(i.path)}">
          <img alt="" loading="lazy" src="${esc(imageSrc(i.path))}">
          <span>${esc(i.path.replace(/^asset\/image\//, ''))}</span>
          <small>${esc(fmtBytes(i.bytes))}</small></button>`).join('')
      : '<div class="empty">No pictures match</div>';
  }

  function closePicker() {
    onPick = null;
    $('#picker').hidden = true;
    $('#pickerBackdrop').hidden = true;
  }

  $('#pickerSearch').addEventListener('input', renderPicker);
  $('#pickerGrid').addEventListener('click', (event) => {
    const item = event.target.closest('[data-path]');
    if (!item || !onPick) return;
    onPick(item.dataset.path);
    closePicker();
  });
  $('#pickerClose').addEventListener('click', closePicker);
  $('#pickerBackdrop').addEventListener('click', closePicker);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closePicker(); });

  start();
})();
