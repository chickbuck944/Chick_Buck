// Page text editing for the website dashboard. Finds the plain-text pieces
// of a page (headings, paragraphs, links, buttons…) in the HTML source, marks
// them for the in-page editor, and writes edited text back.
// Files starting with "_" in /api are not public addresses on Vercel.

// Only elements whose content is plain text (no tags inside) are editable,
// so editing can never break the page layout.
const EDITABLE = /<(h[1-6]|p|a|button|li|figcaption|blockquote|label|strong|span|small|em|b|td|th|dt|dd)\b([^>]*)>([^<]*[A-Za-z0-9\u0080-￿][^<]*)<\/\1>/gi;

// Blank out parts that never show as page text, keeping every position the
// same so matches still point at the right place in the real file.
const mask = (html) => html
  .replace(/<(script|style|head|noscript|svg|template|textarea)\b[\s\S]*?<\/\1>/gi, (m) => ' '.repeat(m.length))
  .replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rarr: '→', larr: '←', mdash: '—', ndash: '–', hellip: '…', copy: '©', reg: '®', trade: '™', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', middot: '·', bull: '•', times: '×' };

export const decodeText = (text) => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code) => {
  if (code[0] === '#') {
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : whole;
  }
  return ENTITIES[code.toLowerCase()] ?? whole;
});

const encodeText = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Spaces and line breaks in HTML source show as single spaces on the page.
export const normalize = (text) => text.replace(/[\s ]+/g, ' ').trim();

export const listEditable = (html) => [...mask(html).matchAll(EDITABLE)].map((match, id) => {
  const openLength = match[0].indexOf('>') + 1;
  const innerStart = match.index + openLength;
  const innerEnd = innerStart + match[3].length;
  return {
    id,
    tag: match[1].toLowerCase(),
    tagStart: match.index,
    innerStart,
    innerEnd,
    text: decodeText(html.slice(innerStart, innerEnd))
  };
});

// The page as the editor shows it: every editable piece gets a numbered
// data-cb-edit attribute. The editor frame shares the dashboard's address,
// so the page's pictures and styles load from the same website.
export const markForEditor = (html) => {
  const items = listEditable(html);
  let out = html;
  for (const item of [...items].reverse()) {
    const insertAt = item.tagStart + 1 + item.tag.length;
    out = `${out.slice(0, insertAt)} data-cb-edit="${item.id}"${out.slice(insertAt)}`;
  }
  return { html: out, texts: Object.fromEntries(items.map((item) => [item.id, normalize(item.text)])) };
};

// Writes edited text into the page. Each edit names the piece (id) and the
// text it had when the editor opened, so a page changed in the meantime is
// never overwritten by mistake.
export const applyTextEdits = (html, edits) => {
  const items = listEditable(html);
  const changes = edits.map((edit) => {
    const item = items[edit.id];
    if (!item || normalize(item.text) !== normalize(edit.original)) {
      throw Object.assign(new Error('This page was changed by someone else. Reload it and make your changes again.'), { status: 409 });
    }
    return { item, text: normalize(edit.text) };
  }).filter(({ item, text }) => text !== normalize(item.text));

  let out = html;
  for (const { item, text } of changes.sort((a, b) => b.item.innerStart - a.item.innerStart)) {
    const inner = html.slice(item.innerStart, item.innerEnd);
    const lead = inner.match(/^\s*/)[0];
    const trail = inner.match(/\s*$/)[0];
    out = `${out.slice(0, item.innerStart)}${lead}${encodeText(text)}${trail}${out.slice(item.innerEnd)}`;
  }
  return { html: out, changed: changes.length };
};

export const validateTextEdits = (body) => {
  const edits = body?.edits;
  if (!Array.isArray(edits) || !edits.length) return { error: 'No changes to save' };
  if (edits.length > 300) return { error: 'Too many changes at once' };
  for (const edit of edits) {
    if (!Number.isInteger(edit?.id) || edit.id < 0 || typeof edit.original !== 'string' || typeof edit.text !== 'string') {
      return { error: 'Invalid change' };
    }
    if (!normalize(edit.text)) return { error: 'Text cannot be empty. Type something, or undo the change.' };
    if (edit.text.length > 2000) return { error: 'One of the texts is too long (2000 characters at most)' };
  }
  return { edits: edits.map(({ id, original, text }) => ({ id, original, text: text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '') })) };
};
