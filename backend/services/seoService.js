import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// The main website's pages that the SEO section can edit. KSA and UAE pages
// are separate sites and are not included.
export const SEO_PAGES = Object.freeze([
  { page: 'index.html', label: 'Home' },
  { page: 'mainmenu.html', label: 'Menu' },
  { page: 'order.html', label: 'Order online' },
  { page: 'about.html', label: 'About' },
  { page: 'contact.html', label: 'Contact' },
  { page: 'privacy.html', label: 'Privacy policy' },
  { page: 'terms.html', label: 'Terms' },
  { page: 'cookies.html', label: 'Cookies' }
]);

export const isSeoPage = (page) => SEO_PAGES.some((entry) => entry.page === page);

const decode = (value) => value
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const encode = (value) => String(value)
  .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const metaTagPattern = (attribute, key) =>
  new RegExp(`<meta\\b[^>]*\\b${attribute}\\s*=\\s*"${key.replace(/[.:]/g, '\\$&')}"[^>]*>`, 'i');

const readMeta = (html, attribute, key) => {
  const tag = html.match(metaTagPattern(attribute, key))?.[0];
  const content = tag?.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1];
  return content === undefined ? null : decode(content);
};

// Replaces the content of an existing meta tag, or adds the tag before
// </head> when the page does not have one yet.
const writeMeta = (html, attribute, key, value) => {
  const pattern = metaTagPattern(attribute, key);
  const replacement = `content="${encode(value)}"`;
  if (pattern.test(html)) {
    return html.replace(pattern, (tag) => (/\bcontent\s*=\s*"[^"]*"/i.test(tag)
      ? tag.replace(/\bcontent\s*=\s*"[^"]*"/i, replacement)
      : tag.replace(/<meta\b/i, `<meta ${replacement}`)));
  }
  return html.replace(/<\/head>/i, `<meta ${replacement} ${attribute}="${key}"/>\n</head>`);
};

const readPage = (page) => fs.readFile(path.join(projectRoot, page), 'utf8');

const SITE_URL = (process.env.SITE_URL || 'https://chickbuck.com').replace(/\/+$/, '');
const IMAGE_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

// Facebook and WhatsApp only read full image addresses, so a website path
// such as asset/image/x.jpg becomes https://chickbuck.com/asset/image/x.jpg.
export const absoluteImageUrl = (value) => {
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return value;
  return `${SITE_URL}/${value.replace(/^\/+/, '').split('/').map((part) => encodeURIComponent(decodeURIComponent(part))).join('/')}`;
};

export const imageTypeFor = (url) => IMAGE_TYPES[path.extname(new URL(url, SITE_URL).pathname).toLowerCase()] || null;

// Pictures in asset/image that can be used as a page's share image.
export const listSiteImages = async () => {
  const root = path.join(projectRoot, 'asset', 'image');
  const entries = await fs.readdir(root, { recursive: true, withFileTypes: true }).catch(() => []);
  const images = await Promise.all(entries
    .filter((entry) => entry.isFile() && IMAGE_TYPES[path.extname(entry.name).toLowerCase()])
    .map(async (entry) => {
      const fullPath = path.join(entry.parentPath || entry.path, entry.name);
      const { size } = await fs.stat(fullPath);
      return { path: path.relative(projectRoot, fullPath).split(path.sep).join('/'), bytes: size };
    }));
  return images.sort((a, b) => a.path.localeCompare(b.path));
};

// What each page says right now on the website files.
export const readLiveSeo = async (page) => {
  const html = await readPage(page);
  const number = (value) => (/^\d+$/.test(value || '') ? Number(value) : null);
  return {
    title: decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || ''),
    description: readMeta(html, 'name', 'description') || '',
    ogImage: readMeta(html, 'property', 'og:image') || '',
    ogImageAlt: readMeta(html, 'property', 'og:image:alt') || readMeta(html, 'name', 'twitter:image:alt') || '',
    ogImageWidth: number(readMeta(html, 'property', 'og:image:width')),
    ogImageHeight: number(readMeta(html, 'property', 'og:image:height')),
    ogImageType: readMeta(html, 'property', 'og:image:type') || ''
  };
};

// Writes saved SEO text into a page's HTML. The social sharing (Open Graph
// and Twitter) tags follow the page title, description and image.
export const applySeoToPage = async ({ page, title, description, ogImage, ogImageAlt, ogImageWidth, ogImageHeight }) => {
  if (!isSeoPage(page)) throw new Error(`Unknown page: ${page}`);
  let html = await readPage(page);
  html = /<title[^>]*>[\s\S]*?<\/title>/i.test(html)
    ? html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, `<title>${encode(title)}</title>`)
    : html.replace(/<\/head>/i, `<title>${encode(title)}</title>\n</head>`);
  html = writeMeta(html, 'name', 'description', description);
  html = writeMeta(html, 'property', 'og:title', title);
  html = writeMeta(html, 'property', 'og:description', description);
  html = writeMeta(html, 'name', 'twitter:title', title);
  html = writeMeta(html, 'name', 'twitter:description', description);
  if (ogImage) {
    const imageUrl = absoluteImageUrl(ogImage);
    const alt = ogImageAlt || title;
    html = writeMeta(html, 'property', 'og:image', imageUrl);
    html = writeMeta(html, 'property', 'og:image:alt', alt);
    const type = imageTypeFor(imageUrl);
    if (type) html = writeMeta(html, 'property', 'og:image:type', type);
    if (ogImageWidth && ogImageHeight) {
      html = writeMeta(html, 'property', 'og:image:width', String(ogImageWidth));
      html = writeMeta(html, 'property', 'og:image:height', String(ogImageHeight));
    } else {
      // Size unknown: drop the old picture's size rather than keep a wrong one.
      ['og:image:width', 'og:image:height'].forEach((key) => {
        html = html.replace(new RegExp(`[ \\t]*${metaTagPattern('property', key).source}[ \\t]*\\r?\\n?`, 'i'), '');
      });
    }
    html = writeMeta(html, 'name', 'twitter:card', 'summary_large_image');
    html = writeMeta(html, 'name', 'twitter:image', imageUrl);
    html = writeMeta(html, 'name', 'twitter:image:alt', alt);
  }
  await fs.writeFile(path.join(projectRoot, page), html, 'utf8');
};
