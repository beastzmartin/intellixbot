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
