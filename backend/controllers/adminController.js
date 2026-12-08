import * as adminRepository from '../repositories/adminRepository.js';
import * as orderService from '../services/orderService.js';
import { createSessionToken, hashPassword, passwordProblem, verifyPassword } from '../services/adminAuthService.js';
import { SEO_PAGES, isSeoPage, readLiveSeo } from '../services/seoService.js';
import { outlets } from '../config/outlets.js';
import { ichefProductMap } from '../config/ichefProductMap.js';
import { findById as findOrderById } from '../repositories/orderRepository.js';

const fail = (statusCode, message) => Object.assign(new Error(message), { statusCode });

const publicUser = (user) => ({
  id: user.id,
  username: user.username,
  displayName: user.display_name,
  role: user.role,
  outletId: user.outlet_id,
  active: user.active,
  lastLoginAt: user.last_login_at,
  createdAt: user.created_at
});

// Staff tied to one outlet only ever see that outlet's orders.
const outletScope = (request, requested) => request.adminUser.outlet_id || requested || undefined;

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
  response.json({
    user: publicUser(request.adminUser),
    outlets: outlets.map(({ id, name }) => ({ id, name })),
    products: Object.fromEntries(Object.entries(ichefProductMap).map(([id, product]) => [id, product.itemName]))
  });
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

// ─── Orders ─────────────────────────────────────────────────────

export const listOrders = async (request, response, next) => {
  try {
    const { status, kitchenStatus, orderType, outletId, from, to, q, includeUnpaid, open } = request.query;
    const limit = Math.min(Number(request.query.limit) || 50, 200);
    const offset = Math.max(Number(request.query.offset) || 0, 0);
    response.json(await adminRepository.listOrders({
      status,
      kitchenStatus,
      orderType,
      outletId: outletScope(request, outletId),
      from,
      to,
      search: q?.trim() || undefined,
      includeUnpaid: includeUnpaid === 'true',
      openOnly: open === 'true',
      limit,
      offset
    }));
  } catch (error) {
    next(error);
  }
};

const findVisibleOrder = async (request) => {
  const order = await findOrderById(request.params.orderId);
  if (!order || (request.adminUser.outlet_id && order.outlet_id !== request.adminUser.outlet_id)) {
    throw fail(404, 'Order not found');
  }
  return order;
};

export const getOrder = async (request, response, next) => {
  try {
    response.json({ order: await findVisibleOrder(request) });
  } catch (error) {
    next(error);
  }
};

export const updateKitchenStatus = async (request, response, next) => {
  try {
    await findVisibleOrder(request);
    const order = await adminRepository.setKitchenStatus({
      orderId: request.params.orderId,
      kitchenStatus: request.body.kitchenStatus,
      username: request.adminUser.username
    });
    if (!order) throw fail(409, 'Only paid orders that are not cancelled can be updated');
    response.json({ order });
  } catch (error) {
    next(error);
  }
};

export const refundOrder = async (request, response, next) => {
  try {
    await findVisibleOrder(request);
    response.json(await orderService.approveCancellationAndRefund({ orderId: request.params.orderId }));
  } catch (error) {
    next(error);
  }
};

export const stats = async (request, response, next) => {
  try {
    const { from, to, outletId } = request.query;
    response.json(await adminRepository.getStats({ from, to, outletId: outletScope(request, outletId) }));
  } catch (error) {
    next(error);
  }
};

// ─── Staff accounts (admins only) ───────────────────────────────

export const listUsers = async (request, response, next) => {
  try {
    response.json({ users: (await adminRepository.listUsers()).map(publicUser) });
  } catch (error) {
    next(error);
  }
};

export const createUser = async (request, response, next) => {
  try {
    const { username, displayName, password, role, outletId } = request.body;
    const problem = passwordProblem(password);
    if (problem) throw fail(400, problem);
    const user = await adminRepository.createUser({
      username,
      displayName,
      role,
      outletId: role === 'STAFF' ? outletId : null,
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
    const { displayName, role, outletId, active, password } = request.body;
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
    const finalRole = role || target.role;
    const user = await adminRepository.updateUser(target.id, {
      displayName,
      role,
      outletId: finalRole === 'STAFF' ? (outletId === undefined ? undefined : outletId) : null,
      active,
      passwordHash
    });
    response.json({ user: publicUser(user) });
  } catch (error) {
    next(error);
  }
};

// ─── SEO ────────────────────────────────────────────────────────

export const listSeo = async (request, response, next) => {
  try {
    const saved = new Map((await adminRepository.listSeoPages()).map((row) => [row.page, row]));
    const pages = await Promise.all(SEO_PAGES.map(async ({ page, label }) => {
      const live = await readLiveSeo(page).catch(() => ({ title: '', description: '', ogImage: '' }));
      const row = saved.get(page);
      return {
        page,
        label,
        live,
        saved: row ? { title: row.title, description: row.description, ogImage: row.og_image || '' } : null,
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

export const saveSeo = async (request, response, next) => {
  try {
    const { page } = request.params;
    if (!isSeoPage(page)) throw fail(404, 'Unknown page');
    const { title, description, ogImage } = request.body;
    const row = await adminRepository.saveSeoPage({ page, title, description, ogImage, username: request.adminUser.username });
    response.json({ page: row.page, waitingToGoLive: true });
  } catch (error) {
    next(error);
  }
};
