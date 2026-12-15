export type RichSegmentKind = 'text' | 'bold' | 'code' | 'link';

export interface RichSegment {
  kind: RichSegmentKind;
  text: string;
  /** Only set for links, and only ever an http(s) address. */
  href?: string;
}

/** Inline code, **bold**, then bare http(s) links. Order matters: code wins over everything inside it. */
const TOKEN = /`([^`\n]+)`|\*\*([^\n]+?)\*\*|(https?:\/\/[^\s<>"]+)/g;
/** Punctuation that usually ends a sentence rather than the address. */
const TRAILING = /[.,!?;:)\]}'،؛؟]+$/;

/** Splits message text into safe segments. Nothing here is ever HTML. */
export function parseRichText(input: string): RichSegment[] {
  const segments: RichSegment[] = [];
  let cursor = 0;

  const pushText = (text: string): void => {
    if (!text) {
      return;
    }
    const last = segments[segments.length - 1];
    if (last?.kind === 'text') {
      last.text += text;
    } else {
      segments.push({ kind: 'text', text });
    }
  };

  for (const match of input.matchAll(TOKEN)) {
    const index = match.index;
    pushText(input.slice(cursor, index));
    cursor = index + match[0].length;

    if (match[1] !== undefined) {
      segments.push({ kind: 'code', text: match[1] });
    } else if (match[2] !== undefined) {
      segments.push({ kind: 'bold', text: match[2] });
    } else {
      const url = match[3];
      const trimmed = url.replace(TRAILING, '');
      if (/^https?:\/\/[^/\s]/.test(trimmed)) {
        segments.push({ kind: 'link', text: trimmed, href: trimmed });
        pushText(url.slice(trimmed.length));
      } else {
        pushText(url);
      }
    }
  }
  pushText(input.slice(cursor));
  return segments;
}
