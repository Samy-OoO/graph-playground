import { z } from 'zod';
import { UnauthorizedError } from '../persistence/unauthorizedError';
import { parseDocumentData, type GraphDocument } from '@graph-playground/shared';

export type ShareStatus = { shared: boolean; slug: string | null };

const shareStatusSchema = z.object({ shared: z.boolean(), slug: z.string().nullable() });

const UNREACHABLE = 'Could not reach the server. Check your connection and try again.';

const PLACEHOLDER_ID = 'shared-graph';

async function readError(response: Response): Promise<string> {
    try {
        const body = await response.json();
        if (typeof body?.error === 'string') return body.error;
    } 
    catch { }
    return `The server answered with an error (${response.status}).`;
}

// The routes for sharing: switching a link on and off (for the owner), opening a shared graph (for anybody),
// and copying one into your own account. Like the other API files, it is handed `fetch` so tests can use a fake.
export function createSharingApi(
    baseUrl = '/api', 
    fetchFn: typeof fetch = (input, init) => fetch(input, init), 
    onUnauthorized?: () => void,
) {
    async function send(path: string, init?: RequestInit): Promise<Response> {
        let response: Response;

        try {
            response = await fetchFn(`${baseUrl}${path}`, init);
        } catch (error) {
            throw new Error(UNREACHABLE, { cause: error });
        }

        // Only the routes that need a login can answer 401, and then the session has ended.
        if (response.status === 401) {
            onUnauthorized?.();
            throw new UnauthorizedError();
        }
        return response;
    }

    async function readStatus(response: Response): Promise<ShareStatus> {
        if (response.status === 404) throw new Error("This graph is not saved to your account yet.");
        if (!response.ok) throw new Error(await readError(response));
        const parsed = shareStatusSchema.safeParse(await response.json());
        if (!parsed.success) throw new Error("The server sent an answer that could not be read.");
        return parsed.data;
    }

    const graphPath = (id: string) => `/graphs/${encodeURIComponent(id)}/share`;

    return {
        // Is this graph of mine shared, and under which link?
        async status(id: string): Promise<ShareStatus> {
            return readStatus(await send(graphPath(id)));
        }, 

        // Turns the link on. Asking again gives the same link.
        async enable(id: string): Promise<ShareStatus> {
            return readStatus(await send(graphPath(id), { method: 'POST' }));
        }, 

        // Turns the link off for good. Sharing again makes a different link.
        async disable(id: string): Promise<ShareStatus> {
            return readStatus(await send(graphPath(id), { method: 'DELETE' }));
        }, 


        // The graph behind a link, or null when the link does not work (unknown, or sharing was turned off).
        async getShared(slug: string): Promise<GraphDocument | null> {
            const response = await send(`/shared/${encodeURIComponent(slug)}`);
            if (response.status === 404) return null;
            if (!response.ok) throw new Error(await readError(response));

            const parsed = parseDocumentData({ ...(await response.json()), id: PLACEHOLDER_ID });
            if (!parsed.ok) throw new Error(`The shared graph could not be read: ${parsed.errors.join('; ')}`);
            return parsed.document;
        }, 

        // Copies the shared graph into my account. The server decides who owns the copy: whoever is signed in.
        async fork(slug: string): Promise<GraphDocument> {
            const response = await send(`/shared/${encodeURIComponent(slug)}/fork`, { method: 'POST' });
            if (response.status === 404) throw new Error("This link does not work. The graph may no longer be shared.");
            if (!response.ok) throw new Error(await readError(response));

            const parsed = parseDocumentData(await response.json());
            if (!parsed.ok) throw new Error(`The copy could not be read: ${parsed.errors.join('; ')}`);
            return parsed.document;
        }, 
    };
}

export type SharingApi = ReturnType<typeof createSharingApi>;