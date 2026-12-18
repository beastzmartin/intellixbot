/**
 * Strict allowlist HTML sanitizer for rich-text task descriptions.
 * Strips unsafe tags, event handlers, and dangerous URL protocols to prevent XSS.
 */
const ALLOWED_TAGS = new Set([
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'strike',
  'h1',
  'h2',
  'h3',
  'h4',
  'ul',
  'ol',
  'li',
  'blockquote',
  'code',
  'pre',
  'a',
  'span',
  'div',
]);

const STRIP_WITH_CONTENT_TAGS = new Set([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'textarea',
  'select',
  'button',
  'svg',
  'math',
  'noscript',
]);

const ALLOWED_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function sanitizeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim().replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!trimmed) return null;

  // Relative URLs starting with / or # are safe
  if (trimmed.startsWith('/') || trimmed.startsWith('#')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (ALLOWED_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeRichTextHtml(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';

  // Remove HTML comments
  let cleaned = input.replace(/<!--[\s\S]*?-->/g, '');

  // Strip dangerous tags AND their inner content
  for (const tag of STRIP_WITH_CONTENT_TAGS) {
    const blockRegex = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi');
    cleaned = cleaned.replace(blockRegex, '');
    const selfClosingRegex = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi');
    cleaned = cleaned.replace(selfClosingRegex, '');
  }

  // Filter remaining tags against allowlist and sanitize attributes
  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (fullMatch, rawTagName, rawAttrs) => {
    const tagName = String(rawTagName).toLowerCase();
    const isClosing = fullMatch.startsWith('</');

    if (!ALLOWED_TAGS.has(tagName)) {
      return '';
    }

    if (isClosing) {
      return `</${tagName}>`;
    }

    if (tagName === 'br') {
      return '<br />';
    }

    // Parse and validate safe attributes only
    const safeAttrs: string[] = [];
    const attrRegex = /([a-zA-Z0-9:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let attrMatch: RegExpExecArray | null;

    while ((attrMatch = attrRegex.exec(rawAttrs || '')) !== null) {
      const attrName = attrMatch[1].toLowerCase();
      const attrVal = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? '';

      // Block all event handlers (on*) and style/srcdoc/formaction
      if (attrName.startsWith('on') || attrName === 'style' || attrName === 'srcdoc') {
        continue;
      }

      if (tagName === 'a') {
        if (attrName === 'href') {
          const safeHref = sanitizeUrl(attrVal);
          if (safeHref) {
            const escaped = safeHref.replace(/"/g, '&quot;');
            safeAttrs.push(`href="${escaped}"`);
            safeAttrs.push('target="_blank"');
            safeAttrs.push('rel="noopener noreferrer nofollow"');
          }
        } else if (attrName === 'title') {
          safeAttrs.push(`title="${attrVal.replace(/"/g, '&quot;')}"`);
        }
      } else if (tagName === 'span') {
        if (attrName === 'data-mention-id' && /^[a-f0-9-]{36}$/i.test(attrVal)) {
          safeAttrs.push(`data-mention-id="${attrVal}"`);
        } else if (attrName === 'data-type' && attrVal === 'mention') {
          safeAttrs.push('data-type="mention"');
        } else if (attrName === 'class') {
          const safeClass = attrVal.replace(/[^a-zA-Z0-9_\-\s]/g, '').trim();
          if (safeClass) safeAttrs.push(`class="${safeClass}"`);
        }
      }
    }

    return safeAttrs.length > 0 ? `<${tagName} ${safeAttrs.join(' ')}>` : `<${tagName}>`;
  });

  return cleaned.trim();
}

export function extractPlainText(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function escapeHtmlText(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailUrl(rawUrl: unknown, fallback = ''): string {
  if (typeof rawUrl !== 'string') return fallback;
  const cleaned = rawUrl.trim().replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!cleaned) return fallback;
  // Allow relative single-slash app paths (disallow protocol-relative //evil.com)
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) {
    return cleaned;
  }
  try {
    const parsed = new URL(cleaned);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:' || proto === 'mailto:') {
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

export function sanitizeEmailImageUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const cleaned = rawUrl.trim().replace(/[\u0000-\u0020\u007f]+/g, '');
  if (!cleaned) return null;
  try {
    const parsed = new URL(cleaned);
    const proto = parsed.protocol.toLowerCase();
    if (proto === 'http:' || proto === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function sanitizeCssColor(rawColor: unknown, fallback = '#4f46e5'): string {
  if (typeof rawColor !== 'string') return fallback;
  const trimmed = rawColor.trim();
  if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed)) return trimmed;
  if (/^rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)$/.test(trimmed)) return trimmed;
  return fallback;
}

const EMAIL_ALLOWED_TAGS = new Set([
  ...ALLOWED_TAGS,
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'img',
  'hr',
  'small',
]);

const EMAIL_STRIP_WITH_CONTENT = new Set([
  ...STRIP_WITH_CONTENT_TAGS,
  'meta',
  'link',
  'base',
  'title',
  'head',
]);

const SAFE_EMAIL_STYLE_PROPS = new Set([
  'color',
  'background',
  'background-color',
  'font-family',
  'font-size',
  'font-weight',
  'line-height',
  'letter-spacing',
  'text-align',
  'text-decoration',
  'margin',
  'margin-top',
  'margin-bottom',
  'margin-left',
  'margin-right',
  'padding',
  'padding-top',
  'padding-bottom',
  'padding-left',
  'padding-right',
  'border',
  'border-top',
  'border-bottom',
  'border-left',
  'border-right',
  'border-radius',
  'max-width',
  'width',
  'height',
  'display',
  'vertical-align',
]);

function sanitizeEmailInlineStyle(rawStyle: string): string {
  const safeDecls: string[] = [];
  for (const decl of rawStyle.split(';')) {
    const colon = decl.indexOf(':');
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!SAFE_EMAIL_STYLE_PROPS.has(prop)) continue;
    if (/url\s*\(|expression\s*\(|behavior\s*:|-moz-binding|javascript:|vbscript:|data:|@import/i.test(val)) {
      continue;
    }
    if (!/^[a-zA-Z0-9\s#%(),.\-'"]+$/.test(val)) continue;
    safeDecls.push(`${prop}:${val.replace(/"/g, "'")}`);
  }
  return safeDecls.join(';');
}

/**
 * Sanitizes administrator-authored custom HTML email templates while preserving
 * email-layout markup (tables, safe inline styles, https images, safe links).
 */
export function sanitizeEmailTemplateHtml(input: string | null | undefined): string {
  if (!input || typeof input !== 'string') return '';
  let cleaned = input.replace(/<!--[\s\S]*?-->/g, '');
  for (const tag of EMAIL_STRIP_WITH_CONTENT) {
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'), '');
    cleaned = cleaned.replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }
  cleaned = cleaned.replace(/<\/?([a-zA-Z0-9-]+)([^>]*)>/g, (fullMatch, rawTag, rawAttrs) => {
    const tag = String(rawTag).toLowerCase();
    if (!EMAIL_ALLOWED_TAGS.has(tag)) return '';
    if (fullMatch.startsWith('</')) return `</${tag}>`;
    if (tag === 'br' || tag === 'hr') return `<${tag} />`;

    const attrs: string[] = [];
    const attrRegex = /([a-zA-Z0-9:-]+)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(rawAttrs || '')) !== null) {
      const name = m[1].toLowerCase();
      const val = m[2] ?? m[3] ?? m[4] ?? '';
      if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'xlink:href') {
        continue;
      }
      if (name === 'style') {
        const safeStyle = sanitizeEmailInlineStyle(val);
        if (safeStyle) attrs.push(`style="${escapeHtmlText(safeStyle)}"`);
      } else if (tag === 'a' && name === 'href') {
        const safeUrl = sanitizeEmailUrl(val);
        if (safeUrl) {
          attrs.push(`href="${escapeHtmlText(safeUrl)}"`);
          attrs.push('target="_blank"');
          attrs.push('rel="noopener noreferrer"');
        }
      } else if (tag === 'img' && name === 'src') {
        const safeSrc = sanitizeEmailImageUrl(val);
        if (safeSrc) attrs.push(`src="${escapeHtmlText(safeSrc)}"`);
      } else if (tag === 'img' && name === 'alt') {
        attrs.push(`alt="${escapeHtmlText(val)}"`);
      } else if (['width', 'height', 'cellpadding', 'cellspacing', 'border', 'align', 'valign', 'role'].includes(name)) {
        const safeToken = val.replace(/[^a-zA-Z0-9%_-]/g, '');
        if (safeToken) attrs.push(`${name}="${safeToken}"`);
      }
    }
    return attrs.length > 0 ? `<${tag} ${attrs.join(' ')}>` : `<${tag}>`;
  });
  return cleaned.trim();
}
