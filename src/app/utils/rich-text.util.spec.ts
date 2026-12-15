import { describe, expect, it } from 'vitest';
import { parseRichText } from './rich-text.util';

describe('parseRichText', () => {
  it('keeps plain text as one segment', () => {
    expect(parseRichText('أهلا بيك')).toEqual([{ kind: 'text', text: 'أهلا بيك' }]);
  });

  it('returns nothing for empty text', () => {
    expect(parseRichText('')).toEqual([]);
  });

  it('turns http and https addresses into links', () => {
    expect(parseRichText('شوف https://example.com/a?b=1 دلوقتي')).toEqual([
      { kind: 'text', text: 'شوف ' },
      { kind: 'link', text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' },
      { kind: 'text', text: ' دلوقتي' },
    ]);
  });

  it('leaves sentence punctuation out of the link', () => {
    expect(parseRichText('(http://example.com).')).toEqual([
      { kind: 'text', text: '(' },
      { kind: 'link', text: 'http://example.com', href: 'http://example.com' },
      { kind: 'text', text: ').' },
    ]);
  });

  it('does not link other schemes', () => {
    expect(parseRichText('javascript:alert(1)')).toEqual([
      { kind: 'text', text: 'javascript:alert(1)' },
    ]);
  });

  it('renders **bold**', () => {
    expect(parseRichText('ده **مهم** جدا')).toEqual([
      { kind: 'text', text: 'ده ' },
      { kind: 'bold', text: 'مهم' },
      { kind: 'text', text: ' جدا' },
    ]);
  });

  it('renders `code`', () => {
    expect(parseRichText('اكتب `npm test` وخلاص')).toEqual([
      { kind: 'text', text: 'اكتب ' },
      { kind: 'code', text: 'npm test' },
      { kind: 'text', text: ' وخلاص' },
    ]);
  });

  it('does not format inside code', () => {
    expect(parseRichText('`**x** https://a.com`')).toEqual([
      { kind: 'code', text: '**x** https://a.com' },
    ]);
  });

  it('keeps newlines in the text', () => {
    expect(parseRichText('سطر 1\nسطر 2')).toEqual([{ kind: 'text', text: 'سطر 1\nسطر 2' }]);
  });

  it('keeps <script> as plain text', () => {
    expect(parseRichText('<script>alert(1)</script>')).toEqual([
      { kind: 'text', text: '<script>alert(1)</script>' },
    ]);
  });

  it('keeps markup inside bold as plain text', () => {
    expect(parseRichText('**<img src=x onerror=alert(1)>**')).toEqual([
      { kind: 'bold', text: '<img src=x onerror=alert(1)>' },
    ]);
  });
});
