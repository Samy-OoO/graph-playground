import request from 'supertest';
import { LIMITS } from '@graph-playground/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../test/createTestApp';

const graph = {
    directed: false,
    weighted: false,
    nodes: [
        { id: 'a', x: 0, y: 0, label: 'A' },
        { id: 'b', x: 100, y: 0, label: 'B' },
    ],
    edges: [{ id: 'e1', source: 'a', destination: 'b' }],
};

const stamps = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const body = (overrides: Record<string, unknown> = {}) => ({ name: 'Triangle', graph, ...stamps, revision: 0, ...overrides });
const ann = { email: 'ann@example.com', password: 'a long password' };

describe('sharing routes', () => {
    let testApp: ReturnType<typeof createTestApp>;
    afterEach(() => testApp.close());

    describe('switching a link on and off (as the signed-in owner)', () => {
        async function withSavedGraph() {
            testApp = createTestApp();
            await request(testApp.app).put('/api/graphs/g1').send(body()).expect(201);
        }

        it('says a graph is not shared until it is', async () => {
            await withSavedGraph();
            const response = await request(testApp.app).get('/api/graphs/g1/share');
            expect(response.status).toBe(200);
            expect(response.body).toEqual({ shared: false, slug: null });
        });

        it('turns the link on, and keeps giving the same one', async () => {
            await withSavedGraph();
            const first = await request(testApp.app).post('/api/graphs/g1/share');
            const second = await request(testApp.app).post('/api/graphs/g1/share');

            expect(first.status).toBe(200);
            expect(first.body.shared).toBe(true);
            expect(first.body.slug).toMatch(/^[A-Za-z0-9_-]{16}$/);
            expect(second.body).toEqual(first.body);
            expect((await request(testApp.app).get('/api/graphs/g1/share')).body).toEqual(first.body);
        });

        it('turns the link off for good', async () => {
            await withSavedGraph();
            const { slug } = (await request(testApp.app).post('/api/graphs/g1/share')).body;

            const off = await request(testApp.app).delete('/api/graphs/g1/share');

            expect(off.status).toBe(200);
            expect(off.body).toEqual({ shared: false, slug: null });
            expect((await request(testApp.app).get(`/api/shared/${slug}`)).status).toBe(404);
        });

        it('answers 404 for a graph that does not exist', async () => {
            await withSavedGraph();
            expect((await request(testApp.app).get('/api/graphs/nope/share')).status).toBe(404);
            expect((await request(testApp.app).post('/api/graphs/nope/share')).status).toBe(404);
            expect((await request(testApp.app).delete('/api/graphs/nope/share')).status).toBe(404);
        });

        it('answers 404, and changes nothing, for somebody else\'s graph', async () => {
            await withSavedGraph();
            await testApp.graphs.save(testApp.otherId, { id: 'theirs', name: 'Theirs', graph, ...stamps }, 0);

            expect((await request(testApp.app).get('/api/graphs/theirs/share')).status).toBe(404);
            expect((await request(testApp.app).post('/api/graphs/theirs/share')).status).toBe(404);
            expect((await request(testApp.app).delete('/api/graphs/theirs/share')).status).toBe(404);
            expect(await testApp.graphs.getShareStatus(testApp.otherId, 'theirs')).toEqual({ shared: false, slug: null });
        });

        it('does not make the owner\'s next save a conflict', async () => {
            await withSavedGraph();
            await request(testApp.app).post('/api/graphs/g1/share');

            const response = await request(testApp.app).put('/api/graphs/g1').send(body({ name: 'Renamed', revision: 1 }));

            expect(response.status).toBe(200);
        });
    });

    describe('opening a shared graph (anybody, no sign-in)', () => {
        async function shared() {
            testApp = createTestApp({ realAuthentication: true });
            await testApp.graphs.save(testApp.otherId, { id: 'theirs', name: 'Shared triangle', graph, ...stamps }, 0);
            return (await testApp.graphs.setSharing(testApp.otherId, 'theirs', true))!.slug!;
        }

        it('shows the graph to somebody who is not signed in', async () => {
            const slug = await shared();

            const response = await request(testApp.app).get(`/api/shared/${slug}`);

            expect(response.status).toBe(200);
            expect(response.body.name).toBe('Shared triangle');
            expect(response.body.graph).toEqual(graph);
        });

        it('shows nothing that points back to the owner', async () => {
            const slug = await shared();
            const response = await request(testApp.app).get(`/api/shared/${slug}`);

            expect(Object.keys(response.body).sort()).toEqual(['createdAt', 'graph', 'name', 'schemaVersion', 'slug', 'updatedAt']);
            expect(JSON.stringify(response.body)).not.toContain(testApp.otherId);
            expect(JSON.stringify(response.body)).not.toContain('other@example.com');
        });

        it('forbids anybody from keeping a copy of the answer, so a turned-off link stops working at once', async () => {
            const slug = await shared();
            const response = await request(testApp.app).get(`/api/shared/${slug}`);
            expect(response.headers['cache-control']).toBe('no-store');
        });

        it('answers 404 for links that do not exist, or are the wrong shape', async () => {
            await shared();
            for (const slug of ['AAAAAAAAAAAAAAAA', 'short', 'has%20spaces%20in%20it%20!', 'x'.repeat(200)]) {
                const response = await request(testApp.app).get(`/api/shared/${slug}`);
                expect(response.status, slug).toBe(404);
                expect(response.body.error).toMatch(/does not work/);
            }
        });

        it('stops answering when too many requests come from one address', async () => {
            testApp = createTestApp({ realAuthentication: true, sharedRateLimit: { windowMs: 60_000, limit: 3 } });
            for (let attempt = 0; attempt < 3; attempt += 1) {
                expect((await request(testApp.app).get('/api/shared/AAAAAAAAAAAAAAAA')).status).toBe(404);
            }
            const blocked = await request(testApp.app).get('/api/shared/AAAAAAAAAAAAAAAA');
            expect(blocked.status).toBe(429);
        });
    });

    describe('copying a shared graph into your account (fork)', () => {
        async function sharedAndSignedIn() {
            testApp = createTestApp({ realAuthentication: true });
            await testApp.graphs.save(testApp.otherId, { id: 'theirs', name: 'Shared triangle', graph, ...stamps }, 0);
            const slug = (await testApp.graphs.setSharing(testApp.otherId, 'theirs', true))!.slug!;
            const agent = request.agent(testApp.app);
            await agent.post('/api/auth/register').send(ann).expect(201);
            return { slug, agent };
        }

        it('needs somebody to be signed in', async () => {
            const { slug } = await sharedAndSignedIn();
            const response = await request(testApp.app).post(`/api/shared/${slug}/fork`);
            expect(response.status).toBe(401);
            expect(await testApp.graphs.list(testApp.otherId)).toHaveLength(1);
        });

        it('puts a copy in the signed-in user\'s account and answers 201 with it', async () => {
            const { slug, agent } = await sharedAndSignedIn();

            const response = await agent.post(`/api/shared/${slug}/fork`);

            expect(response.status).toBe(201);
            expect(response.body.id).not.toBe('theirs');
            expect(response.body.name).toBe('Shared triangle');
            expect(response.body.revision).toBe(1);
            const mine = await agent.get('/api/graphs');
            expect(mine.body.map((g: { id: string }) => g.id)).toEqual([response.body.id]);
        });

        it('does not touch the original owner\'s graphs', async () => {
            const { slug, agent } = await sharedAndSignedIn();
            await agent.post(`/api/shared/${slug}/fork`);

            const theirs = await testApp.graphs.list(testApp.otherId);
            expect(theirs.map((g) => g.id)).toEqual(['theirs']);
            expect(theirs[0].revision).toBe(1);
        });

        it('cannot be tricked into putting the copy in somebody else\'s account', async () => {
            const { slug, agent } = await sharedAndSignedIn();

            await agent.post(`/api/shared/${slug}/fork`).send({ ownerId: testApp.myId, owner: testApp.otherId });

            expect(await testApp.graphs.list(testApp.myId)).toHaveLength(0);
            expect(await testApp.graphs.list(testApp.otherId)).toHaveLength(1);
        });

        it('answers 404 for a link that was turned off', async () => {
            const { slug, agent } = await sharedAndSignedIn();
            await testApp.graphs.setSharing(testApp.otherId, 'theirs', false);

            expect((await agent.post(`/api/shared/${slug}/fork`)).status).toBe(404);
        });

        it('answers 403 once the account is full', async () => {
            const { slug, agent } = await sharedAndSignedIn();
            for (let index = 0; index < LIMITS.maxGraphsPerUser; index += 1) {
                await agent.put(`/api/graphs/filler-${index}`).send(body({ name: `Filler ${index}` })).expect(201);
            }

            const response = await agent.post(`/api/shared/${slug}/fork`);

            expect(response.status).toBe(403);
            expect(response.body.error).toMatch(/limit/);
        });
    });

    describe('the limit on graphs per account, when saving', () => {
        it('answers 403 with a message that says what to do', async () => {
            testApp = createTestApp();
            for (let index = 0; index < LIMITS.maxGraphsPerUser; index += 1) {
                await request(testApp.app).put(`/api/graphs/filler-${index}`).send(body({ name: `Filler ${index}` })).expect(201);
            }

            const response = await request(testApp.app).put('/api/graphs/one-more').send(body());

            expect(response.status).toBe(403);
            expect(response.body.error).toBe(`You have reached the limit of ${LIMITS.maxGraphsPerUser} graphs. Delete some to save more.`);
        });
    });

    describe('protecting the owner\'s routes', () => {
        it('turns away the share routes when nobody is signed in', async () => {
            testApp = createTestApp({ realAuthentication: true });
            expect((await request(testApp.app).get('/api/graphs/g1/share')).status).toBe(401);
            expect((await request(testApp.app).post('/api/graphs/g1/share')).status).toBe(401);
            expect((await request(testApp.app).delete('/api/graphs/g1/share')).status).toBe(401);
        });
    });
});