import { query } from '../config/db.js';

const USER_FIELDS = 'id, username, display_name, role, active, password_changed_at, last_login_at, created_at';

// ─── Team logins ────────────────────────────────────────────────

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

export const createUser = async ({ username, displayName, passwordHash, role }) => {
  const result = await query(
    `INSERT INTO admin_users (username, display_name, password_hash, role)
     VALUES ($1, $2, $3, $4)
     RETURNING ${USER_FIELDS}`,
    [username, displayName, passwordHash, role]
  );
  return result.rows[0];
};

export const updateUser = async (id, { displayName, role, active, passwordHash }) => {
  const result = await query(
    `UPDATE admin_users SET
       display_name = COALESCE($2, display_name),
       role = COALESCE($3, role),
       active = COALESCE($4, active),
       password_hash = COALESCE($5, password_hash),
       password_changed_at = CASE WHEN $5 IS NULL THEN password_changed_at ELSE NOW() END,
       updated_at = NOW()
     WHERE id = $1
     RETURNING ${USER_FIELDS}`,
    [id, displayName ?? null, role ?? null, active ?? null, passwordHash ?? null]
  );
  return result.rows[0] || null;
};

export const countActiveAdmins = async () => {
  const result = await query("SELECT COUNT(*)::int AS count FROM admin_users WHERE role = 'ADMIN' AND active");
  return result.rows[0].count;
};

// ─── SEO ────────────────────────────────────────────────────────

export const listSeoPages = async () => {
  const result = await query('SELECT * FROM seo_pages');
  return result.rows;
};

export const saveSeoPage = async ({ page, title, description, ogImage, ogImageAlt, ogImageWidth, ogImageHeight, username }) => {
  const result = await query(
    `INSERT INTO seo_pages (page, title, description, og_image, og_image_alt, og_image_width, og_image_height,
                            updated_by, updated_at, applied_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), NULL)
     ON CONFLICT (page) DO UPDATE SET
       title = EXCLUDED.title, description = EXCLUDED.description, og_image = EXCLUDED.og_image,
       og_image_alt = EXCLUDED.og_image_alt, og_image_width = EXCLUDED.og_image_width,
       og_image_height = EXCLUDED.og_image_height,
       updated_by = EXCLUDED.updated_by, updated_at = NOW(), applied_at = NULL
     RETURNING *`,
    [page, title, description, ogImage || null, ogImageAlt || null, ogImageWidth || null, ogImageHeight || null, username]
  );
  return result.rows[0];
};

export const markSeoApplied = async (page) => {
  await query('UPDATE seo_pages SET applied_at = NOW() WHERE page = $1', [page]);
};
