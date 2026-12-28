import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedError } from '../persistence/unauthorizedError';
import { createSharingApi } from './sharingApi';

const graph = { directed: false, weighted: false, nodes: [{ id: 'a', x: 1, y: 2, label: 'A' }], edges: [] };
const slug = 'AbCdEfGh12345678';

function json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function apiAnswering(answer: Response | Error, onUnauthorized?: () => void) {
    const fetchFn = vi.fn<typeof fetch>(async () => {
        if (answer instanceof Error) throw answer;
        return answer;
    });
    return { api: createSharingApi('/api', fetchFn, onUnauthorized), fetchFn };
}

describe('createSharingApi', () => {
    describe('switching a link on and off', () => {
        it('asks whether a graph is shared', async () => {
            const { api, fetchFn } = apiAnswering(json(200, { shared: true, slug }));

            expect(await api.status('g1')).toEqual({ shared: true, slug });
            expect(fetchFn.mock.calls[0][0]).toBe('/api/graphs/g1/share');
            expect(fetchFn.mock.calls[0][1]).toBeUndefined();
        });

        it('turns the link on with a POST', async () => {
            const { api, fetchFn } = apiAnswering(json(200, { shared: true, slug }));

            expect(await api.enable('g1')).toEqual({ shared: true, slug });
            expect(fetchFn.mock.calls[0][1]?.method).toBe('POST');
        });

        it('turns the link off with a DELETE', async () => {
            const { api, fetchFn } = apiAnswering(json(200, { shared: false, slug: null }));

            expect(await api.disable('g1')).toEqual({ shared: false, slug: null });
            expect(fetchFn.mock.calls[0][1]?.method).toBe('DELETE');
        });

        it('encodes ids that contain special characters', async () => {
            const { api, fetchFn } = apiAnswering(json(200, { shared: false, slug: null }));
            await api.status('a/b ?c');
            expect(fetchFn.mock.calls[0][0]).toBe('/api/graphs/a%2Fb%20%3Fc/share');
        });

        it('explains that a graph must be saved to the account first', async () => {
            const { api } = apiAnswering(json(404, { error: 'Graph not found.' }));
            await expect(api.status('g1')).rejects.toThrow('This graph is not saved to your account yet.');
        });

        it('passes on the server\'s own message for other problems', async () => {
            const { api } = apiAnswering(json(500, { error: 'Something went wrong on the server.' }));
            await expect(api.enable('g1')).rejects.toThrow('Something went wrong on the server.');
        });

        it('refuses an answer that is not a share status', async () => {
            const { api } = apiAnswering(json(200, { hello: 'world' }));
            await expect(api.status('g1')).rejects.toThrow(/could not be read/);
        });
    });

    describe('opening a shared graph', () => {
        const body = { slug, name: 'Shared triangle', graph, schemaVersion: 1, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-02-02T00:00:00.000Z' };

        it('turns the answer into a graph document', async () => {
            const { api, fetchFn } = apiAnswering(json(200, body));

            const document = await api.getShared(slug);

            expect(fetchFn.mock.calls[0][0]).toBe(`/api/shared/${slug}`);
            expect(document?.name).toBe('Shared triangle');
            expect(document?.graph).toEqual(graph);
            expect(document?.updatedAt).toBe('2026-02-02T00:00:00.000Z');
        });

        it('returns null when the link does not work', async () => {
            const { api } = apiAnswering(json(404, { error: 'This link does not work.' }));
            expect(await api.getShared(slug)).toBeNull();
        });

        it('refuses a graph that breaks the rules', async () => {
            const broken = { ...body, graph: { ...graph, edges: [{ id: 'e', source: 'a', destination: 'ghost' }] } };
            const { api } = apiAnswering(json(200, broken));
            await expect(api.getShared(slug)).rejects.toThrow(/could not be read/);
        });

        it('explains when the server cannot be reached', async () => {
            const { api } = apiAnswering(new TypeError('Failed to fetch'));
            await expect(api.getShared(slug)).rejects.toThrow(/Could not reach the server/);
        });

        it('does not treat a missing login as a problem, because anybody may look', async () => {
            const onUnauthorized = vi.fn();
            const { api } = apiAnswering(json(200, body), onUnauthorized);
            await api.getShared(slug);
            expect(onUnauthorized).not.toHaveBeenCalled();
        });
    });

    describe('copying a shared graph', () => {
        const copy = { id: 'new-id', name: 'Shared triangle', graph, schemaVersion: 1, revision: 1, createdAt: '2026-06-06T12:00:00.000Z', updatedAt: '2026-06-06T12:00:00.000Z' };

        it('asks the server for a copy and returns it as a document with its new id', async () => {
            const { api, fetchFn } = apiAnswering(json(201, copy));

            const document = await api.fork(slug);

            expect(fetchFn.mock.calls[0][0]).toBe(`/api/shared/${slug}/fork`);
            expect(fetchFn.mock.calls[0][1]?.method).toBe('POST');
            expect(document.id).toBe('new-id');
            expect(document.name).toBe('Shared triangle');
        });

        it('explains that the link no longer works', async () => {
            const { api } = apiAnswering(json(404, { error: 'This link does not work.' }));
            await expect(api.fork(slug)).rejects.toThrow('This link does not work. The graph may no longer be shared.');
        });

        it('passes on the server\'s message when the account is full', async () => {
            const { api } = apiAnswering(json(403, { error: 'You have reached the limit of graphs. Delete some to save more.' }));
            await expect(api.fork(slug)).rejects.toThrow(/limit/);
        });
    });

    describe('when the session has ended', () => {
        it.each([
            ['status', (api: ReturnType<typeof createSharingApi>) => api.status('g1')],
            ['enable', (api: ReturnType<typeof createSharingApi>) => api.enable('g1')],
            ['disable', (api: ReturnType<typeof createSharingApi>) => api.disable('g1')],
            ['fork', (api: ReturnType<typeof createSharingApi>) => api.fork(slug)],
        ])('tells the app, and throws, from %s', async (_name, call) => {
            const onUnauthorized = vi.fn();
            const { api } = apiAnswering(json(401, { error: 'You need to sign in.' }), onUnauthorized);

            await expect(call(api)).rejects.toBeInstanceOf(UnauthorizedError);
            expect(onUnauthorized).toHaveBeenCalledTimes(1);
        });
    });
});