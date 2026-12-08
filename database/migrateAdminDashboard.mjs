import 'dotenv/config';
import { query } from '../backend/config/db.js';
import pool from '../backend/config/db.js';

// Website admin dashboard: staff logins, kitchen progress on each order and
// SEO text saved from the dashboard. Safe to run more than once.
try {
  await query('CREATE EXTENSION IF NOT EXISTS pgcrypto');

  await query(`
    CREATE TABLE IF NOT EXISTS admin_users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      username VARCHAR(50) NOT NULL UNIQUE,
      display_name VARCHAR(100) NOT NULL,
      password_hash VARCHAR(255) NOT NULL,
      role VARCHAR(20) NOT NULL CHECK (role IN ('ADMIN', 'STAFF', 'SEO')),
      outlet_id VARCHAR(100),
      active BOOLEAN NOT NULL DEFAULT TRUE,
      password_changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await query(`
    ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS kitchen_status VARCHAR(30) NOT NULL DEFAULT 'NEW'
      CHECK (kitchen_status IN ('NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'SERVED'))
  `);
  await query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS kitchen_status_updated_at TIMESTAMPTZ');
  await query('ALTER TABLE orders ADD COLUMN IF NOT EXISTS kitchen_status_updated_by VARCHAR(50)');
  await query('CREATE INDEX IF NOT EXISTS orders_kitchen_status_idx ON orders (kitchen_status)');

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

  console.log('Admin dashboard tables and fields are ready.');
} finally {
  await pool.end();
}
