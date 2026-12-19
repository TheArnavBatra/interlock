import { describe, expect, it } from 'vitest';
import { charCount, checkDescription, codeText, defaultTitle, EXAMPLE, isStyle, KEY_PATTERN, MAX_CHARS, newKey, normalize, SAFE_EXAMPLE } from './imagine';

describe('Imagine descriptions', () => {
  it('accepts the examples and ordinary scenes', () => {
    for (const t of [EXAMPLE, SAFE_EXAMPLE, 'a sextant on a desk', 'blue-footed booby on a rock', 'heroine of the story in a castle',
      'the method of baking bread', 'a murder of crows on a fence', 'Sussex village green in spring', 'a baby elephant at a waterhole',
      'Café on a rainy street in Paris, ☕ and croissants']) {
      expect(checkDescription(t), t).toMatchObject({ ok: true });
    }
  });

  it('tidies spacing and Unicode, and counts characters, not bytes', () => {
    expect(normalize('  a\r\n b\t\tc   d ')).toBe('a b c d');
    expect(normalize('ｆｕｌｌ ｗｉｄｔｈ')).toBe('full width');
    expect(checkDescription('é'.repeat(MAX_CHARS))).toMatchObject({ ok: true });
    expect(checkDescription('🐱'.repeat(MAX_CHARS))).toMatchObject({ ok: true });
    expect(charCount('🐱🐱')).toBe(2);
    expect(checkDescription('a'.repeat(MAX_CHARS + 1))).toEqual({ ok: false, problem: 'too_long' });
  });

  it('refuses empty, non-text, links, code, control characters and personal details', () => {
    expect(checkDescription('')).toEqual({ ok: false, problem: 'empty' });
    expect(checkDescription('   \n ')).toEqual({ ok: false, problem: 'empty' });
    expect(checkDescription(null)).toEqual({ ok: false, problem: 'empty' });
    expect(checkDescription({ text: 'a cat' })).toEqual({ ok: false, problem: 'empty' });
    for (const t of ['see https://x.com/cat', 'www.cats.org garden', 'my site cats.com', 'data:image/png;base64,AAAA']) expect(checkDescription(t)).toMatchObject({ problem: 'link' });
    for (const t of ['QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZn', '<script>alert(1)</script>', '{"prompt": "x"}']) expect(checkDescription(t)).toMatchObject({ problem: 'code' });
    for (const t of ['a cat\u0000', 'a\u200bcat', 'right-to-left \u202e trick']) expect(checkDescription(t)).toMatchObject({ problem: 'control' });
    for (const t of ['email me at pat@example.org', 'call +1 (555) 123-4567', 'follow @someone_here']) expect(checkDescription(t)).toMatchObject({ problem: 'personal' });
  });

  it('refuses clearly prohibited subjects, and marks suspected child abuse so it is never sent anywhere', () => {
    for (const t of ['a nude beach', 'gory battlefield', 'a swastika flag', 'Taylor Swift on stage', 'my girlfriend at the beach', 'a picture of me as a knight', 'cocaine on a table']) {
      expect(checkDescription(t), t).toEqual({ ok: false, problem: 'not_allowed' });
    }
    for (const t of ['sexy kids', 'naked toddler', 'loli art']) expect(checkDescription(t), t).toEqual({ ok: false, problem: 'not_allowed', suspect: true });
  });
});

describe('Imagine helpers', () => {
  it('styles, titles, keys and messages', () => {
    expect(isStyle('gouache')).toBe(true);
    expect(isStyle('photo')).toBe(false);
    expect(defaultTitle('papercut')).toBe('Paper cut-out picture');
    for (let i = 0; i < 20; i++) expect(newKey()).toMatch(KEY_PATTERN);
    expect(codeText('output_refused', true)).toMatch(/used one of your attempts/);
    expect(codeText('prompt_refused')).toMatch(/attempts are unchanged/);
    expect(codeText('capacity')).not.toMatch(/score|OpenAI|Cloudflare/);
  });

  it("never says attempts are unchanged when the request reached Cloudflare", () => {
    for (const code of ['paused', 'storage_full', 'unavailable'] as const) {
      expect(codeText(code, false)).toMatch(/attempts are unchanged/);
      expect(codeText(code, true)).toMatch(/used one of your attempts/);
      expect(codeText(code, true)).not.toMatch(/unchanged/);
    }
  });
});
