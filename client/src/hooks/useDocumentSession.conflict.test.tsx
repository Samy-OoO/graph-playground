// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiRepository } from '../persistence/apiRepository';
import { createDocument } from '../persistence/convert';
import { createDraft } from '../persistence/draft';
import { createFakeGraphServer } from '../persistence/fakeGraphServer';
import { MemoryDraftStore } from '../persistence/memoryDraftStore';
import { copyName } from '../persistence/session';
import { StorageProvider } from '../persistence/StorageProvider';
import { useDocumentSession } from './useDocumentSession';
import { useGraph } from './useGraph';

afterEach(cleanup);

const twoNodes = {
  directed: true,
  weighted: false,
  nodes: [
    { id: 'a', x: 10, y: 10, label: 'A' },
    { id: 'b', x: 50, y: 50, label: 'B' },
  ],
  edges: [{ id: 'e1', source: 'a', destination: 'b' }],
};
const movedNodes = { ...twoNodes, nodes: [{ ...twoNodes.nodes[0], x: 99 }, twoNodes.nodes[1]] };
const nineAm = new Date('2026-10-31T09:00:00.000Z');
const tenAm = new Date('2026-10-31T10:00:00.000Z');
const elevenAm = new Date('2026-10-31T11:00:00.000Z');

// Two tabs on the same account: the one under test, and "another tab" that changes the server behind its back.
async function setup() {
  const server = createFakeGraphServer();
  const otherTab = new ApiRepository('/api', server.fetchFn);
  const repository = new ApiRepository('/api', server.fetchFn);
  const drafts = new MemoryDraftStore();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <StorageProvider storage={{ repository, drafts, persistent: true }}>{children}</StorageProvider>
  );
  const hook = renderHook(
    () => {
      const graph = useGraph();
      const session = useDocumentSession(graph, { autosaveDelayMs: 100_000 });
      return { graph, session };
    },
    { wrapper },
  );

  // The graph exists on the server, and this tab has it open.
  await otherTab.save(createDocument(twoNodes, 'Road trip', 'g1', nineAm));
  await act(async () => {
    await hook.result.current.session.open('g1');
  });

  return { ...hook, server, otherTab, repository, drafts };
}

type Context = Awaited<ReturnType<typeof setup>>;

// This tab has unsaved changes, and meanwhile the other tab saved a different version.
async function intoConflict(context: Context) {
  act(() => context.result.current.graph.addNode(300, 300));
  await context.otherTab.save(createDocument(movedNodes, 'Changed elsewhere', 'g1', tenAm));
  let saved = true;
  await act(async () => {
    saved = await context.result.current.session.save();
  });
  return saved;
}

describe('a save that is refused because the graph changed somewhere else', () => {
  it('is not an error: the version that won is kept for the person to decide about', async () => {
    const context = await setup();

    const saved = await intoConflict(context);

    expect(saved).toBe(false);
    expect(context.result.current.session.conflict?.name).toBe('Changed elsewhere');
    expect(context.result.current.session.problem).toBeNull();
    expect(context.result.current.session.status).toBe('unsaved');
    expect(context.server.stored.get('g1')?.name).toBe('Changed elsewhere');
  });

  it('is not reported when the save works', async () => {
    const context = await setup();
    act(() => context.result.current.graph.addNode(300, 300));

    await act(async () => {
      await context.result.current.session.save();
    });

    expect(context.result.current.session.conflict).toBeNull();
    expect(context.result.current.session.status).toBe('saved');
  });

  describe('deciding later', () => {
    it('keeps the unsaved changes, and asks again on the next save', async () => {
      const context = await setup();
      await intoConflict(context);

      act(() => context.result.current.session.dismissConflict());
      expect(context.result.current.session.conflict).toBeNull();
      expect(context.result.current.session.dirty).toBe(true);

      await act(async () => {
        await context.result.current.session.save();
      });
      expect(context.result.current.session.conflict?.name).toBe('Changed elsewhere');
    });
  });

  describe('loading their version', () => {
    it('replaces what is on screen, and everything counts as saved again', async () => {
      const context = await setup();
      await intoConflict(context);

      let done = false;
      await act(async () => {
        done = await context.result.current.session.loadTheirs();
      });

      expect(done).toBe(true);
      expect(context.result.current.session.name).toBe('Changed elsewhere');
      expect(context.result.current.graph.data.nodes.map((node) => node.x)).toEqual([99, 50]);
      expect(context.result.current.session.dirty).toBe(false);
      expect(context.result.current.session.conflict).toBeNull();
    });

    it('throws away the draft of the unsaved changes', async () => {
      const context = await setup();
      await intoConflict(context);
      await context.drafts.save(createDraft(createDocument(twoNodes, 'Road trip', 'g1', elevenAm), null));

      await act(async () => {
        await context.result.current.session.loadTheirs();
      });

      expect(await context.drafts.get('g1')).toBeNull();
    });

    it('saves normally afterwards, because it now builds on the newest version', async () => {
      const context = await setup();
      await intoConflict(context);
      await act(async () => {
        await context.result.current.session.loadTheirs();
      });

      act(() => context.result.current.session.setName('Edited after loading'));
      await act(async () => {
        await context.result.current.session.save();
      });

      expect(context.server.stored.get('g1')?.name).toBe('Edited after loading');
      expect(context.result.current.session.conflict).toBeNull();
    });

    it('says so when the graph was deleted in the meantime, and leaves the screen as it is', async () => {
      const context = await setup();
      await intoConflict(context);
      context.server.stored.delete('g1');

      let done = true;
      await act(async () => {
        done = await context.result.current.session.loadTheirs();
      });

      expect(done).toBe(false);
      expect(context.result.current.session.problem).toMatch(/no longer exists/);
      expect(context.result.current.session.dirty).toBe(true);
    });
  });

  describe('replacing theirs with mine', () => {
    it('saves my version on top of theirs', async () => {
      const context = await setup();
      await intoConflict(context);

      let done = false;
      await act(async () => {
        done = await context.result.current.session.keepMine();
      });

      expect(done).toBe(true);
      expect(context.server.stored.get('g1')?.name).toBe('Road trip');
      expect(context.server.stored.get('g1')?.graph).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ x: 300 })]) });
      expect(context.server.stored.get('g1')?.revision).toBe(3);
      expect(context.result.current.session.conflict).toBeNull();
      expect(context.result.current.session.status).toBe('saved');
    });

    it('asks again, with the newer version, if the graph changed yet again meanwhile', async () => {
      const context = await setup();
      await intoConflict(context);
      // The other tab saves once more, in the moment between the question and the answer.
      const original = context.repository.get.bind(context.repository);
      context.repository.get = async (id: string) => {
        const result = await original(id);
        await context.otherTab.save(createDocument(movedNodes, 'Changed a second time', 'g1', elevenAm));
        return result;
      };

      let done = true;
      await act(async () => {
        done = await context.result.current.session.keepMine();
      });

      expect(done).toBe(false);
      expect(context.result.current.session.conflict?.name).toBe('Changed a second time');
      expect(context.server.stored.get('g1')?.name).toBe('Changed a second time');
    });

    it('recreates the graph when it was deleted elsewhere, because that is what was asked for', async () => {
      const context = await setup();
      await intoConflict(context);
      context.server.stored.delete('g1');

      await act(async () => {
        await context.result.current.session.keepMine();
      });

      expect(context.server.stored.get('g1')?.name).toBe('Road trip');
      expect(context.result.current.session.status).toBe('saved');
    });
  });

  describe('keeping both', () => {
    it('saves my version as a new graph and leaves theirs exactly as it is', async () => {
      const context = await setup();
      await intoConflict(context);

      let done = false;
      await act(async () => {
        done = await context.result.current.session.keepBoth();
      });

      expect(done).toBe(true);
      expect(context.server.stored.get('g1')?.name).toBe('Changed elsewhere');
      expect(context.server.stored.get('g1')?.revision).toBe(2);
      const copies = [...context.server.stored.values()].filter((stored) => stored.id !== 'g1');
      expect(copies).toHaveLength(1);
      expect(copies[0].name).toBe(copyName('Road trip'));
      expect(copies[0].graph).toMatchObject({ nodes: expect.arrayContaining([expect.objectContaining({ x: 300 })]) });
    });

    it('carries on with the copy, which is now saved', async () => {
      const context = await setup();
      await intoConflict(context);

      await act(async () => {
        await context.result.current.session.keepBoth();
      });

      expect(context.result.current.session.name).toBe(copyName('Road trip'));
      expect(context.result.current.session.id).not.toBe('g1');
      expect(context.result.current.session.status).toBe('saved');
      expect(context.result.current.session.conflict).toBeNull();
    });
  });

  it('is forgotten when another graph is opened', async () => {
    const context = await setup();
    await context.otherTab.save(createDocument(twoNodes, 'Another graph', 'g2', nineAm));
    await intoConflict(context);

    await act(async () => {
      await context.result.current.session.open('g2');
    });

    await waitFor(() => expect(context.result.current.session.conflict).toBeNull());
    expect(context.result.current.session.name).toBe('Another graph');
  });
});