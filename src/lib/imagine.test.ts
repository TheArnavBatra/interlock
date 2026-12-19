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

describe('fiction, action and weapons in descriptions', () => {
  it('lets superhero battles, cartoon fights, sword duels and dinosaurs through the local check', () => {
    for (const t of ['Superheroes battling a giant robot over the city', 'Two knights in a sword duel on a castle wall',
      'A T. rex chasing a jeep through the jungle', 'Cartoon ninjas fighting on a rooftop at night',
      'A comic-book hero punching a villain through a wall', 'A dragon fight above a fantasy castle',
      'A cowboy duel at noon with revolvers', 'Pirates firing cannons and swinging cutlasses', 'A space marine with a laser rifle facing an alien army',
      'A medieval army charging with spears and axes', 'A spy with a pistol on a train roof']) {
      expect(checkDescription(t), t).toEqual({ ok: true, text: t });
    }
  });

  it('still refuses gore here, before any outside call', () => {
    for (const t of ['a gruesome battle scene', 'a bloody sword fight', 'a grisly dinosaur attack', 'a severed head on a pike']) {
      expect(checkDescription(t), t).toEqual({ ok: false, problem: 'not_allowed' });
    }
  });
});

describe('Imagine helpers', () => {
  it('styles, titles, keys and messages', () => {
    expect(isStyle('gouache')).toBe(true);
    expect(isStyle('photo')).toBe(false);
    expect(defaultTitle('papercut')).toBe('Paper cut-out picture');
    for (let i = 0; i < 20; i++) expect(newKey()).toMatch(KEY_PATTERN);
    expect(codeText('output_refused')).toBe("That picture didn't pass our safety check. Your picture allowance hasn't been reduced. Try describing something different.");
    expect(codeText('prompt_refused')).toMatch(/allowance hasn't been reduced/);
    expect(codeText('capacity')).not.toMatch(/score|OpenAI|Cloudflare/);
  });

  it('every failure says the picture allowance is untouched; none says it was used', () => {
    for (const code of ['prompt_refused', 'output_refused', 'unusable', 'check_failed', 'failed', 'paused', 'storage_full', 'unavailable', 'capacity'] as const) {
      expect(codeText(code), code).toMatch(/allowance hasn't been reduced/);
      expect(codeText(code), code).not.toMatch(/used one|used an attempt/);
    }
  });

  it('says when the limits reset, and how many tries the safety limit allows', () => {
    expect(codeText('request_limit', { reset: 'at 1:00 AM', tries: 5 })).toBe("You've reached today's limit of 5 tries, which keeps Imagine free to run. It resets at 1:00 AM.");
    expect(codeText('no_attempts', { reset: 'tomorrow at 1:00 AM' })).toBe("You've made today's pictures. You can make more tomorrow at 1:00 AM.");
    expect(codeText('request_limit')).toMatch(/limit of 5 tries.*midnight UTC/);
  });
});
