import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { body, param } from 'express-validator';
import * as admin from '../controllers/adminController.js';
import { validateRequest } from '../middleware/validateRequest.js';
import { requireAdminSession } from '../middleware/requireAdminSession.js';
import { ROLES } from '../services/adminAuthService.js';

// Website admin dashboard API: sign-in, team logins and SEO.
const router = Router();

const adminsOnly = requireAdminSession('ADMIN');
const seoEditors = requireAdminSession('ADMIN', 'SEO');

// Slow down password guessing: 10 failed attempts per 15 minutes per IP.
router.post(
  '/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, skipSuccessfulRequests: true }),
  [
    body('username').isString().withMessage('Enter your username').bail()
      .trim().isLength({ min: 1, max: 50 }).withMessage('Enter your username'),
    body('password').isString().withMessage('Enter your password').bail()
      .isLength({ min: 1, max: 200 }).withMessage('Enter your password')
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

router.get('/users', adminsOnly, admin.listUsers);
router.post(
  '/users',
  adminsOnly,
  [
    body('username').isString().trim().matches(/^[a-zA-Z0-9._-]{3,50}$/)
      .withMessage('Username: 3–50 letters, numbers, dots, dashes or underscores'),
    body('displayName').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Enter a name'),
    body('password').isString(),
    body('role').isIn(ROLES).withMessage('Choose a role')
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
    body('active').optional().isBoolean({ strict: true }),
    body('password').optional().isString()
  ],
  validateRequest,
  admin.updateUser
);

router.get('/seo', seoEditors, admin.listSeo);
router.get('/seo/images', seoEditors, admin.listImages);
router.put(
  '/seo/:page',
  seoEditors,
  [
    body('title').isString().trim().isLength({ min: 10, max: 120 }).withMessage('Title: 10–120 characters'),
    body('description').isString().trim().isLength({ min: 50, max: 300 }).withMessage('Description: 50–300 characters'),
    body('ogImage').optional({ values: 'falsy' }).isString().trim()
      .matches(/^(https:\/\/[^\s"<>]+|asset\/[^"<>]+\.(jpe?g|png|webp))$/i)
      .withMessage('Image must be one of the website pictures or an https:// link'),
    body('ogImageAlt').optional({ values: 'falsy' }).isString().trim().isLength({ max: 200 })
      .withMessage('Image description: at most 200 characters'),
    body('ogImageWidth').optional({ values: 'null' }).isInt({ min: 1, max: 10000 }).toInt(),
    body('ogImageHeight').optional({ values: 'null' }).isInt({ min: 1, max: 10000 }).toInt()
  ],
  validateRequest,
  admin.saveSeo
);

export default router;
