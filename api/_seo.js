// SEO helpers for the website dashboard: read and write a page's title,
// description and share-image tags. Files starting with "_" in /api are not
// public addresses on Vercel.

export const SITE_URL = (process.env.SITE_URL || 'https://chickbuck.com').replace(/\/+$/, '');

// The main website's pages the dashboard can edit (KSA and UAE are separate).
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

const IMAGE_TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
export const isImagePath = (path) => /\.(jpe?g|png|webp)$/i.test(path);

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
      ? tag.replace(/\bcontent\s*=\s*"[^"]*"/i, () => replacement)
      : tag.replace(/<meta\b/i, () => `<meta ${replacement}`)));
  }
  return html.replace(/<\/head>/i, () => `<meta ${replacement} ${attribute}="${key}"/>\n</head>`);
};

const removeMeta = (html, attribute, key) =>
  html.replace(new RegExp(`[ \\t]*${metaTagPattern(attribute, key).source}[ \\t]*\\r?\\n?`, 'i'), '');

// Facebook and WhatsApp only read full image addresses, so a website path
// such as asset/image/x.jpg becomes https://chickbuck.com/asset/image/x.jpg.
export const absoluteImageUrl = (value) => {
  if (!value) return '';
  if (/^https:\/\//i.test(value)) return value;
  return `${SITE_URL}/${value.replace(/^\/+/, '').split('/')
    .map((part) => encodeURIComponent(decodeURIComponent(part))).join('/')}`;
};

const imageTypeFor = (url) => IMAGE_TYPES[url.split(/[?#]/)[0].match(/\.([a-z]+)$/i)?.[1]?.toLowerCase()] || null;

export const readSeo = (html) => {
  const number = (value) => (/^\d+$/.test(value || '') ? Number(value) : null);
  return {
    title: decode(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.trim() || ''),
    description: readMeta(html, 'name', 'description') || '',
    ogImage: readMeta(html, 'property', 'og:image') || '',
    ogImageAlt: readMeta(html, 'property', 'og:image:alt') || readMeta(html, 'name', 'twitter:image:alt') || '',
    ogImageWidth: number(readMeta(html, 'property', 'og:image:width')),
    ogImageHeight: number(readMeta(html, 'property', 'og:image:height'))
  };
};

// Returns the page's HTML with the new SEO written in. The social sharing
// (Open Graph and Twitter) tags follow the title, description and image.
export const applySeo = (html, { title, description, ogImage, ogImageAlt, ogImageWidth, ogImageHeight }) => {
  let out = /<title[^>]*>[\s\S]*?<\/title>/i.test(html)
    ? html.replace(/<title[^>]*>[\s\S]*?<\/title>/i, () => `<title>${encode(title)}</title>`)
    : html.replace(/<\/head>/i, () => `<title>${encode(title)}</title>\n</head>`);
  out = writeMeta(out, 'name', 'description', description);
  out = writeMeta(out, 'property', 'og:title', title);
  out = writeMeta(out, 'property', 'og:description', description);
  out = writeMeta(out, 'name', 'twitter:title', title);
  out = writeMeta(out, 'name', 'twitter:description', description);

  if (ogImage) {
    const imageUrl = absoluteImageUrl(ogImage);
    const alt = ogImageAlt || title;
    out = writeMeta(out, 'property', 'og:image', imageUrl);
    out = writeMeta(out, 'property', 'og:image:alt', alt);
    const type = imageTypeFor(imageUrl);
    out = type ? writeMeta(out, 'property', 'og:image:type', type) : removeMeta(out, 'property', 'og:image:type');
    if (ogImageWidth && ogImageHeight) {
      out = writeMeta(out, 'property', 'og:image:width', String(ogImageWidth));
      out = writeMeta(out, 'property', 'og:image:height', String(ogImageHeight));
    } else {
      // Size unknown: drop the old picture's size rather than keep a wrong one.
      out = removeMeta(out, 'property', 'og:image:width');
      out = removeMeta(out, 'property', 'og:image:height');
    }
    out = writeMeta(out, 'name', 'twitter:card', 'summary_large_image');
    out = writeMeta(out, 'name', 'twitter:image', imageUrl);
    out = writeMeta(out, 'name', 'twitter:image:alt', alt);
  } else {
    ['og:image', 'og:image:alt', 'og:image:type', 'og:image:width', 'og:image:height']
      .forEach((key) => { out = removeMeta(out, 'property', key); });
    ['twitter:image', 'twitter:image:alt'].forEach((key) => { out = removeMeta(out, 'name', key); });
  }
  return out;
};

// Checks what the dashboard sends. Returns cleaned values, or a message.
export const validateSeoInput = (body) => {
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const size = (value) => (Number.isInteger(value) && value > 0 && value <= 10000 ? value : null);
  const input = {
    title: text(body?.title),
    description: text(body?.description),
    ogImage: text(body?.ogImage),
    ogImageAlt: text(body?.ogImageAlt),
    ogImageWidth: size(body?.ogImageWidth),
    ogImageHeight: size(body?.ogImageHeight)
  };
  if (input.title.length < 10 || input.title.length > 120) return { error: 'Page title: 10–120 characters' };
  if (input.description.length < 50 || input.description.length > 300) return { error: 'Description: 50–300 characters' };
  if (input.ogImageAlt.length > 200) return { error: 'Image description: at most 200 characters' };
  if (input.ogImage && !(/^https:\/\/[^\s"<>]+$/i.test(input.ogImage)
    || (/^asset\/image\/[^"<>]+$/i.test(input.ogImage) && isImagePath(input.ogImage) && !input.ogImage.includes('..')))) {
    return { error: 'Share image must be one of the website pictures or an https:// link' };
  }
  return { input };
};
