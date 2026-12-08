import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);
const KEY_LENGTH = 64;
const SESSION_HOURS = Number(process.env.ADMIN_SESSION_HOURS || 12);

export const ROLES = Object.freeze(['ADMIN', 'STAFF', 'SEO']);

export const hashPassword = async (password) => {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
};

// Used when the username does not exist, so a failed login takes the same
// time either way and does not reveal which usernames are real.
const DUMMY_HASH = `scrypt$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(KEY_LENGTH).toString('base64')}`;

export const verifyPassword = async (password, storedHash) => {
  const [scheme, saltB64, hashB64] = String(storedHash || DUMMY_HASH).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length);
  return crypto.timingSafeEqual(actual, expected) && Boolean(storedHash);
};

export const passwordProblem = (password) => {
  if (typeof password !== 'string' || password.length < 8) return 'Password must be at least 8 characters';
  if (password.length > 200) return 'Password is too long';
  return null;
};

const sessionSecret = () => {
  const secret = process.env.ADMIN_SESSION_SECRET;
  if (!secret || secret.length < 32) {
    const error = new Error('Admin login is not set up on the server (ADMIN_SESSION_SECRET is missing)');
    error.statusCode = 503;
    throw error;
  }
  return secret;
};

const sign = (data) => crypto.createHmac('sha256', sessionSecret()).update(data).digest('base64url');

export const createSessionToken = (user) => {
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({
    sub: user.id,
    iat: now,
    exp: now + SESSION_HOURS * 3600
  })).toString('base64url');
  return { token: `${payload}.${sign(payload)}`, expiresAt: new Date((now + SESSION_HOURS * 3600) * 1000).toISOString() };
};

// Returns the session payload, or null when the token is missing, tampered
// with or expired.
export const readSessionToken = (token) => {
  if (typeof token !== 'string') return null;
  const [payload, signature] = token.split('.');
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const supplied = Buffer.from(signature);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!session.sub || !session.exp || session.exp < Math.floor(Date.now() / 1000)) return null;
    return session;
  } catch {
    return null;
  }
};
