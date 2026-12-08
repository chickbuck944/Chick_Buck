/* Chick Buck — website admin dashboard (SEO and team logins).
   Talks to the backend at /api/admin. No build step needed. */
(() => {
  'use strict';

  const API = `${window.CHICK_BUCK_API_URL || ''}/api/admin`;
  const TOKEN_KEY = 'cbAdminToken';
  const SITE_ORIGINS = ['https://chickbuck.com/', 'https://www.chickbuck.com/'];
  const VIEW_TITLES = { seo: 'SEO', team: 'Team logins', account: 'My account' };
  const ROLE_LABEL = { ADMIN: 'Admin', SEO: 'SEO', STAFF: 'Staff' };
  const LIMITS = { title: 60, description: 160, alt: 125 };
  const IDEAL = { width: 1200, height: 630 };

  const state = { user: null, view: null, images: null };

  // ─── Small helpers ──────────────────────────────────────────
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const dateTimeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const fmtDateTime = (iso) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
  const fmtBytes = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

  // A website picture is stored as its path (asset/image/x.jpg). A link to
  // chickbuck.com is turned back into that path so it previews locally too.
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
    setTimeout(() => el.remove(), 4500);
  }

  // ─── API ────────────────────────────────────────────────────
  async function api(path, { method = 'GET', body } = {}) {
    const token = readStore(TOKEN_KEY);
    let response;
    try {
      response = await fetch(`${API}${path}`, {
        method,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body ? JSON.stringify(body) : undefined
      });
    } catch {
      $('#liveDot')?.classList.add('offline');
      throw new Error('Cannot reach the server. Check the internet connection.');
    }
    $('#liveDot')?.classList.remove('offline');
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && !path.startsWith('/auth/login')) {
      signOut('Your session ended. Please sign in again.');
      throw new Error(data.error || 'Please sign in again');
    }
    if (!response.ok) {
      const detail = data.details?.map((d) => d.message).join('. ');
      throw new Error(detail || data.error || `Request failed (${response.status})`);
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
      const data = await api('/auth/login', {
        method: 'POST',
        body: { username: form.username.value.trim(), password: form.password.value }
      });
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

  async function start() {
    if (!readStore(TOKEN_KEY)) {
      signOut();
      return;
    }
    let me;
    try {
      me = await api('/auth/me');
    } catch (error) {
      if (readStore(TOKEN_KEY)) signOut(error.message);
      return;
    }
    state.user = me.user;
    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    $('#whoAmI').innerHTML = `${esc(me.user.displayName)}<small>${esc(ROLE_LABEL[me.user.role] || me.user.role)}</small>`;
    $$('[data-roles]').forEach((el) => { el.hidden = !el.dataset.roles.split(' ').includes(me.user.role); });
    route();
  }

  // ─── Navigation ─────────────────────────────────────────────
  function route() {
    if (!state.user) return;
    let view = location.hash.slice(1);
    const link = $(`#nav a[data-view="${view}"]`);
    if (!link || link.hidden) view = $$('#nav a').find((a) => !a.hidden)?.dataset.view || 'account';
    state.view = view;
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    $$('.view').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
    $('#viewTitle').textContent = VIEW_TITLES[view];
    $('#app').classList.remove('menu-open');
    ({ seo: loadSeo, team: loadUsers, account: () => {} })[view]();
  }
  window.addEventListener('hashchange', route);
  $('#menuBtn').addEventListener('click', () => $('#app').classList.add('menu-open'));
  $('#scrim').addEventListener('click', () => $('#app').classList.remove('menu-open'));

  // ─── SEO ────────────────────────────────────────────────────
  async function siteImages() {
    if (!state.images) state.images = (await api('/seo/images')).images;
    return state.images;
  }

  async function loadSeo() {
    const list = $('#seoList');
    let data;
    try {
      data = await api('/seo');
    } catch (error) {
      list.innerHTML = `<div class="card empty">${esc(error.message)}</div>`;
      return;
    }
    list.innerHTML = data.pages.map(seoCard).join('');
    $$('.seo-card', list).forEach((card) => setUpSeoCard(card, data.pages.find((p) => p.page === card.dataset.page)));
  }

  function seoCard(p) {
    const current = p.saved || p.live;
    const pageName = p.page === 'index.html' ? '' : ` › ${p.page.replace('.html', '')}`;
    return `<details class="card seo-card" data-page="${esc(p.page)}">
      <summary>
        <span class="seo-thumb">${current.ogImage ? `<img alt="" loading="lazy" src="${esc(imageSrc(toImagePath(current.ogImage)))}">` : ''}</span>
        <span class="seo-summary-text"><h2>${esc(p.label)}</h2><span class="muted mono">${esc(p.page)}</span></span>
        ${p.waitingToGoLive ? '<span class="pill amber">Saved · waiting to go live</span>' : ''}
      </summary>

      <div class="previews">
        <div>
          <h3>Google</h3>
          <div class="serp">
            <div class="serp-url">chickbuck.com${esc(pageName)}</div>
            <div class="serp-title" data-preview="title"></div>
            <div class="serp-desc" data-preview="description"></div>
          </div>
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
          <input name="title" required minlength="10" maxlength="120" value="${esc(current.title)}"></label>
        <label>Description (shown under the title in Google) <span class="counter" data-count="description"></span>
          <textarea name="description" rows="3" required minlength="50" maxlength="300">${esc(current.description)}</textarea></label>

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
          <label>Or paste an image link <input name="ogImage" maxlength="500" placeholder="https://…" value="${esc(toImagePath(current.ogImage))}"></label>
          <label>Image description (for Google and screen readers) <span class="counter" data-count="alt"></span>
            <input name="ogImageAlt" maxlength="200" placeholder="e.g. Chick Buck broasted chicken bucket with fries" value="${esc(current.ogImageAlt)}"></label>
        </fieldset>

        ${p.saved && p.saved.title !== p.live.title ? `<p class="muted note">Live on the website now: “${esc(p.live.title)}”</p>` : ''}
        ${p.updatedBy ? `<p class="muted note">Last saved by ${esc(p.updatedBy)} · ${esc(fmtDateTime(p.updatedAt))}</p>` : ''}
        <p class="form-error" role="alert"></p>
        <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div>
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
      const tips = [];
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
      try {
        if (form.ogImage.value.trim() && !image.width) await updateImage();
        await api(`/seo/${encodeURIComponent(page.page)}`, {
          method: 'PUT',
          body: {
            title: form.title.value.trim(),
            description: form.description.value.trim(),
            ogImage: form.ogImage.value.trim(),
            ogImageAlt: form.ogImageAlt.value.trim(),
            ogImageWidth: image.width,
            ogImageHeight: image.height
          }
        });
        toast('Saved. It will go live with the next website update.');
        await loadSeo();
        const reopened = $(`.seo-card[data-page="${CSS.escape(page.page)}"]`);
        if (reopened) reopened.open = true;
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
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

  // ─── Team logins ────────────────────────────────────────────
  async function loadUsers() {
    const table = $('#usersTable');
    let data;
    try {
      data = await api('/users');
    } catch (error) {
      table.innerHTML = `<tbody><tr><td class="empty">${esc(error.message)}</td></tr></tbody>`;
      return;
    }
    table.innerHTML = `<thead><tr><th>Name</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead>
      <tbody>${data.users.map((u) => `<tr>
        <td><b>${esc(u.displayName)}</b><br><span class="muted mono">${esc(u.username)}</span></td>
        <td>${esc(ROLE_LABEL[u.role] || u.role)}${u.active ? '' : '<br><span class="pill">Turned off</span>'}</td>
        <td class="muted">${esc(u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'Never')}</td>
        <td class="num">
          <button class="btn btn-ghost btn-sm" data-reset="${esc(u.id)}" data-name="${esc(u.username)}">New password</button>
          ${u.id === state.user.id ? '' : `<button class="btn btn-ghost btn-sm" data-toggle="${esc(u.id)}" data-active="${u.active}">${u.active ? 'Turn off' : 'Turn on'}</button>`}
        </td></tr>`).join('')}</tbody>`;

    $$('[data-reset]', table).forEach((button) => button.addEventListener('click', async () => {
      const password = window.prompt(`New password for ${button.dataset.name} (at least 8 characters):`);
      if (!password) return;
      try {
        await api(`/users/${button.dataset.reset}`, { method: 'PATCH', body: { password } });
        toast(`Password changed for ${button.dataset.name}. They are signed out everywhere.`);
      } catch (error) {
        toast(error.message, 'error');
      }
    }));
    $$('[data-toggle]', table).forEach((button) => button.addEventListener('click', async () => {
      const active = button.dataset.active !== 'true';
      try {
        await api(`/users/${button.dataset.toggle}`, { method: 'PATCH', body: { active } });
        toast(active ? 'Login turned on' : 'Login turned off and signed out');
        loadUsers();
      } catch (error) {
        toast(error.message, 'error');
      }
    }));
  }

  $('#userForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = $('button[type=submit]', form);
    $('.form-error', form).textContent = '';
    button.disabled = true;
    try {
      await api('/users', {
        method: 'POST',
        body: {
          displayName: form.displayName.value.trim(),
          username: form.username.value.trim(),
          password: form.password.value,
          role: form.role.value
        }
      });
      toast(`Login created for ${form.username.value.trim()}`);
      form.reset();
      loadUsers();
    } catch (error) {
      $('.form-error', form).textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  // ─── My account ─────────────────────────────────────────────
  $('#passwordForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const error = $('.form-error', form);
    error.textContent = '';
    if (form.newPassword.value !== form.repeatPassword.value) {
      error.textContent = 'The new passwords do not match';
      return;
    }
    try {
      const data = await api('/auth/password', {
        method: 'POST',
        body: { currentPassword: form.currentPassword.value, newPassword: form.newPassword.value }
      });
      writeStore(TOKEN_KEY, data.token);
      form.reset();
      toast('Password changed');
    } catch (err) {
      error.textContent = err.message;
    }
  });

  start();
})();
