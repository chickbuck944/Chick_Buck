import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { body, param, query } from 'express-validator';
import * as admin from '../controllers/adminController.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { requireAdminSession } from '../middleware/requireAdminSession.js';
import { outlets } from '../config/outlets.js';
import { ROLES } from '../services/adminAuthService.js';

const router = Router();

const KITCHEN_STATUSES = ['NEW', 'PREPARING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'SERVED'];
const PAYMENT_STATUSES = ['PENDING', 'PAID', 'FAILED', 'CANCELLATION_REQUESTED', 'REFUND_PENDING', 'REFUNDED'];
const OUTLET_IDS = outlets.map((outlet) => outlet.id);

const orderStaff = requireAdminSession('ADMIN', 'STAFF');
const adminsOnly = requireAdminSession('ADMIN');
const seoEditors = requireAdminSession('ADMIN', 'SEO');

const orderId = [param('orderId').isUUID().withMessage('Invalid order')];
const dateFilters = [
  query('from').optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage('Invalid start date'),
  query('to').optional({ values: 'falsy' }).isISO8601({ strict: true }).withMessage('Invalid end date'),
  query('outletId').optional({ values: 'falsy' }).isIn(OUTLET_IDS).withMessage('Unknown outlet')
];

// Slow down password guessing: 10 failed attempts per 15 minutes per IP.
router.post(
  '/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true }),
  [
    body('username').isString().withMessage('Enter your username').bail().trim().isLength({ min: 1, max: 50 }).withMessage('Enter your username'),
    body('password').isString().withMessage('Enter your password').bail().isLength({ min: 1, max: 200 }).withMessage('Enter your password')
  ],
  validateRequest,
  admin.login
);
router.get('/auth/me', requireAdminSession(), admin.me);
router.post(
  '/auth/password',
  requireAdminSession(),
  [body('currentPassword').isString(), body('newPassword').isString()],
  validateRequest,
  admin.changeOwnPassword
);

router.get(
  '/orders',
  orderStaff,
  [
    ...dateFilters,
    query('status').optional({ values: 'falsy' }).isIn(PAYMENT_STATUSES),
    query('kitchenStatus').optional({ values: 'falsy' }).isIn(KITCHEN_STATUSES),
    query('orderType').optional({ values: 'falsy' }).isIn(['TABLE', 'DELIVERY']),
    query('q').optional().isString().isLength({ max: 100 })
  ],
  validateRequest,
  admin.listOrders
);
router.get('/orders/:orderId', orderStaff, orderId, validateRequest, admin.getOrder);
router.patch(
  '/orders/:orderId/kitchen-status',
  orderStaff,
  [...orderId, body('kitchenStatus').isIn(KITCHEN_STATUSES).withMessage('Unknown kitchen status')],
  validateRequest,
  admin.updateKitchenStatus
);
router.post('/orders/:orderId/refund', adminsOnly, orderId, validateRequest, admin.refundOrder);
router.get('/stats', orderStaff, dateFilters, validateRequest, admin.stats);

router.get('/users', adminsOnly, admin.listUsers);
router.post(
  '/users',
  adminsOnly,
  [
    body('username').isString().trim().matches(/^[a-zA-Z0-9._-]{3,50}$/)
      .withMessage('Username: 3–50 letters, numbers, dots, dashes or underscores'),
    body('displayName').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Enter a name'),
    body('password').isString(),
    body('role').isIn(ROLES).withMessage('Choose a role'),
    body('outletId').optional({ values: 'falsy' }).isIn(OUTLET_IDS).withMessage('Unknown outlet')
  ],
  validateRequest,
  admin.createUser
);
router.patch(
  '/users/:userId',
  adminsOnly,
  [
    param('userId').isUUID(),
    body('displayName').optional().isString().trim().isLength({ min: 1, max: 100 }),
    body('role').optional().isIn(ROLES),
    body('outletId').optional({ values: 'null' }).isIn(['', ...OUTLET_IDS]),
    body('active').optional().isBoolean({ strict: true }),
    body('password').optional().isString()
  ],
  validateRequest,
  admin.updateUser
);

router.get('/seo', seoEditors, admin.listSeo);
router.put(
  '/seo/:page',
  seoEditors,
  [
    body('title').isString().trim().isLength({ min: 10, max: 120 }).withMessage('Title: 10–120 characters'),
    body('description').isString().trim().isLength({ min: 50, max: 300 }).withMessage('Description: 50–300 characters'),
    body('ogImage').optional({ values: 'falsy' }).isString().trim()
      .matches(/^(https:\/\/[^\s"<>]+|asset\/[^\s"<>]+)$/)
      .withMessage('Image must be an https:// link or a path starting with asset/')
  ],
  validateRequest,
  admin.saveSeo
);

export default router;
