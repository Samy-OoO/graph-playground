// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import './test/dialogPolyfill';
import { AuthProvider } from './auth/AuthProvider';
import { ann, createFakeAuthApi } from './auth/fakeAuthApi';
import { createFakeGraphServer } from './persistence/fakeGraphServer';
import { getAppStorage } from './persistence/storage';
import { Root } from './Root';

const slug = 'AbCdEfGh12345678';
const triangle = {
  directed: false,
  weighted: false,
  nodes: [
    { id: 'a', x: 100, y: 100, label: 'A' },
    { id: 'b', x: 200, y: 150, label: 'B' },
    { id: 'c', x: 150, y: 250, label: 'C' },
  ],
  edges: [
    { id: 'e1', source: 'a', destination: 'b' },
    { id: 'e2', source: 'b', destination: 'c' },
  ],
};
const sharedBody = {
  slug,
  name: 'Shared triangle',
  graph: triangle,
  schemaVersion: 1,
  createdAt: '2026-10-31T09:00:00.000Z',
  updatedAt: '2026-10-31T09:00:00.000Z',
};

// The network: shared links work like the real server's, and everything else is the fake graph server.
let graphServer: ReturnType<typeof createFakeGraphServer>;
let sharedRequests: { method: string; path: string }[];
let linkWorks: boolean;

beforeEach(() => {
  graphServer = createFakeGraphServer();
  sharedRequests = [];
  linkWorks = true;

  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = new URL(String(input), 'http://fake.test').pathname;
    const method = init?.method ?? 'GET';

    if (path.startsWith('/api/shared/')) {
      sharedRequests.push({ method, path });
      if (!linkWorks) return new Response(JSON.stringify({ error: 'This link does not work.' }), { status: 404 });

      if (method === 'POST' && path.endsWith('/fork')) {
        // The server copies the graph into the signed-in user's account, under a new id.
        const copy = { ...sharedBody, id: 'forked-id', revision: 1 };
        graphServer.stored.set('forked-id', copy);
        return new Response(JSON.stringify(copy), { status: 201 });
      }
      return new Response(JSON.stringify(sharedBody), { status: 200 });
    }
    return graphServer.fetchFn(input, init);
  });
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.pushState(null, '', '/');
  localStorage.clear();
  const { repository } = await getAppStorage();
  for (const graph of await repository.list()) await repository.delete(graph.id);
});

const nameField = () => screen.getByLabelText('Graph name') as HTMLInputElement;

function openLink(signedIn: boolean) {
  window.history.pushState(null, '', `/g/${slug}`);
  render(
    <AuthProvider api={createFakeAuthApi({ me: vi.fn().mockResolvedValue(signedIn ? ann : null) })}>
      <Root />
    </AuthProvider>,
  );
  return userEvent.setup();
}

describe('opening a share link (the whole app)', () => {
  it('opens the shared graph as an unsaved copy for somebody who is not signed in', async () => {
    openLink(false);

    await screen.findByText(/You are looking at “Shared triangle”/);
    await waitFor(() => expect(nameField().value).toBe('Shared triangle'));
    expect(screen.getByText('3 nodes, 2 edges')).toBeTruthy();
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in to save a copy' })).toBeTruthy();
    expect(graphServer.requests.filter((request) => request.path.startsWith('/api/graphs'))).toHaveLength(0);
  });

  it('does not show a banner or ask about a link on the plain page', async () => {
    window.history.pushState(null, '', '/');
    render(
      <AuthProvider api={createFakeAuthApi()}>
        <Root />
      </AuthProvider>,
    );

    await screen.findByLabelText('Graph name');
    expect(screen.queryByText(/shared with you by link/)).toBeNull();
    expect(sharedRequests).toHaveLength(0);
  });

  it('explains a link that does not work, and a click brings back the plain page', async () => {
    linkWorks = false;
    const user = openLink(false);

    expect((await screen.findByRole('alert')).textContent).toMatch(/This link does not work/);
    expect(nameField().value).toBe('Untitled graph');

    await user.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lets a signed-in person save a copy to their account, which then opens as a saved graph', async () => {
    const user = openLink(true);

    await user.click(await screen.findByRole('button', { name: 'Save a copy to my account' }));

    await screen.findByText('All changes saved');
    expect(sharedRequests.map((request) => `${request.method} ${request.path}`)).toEqual([
      `GET /api/shared/${slug}`,
      `POST /api/shared/${slug}/fork`,
    ]);
    expect(graphServer.stored.get('forked-id')?.name).toBe('Shared triangle');
    expect(nameField().value).toBe('Shared triangle');
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByText(/You are looking at/)).toBeNull();
    // It is a real saved graph now, so it can be shared in turn.
    expect(screen.getByRole('button', { name: 'Share' })).toBeTruthy();
  });

  it('does not offer to copy the original once it has been changed', async () => {
    const user = openLink(true);
    await screen.findByText(/You are looking at/);

    await user.clear(nameField());
    await user.type(nameField(), 'My own version');

    expect(await screen.findByText(/You changed your copy of “Shared triangle”/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save a copy to my account' })).toBeNull();
    expect(sharedRequests.some((request) => request.method === 'POST')).toBe(false);
  });

  it('keeps the same link open through signing in, so the copy can be saved straight afterwards', async () => {
    const user = openLink(false);
    await screen.findByText(/You are looking at/);

    await user.click(screen.getByRole('button', { name: 'Sign in to save a copy' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.type(dialog.getByLabelText('Email'), 'ann@example.com');
    await user.type(dialog.getByLabelText('Password'), 'a long password');
    await user.click(dialog.getByRole('button', { name: 'Sign in' }));

    // The app starts over for the new account, and opens the same link again.
    expect(await screen.findByRole('button', { name: 'Save a copy to my account' })).toBeTruthy();
    expect(window.location.pathname).toBe(`/g/${slug}`);
    expect(sharedRequests.filter((request) => request.method === 'GET')).toHaveLength(2);
  });

  it('does not open the shared graph a second time after the banner was closed and the person signs in', async () => {
    const user = openLink(false);
    await screen.findByText(/You are looking at/);
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(window.location.pathname).toBe('/');

    // The shared copy is still on screen, unsaved, so signing in asks about it first.
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await user.click(await screen.findByRole('button', { name: 'Discard changes' }));

    const email = await screen.findByLabelText('Email');
    const dialog = within(email.closest('dialog') as HTMLElement);
    await user.type(email, 'ann@example.com');
    await user.type(dialog.getByLabelText('Password'), 'a long password');
    await user.click(dialog.getByRole('button', { name: 'Sign in' }));

    await screen.findByRole('button', { name: 'Account' });
    expect(screen.queryByText(/You are looking at/)).toBeNull();
    expect(sharedRequests.filter((request) => request.method === 'GET')).toHaveLength(1);
  });
});