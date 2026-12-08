import { query } from '../config/db.js';

const USER_FIELDS = 'id, username, display_name, role, outlet_id, active, password_changed_at, last_login_at, created_at';

// ─── Staff accounts ─────────────────────────────────────────────

export const findUserById = async (id) => {
  const result = await query(`SELECT ${USER_FIELDS} FROM admin_users WHERE id = $1`, [id]);
  return result.rows[0] || null;
};

export const findUserForLogin = async (username) => {
  const result = await query(
    `SELECT ${USER_FIELDS}, password_hash FROM admin_users WHERE LOWER(username) = LOWER($1)`,
    [username]
  );
  return result.rows[0] || null;
};

export const recordLogin = async (id) => {
  await query('UPDATE admin_users SET last_login_at = NOW() WHERE id = $1', [id]);
};

export const listUsers = async () => {
  const result = await query(`SELECT ${USER_FIELDS} FROM admin_users ORDER BY active DESC, role, username`);
  return result.rows;
};

export const createUser = async ({ username, displayName, passwordHash, role, outletId }) => {
  const result = await query(
    `INSERT INTO admin_users (username, display_name, password_hash, role, outlet_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING ${USER_FIELDS}`,
    [username, displayName, passwordHash, role, outletId || null]
  );
  return result.rows[0];
};

export const updateUser = async (id, { displayName, role, outletId, active, passwordHash }) => {
  const result = await query(
    `UPDATE admin_users SET
       display_name = COALESCE($2, display_name),
       role = COALESCE($3, role),
       outlet_id = CASE WHEN $4::boolean THEN $5 ELSE outlet_id END,
       active = COALESCE($6, active),
       password_hash = COALESCE($7, password_hash),
       password_changed_at = CASE WHEN $7 IS NULL THEN password_changed_at ELSE NOW() END,
       updated_at = NOW()
     WHERE id = $1
     RETURNING ${USER_FIELDS}`,
    [id, displayName ?? null, role ?? null, outletId !== undefined, outletId || null, active ?? null, passwordHash ?? null]
  );
  return result.rows[0] || null;
};

export const countActiveAdmins = async () => {
  const result = await query("SELECT COUNT(*)::int AS count FROM admin_users WHERE role = 'ADMIN' AND active");
  return result.rows[0].count;
};

// ─── Orders ─────────────────────────────────────────────────────

// Payment statuses of orders the customer actually paid for. Unpaid
// (PENDING) and FAILED checkouts are hidden unless asked for.
export const PAID_STATUSES = ['PAID', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED'];

// Dates are calendar days in India time, so "today" matches the shop day.
const dateRange = (from, to, params, clauses) => {
  if (from) {
    params.push(from);
    clauses.push(`o.created_at >= ($${params.length}::date)::timestamp AT TIME ZONE 'Asia/Kolkata'`);
  }
  if (to) {
    params.push(to);
    clauses.push(`o.created_at < ($${params.length}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'`);
  }
};

export const OPEN_KITCHEN_STATUSES = ['NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'];

export const listOrders = async ({ status, kitchenStatus, orderType, outletId, from, to, search, includeUnpaid, openOnly, limit, offset }) => {
  const params = [];
  const clauses = [];
  if (openOnly) {
    // Live board: paid orders the kitchen has not finished, plus customer
    // cancellation requests that still need a decision.
    params.push(OPEN_KITCHEN_STATUSES);
    clauses.push(`((o.status = 'PAID' AND o.kitchen_status = ANY($${params.length})) OR o.status = 'CANCELLATION_REQUESTED')`);
  } else if (status) {
    params.push(status);
    clauses.push(`o.status = $${params.length}`);
  } else if (!includeUnpaid) {
    params.push(PAID_STATUSES);
    clauses.push(`o.status = ANY($${params.length})`);
  }
  if (kitchenStatus) {
    params.push(kitchenStatus);
    clauses.push(`o.kitchen_status = $${params.length}`);
  }
  if (orderType) {
    params.push(orderType);
    clauses.push(`o.order_type = $${params.length}`);
  }
  if (outletId) {
    params.push(outletId);
    clauses.push(`o.outlet_id = $${params.length}`);
  }
  dateRange(from, to, params, clauses);
  if (search) {
    params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
    const p = `$${params.length}`;
    clauses.push(`(o.id::text ILIKE ${p} OR o.table_number ILIKE ${p}
      OR o.delivery_details->>'phone' ILIKE ${p} OR o.delivery_details->>'customerName' ILIKE ${p}
      OR o.razorpay_order_id ILIKE ${p} OR o.razorpay_payment_id ILIKE ${p})`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

  const countResult = await query(`SELECT COUNT(*)::int AS total FROM orders o ${where}`, params);
  params.push(limit, offset);
  const result = await query(
    `SELECT o.* FROM orders o ${where}
     ORDER BY o.created_at DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return { total: countResult.rows[0].total, orders: result.rows };
};

export const setKitchenStatus = async ({ orderId, kitchenStatus, username }) => {
  const result = await query(
    `UPDATE orders
     SET kitchen_status = $2, kitchen_status_updated_at = NOW(),
         kitchen_status_updated_by = $3, updated_at = NOW()
     WHERE id = $1 AND status = 'PAID'
     RETURNING *`,
    [orderId, kitchenStatus, username]
  );
  return result.rows[0] || null;
};

export const getStats = async ({ from, to, outletId }) => {
  const params = [];
  const clauses = [];
  dateRange(from, to, params, clauses);
  if (outletId) {
    params.push(outletId);
    clauses.push(`o.outlet_id = $${params.length}`);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const and = clauses.length ? 'AND' : 'WHERE';

  const [summary, items, outlets, hours, days] = await Promise.all([
    query(
      `SELECT
         COUNT(*) FILTER (WHERE o.status IN ('PAID', 'CANCELLATION_REQUESTED'))::int AS paid_orders,
         COALESCE(SUM(o.total_amount) FILTER (WHERE o.status IN ('PAID', 'CANCELLATION_REQUESTED')), 0)::float AS revenue,
         COUNT(*) FILTER (WHERE o.status IN ('PAID', 'CANCELLATION_REQUESTED') AND o.order_type = 'DELIVERY')::int AS delivery_orders,
         COUNT(*) FILTER (WHERE o.status IN ('PAID', 'CANCELLATION_REQUESTED') AND o.order_type = 'TABLE')::int AS table_orders,
         COUNT(*) FILTER (WHERE o.status IN ('PENDING', 'FAILED'))::int AS unpaid_checkouts,
         COUNT(*) FILTER (WHERE o.status IN ('REFUND_PENDING', 'REFUNDED'))::int AS refunded_orders,
         COALESCE(SUM(o.total_amount) FILTER (WHERE o.status IN ('REFUND_PENDING', 'REFUNDED')), 0)::float AS refunded_amount,
         COUNT(*) FILTER (WHERE o.status = 'CANCELLATION_REQUESTED')::int AS cancellation_requests,
         COUNT(*) FILTER (WHERE o.status = 'PAID' AND o.kitchen_status IN ('NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY'))::int AS open_orders
       FROM orders o ${where}`,
      params
    ),
    query(
      `SELECT item->>'id' AS id,
              SUM((item->>'quantity')::numeric)::int AS quantity,
              SUM((item->>'quantity')::numeric * (item->>'price')::numeric)::float AS amount
       FROM orders o, jsonb_array_elements(o.items) AS item
       ${where} ${and} o.status IN ('PAID', 'CANCELLATION_REQUESTED')
       GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 10`,
      params
    ),
    query(
      `SELECT COALESCE(o.outlet_id, '') AS outlet_id, COUNT(*)::int AS orders, SUM(o.total_amount)::float AS revenue
       FROM orders o ${where} ${and} o.status IN ('PAID', 'CANCELLATION_REQUESTED')
       GROUP BY 1 ORDER BY 3 DESC`,
      params
    ),
    query(
      `SELECT EXTRACT(HOUR FROM o.created_at AT TIME ZONE 'Asia/Kolkata')::int AS hour,
              COUNT(*)::int AS orders, SUM(o.total_amount)::float AS revenue
       FROM orders o ${where} ${and} o.status IN ('PAID', 'CANCELLATION_REQUESTED')
       GROUP BY 1 ORDER BY 1`,
      params
    ),
    query(
      `SELECT TO_CHAR(o.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS day,
              COUNT(*)::int AS orders, SUM(o.total_amount)::float AS revenue
       FROM orders o ${where} ${and} o.status IN ('PAID', 'CANCELLATION_REQUESTED')
       GROUP BY 1 ORDER BY 1`,
      params
    )
  ]);

  return {
    summary: summary.rows[0],
    topItems: items.rows,
    outlets: outlets.rows,
    hours: hours.rows,
    days: days.rows
  };
};

// ─── SEO ────────────────────────────────────────────────────────

export const listSeoPages = async () => {
  const result = await query('SELECT * FROM seo_pages');
  return result.rows;
};

export const saveSeoPage = async ({ page, title, description, ogImage, username }) => {
  const result = await query(
    `INSERT INTO seo_pages (page, title, description, og_image, updated_by, updated_at, applied_at)
     VALUES ($1, $2, $3, $4, $5, NOW(), NULL)
     ON CONFLICT (page) DO UPDATE SET
       title = EXCLUDED.title, description = EXCLUDED.description, og_image = EXCLUDED.og_image,
       updated_by = EXCLUDED.updated_by, updated_at = NOW(), applied_at = NULL
     RETURNING *`,
    [page, title, description, ogImage || null, username]
  );
  return result.rows[0];
};

export const markSeoApplied = async (page) => {
  await query('UPDATE seo_pages SET applied_at = NOW() WHERE page = $1', [page]);
};
