/* Chick Buck — website admin dashboard.
   Talks to the ordering backend at /api/admin. No build step needed. */
(() => {
  'use strict';

  const API = `${window.CHICK_BUCK_API_URL || ''}/api/admin`;
  const TOKEN_KEY = 'cbAdminToken';
  const SOUND_KEY = 'cbAdminSound';
  const LIVE_REFRESH_MS = 10_000;
  const STATS_REFRESH_MS = 60_000;
  const LATE_AFTER_MIN = 20;

  const KITCHEN = {
    NEW: { label: 'New', pill: 'red' },
    PREPARING: { label: 'Preparing', pill: 'amber' },
    READY: { label: 'Ready', pill: 'blue' },
    OUT_FOR_DELIVERY: { label: 'Out for delivery', pill: 'blue' },
    DELIVERED: { label: 'Delivered', pill: 'green' },
    SERVED: { label: 'Served', pill: 'green' }
  };
  const PAYMENT = {
    PENDING: { label: 'Unpaid', pill: '' },
    PAID: { label: 'Paid', pill: 'green' },
    FAILED: { label: 'Payment failed', pill: '' },
    CANCELLATION_REQUESTED: { label: 'Cancel requested', pill: 'amber' },
    REFUND_PENDING: { label: 'Refund in progress', pill: 'amber' },
    REFUNDED: { label: 'Refunded', pill: 'dark' }
  };
  const FLOW = {
    TABLE: ['NEW', 'PREPARING', 'READY', 'SERVED'],
    DELIVERY: ['NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED']
  };
  const NEXT_LABEL = {
    PREPARING: 'Start preparing',
    READY: 'Mark ready',
    OUT_FOR_DELIVERY: 'Send out',
    DELIVERED: 'Delivered',
    SERVED: 'Served'
  };
  const BOARD_COLUMNS = ['NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'];
  const VIEW_TITLES = {
    live: 'Live orders', dashboard: 'Dashboard', orders: 'All orders',
    seo: 'SEO', staff: 'Staff logins', account: 'My account'
  };
  const ROLE_LABEL = { ADMIN: 'Admin', STAFF: 'Staff', SEO: 'SEO' };

  const state = {
    user: null,
    outlets: [],
    products: {},
    view: null,
    live: [],
    seenNewIds: null,
    soundOn: readStore(SOUND_KEY) !== 'off',
    orderFilters: {},
    orderOffset: 0,
    openOrderId: null,
    timers: []
  };

  // ─── Small helpers ──────────────────────────────────────────
  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (value) => `₹${Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
  const shortId = (id) => `#${String(id).slice(0, 6).toUpperCase()}`;
  const pill = (map, key) => `<span class="pill ${map[key]?.pill || ''}">${esc(map[key]?.label || key)}</span>`;
  const istDate = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(date);
  const addDays = (ymd, days) => {
    const d = new Date(`${ymd}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const timeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' });
  const dateTimeFmt = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const fmtTime = (iso) => (iso ? timeFmt.format(new Date(iso)) : '');
  const fmtDateTime = (iso) => (iso ? dateTimeFmt.format(new Date(iso)) : '—');
  const minutesSince = (iso) => Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  const age = (iso) => {
    const m = minutesSince(iso);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min`;
    return `${Math.floor(m / 60)} h ${m % 60} min`;
  };
  const itemName = (id) => state.products[id] || String(id).replace(/_/g, ' ');
  const itemsSummary = (items) => (items || []).map((i) => `${i.quantity}× ${itemName(i.id)}`).join(', ');
  const itemCount = (items) => (items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
  const outletName = (id) => state.outlets.find((o) => o.id === id)?.name?.replace(/^Chick Buck /, '') || '';
  const customerLabel = (order) => (order.order_type === 'DELIVERY'
    ? order.delivery_details?.customerName || 'Delivery'
    : `Table ${order.table_number}`);
  const can = (...roles) => roles.includes(state.user?.role);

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
    setTimeout(() => el.remove(), type === 'new' ? 12_000 : 4_000);
    return el;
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

  const queryString = (params) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') qs.set(k, v); });
    const s = qs.toString();
    return s ? `?${s}` : '';
  };

  // ─── Sound ──────────────────────────────────────────────────
  let audioCtx;
  const unlockAudio = () => {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch { /* no audio support */ }
  };
  document.addEventListener('pointerdown', unlockAudio, { once: true });

  function chime() {
    if (!state.soundOn || !audioCtx) return;
    const now = audioCtx.currentTime;
    [880, 1175, 880, 1175].forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, now + i * 0.22);
      gain.gain.exponentialRampToValueAtTime(0.35, now + i * 0.22 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.22 + 0.2);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(now + i * 0.22);
      osc.stop(now + i * 0.22 + 0.22);
    });
  }

  function renderSoundButton() {
    $('#soundBtn').textContent = state.soundOn ? '🔔 Sound on' : '🔕 Sound off';
  }

  $('#soundBtn').addEventListener('click', () => {
    unlockAudio();
    state.soundOn = !state.soundOn;
    writeStore(SOUND_KEY, state.soundOn ? 'on' : 'off');
    renderSoundButton();
    if (state.soundOn) chime();
  });

  // ─── Sign in / out ──────────────────────────────────────────
  $('#loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    unlockAudio();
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
    state.timers.forEach(clearInterval);
    state.timers = [];
    state.user = null;
    state.seenNewIds = null;
    closeDrawer();
    $('#app').hidden = true;
    $('#loginScreen').hidden = false;
    $('#loginError').textContent = message || '';
    document.title = 'Chick Buck Admin';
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
    state.outlets = me.outlets;
    state.products = me.products;

    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    $('#whoAmI').innerHTML = `${esc(me.user.displayName)}<small>${esc(ROLE_LABEL[me.user.role])}${me.user.outletId ? ` · ${esc(outletName(me.user.outletId))}` : ''}</small>`;
    $$('[data-roles]').forEach((el) => { el.hidden = !el.dataset.roles.split(' ').includes(me.user.role); });
    renderSoundButton();
    fillOutletSelects();
    fillKitchenFilter();

    state.timers.forEach(clearInterval);
    state.timers = [];
    if (can('ADMIN', 'STAFF')) {
      await refreshLive();
      state.timers.push(setInterval(refreshLive, LIVE_REFRESH_MS));
      state.timers.push(setInterval(() => { if (state.view === 'dashboard') loadStats(); }, STATS_REFRESH_MS));
    }
    route();
  }

  function fillOutletSelects() {
    const locked = state.user.outletId;
    $$('.outlet-select').forEach((select) => {
      const isUserForm = select.closest('#userForm');
      select.innerHTML = '<option value="">All outlets</option>'
        + state.outlets.map((o) => `<option value="${esc(o.id)}">${esc(o.name.replace(/^Chick Buck /, ''))}</option>`).join('');
      if (locked && !isUserForm) select.hidden = true;
    });
  }

  function fillKitchenFilter() {
    const select = $('#orderFilters [name=kitchenStatus]');
    select.innerHTML = '<option value="">Any kitchen status</option>'
      + Object.entries(KITCHEN).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('');
  }

  // ─── Navigation ─────────────────────────────────────────────
  function defaultView() {
    if (state.user.role === 'SEO') return 'seo';
    if (state.user.role === 'STAFF') return 'live';
    return 'dashboard';
  }

  function route() {
    if (!state.user) return;
    let view = location.hash.slice(1);
    const link = $(`#nav a[data-view="${view}"]`);
    if (!link || link.hidden) view = defaultView();
    state.view = view;
    $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === view));
    $$('.view').forEach((section) => { section.hidden = section.id !== `view-${view}`; });
    $('#viewTitle').textContent = VIEW_TITLES[view];
    $('#app').classList.remove('menu-open');
    ({ live: renderBoard, dashboard: loadStats, orders: loadOrders, seo: loadSeo, staff: loadUsers, account: () => {} })[view]();
  }
  window.addEventListener('hashchange', route);
  $('#menuBtn').addEventListener('click', () => $('#app').classList.add('menu-open'));
  $('#scrim').addEventListener('click', () => $('#app').classList.remove('menu-open'));

  // ─── Live orders ────────────────────────────────────────────
  async function refreshLive() {
    let data;
    try {
      data = await api(`/orders${queryString({ open: 'true', limit: 200 })}`);
    } catch {
      return; // shown by the red dot; try again next round
    }
    state.live = data.orders;

    const newOrders = state.live.filter((o) => o.status === 'PAID' && o.kitchen_status === 'NEW');
    const arrived = state.seenNewIds ? newOrders.filter((o) => !state.seenNewIds.has(o.id)) : [];
    state.seenNewIds = new Set([...(state.seenNewIds || []), ...newOrders.map((o) => o.id)]);
    if (arrived.length) {
      chime();
      arrived.forEach((order) => {
        const el = toast(`New order ${shortId(order.id)} · ${customerLabel(order)} · ${money(order.total_amount)}`, 'new');
        el.addEventListener('click', () => openOrder(order.id));
      });
    }

    const badge = $('#liveBadge');
    badge.hidden = !newOrders.length;
    badge.textContent = newOrders.length;
    document.title = newOrders.length ? `(${newOrders.length}) New orders · Chick Buck Admin` : 'Chick Buck Admin';

    if (state.view === 'live') renderBoard();
    if (state.openOrderId && state.live.some((o) => o.id === state.openOrderId)) refreshOpenOrder();
  }

  function renderBoard() {
    const orders = [...state.live].sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    const paid = orders.filter((o) => o.status === 'PAID');
    const cancelRequests = orders.filter((o) => o.status === 'CANCELLATION_REQUESTED');

    const strip = $('#cancelStrip');
    strip.hidden = !cancelRequests.length;
    strip.innerHTML = cancelRequests.length
      ? `<h2>Customers asking to cancel (${cancelRequests.length})</h2>${cancelRequests.map((o) => `
        <div class="cancel-row">
          <span><b>${shortId(o.id)}</b> · ${esc(customerLabel(o))} · ${money(o.total_amount)}
            ${o.cancellation_reason ? `<span class="muted">— “${esc(o.cancellation_reason)}”</span>` : ''}</span>
          <button class="btn btn-ghost btn-sm" data-open="${esc(o.id)}">View</button>
        </div>`).join('')}`
      : '';

    $('#board').innerHTML = BOARD_COLUMNS.map((column) => {
      const list = paid.filter((o) => o.kitchen_status === column);
      return `<div class="column">
        <div class="column-head"><span>${esc(KITCHEN[column].label)}</span><span class="column-count">${list.length}</span></div>
        ${list.length ? list.map(ticket).join('') : '<div class="empty">No orders</div>'}
      </div>`;
    }).join('');
  }

  function nextStep(order) {
    const flow = FLOW[order.order_type] || FLOW.TABLE;
    return flow[flow.indexOf(order.kitchen_status) + 1];
  }

  function ticket(order) {
    const late = minutesSince(order.paid_at || order.created_at) >= LATE_AFTER_MIN;
    const next = nextStep(order);
    const items = (order.items || []).map((i) => `<li><b>${esc(i.quantity)}×</b> ${esc(itemName(i.id))}</li>`).join('');
    const where = order.order_type === 'DELIVERY'
      ? `🛵 ${esc(order.delivery_details?.customerName || 'Delivery')}${order.outlet_id ? ` · ${esc(outletName(order.outlet_id))}` : ''}`
      : `🍽️ Table ${esc(order.table_number)}`;
    return `<article class="ticket ${order.kitchen_status === 'NEW' ? 'is-new' : ''} ${late ? 'late' : ''}" data-open="${esc(order.id)}">
      <div class="ticket-top">
        <span class="ticket-id">${shortId(order.id)}</span>
        <span class="ticket-age ${late ? 'late' : ''}">${fmtTime(order.paid_at || order.created_at)} · ${age(order.paid_at || order.created_at)}</span>
      </div>
      <div class="ticket-who">${where}</div>
      <ul class="ticket-items">${items}</ul>
      <div class="ticket-foot">
        <span class="ticket-total">${money(order.total_amount)}</span>
        ${next ? `<button class="btn btn-go btn-sm" data-advance="${esc(order.id)}" data-to="${next}">${esc(NEXT_LABEL[next])}</button>` : ''}
      </div>
    </article>`;
  }

  async function setKitchenStatus(orderId, kitchenStatus, button) {
    if (button) button.disabled = true;
    try {
      const { order } = await api(`/orders/${orderId}/kitchen-status`, { method: 'PATCH', body: { kitchenStatus } });
      const index = state.live.findIndex((o) => o.id === orderId);
      if (index >= 0) state.live[index] = order;
      if (!BOARD_COLUMNS.includes(order.kitchen_status)) state.live = state.live.filter((o) => o.id !== orderId);
      if (state.view === 'live') renderBoard();
      if (state.view === 'orders') loadOrders();
      if (state.openOrderId === orderId) renderOrder(order);
      toast(`${shortId(orderId)} → ${KITCHEN[kitchenStatus].label}`);
      refreshLive();
    } catch (error) {
      toast(error.message, 'error');
      if (button) button.disabled = false;
    }
  }

  // One click handler for tickets, rows and buttons that open or move orders.
  document.addEventListener('click', (event) => {
    const advance = event.target.closest('[data-advance]');
    if (advance) {
      event.stopPropagation();
      setKitchenStatus(advance.dataset.advance, advance.dataset.to, advance);
      return;
    }
    const opener = event.target.closest('[data-open]');
    if (opener) openOrder(opener.dataset.open);
  });

  // ─── Order details drawer ───────────────────────────────────
  async function openOrder(orderId) {
    state.openOrderId = orderId;
    $('#drawerTitle').textContent = `Order ${shortId(orderId)}`;
    $('#drawerBody').innerHTML = '<div class="empty">Loading…</div>';
    $('#drawer').hidden = false;
    $('#drawerBackdrop').hidden = false;
    try {
      const { order } = await api(`/orders/${orderId}`);
      if (state.openOrderId === orderId) renderOrder(order);
    } catch (error) {
      $('#drawerBody').innerHTML = `<div class="empty">${esc(error.message)}</div>`;
    }
  }

  async function refreshOpenOrder() {
    const id = state.openOrderId;
    try {
      const { order } = await api(`/orders/${id}`);
      if (state.openOrderId === id && !$('#drawerBody').contains(document.activeElement)) renderOrder(order);
    } catch { /* keep what is shown */ }
  }

  function closeDrawer() {
    state.openOrderId = null;
    $('#drawer').hidden = true;
    $('#drawerBackdrop').hidden = true;
  }
  $('#drawerClose').addEventListener('click', closeDrawer);
  $('#drawerBackdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeDrawer(); });

  function renderOrder(order) {
    const d = order.delivery_details || {};
    const billing = d.billing || {};
    const flow = FLOW[order.order_type] || FLOW.TABLE;
    const canMove = order.status === 'PAID';
    const canRefund = can('ADMIN') && ['PAID', 'CANCELLATION_REQUESTED'].includes(order.status) && order.razorpay_payment_id;
    const mapLink = d.latitude && d.longitude
      ? `<a href="https://www.google.com/maps?q=${encodeURIComponent(`${d.latitude},${d.longitude}`)}" target="_blank" rel="noopener">Open in Google Maps</a>`
      : '';

    $('#drawerTitle').textContent = `Order ${shortId(order.id)}`;
    $('#drawerBody').innerHTML = `
      <section>
        <div class="steps">${pill(PAYMENT, order.status)} ${pill(KITCHEN, order.kitchen_status)}
          <span class="pill">${order.order_type === 'DELIVERY' ? 'Delivery' : 'Table (QR)'}</span></div>
      </section>

      ${canMove ? `<section>
        <h3>Kitchen progress</h3>
        <div class="steps">${flow.map((step) => `<button class="btn btn-ghost btn-sm ${step === order.kitchen_status ? 'current' : ''}"
          data-step="${step}" ${step === order.kitchen_status ? 'disabled' : ''}>${esc(KITCHEN[step].label)}</button>`).join('')}</div>
        ${order.kitchen_status_updated_by ? `<p class="muted" style="margin:8px 0 0">Last changed by ${esc(order.kitchen_status_updated_by)} at ${esc(fmtDateTime(order.kitchen_status_updated_at))}</p>` : ''}
      </section>` : ''}

      <section>
        <h3>Items</h3>
        <table class="items-table">
          <tbody>${(order.items || []).map((i) => `<tr>
            <td>${esc(i.quantity)}× ${esc(itemName(i.id))}</td>
            <td class="num">${money(Number(i.price) * Number(i.quantity))}</td></tr>`).join('')}
            ${billing.deliveryFee ? `<tr><td class="muted">Delivery fee</td><td class="num">${money(billing.deliveryFee)}</td></tr>` : ''}
            ${billing.packingFee ? `<tr><td class="muted">Packing fee</td><td class="num">${money(billing.packingFee)}</td></tr>` : ''}
          </tbody>
          <tfoot><tr><td>Total</td><td class="num">${money(order.total_amount)}</td></tr></tfoot>
        </table>
      </section>

      <section>
        <h3>${order.order_type === 'DELIVERY' ? 'Customer' : 'Table'}</h3>
        <dl class="kv">
          ${order.order_type === 'DELIVERY' ? `
            <dt>Name</dt><dd>${esc(d.customerName || '—')}</dd>
            <dt>Phone</dt><dd>${d.phone ? `<a href="tel:${esc(d.phone)}">${esc(d.phone)}</a>` : '—'}</dd>
            <dt>Address</dt><dd>${esc(d.address || '—')}${mapLink ? `<br>${mapLink}` : ''}</dd>
            <dt>Outlet</dt><dd>${esc(outletName(order.outlet_id) || '—')}</dd>`
          : `<dt>Table</dt><dd>${esc(order.table_number)}</dd>`}
        </dl>
      </section>

      <section>
        <h3>Payment</h3>
        <dl class="kv">
          <dt>Ordered</dt><dd>${esc(fmtDateTime(order.created_at))}</dd>
          <dt>Paid</dt><dd>${esc(fmtDateTime(order.paid_at))}</dd>
          <dt>Razorpay payment</dt><dd class="mono">${esc(order.razorpay_payment_id || '—')}</dd>
          <dt>Razorpay order</dt><dd class="mono">${esc(order.razorpay_order_id || '—')}</dd>
          <dt>Sent to iChef</dt><dd>${esc(fmtDateTime(order.ichef_dispatched_at))}</dd>
          <dt>Order ID</dt><dd class="mono">${esc(order.id)}</dd>
        </dl>
      </section>

      ${order.cancellation_requested_at || order.refund_id ? `<section>
        <h3>Cancellation & refund</h3>
        <dl class="kv">
          <dt>Requested</dt><dd>${esc(fmtDateTime(order.cancellation_requested_at))}</dd>
          <dt>Reason</dt><dd>${esc(order.cancellation_reason || '—')}</dd>
          <dt>Refund ID</dt><dd class="mono">${esc(order.refund_id || '—')}</dd>
          <dt>Refund status</dt><dd>${esc(order.refund_status || '—')}</dd>
        </dl>
      </section>` : ''}

      ${canRefund ? `<section>
        <h3>Refund</h3>
        <p class="muted" style="margin:0 0 8px">Gives the customer back the full ${money(order.total_amount)} through Razorpay. This cannot be undone.</p>
        <button class="btn btn-danger" id="refundBtn">Cancel order and refund ${money(order.total_amount)}</button>
      </section>` : ''}
    `;

    $$('#drawerBody [data-step]').forEach((button) => button.addEventListener('click', () => setKitchenStatus(order.id, button.dataset.step, button)));
    $('#refundBtn')?.addEventListener('click', async (event) => {
      const who = customerLabel(order);
      if (!window.confirm(`Refund ${money(order.total_amount)} to ${who} for order ${shortId(order.id)}?\n\nThe money goes back through Razorpay. This cannot be undone.`)) return;
      event.currentTarget.disabled = true;
      try {
        const result = await api(`/orders/${order.id}/refund`, { method: 'POST' });
        toast(result.status === 'REFUNDED' ? 'Refund completed' : 'Refund started — Razorpay will finish it shortly');
        await refreshLive();
        await openOrder(order.id);
        if (state.view === 'orders') loadOrders();
      } catch (error) {
        toast(error.message, 'error');
        event.currentTarget.disabled = false;
      }
    });
  }

  // ─── Dashboard ──────────────────────────────────────────────
  const statsRange = { from: istDate(), to: istDate(), outletId: '' };

  function setRange(range) {
    const today = istDate();
    const ranges = {
      today: [today, today],
      yesterday: [addDays(today, -1), addDays(today, -1)],
      '7d': [addDays(today, -6), today],
      '30d': [addDays(today, -29), today]
    };
    [statsRange.from, statsRange.to] = ranges[range];
    $$('#rangeButtons button').forEach((b) => b.classList.toggle('active', b.dataset.range === range));
    loadStats();
  }
  $('#rangeButtons').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-range]');
    if (button) setRange(button.dataset.range);
  });
  ['#statsFrom', '#statsTo'].forEach((sel) => $(sel).addEventListener('change', () => {
    if (!$('#statsFrom').value || !$('#statsTo').value) return;
    statsRange.from = $('#statsFrom').value;
    statsRange.to = $('#statsTo').value;
    if (statsRange.from > statsRange.to) [statsRange.from, statsRange.to] = [statsRange.to, statsRange.from];
    $$('#rangeButtons button').forEach((b) => b.classList.remove('active'));
    loadStats();
  }));
  $('#statsOutlet').addEventListener('change', (event) => {
    statsRange.outletId = event.target.value;
    loadStats();
  });

  async function loadStats() {
    $('#statsFrom').value = statsRange.from;
    $('#statsTo').value = statsRange.to;
    let data;
    try {
      data = await api(`/stats${queryString(statsRange)}`);
    } catch (error) {
      $('#kpis').innerHTML = `<div class="card empty">${esc(error.message)}</div>`;
      return;
    }
    const s = data.summary;
    const avg = s.paid_orders ? s.revenue / s.paid_orders : 0;
    $('#kpis').innerHTML = [
      ['Sales', money(s.revenue), `${s.paid_orders} paid orders`, 'accent'],
      ['Average order', money(avg), 'per paid order'],
      ['Delivery', s.delivery_orders, 'orders'],
      ['Table (QR)', s.table_orders, 'orders'],
      ['In the kitchen now', s.open_orders, 'not finished yet'],
      ['Refunded', money(s.refunded_amount), `${s.refunded_orders} orders${s.cancellation_requests ? ` · ${s.cancellation_requests} waiting` : ''}`],
      ['Unfinished checkouts', s.unpaid_checkouts, 'started but not paid']
    ].map(([label, value, sub, cls = '']) => `<div class="kpi ${cls}">
      <div class="kpi-label">${esc(label)}</div><div class="kpi-value">${esc(value)}</div><div class="kpi-sub">${esc(sub)}</div></div>`).join('');

    renderTrend(data);
    renderTopItems(data.topItems);
    renderOutlets(data.outlets, s.revenue);
  }

  function renderTrend({ hours, days }) {
    const singleDay = statsRange.from === statsRange.to;
    let points;
    if (singleDay) {
      $('#trendTitle').textContent = 'Orders by hour';
      const byHour = new Map(hours.map((h) => [h.hour, h]));
      const active = hours.map((h) => h.hour);
      const start = Math.min(10, ...active);
      const end = Math.max(23, ...active);
      points = [];
      for (let h = start; h <= end; h += 1) {
        const label = `${((h + 11) % 12) + 1}${h < 12 ? 'a' : 'p'}`;
        points.push({ label, orders: byHour.get(h)?.orders || 0, revenue: byHour.get(h)?.revenue || 0 });
      }
    } else {
      $('#trendTitle').textContent = 'Orders by day';
      const byDay = new Map(days.map((d) => [d.day, d]));
      points = [];
      for (let day = statsRange.from; day <= statsRange.to; day = addDays(day, 1)) {
        points.push({ label: day.slice(8), orders: byDay.get(day)?.orders || 0, revenue: byDay.get(day)?.revenue || 0, title: day });
      }
    }
    const max = Math.max(1, ...points.map((p) => p.orders));
    const showValues = points.length <= 16;
    $('#trendChart').innerHTML = points.some((p) => p.orders)
      ? points.map((p) => `<div class="bar" title="${esc(p.title || p.label)}: ${p.orders} orders · ${esc(money(p.revenue))}">
          ${showValues && p.orders ? `<span class="bar-value" style="bottom:${(p.orders / max) * 100}%">${p.orders}</span>` : ''}
          <div class="bar-fill ${p.orders ? '' : 'zero'}" style="height:${(p.orders / max) * 100}%"></div>
          <span class="bar-label">${esc(p.label)}</span></div>`).join('')
      : '<div class="empty" style="width:100%">No paid orders in this period</div>';
  }

  function renderTopItems(items) {
    const max = Math.max(1, ...items.map((i) => i.quantity));
    $('#topItems').innerHTML = items.length
      ? items.map((i) => `<li><div>${esc(itemName(i.id))}<div class="rank-bar"><span style="width:${(i.quantity / max) * 100}%"></span></div></div>
          <span class="rank-qty">${i.quantity}</span></li>`).join('')
      : '<div class="empty">No sales yet</div>';
  }

  function renderOutlets(rows, total) {
    $('#outletTable').innerHTML = rows.length
      ? `<div class="table-wrap"><table class="table"><thead><tr><th>Outlet</th><th class="num">Orders</th><th class="num">Sales</th><th class="num">Share</th></tr></thead>
        <tbody>${rows.map((r) => `<tr><td>${esc(outletName(r.outlet_id) || 'Table orders (QR)')}</td>
          <td class="num">${r.orders}</td><td class="num">${money(r.revenue)}</td>
          <td class="num">${total ? Math.round((r.revenue / total) * 100) : 0}%</td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">No sales yet</div>';
  }

  // ─── All orders ─────────────────────────────────────────────
  const PAGE_SIZE = 50;
  let searchTimer;
  $('#orderFilters').addEventListener('input', (event) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.orderOffset = 0; loadOrders(); }, event.target.name === 'q' ? 350 : 0);
  });
  $('#orderFilters').addEventListener('submit', (event) => event.preventDefault());

  function currentOrderFilters() {
    const form = $('#orderFilters');
    const status = form.status.value;
    return {
      q: form.q.value.trim(),
      from: form.from.value,
      to: form.to.value,
      orderType: form.orderType.value,
      status,
      kitchenStatus: form.kitchenStatus.value,
      outletId: form.outletId.value,
      includeUnpaid: status === 'PENDING' || status === 'FAILED' ? 'true' : ''
    };
  }

  async function loadOrders() {
    const table = $('#ordersTable');
    let data;
    try {
      data = await api(`/orders${queryString({ ...currentOrderFilters(), limit: PAGE_SIZE, offset: state.orderOffset })}`);
    } catch (error) {
      table.innerHTML = `<tbody><tr><td class="empty">${esc(error.message)}</td></tr></tbody>`;
      $('#pager').innerHTML = '';
      return;
    }
    table.innerHTML = `<thead><tr><th>Time</th><th>Order</th><th>Customer / table</th><th>Items</th>
      <th class="num">Total</th><th>Payment</th><th>Kitchen</th><th>Outlet</th></tr></thead>
      <tbody>${data.orders.length ? data.orders.map((o) => `<tr class="clickable" data-open="${esc(o.id)}">
        <td class="muted">${esc(fmtDateTime(o.created_at))}</td>
        <td><b>${shortId(o.id)}</b><br><span class="muted">${o.order_type === 'DELIVERY' ? 'Delivery' : 'Table'}</span></td>
        <td>${esc(customerLabel(o))}${o.delivery_details?.phone ? `<br><span class="muted">${esc(o.delivery_details.phone)}</span>` : ''}</td>
        <td title="${esc(itemsSummary(o.items))}">${itemCount(o.items)} items<br><span class="muted">${esc(itemsSummary(o.items).slice(0, 48))}${itemsSummary(o.items).length > 48 ? '…' : ''}</span></td>
        <td class="num"><b>${money(o.total_amount)}</b></td>
        <td>${pill(PAYMENT, o.status)}</td>
        <td>${o.status === 'PAID' ? pill(KITCHEN, o.kitchen_status) : '<span class="muted">—</span>'}</td>
        <td>${esc(outletName(o.outlet_id) || '—')}</td></tr>`).join('')
        : '<tr><td colspan="8" class="empty">No orders match these filters</td></tr>'}</tbody>`;

    const end = Math.min(state.orderOffset + PAGE_SIZE, data.total);
    $('#pager').innerHTML = data.total > PAGE_SIZE || state.orderOffset
      ? `<span>${state.orderOffset + 1}–${end} of ${data.total}</span>
         <span><button class="btn btn-ghost btn-sm" id="prevPage" ${state.orderOffset ? '' : 'disabled'}>← Newer</button>
         <button class="btn btn-ghost btn-sm" id="nextPage" ${end < data.total ? '' : 'disabled'}>Older →</button></span>`
      : data.total ? `<span>${data.total} orders</span><span></span>` : '';
    $('#prevPage')?.addEventListener('click', () => { state.orderOffset = Math.max(0, state.orderOffset - PAGE_SIZE); loadOrders(); });
    $('#nextPage')?.addEventListener('click', () => { state.orderOffset += PAGE_SIZE; loadOrders(); });
  }

  // Spreadsheet apps run cells starting with = + - @ as formulas, so those
  // are prefixed with an apostrophe.
  const csvCell = (value) => {
    let text = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };

  $('#exportCsv').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const rows = [];
      for (let offset = 0; offset < 10_000; offset += 200) {
        const data = await api(`/orders${queryString({ ...currentOrderFilters(), limit: 200, offset })}`);
        rows.push(...data.orders);
        if (rows.length >= data.total || !data.orders.length) break;
      }
      const header = ['Order ID', 'Ordered (IST)', 'Type', 'Customer', 'Phone', 'Table', 'Address', 'Outlet', 'Items', 'Total', 'Payment status', 'Kitchen status', 'Razorpay payment ID'];
      const lines = rows.map((o) => [
        o.id, fmtDateTime(o.created_at), o.order_type, o.delivery_details?.customerName || '', o.delivery_details?.phone || '',
        o.order_type === 'TABLE' ? o.table_number : '', o.delivery_details?.address || '', outletName(o.outlet_id),
        itemsSummary(o.items), o.total_amount, PAYMENT[o.status]?.label || o.status, KITCHEN[o.kitchen_status]?.label || '', o.razorpay_payment_id || ''
      ].map(csvCell).join(','));
      const blob = new Blob([`﻿${[header.join(','), ...lines].join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = `chickbuck-orders-${istDate()}.csv`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      toast(`Downloaded ${rows.length} orders`);
    } catch (error) {
      toast(error.message, 'error');
    } finally {
      button.disabled = false;
    }
  });

  // ─── SEO ────────────────────────────────────────────────────
  const SEO_LIMITS = { title: 60, description: 160 };

  async function loadSeo() {
    const list = $('#seoList');
    let data;
    try {
      data = await api('/seo');
    } catch (error) {
      list.innerHTML = `<div class="card empty">${esc(error.message)}</div>`;
      return;
    }
    list.innerHTML = data.pages.map((p) => {
      const current = p.saved || p.live;
      const url = `chickbuck.com${p.page === 'index.html' ? '' : ` › ${p.page.replace('.html', '')}`}`;
      return `<details class="card seo-card" data-page="${esc(p.page)}">
        <summary><h2>${esc(p.label)}</h2><span class="muted mono">${esc(p.page)}</span>
          ${p.waitingToGoLive ? '<span class="pill amber">Saved · waiting to go live</span>' : ''}</summary>
        <div class="serp">
          <div class="serp-url">${esc(url)}</div>
          <div class="serp-title" data-preview="title">${esc(current.title || 'No title')}</div>
          <div class="serp-desc" data-preview="description">${esc(current.description || 'No description')}</div>
        </div>
        <form class="form seo-form">
          <label>Page title <span class="counter" data-count="title"></span>
            <input name="title" required minlength="10" maxlength="120" value="${esc(current.title)}"></label>
          <label>Description (shown under the title in Google) <span class="counter" data-count="description"></span>
            <textarea name="description" rows="3" required minlength="50" maxlength="300">${esc(current.description)}</textarea></label>
          <label>Share image (WhatsApp / Facebook preview)
            <input name="ogImage" maxlength="500" placeholder="https://chickbuck.com/asset/image/…" value="${esc(current.ogImage)}"></label>
          ${p.saved && (p.saved.title !== p.live.title || p.saved.description !== p.live.description)
            ? `<p class="muted" style="margin:0">Live on the website now: “${esc(p.live.title)}”</p>` : ''}
          ${p.updatedBy ? `<p class="muted" style="margin:0">Last saved by ${esc(p.updatedBy)} · ${esc(fmtDateTime(p.updatedAt))}</p>` : ''}
          <p class="form-error" role="alert"></p>
          <div class="form-actions"><button class="btn btn-primary" type="submit">Save</button></div>
        </form>
      </details>`;
    }).join('');

    $$('.seo-card').forEach((card) => {
      const form = $('form', card);
      const update = () => {
        ['title', 'description'].forEach((field) => {
          const value = form[field].value;
          const counter = $(`[data-count="${field}"]`, card);
          counter.textContent = `${value.length} / ${SEO_LIMITS[field]} recommended`;
          counter.classList.toggle('over', value.length > SEO_LIMITS[field]);
          $(`[data-preview="${field}"]`, card).textContent = value || '—';
        });
      };
      update();
      form.addEventListener('input', update);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const button = $('button[type=submit]', form);
        $('.form-error', form).textContent = '';
        button.disabled = true;
        try {
          await api(`/seo/${encodeURIComponent(card.dataset.page)}`, {
            method: 'PUT',
            body: { title: form.title.value.trim(), description: form.description.value.trim(), ogImage: form.ogImage.value.trim() }
          });
          toast('Saved. It will go live with the next website update.');
          await loadSeo();
          $(`.seo-card[data-page="${CSS.escape(card.dataset.page)}"]`)?.setAttribute('open', '');
        } catch (error) {
          $('.form-error', form).textContent = error.message;
          button.disabled = false;
        }
      });
    });
  }

  // ─── Staff logins ───────────────────────────────────────────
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
        <td>${esc(ROLE_LABEL[u.role])}${u.outletId ? `<br><span class="muted">${esc(outletName(u.outletId))}</span>` : ''}
          ${u.active ? '' : '<br><span class="pill">Turned off</span>'}</td>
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

  const syncOutletField = () => { $('#newUserOutletLabel').hidden = $('#newUserRole').value !== 'STAFF'; };
  $('#newUserRole').addEventListener('change', syncOutletField);
  syncOutletField();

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
          role: form.role.value,
          outletId: form.role.value === 'STAFF' ? form.outletId.value : ''
        }
      });
      toast(`Login created for ${form.username.value.trim()}`);
      form.reset();
      syncOutletField();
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

  // Keep "x min ago" and late warnings current between refreshes.
  setInterval(() => { if (state.view === 'live' && state.user) renderBoard(); }, 30_000);

  start();
})();
