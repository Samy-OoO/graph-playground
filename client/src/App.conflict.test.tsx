// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import './test/dialogPolyfill';
import App from './App';
import { ApiRepository } from './persistence/apiRepository';
import { createDocument } from './persistence/convert';
import { createFakeGraphServer } from './persistence/fakeGraphServer';
import { MemoryDraftStore } from './persistence/memoryDraftStore';
import { StorageProvider } from './persistence/StorageProvider';

afterEach(cleanup);

const twoNodes = {
  directed: true,
  weighted: false,
  nodes: [
    { id: 'a', x: 100, y: 100, label: 'A' },
    { id: 'b', x: 200, y: 150, label: 'B' },
  ],
  edges: [{ id: 'e1', source: 'a', destination: 'b' }],
};
const movedNodes = { ...twoNodes, nodes: [{ ...twoNodes.nodes[0], x: 400 }, twoNodes.nodes[1]] };

const nameField = () => screen.getByLabelText('Graph name') as HTMLInputElement;
const button = (name: string | RegExp) => screen.getByRole('button', { name });

// The app is open on a graph of the account, and has been edited. Meanwhile "another tab" saves the same graph.
async function conflictInTheApp() {
  const server = createFakeGraphServer();
  const otherTab = new ApiRepository('/api', server.fetchFn);
  await otherTab.save(createDocument(twoNodes, 'Road trip', 'g1', new Date('2026-10-31T09:00:00.000Z')));

  const user = userEvent.setup();
  render(
    <StorageProvider storage={{ repository: new ApiRepository('/api', server.fetchFn), drafts: new MemoryDraftStore(), persistent: true }}>
      <App />
    </StorageProvider>,
  );
  await user.click(button('My graphs'));
  await user.click(await screen.findByRole('button', { name: 'Open Road trip' }));
  await screen.findByText('2 nodes, 1 edge');

  await user.clear(nameField());
  await user.type(nameField(), 'My new name');

  await otherTab.save(createDocument(movedNodes, 'Changed elsewhere', 'g1', new Date('2026-10-31T10:00:00.000Z')));

  await user.click(button('Save'));
  await screen.findByRole('heading', { name: 'Saved somewhere else' });
  return { server, otherTab, user };
}

describe('saving a graph that was saved somewhere else (the whole app)', () => {
  it('asks what to do instead of overwriting anything', async () => {
    const { server } = await conflictInTheApp();

    expect(screen.getByText(/“Changed elsewhere” was saved again/)).toBeTruthy();
    expect(server.stored.get('g1')?.name).toBe('Changed elsewhere');
    expect(server.stored.get('g1')?.revision).toBe(2);
    expect(screen.queryByText(/This graph was changed somewhere else since you opened it/)).toBeNull();
  });

  it('keeps both: my version becomes a new graph, and theirs is untouched', async () => {
    const { server, user } = await conflictInTheApp();

    await user.click(button('Save mine as a copy'));

    await screen.findByText('All changes saved');
    expect(screen.queryByRole('heading', { name: 'Saved somewhere else' })).toBeNull();
    expect(server.stored.get('g1')?.name).toBe('Changed elsewhere');
    expect(server.stored.size).toBe(2);
    expect(nameField().value).toBe('My new name (copy)');
  });

  it('loads their version, and my changes are gone', async () => {
    const { server, user } = await conflictInTheApp();

    await user.click(button('Load their version'));

    await waitFor(() => expect(nameField().value).toBe('Changed elsewhere'));
    expect(screen.getByText('All changes saved')).toBeTruthy();
    expect(server.stored.size).toBe(1);
    expect(server.stored.get('g1')?.revision).toBe(2);
  });

  it('replaces theirs with mine', async () => {
    const { server, user } = await conflictInTheApp();

    await user.click(button('Replace theirs with mine'));

    await screen.findByText('All changes saved');
    expect(server.stored.get('g1')?.name).toBe('My new name');
    expect(server.stored.get('g1')?.revision).toBe(3);
    expect(server.stored.size).toBe(1);
  });

  it('can be put off: the changes stay, and the next save asks again', async () => {
    const { user } = await conflictInTheApp();

    await user.click(button('Decide later'));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Saved somewhere else' })).toBeNull());
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(nameField().value).toBe('My new name');

    await user.click(button('Save'));
    expect(await screen.findByRole('heading', { name: 'Saved somewhere else' })).toBeTruthy();
  });
});