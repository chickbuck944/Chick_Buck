import 'dotenv/config';
import { query } from '../backend/config/db.js';
import pool from '../backend/config/db.js';

// Website admin dashboard: team logins and the SEO text saved from the
// dashboard. Safe to run more than once.
try {
  await query('CREATE EXTENSION IF NOT EXISTS pgcrypto');

  await query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username VARCHAR(50) NOT NULL UNIQUE,
      display_name VARCHAR(100) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'SEO')),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    CREATE TABLE IF NOT EXISTS seo_pages (
      page VARCHAR(100) PRIMARY KEY,
      title VARCHAR(120) NOT NULL,
      description VARCHAR(300) NOT NULL,
      og_image VARCHAR(500),
      updated_by VARCHAR(50),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      applied_at TIMESTAMPTZ
    )
  `);

  await query('ALTER TABLE seo_pages ADD COLUMN IF NOT EXISTS og_image_alt VARCHAR(200)');
  await query('ALTER TABLE seo_pages ADD COLUMN IF NOT EXISTS og_image_width INTEGER');
  await query('ALTER TABLE seo_pages ADD COLUMN IF NOT EXISTS og_image_height INTEGER');

  console.log('Admin dashboard tables and fields are ready.');

  // On a new cloud server there is no terminal to run admin:create, so the
  // first admin can come from two settings. Used only while no admin exists;
  // remove the settings after the first sign-in.
  const bootstrapUser = process.env.ADMIN_BOOTSTRAP_USERNAME?.trim();
  const bootstrapPassword = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (bootstrapUser && bootstrapPassword) {
    const { rows } = await query("SELECT COUNT(*)::int AS count FROM admin_users WHERE role = 'ADMIN'");
    if (rows[0].count === 0) {
      const { hashPassword, passwordProblem } = await import('../backend/services/adminAuthService.js');
      const problem = passwordProblem(bootstrapPassword);
      if (problem || !/^[a-zA-Z0-9._-]{3,50}$/.test(bootstrapUser)) {
        console.error(`First admin not created: ${problem || 'invalid ADMIN_BOOTSTRAP_USERNAME'}`);
      } else {
        await query(
          "INSERT INTO admin_users (username, display_name, password_hash, role) VALUES ($1, $1, $2, 'ADMIN')",
          [bootstrapUser, await hashPassword(bootstrapPassword)]
        );
        console.log(`First admin "${bootstrapUser}" created.`);
      }
    }
  }
} finally {
  await pool.end();
}
