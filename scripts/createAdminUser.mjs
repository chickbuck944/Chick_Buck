import 'dotenv/config';
import { createInterface } from 'node:readline/promises';
import pool from '../backend/config/db.js';
import { createUser, findUserForLogin, updateUser } from '../backend/repositories/adminRepository.js';
import { hashPassword, passwordProblem } from '../backend/services/adminAuthService.js';

// Creates the first admin login for the website dashboard, or resets the
// password of an existing one. Run: npm run admin:create
const prompt = createInterface({ input: process.stdin, output: process.stdout });

try {
  const username = (await prompt.question('Username: ')).trim();
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(username)) throw new Error('Username: 3–50 letters, numbers, dots, dashes or underscores');
  const displayName = (await prompt.question('Full name: ')).trim() || username;
  const password = await prompt.question('Password (at least 8 characters): ');
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);

  const existing = await findUserForLogin(username);
  const passwordHash = await hashPassword(password);
  if (existing) {
    await updateUser(existing.id, { passwordHash, role: 'ADMIN', active: true, outletId: null });
    console.log(`Updated "${existing.username}": password reset and admin access turned on.`);
  } else {
    await createUser({ username, displayName, passwordHash, role: 'ADMIN' });
    console.log(`Admin "${username}" created. Sign in at /admin/`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  prompt.close();
  await pool.end();
}
