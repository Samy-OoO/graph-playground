// Links to shared graphs look like  https://your-site/g/AbC123xyz...  ("g" for graph).
// This is the one place that knows that shape, for building a link and for reading one back.

// The same letters the server hands out: letters, digits, "-" and "_".
const SLUG_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;

export function shareLink(slug: string, origin: string): string {
    return `${origin}/g/${slug}`;
}

// The link's code from the address in the browser, or null when the address is not a shared-graph link.
export function parseSharedSlug(pathname: string): string | null {
    const match = /^\/g\/([^/]+)\/?$/.exec(pathname);
    if (!match) return null;
    return SLUG_FORMAT.test(match[1]) ? match[1] : null;
}