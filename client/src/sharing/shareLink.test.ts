import { describe, expect, it } from 'vitest';
import { parseSharedSlug, shareLink } from './shareLink';

const slug = 'AbCdEfGh12345678';

describe('shareLink', () => {
    it('builds the address people open', () => {
        expect(shareLink(slug, 'https://graphs.example.com')).toBe(`https://graphs.example.com/g/${slug}`);
    });

    it('builds an address that parseSharedSlug reads back', () => {
        const link = shareLink(slug, 'http://localhost:5173');
        expect(parseSharedSlug(new URL(link).pathname)).toBe(slug);
    });
});

describe('parseSharedSlug', () => {
    it('reads the code from a share address', () => {
        expect(parseSharedSlug(`/g/${slug}`)).toBe(slug);
    });

    it('allows a trailing slash', () => {
        expect(parseSharedSlug(`/g/${slug}/`)).toBe(slug);
    });

    it('accepts dashes and underscores, which the server also uses', () => {
        expect(parseSharedSlug('/g/ab-cd_ef-gh_12345')).toBe('ab-cd_ef-gh_12345');
    });

    it.each([
        ['the plain page', '/'],
        ['no code at all', '/g'],
        ['an empty code', '/g/'],
        ['a code that is too short', '/g/short'],
        ['a code that is too long', `/g/${'x'.repeat(65)}`],
        ['a different first part', `/graph/${slug}`],
        ['more path after the code', `/g/${slug}/extra`],
        ['characters that are not allowed', '/g/has%20spaces%20in%20it!!'],
        ['an API address', `/api/shared/${slug}`],
    ])('returns null for %s', (_name, pathname) => {
        expect(parseSharedSlug(pathname)).toBeNull();
    });
});