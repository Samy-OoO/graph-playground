import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS } from '@graph-playground/shared';
import { createDb } from '../db/connection';
import { users } from '../db/schema';
import { createGraphRepository } from './sqliteGraphRepository';
import type { GraphInput } from './types';

function makeInput(id: string, name: string, updatedAt = '2026-01-01T00:00:00.000Z', nodeCount = 2): GraphInput {
    const nodes = Array.from({ length: nodeCount }, (_, i) => ({ id: `n${i}`, x: i * 50, y: 0, label: `N${i}` }));
    const edges = nodeCount >= 2 ? [{ id: 'e0', source: 'n0', destination: 'n1' }] : [];
    return {
        id,
        name,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt,
        graph: { directed: false, weighted: false, nodes, edges },
    };
}

describe('sharing graphs by link', () => {
    let database: ReturnType<typeof createDb>;
    let repo: ReturnType<typeof createGraphRepository>;
    let alice: string;
    let bob: string;
    const copiedAt = '2026-06-06T12:00:00.000Z';

    beforeEach(() => {
        database = createDb(':memory:');
        repo = createGraphRepository(database.db, () => copiedAt);
        const [a, b] = database.db
            .insert(users)
            .values([
                { email: 'alice@example.com', passwordHash: 'x' },
                { email: 'bob@example.com', passwordHash: 'x' },
            ])
            .returning()
            .all();
        alice = a.id;
        bob = b.id;
    });
    afterEach(() => database.close());

    describe('turning the link on and off', () => {
        it('starts out not shared', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            expect(await repo.getShareStatus(alice, 'g1')).toEqual({ shared: false, slug: null });
        });

        it('makes a link that opens the graph for anybody', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);

            const status = await repo.setSharing(alice, 'g1', true);

            expect(status?.shared).toBe(true);
            expect(status?.slug).toMatch(/^[A-Za-z0-9_-]{16}$/);
            const shared = await repo.getShared(status!.slug!);
            expect(shared?.name).toBe('Triangle');
            expect(shared?.graph.nodes).toHaveLength(2);
        });

        it('gives the same link when asked again, so repeating the request is harmless', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const first = await repo.setSharing(alice, 'g1', true);
            const second = await repo.setSharing(alice, 'g1', true);
            expect(second).toEqual(first);
        });

        it('gives every graph a different link', async () => {
            await repo.save(alice, makeInput('g1', 'One'), 0);
            await repo.save(alice, makeInput('g2', 'Two'), 0);
            const links = new Set([
                (await repo.setSharing(alice, 'g1', true))?.slug,
                (await repo.setSharing(alice, 'g2', true))?.slug,
                (await repo.setSharing(bob, 'x', true))?.slug,
            ]);
            expect(links.has('undefined')).toBe(false);
            expect(links.size).toBe(3); // two real links, and one null for a graph bob does not have
        });

        it('does not touch the graph itself: the revision and updatedAt stay as they were', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle', '2026-02-02T00:00:00.000Z'), 0);

            await repo.setSharing(alice, 'g1', true);
            await repo.setSharing(alice, 'g1', false);

            const stored = await repo.get(alice, 'g1');
            expect(stored?.revision).toBe(1);
            expect(stored?.updatedAt).toBe('2026-02-02T00:00:00.000Z');
        });

        it('kills the link when sharing is turned off', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;

            const status = await repo.setSharing(alice, 'g1', false);

            expect(status).toEqual({ shared: false, slug: null });
            expect(await repo.getShared(slug)).toBeNull();
        });

        it('makes a different link when sharing is turned on again, and the old one stays dead', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const oldLink = (await repo.setSharing(alice, 'g1', true))!.slug!;
            await repo.setSharing(alice, 'g1', false);

            const newLink = (await repo.setSharing(alice, 'g1', true))!.slug!;

            expect(newLink).not.toBe(oldLink);
            expect(await repo.getShared(oldLink)).toBeNull();
            expect(await repo.getShared(newLink)).not.toBeNull();
        });

        it('ends the link when the graph is deleted', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;

            await repo.delete(alice, 'g1');

            expect(await repo.getShared(slug)).toBeNull();
        });
    });

    describe('who may do what', () => {
        it('lets only the owner see, switch on or switch off the link', async () => {
            await repo.save(alice, makeInput('g1', 'Private'), 0);

            expect(await repo.getShareStatus(bob, 'g1')).toBeNull();
            expect(await repo.setSharing(bob, 'g1', true)).toBeNull();
            expect(await repo.getShareStatus(alice, 'g1')).toEqual({ shared: false, slug: null });

            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;
            expect(await repo.setSharing(bob, 'g1', false)).toBeNull();
            expect(await repo.getShared(slug)).not.toBeNull();
        });

        it('says so for a graph that does not exist', async () => {
            expect(await repo.getShareStatus(alice, 'nope')).toBeNull();
            expect(await repo.setSharing(alice, 'nope', true)).toBeNull();
        });

        it('shows nothing for a link nobody made', async () => {
            expect(await repo.getShared('AAAAAAAAAAAAAAAA')).toBeNull();
        });

        it('gives viewers only the graph: nothing that points back to the account', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;

            const shared = await repo.getShared(slug);

            expect(Object.keys(shared!).sort()).toEqual(['createdAt', 'graph', 'name', 'schemaVersion', 'slug', 'updatedAt']);
            expect(JSON.stringify(shared)).not.toContain(alice);
        });

        it('shows the latest saved version, so edits reach everyone with the link', async () => {
            await repo.save(alice, makeInput('g1', 'Old name'), 0);
            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;

            await repo.save(alice, makeInput('g1', 'New name', '2026-03-03T00:00:00.000Z', 4), 1);

            const shared = await repo.getShared(slug);
            expect(shared?.name).toBe('New name');
            expect(shared?.graph.nodes).toHaveLength(4);
        });
    });

    describe('copying a shared graph (fork)', () => {
        async function sharedByAlice() {
            await repo.save(alice, makeInput('g1', 'Triangle', '2026-02-02T00:00:00.000Z', 3), 0);
            return (await repo.setSharing(alice, 'g1', true))!.slug!;
        }

        it('creates a new graph for the person copying it, with its own id', async () => {
            const slug = await sharedByAlice();

            const result = await repo.fork(bob, slug);

            expect(result.ok).toBe(true);
            if (!result.ok) return;
            expect(result.graph.id).not.toBe('g1');
            expect(result.graph.name).toBe('Triangle');
            expect(result.graph.graph.nodes).toHaveLength(3);
            expect(result.graph.revision).toBe(1);
            expect(result.graph.createdAt).toBe(copiedAt);
            expect(result.graph.updatedAt).toBe(copiedAt);
            expect(await repo.get(bob, result.graph.id)).toEqual(result.graph);
        });

        it('belongs to the person copying it, and is not shared itself', async () => {
            const slug = await sharedByAlice();
            const result = await repo.fork(bob, slug);
            if (!result.ok) throw new Error('fork failed');

            expect(await repo.get(alice, result.graph.id)).toBeNull();
            expect(await repo.getShareStatus(bob, result.graph.id)).toEqual({ shared: false, slug: null });
            expect((await repo.list(bob)).map((graph) => graph.id)).toEqual([result.graph.id]);
        });

        it('leaves the original alone, and later changes to either never reach the other', async () => {
            const slug = await sharedByAlice();
            const result = await repo.fork(bob, slug);
            if (!result.ok) throw new Error('fork failed');

            await repo.save(bob, makeInput(result.graph.id, 'Bob edited it', '2026-07-07T00:00:00.000Z', 5), 1);
            await repo.save(alice, makeInput('g1', 'Alice edited it', '2026-08-08T00:00:00.000Z', 6), 1);

            expect((await repo.get(alice, 'g1'))?.name).toBe('Alice edited it');
            expect((await repo.get(bob, result.graph.id))?.name).toBe('Bob edited it');
            expect((await repo.get(bob, result.graph.id))?.graph.nodes).toHaveLength(5);
        });

        it('works on your own shared graph too', async () => {
            const slug = await sharedByAlice();
            const result = await repo.fork(alice, slug);
            expect(result.ok).toBe(true);
            expect(await repo.list(alice)).toHaveLength(2);
        });

        it('makes a separate copy every time', async () => {
            const slug = await sharedByAlice();
            await repo.fork(bob, slug);
            await repo.fork(bob, slug);
            expect(await repo.list(bob)).toHaveLength(2);
        });

        it('finds nothing to copy for an unknown link, or one that was turned off', async () => {
            const slug = await sharedByAlice();
            await repo.setSharing(alice, 'g1', false);

            expect(await repo.fork(bob, slug)).toEqual({ ok: false, reason: 'not_found' });
            expect(await repo.fork(bob, 'AAAAAAAAAAAAAAAA')).toEqual({ ok: false, reason: 'not_found' });
            expect(await repo.list(bob)).toHaveLength(0);
        });
    });

    describe('the limit on graphs per account', () => {
        async function fillUp(owner: string) {
            for (let index = 0; index < LIMITS.maxGraphsPerUser; index += 1) {
                const result = await repo.save(owner, makeInput(`filler-${index}`, `Filler ${index}`, '2026-01-01T00:00:00.000Z', 1), 0);
                if (!result.ok) throw new Error(`could not fill up at ${index}`);
            }
        }

        it('refuses a new graph once the account is full', async () => {
            await fillUp(bob);
            const result = await repo.save(bob, makeInput('one-too-many', 'Too many'), 0);
            expect(result).toEqual({ ok: false, reason: 'limit_reached' });
        });

        it('still lets a full account change the graphs it has', async () => {
            await fillUp(bob);
            const result = await repo.save(bob, makeInput('filler-0', 'Renamed', '2026-09-09T00:00:00.000Z', 1), 1);
            expect(result.ok).toBe(true);
        });

        it('reports a conflict, not a limit, for a graph the full account already has', async () => {
            await fillUp(bob);
            const result = await repo.save(bob, makeInput('filler-0', 'Again'), 0);
            expect(result.ok).toBe(false);
            if (result.ok) return;
            expect(result.reason).toBe('conflict');
        });

        it('counts each account on its own', async () => {
            await fillUp(bob);
            const result = await repo.save(alice, makeInput('mine', 'Alice is fine'), 0);
            expect(result.ok).toBe(true);
        });

        it('refuses a copy too, so a link cannot be used to get past the limit', async () => {
            await repo.save(alice, makeInput('g1', 'Triangle'), 0);
            const slug = (await repo.setSharing(alice, 'g1', true))!.slug!;
            await fillUp(bob);

            expect(await repo.fork(bob, slug)).toEqual({ ok: false, reason: 'limit_reached' });
            expect(await repo.list(bob)).toHaveLength(LIMITS.maxGraphsPerUser);
        });
    });
});