import crypto from 'node:crypto';
import { SEO_PAGES, applySeo, isImagePath, isSeoPage, readSeo, validateSeoInput } from './_seo.js';
import { applyTextEdits, markForEditor, validateTextEdits } from './_content.js';

// Website dashboard (SEO only), running as a Vercel function: no separate
// server or database. Saving writes the page to GitHub, and Vercel then
// republishes the website in about a minute.
//
// Settings (Vercel → Project → Settings → Environment Variables):
//   DASHBOARD_LOGINS   username:password pairs, comma separated
//                      e.g. shan:FirstPassword,seo:SecondPassword
//   DASHBOARD_SECRET   long random text that signs sign-ins
//   GITHUB_TOKEN       fine-grained token with "Contents: read and write"
//                      on the website repository only
//   GITHUB_REPO        optional, default chickbuck944/Chick_Buck
//   GITHUB_BRANCH      optional, default main

const REPO = process.env.GITHUB_REPO || 'chickbuck944/Chick_Buck';
const BRANCH = process.env.GITHUB_BRANCH || 'main';
const SESSION_HOURS = 12;

const fail = (status, message) => Object.assign(new Error(message), { status });

// ─── Sign-in ────────────────────────────────────────────────────

const logins = () => (process.env.DASHBOARD_LOGINS || '')
  .split(',')
  .map((pair) => pair.trim())
  .filter(Boolean)
  .map((pair) => {
    // Forgive quotes and spaces typed around the whole value or a password.
    const clean = (text) => text.trim().replace(/^["']+|["']+$/g, '').trim();
    const at = pair.indexOf(':');
    return at < 1 ? {} : { username: clean(pair.slice(0, at)), password: clean(pair.slice(at + 1)) };
  })
  .filter((login) => login.username && login.password);

const secret = () => {
  const value = process.env.DASHBOARD_SECRET;
  if (!value || value.length < 32) throw fail(503, 'The dashboard is not set up yet (DASHBOARD_SECRET is missing in Vercel).');
  return value;
};

const sameText = (a, b) => {
  const left = crypto.createHash('sha256').update(String(a)).digest();
  const right = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
};

const sign = (data) => crypto.createHmac('sha256', secret()).update(data).digest('base64url');

// The token also carries a fingerprint of the user's password, so changing
// or removing a login in Vercel signs that person out.
const passwordPrint = (login) => crypto.createHmac('sha256', secret()).update(`pw:${login.username}:${login.password}`).digest('base64url').slice(0, 16);

const createToken = (login) => {
  const payload = Buffer.from(JSON.stringify({
    u: login.username,
    p: passwordPrint(login),
    exp: Math.floor(Date.now() / 1000) + SESSION_HOURS * 3600
  })).toString('base64url');
  return `${payload}.${sign(payload)}`;
};

const readToken = (request) => {
  const header = request.headers.authorization || '';
  const [payload, signature] = (header.startsWith('Bearer ') ? header.slice(7) : '').split('.');
  if (!payload || !signature || !sameText(sign(payload), signature)) return null;
  try {
    const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!session.exp || session.exp < Date.now() / 1000) return null;
    const login = logins().find((l) => l.username === session.u);
    return login && passwordPrint(login) === session.p ? login : null;
  } catch {
    return null;
  }
};

// ─── GitHub ─────────────────────────────────────────────────────

const github = async (path, options = {}) => {
  if (!process.env.GITHUB_TOKEN) throw fail(503, 'The dashboard is not set up yet (GITHUB_TOKEN is missing in Vercel).');
  const response = await fetch(`https://api.github.com/repos/${REPO}${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'website-dashboard',
      ...(options.body ? { 'Content-Type': 'application/json' } : {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    console.error('GitHub error', response.status, data.message);
    if (response.status === 401 || response.status === 403) throw fail(502, 'GitHub refused the request. Check GITHUB_TOKEN in Vercel.');
    throw Object.assign(fail(502, 'Could not reach the website files on GitHub. Try again.'), { github: response.status });
  }
  return data;
};

const readFile = async (page) => {
  const file = await github(`/contents/${encodeURIComponent(page)}?ref=${encodeURIComponent(BRANCH)}`);
  return { html: Buffer.from(file.content, 'base64').toString('utf8'), sha: file.sha };
};

// ─── Actions ────────────────────────────────────────────────────

const actions = {
  async login(request) {
    const { username, password } = request.body || {};
    // Check every login so the time taken does not reveal which name exists.
    const match = logins().reduce((found, login) => (
      sameText(login.username.toLowerCase(), String(username || '').trim().toLowerCase())
      & sameText(login.password, String(password || '')) ? login : found
    ), null);
    if (!match) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      throw fail(401, 'Wrong username or password');
    }
    return { token: createToken(match), user: { username: match.username } };
  },

  async me(request, login) {
    return { user: { username: login.username } };
  },

  async pages() {
    const pages = await Promise.all(SEO_PAGES.map(async ({ page, label }) => {
      try {
        const { html } = await readFile(page);
        return { page, label, seo: readSeo(html) };
      } catch {
        return { page, label, seo: null };
      }
    }));
    return { pages };
  },

  async images() {
    const tree = await github(`/git/trees/${encodeURIComponent(BRANCH)}?recursive=1`);
    const images = tree.tree
      .filter((item) => item.type === 'blob' && item.path.startsWith('asset/image/') && isImagePath(item.path))
      .map((item) => ({ path: item.path, bytes: item.size }))
      .sort((a, b) => a.path.localeCompare(b.path));
    return { images };
  },

  async save(request, login) {
    const page = requestedPage(request);
    const { input, error } = validateSeoInput(request.body);
    if (error) throw fail(400, error);
    return commitPage(page, (html) => applySeo(html, input), `SEO: update ${page} (by ${login.username} via dashboard)`);
  },

  // The page's real HTML with its editable text marked, for the in-page editor.
  async pageEditor(request) {
    const page = requestedPage(request);
    const { html } = await readFile(page);
    return markForEditor(html);
  },

  async saveContent(request, login) {
    const page = requestedPage(request);
    const { edits, error } = validateTextEdits(request.body);
    if (error) throw fail(400, error);
    return commitPage(page, (html) => applyTextEdits(html, edits).html, `Text: update ${page} (by ${login.username} via dashboard)`);
  }
};

const requestedPage = (request) => {
  const page = String(request.query.page || '');
  if (!isSeoPage(page)) throw fail(404, 'Unknown page');
  return page;
};

// Reads the page from GitHub, changes it and writes it back. If someone else
// saved the same page at that moment, it reads again and retries once.
const commitPage = async (page, change, message) => {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { html, sha } = await readFile(page);
    const updated = change(html);
    if (updated === html) return { saved: true, changed: false };
    try {
      const result = await github(`/contents/${encodeURIComponent(page)}`, {
        method: 'PUT',
        body: JSON.stringify({ message, content: Buffer.from(updated, 'utf8').toString('base64'), sha, branch: BRANCH })
      });
      return { saved: true, changed: true, commit: result.commit?.sha?.slice(0, 7) };
    } catch (err) {
      if (err.github !== 409 || attempt === 1) throw err;
    }
  }
  return { saved: false };
};

const PUBLIC_ACTIONS = new Set(['login']);
const POST_ACTIONS = new Set(['login', 'save', 'saveContent']);

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'no-store');
  try {
    const action = String(request.query.action || '');
    const run = Object.hasOwn(actions, action) ? actions[action] : null;
    if (!run) throw fail(404, 'Unknown action');
    if (POST_ACTIONS.has(action) !== (request.method === 'POST')) throw fail(405, 'Wrong request method');

    let login = null;
    if (!PUBLIC_ACTIONS.has(action)) {
      login = readToken(request);
      if (!login) throw fail(401, 'Please sign in again');
    } else {
      secret();
    }
    response.status(200).json(await run(request, login));
  } catch (error) {
    const status = error.status || 500;
    if (status >= 500) console.error(error);
    response.status(status).json({ error: status === 500 ? 'Something went wrong. Try again.' : error.message });
  }
}
