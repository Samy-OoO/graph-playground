import { describe, expect, it, vi } from 'vitest';
import { ApiRepository } from './apiRepository';
import { ConflictError } from './conflictError';
import { createDocument } from './convert';
import { createFakeGraphServer } from './fakeGraphServer';
import { MemoryRepository } from './memoryRepository';
import type { GraphRepository } from './repository';
import { UnauthorizedError } from './unauthorizedError';
import { findGraphsToUpload, uploadLocalGraphs } from './uploadLocalGraphs';

function makeDoc(id: string, name: string, when = '2026-10-31T09:00:00.000Z') {
    return createDocument(
        { directed: true, weighted: false, nodes: [{ id: 'a', x: 1, y: 1, label: 'A' }], edges: [] },
        name,
        id,
        new Date(when),
    );
}

async function deviceWith(...names: string[]) {
    const device = new MemoryRepository();
    for (const name of names) await device.save(makeDoc(`id-${name}`, name));
    return device;
}

// A repository that behaves like another one, except where a test says otherwise.
function behavingLike(base: GraphRepository, overrides: Partial<GraphRepository>): GraphRepository {
    return {
        list: () => base.list(),
        get: (id) => base.get(id),
        save: (document) => base.save(document),
        delete: (id) => base.delete(id),
        ...overrides,
    };
}

describe('findGraphsToUpload', () => {
    it('finds the graphs on this device that the account does not have', async () => {
        const device = await deviceWith('One', 'Two', 'Three');
        const account = new MemoryRepository();
        await account.save(makeDoc('id-Two', 'Two'));

        const found = await findGraphsToUpload(device, account);

        expect(found.map((graph) => graph.name).sort()).toEqual(['One', 'Three']);
    });

    it('does not ask the account anything when the device has no graphs', async () => {
        const account = new MemoryRepository();
        const list = vi.spyOn(account, 'list');

        expect(await findGraphsToUpload(new MemoryRepository(), account)).toEqual([]);
        expect(list).not.toHaveBeenCalled();
    });

    it('finds nothing when the account already has everything', async () => {
        const device = await deviceWith('One');
        const account = new MemoryRepository();
        await account.save(makeDoc('id-One', 'One'));

        expect(await findGraphsToUpload(device, account)).toEqual([]);
    });
});

describe('uploadLocalGraphs', () => {
    it('copies every graph into the account, keeping its id, name and times', async () => {
        const device = new MemoryRepository();
        await device.save(makeDoc('first', 'First', '2026-01-05T10:00:00.000Z'));
        await device.save(makeDoc('second', 'Second', '2026-02-06T11:00:00.000Z'));
        const account = new MemoryRepository();

        const report = await uploadLocalGraphs(device, account);

        expect(report).toEqual({ uploaded: 2, alreadyThere: 0, failed: [] });
        expect(await account.get('first')).toEqual(await device.get('first'));
        expect(await account.get('second')).toEqual(await device.get('second'));
    });

    it('leaves the copies on this device alone', async () => {
        const device = await deviceWith('Keep me');
        await uploadLocalGraphs(device, new MemoryRepository());
        expect(await device.get('id-Keep me')).not.toBeNull();
    });

    it('makes no duplicates when it is run again', async () => {
        const device = await deviceWith('One', 'Two');
        const account = new MemoryRepository();

        await uploadLocalGraphs(device, account);
        const second = await uploadLocalGraphs(device, account);

        expect(second).toEqual({ uploaded: 0, alreadyThere: 0, failed: [] });
        expect(await account.list()).toHaveLength(2);
    });

    it('does nothing at all when the device has no graphs', async () => {
        const account = new MemoryRepository();
        const save = vi.spyOn(account, 'save');

        expect(await uploadLocalGraphs(new MemoryRepository(), account)).toEqual({ uploaded: 0, alreadyThere: 0, failed: [] });
        expect(save).not.toHaveBeenCalled();
    });

    it('never overwrites a graph the account already has, even if this device has a newer copy', async () => {
        const device = new MemoryRepository();
        await device.save(makeDoc('shared', 'Edited on the device', '2026-12-01T09:00:00.000Z'));
        const account = new MemoryRepository();
        await account.save(makeDoc('shared', 'Already in the account', '2026-10-01T09:00:00.000Z'));

        await uploadLocalGraphs(device, account);

        expect((await account.get('shared'))?.name).toBe('Already in the account');
    });

    it('carries on past a graph that cannot be uploaded, and reports it by name', async () => {
        const device = await deviceWith('Fine', 'Broken', 'Also fine');
        const account = new MemoryRepository();
        const flaky = behavingLike(account, {
            save: async (document) => {
                if (document.name === 'Broken') throw new Error('The graph is not valid.');
                await account.save(document);
            },
        });

        const report = await uploadLocalGraphs(device, flaky);

        expect(report.uploaded).toBe(2);
        expect(report.failed).toEqual([{ name: 'Broken', message: 'The graph is not valid.' }]);
        expect((await account.list()).map((graph) => graph.name).sort()).toEqual(['Also fine', 'Fine']);
    });

    it('gives a plain message for a problem that is not an Error', async () => {
        const device = await deviceWith('Odd');
        const flaky = behavingLike(new MemoryRepository(), {
            save: () => Promise.reject('just a string'),
        });

        const report = await uploadLocalGraphs(device, flaky);

        expect(report.failed).toEqual([{ name: 'Odd', message: 'An unknown problem came up.' }]);
    });

    it('stops at once when the session has ended, instead of failing every graph one by one', async () => {
        const device = await deviceWith('One', 'Two', 'Three');
        const save = vi.fn().mockRejectedValue(new UnauthorizedError());
        const account = behavingLike(new MemoryRepository(), { save });

        await expect(uploadLocalGraphs(device, account)).rejects.toBeInstanceOf(UnauthorizedError);
        expect(save).toHaveBeenCalledTimes(1);
    });

    it('skips a graph that was removed from the device while the upload was running', async () => {
        const device = await deviceWith('Stays', 'Vanishes');
        const disappearing = behavingLike(device, {
            get: async (id) => (id === 'id-Vanishes' ? null : device.get(id)),
        });
        const account = new MemoryRepository();

        const report = await uploadLocalGraphs(disappearing, account);

        expect(report).toEqual({ uploaded: 1, alreadyThere: 0, failed: [] });
    });

    it('counts a graph as already there when the account got it a moment earlier', async () => {
        const device = await deviceWith('Raced');
        const account = behavingLike(new MemoryRepository(), {
            save: () => Promise.reject(new ConflictError(makeDoc('id-Raced', 'Raced'))),
        });

        const report = await uploadLocalGraphs(device, account);

        expect(report).toEqual({ uploaded: 0, alreadyThere: 1, failed: [] });
    });

    describe('against the real server repository', () => {
        it('creates each graph on the server as a new graph with its own id', async () => {
            const server = createFakeGraphServer();
            const account = new ApiRepository('/api', server.fetchFn);
            const device = await deviceWith('One', 'Two');

            const report = await uploadLocalGraphs(device, account);

            expect(report.uploaded).toBe(2);
            expect([...server.stored.keys()].sort()).toEqual(['id-One', 'id-Two']);
            const puts = server.requests.filter((request) => request.method === 'PUT');
            expect(puts.map((request) => request.body?.revision)).toEqual([0, 0]);
        });

        it('leaves the server\'s graph as it is when it turns out to exist already (a stale view of the account)', async () => {
            const server = createFakeGraphServer();
            await new ApiRepository('/api', server.fetchFn).save(makeDoc('id-One', 'Already on the server'));
            // This repository has never seen that graph, and its list does not know about it yet either.
            const stale = behavingLike(new ApiRepository('/api', server.fetchFn), { list: async () => [] });
            const device = await deviceWith('One');

            const report = await uploadLocalGraphs(device, stale);

            expect(report).toEqual({ uploaded: 0, alreadyThere: 1, failed: [] });
            expect(server.stored.get('id-One')?.name).toBe('Already on the server');
        });

        it('reports a graph the server refuses, and still uploads the rest', async () => {
            const server = createFakeGraphServer();
            const device = await deviceWith('Good', 'Refused');
            // The first request is the list; the answer to the second request (the first save) is a refusal.
            let calls = 0;
            const original = server.fetchFn;
            const wrapped: typeof fetch = async (input, init) => {
                calls += 1;
                if (calls === 2) return new Response(JSON.stringify({ error: 'The graph is not valid.' }), { status: 400 });
                return original(input, init);
            };
            const refusing = new ApiRepository('/api', wrapped);

            const report = await uploadLocalGraphs(device, refusing);

            expect(report.uploaded).toBe(1);
            expect(report.failed).toHaveLength(1);
            expect(report.failed[0].message).toBe('The graph is not valid.');
        });
    });
});