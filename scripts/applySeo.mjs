import 'dotenv/config';
import pool from '../backend/config/db.js';
import { listSeoPages, markSeoApplied } from '../backend/repositories/adminRepository.js';
import { applySeoToPage, isSeoPage } from '../backend/services/seoService.js';

// Copies the SEO text saved in the admin dashboard into the website's HTML
// files. Review the changes with `git diff`, then commit and push so Vercel
// publishes them. Run: npm run seo:apply
try {
  const waiting = (await listSeoPages()).filter((row) => !row.applied_at && isSeoPage(row.page));
  if (!waiting.length) console.log('No SEO changes are waiting.');
  for (const row of waiting) {
    await applySeoToPage({
      page: row.page,
      title: row.title,
      description: row.description,
      ogImage: row.og_image,
      ogImageAlt: row.og_image_alt,
      ogImageWidth: row.og_image_width,
      ogImageHeight: row.og_image_height
    });
    await markSeoApplied(row.page);
    console.log(`Updated ${row.page} (saved by ${row.updated_by || 'unknown'})`);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
