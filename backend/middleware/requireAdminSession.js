import { readSessionToken } from '../services/adminAuthService.js';
import { findUserById } from '../repositories/adminRepository.js';

// Checks the dashboard login token and, when roles are given, that the
// signed-in person has one of them. The user is loaded on every request so a
// deactivated account or a changed password ends existing sessions at once.
export const requireAdminSession = (...roles) => async (request, response, next) => {
  try {
    const header = request.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    const session = readSessionToken(token);
    if (!session) return response.status(401).json({ error: 'Please sign in again' });

    const user = await findUserById(session.sub);
    const passwordChangedAt = user ? Math.floor(new Date(user.password_changed_at).getTime() / 1000) : 0;
    if (!user || !user.active || session.iat < passwordChangedAt) {
      return response.status(401).json({ error: 'Please sign in again' });
    }
    if (roles.length && !roles.includes(user.role)) {
      return response.status(403).json({ error: 'Your account does not have access to this section' });
    }
    request.adminUser = user;
    return next();
  } catch (error) {
    return next(error);
  }
};
