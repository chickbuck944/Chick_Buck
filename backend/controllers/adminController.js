import * as adminRepository from '../repositories/adminRepository.js';
import { createSessionToken, hashPassword, passwordProblem, verifyPassword } from '../services/adminAuthService.js';
import { SEO_PAGES, isSeoPage, listSiteImages, readLiveSeo } from '../services/seoService.js';

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const publicUser = (user) => ({
  id: user.id,
  username: user.username,
  displayName: user.display_name,
  role: user.role,
  active: user.active,
  lastLoginAt: user.last_login_at,
  createdAt: user.created_at
});

// ─── Login ──────────────────────────────────────────────────────

export const login = async (request, response, next) => {
  try {
    const { username, password } = request.body;
    const user = await adminRepository.findUserForLogin(username);
    const passwordMatches = await verifyPassword(password, user?.password_hash);
    if (!user || !passwordMatches || !user.active) throw fail(401, 'Wrong username or password');
    await adminRepository.recordLogin(user.id);
    response.json({ ...createSessionToken(user), user: publicUser(user) });
  } catch (error) {
    next(error);
  }
};

export const me = (request, response) => {
  response.json({ user: publicUser(request.adminUser) });
};

export const changeOwnPassword = async (request, response, next) => {
  try {
    const { currentPassword, newPassword } = request.body;
    const user = await adminRepository.findUserForLogin(request.adminUser.username);
    if (!(await verifyPassword(currentPassword, user.password_hash))) throw fail(400, 'Current password is wrong');
    const problem = passwordProblem(newPassword);
    if (problem) throw fail(400, problem);
    const updated = await adminRepository.updateUser(user.id, { passwordHash: await hashPassword(newPassword) });
    response.json({ ...createSessionToken(updated), user: publicUser(updated) });
  } catch (error) {
    next(error);
  }
};

// ─── Team logins (admins only) ──────────────────────────────────

export const listUsers = async (request, response, next) => {
  try {
    response.json({ users: (await adminRepository.listUsers()).map(publicUser) });
  } catch (error) {
    next(error);
  }
};

export const createUser = async (request, response, next) => {
  try {
    const { username, displayName, password, role } = request.body;
    const problem = passwordProblem(password);
    if (problem) throw fail(400, problem);
    const user = await adminRepository.createUser({
      username,
      displayName,
      role,
      passwordHash: await hashPassword(password)
    });
    response.status(201).json({ user: publicUser(user) });
  } catch (error) {
    if (error.code === '23505') return next(fail(409, 'That username is already taken'));
    return next(error);
  }
};

export const updateUser = async (request, response, next) => {
  try {
    const { displayName, role, active, password } = request.body;
    const target = await adminRepository.findUserById(request.params.userId);
    if (!target) throw fail(404, 'User not found');

    const removesAdmin = target.role === 'ADMIN' && target.active && (active === false || (role && role !== 'ADMIN'));
    if (removesAdmin && target.id === request.adminUser.id) throw fail(400, 'You cannot remove your own admin access');
    if (removesAdmin && (await adminRepository.countActiveAdmins()) <= 1) throw fail(400, 'At least one active admin is needed');

    let passwordHash;
    if (password) {
      const problem = passwordProblem(password);
      if (problem) throw fail(400, problem);
      passwordHash = await hashPassword(password);
    }
    const user = await adminRepository.updateUser(target.id, { displayName, role, active, passwordHash });
    response.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
};

// ─── SEO ────────────────────────────────────────────────────────

const savedSeo = (row) => ({
  title: row.title,
  description: row.description,
  ogImage: row.og_image || '',
  ogImageAlt: row.og_image_alt || '',
  ogImageWidth: row.og_image_width,
  ogImageHeight: row.og_image_height
});

export const listSeo = async (request, response, next) => {
  try {
    const saved = new Map((await adminRepository.listSeoPages()).map((row) => [row.page, row]));
    const pages = await Promise.all(SEO_PAGES.map(async ({ page, label }) => {
      const live = await readLiveSeo(page).catch(() => ({ title: '', description: '', ogImage: '', ogImageAlt: '' }));
      const row = saved.get(page);
      return {
        page,
        label,
        live,
        saved: row ? savedSeo(row) : null,
        updatedBy: row?.updated_by || null,
        updatedAt: row?.updated_at || null,
        waitingToGoLive: Boolean(row && !row.applied_at)
      };
    }));
    response.json({ pages });
  } catch (error) {
    next(error);
  }
};

export const listImages = async (request, response, next) => {
  try {
    response.json({ images: await listSiteImages() });
  } catch (error) {
    next(error);
  }
};

export const saveSeo = async (request, response, next) => {
  try {
    const { page } = request.params;
    if (!isSeoPage(page)) throw fail(404, 'Unknown page');
    const { title, description, ogImage, ogImageAlt, ogImageWidth, ogImageHeight } = request.body;
    const row = await adminRepository.saveSeoPage({
      page,
      title,
      description,
      ogImage,
      ogImageAlt,
      ogImageWidth,
      ogImageHeight,
      username: request.adminUser.username
    });
    response.json({ page: row.page, waitingToGoLive: true });
  } catch (error) {
    next(error);
  }
};
