// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../test/dialogPolyfill';
import { AuthProvider } from '../auth/AuthProvider';
import { ann, createFakeAuthApi } from '../auth/fakeAuthApi';
import type { DocumentSession } from '../hooks/useDocumentSession';
import type { UnsavedGuard } from '../hooks/useUnsavedGuard';
import { createDocument } from '../persistence/convert';
import { MemoryDraftStore } from '../persistence/memoryDraftStore';
import { MemoryRepository } from '../persistence/memoryRepository';
import { StorageProvider } from '../persistence/StorageProvider';
import type { SharingApi } from '../sharing/sharingApi';
import { SharedGraphBanner } from './SharedGraphBanner';

const slug = 'AbCdEfGh12345678';
const triangle = {
    directed: false,
    weighted: false,
    nodes: [
        { id: 'a', x: 1, y: 1, label: 'A' },
        { id: 'b', x: 2, y: 2, label: 'B' },
    ],
    edges: [{ id: 'e1', source: 'a', destination: 'b' }],
};
const shared = createDocument(triangle, 'Shared triangle', 'shared-graph', new Date('2026-10-31T09:00:00.000Z'));
const forked = createDocument(triangle, 'Shared triangle', 'forked-id', new Date('2026-11-01T09:00:00.000Z'));

beforeEach(() => {
    window.history.pushState(null, '', `/g/${slug}`);
});

afterEach(() => {
    cleanup();
    window.history.pushState(null, '', '/');
    vi.restoreAllMocks();
});

function fakeApi(overrides: Partial<SharingApi> = {}) {
    return {
        status: vi.fn(),
        enable: vi.fn(),
        disable: vi.fn(),
        getShared: vi.fn().mockResolvedValue(shared),
        fork: vi.fn().mockResolvedValue(forked),
        ...overrides,
    } as unknown as SharingApi & Record<'getShared' | 'fork', ReturnType<typeof vi.fn>>;
}

function sessionLike() {
    return {
        id: 'imported-id',
        importDocument: vi.fn(),
        open: vi.fn().mockResolvedValue(true),
    };
}

type RenderOptions = {
    api?: ReturnType<typeof fakeApi>;
    signedIn?: boolean;
    working?: { name: string; graph: typeof triangle };
    guard?: UnsavedGuard;
    session?: ReturnType<typeof sessionLike>;
};

function renderBanner(options: RenderOptions = {}) {
    const api = options.api ?? fakeApi();
    const session = options.session ?? sessionLike();
    const drafts = new MemoryDraftStore();
    const guard = options.guard ?? ({ run: vi.fn((action: () => unknown) => void action()) } as unknown as UnsavedGuard);
    const authApi = createFakeAuthApi({ me: vi.fn().mockResolvedValue(options.signedIn === false ? null : ann) });
    const working = options.working ?? { name: shared.name, graph: triangle };

    const element = (current: ReturnType<typeof sessionLike>) => (
        <AuthProvider api={authApi}>
            <StorageProvider storage={{ repository: new MemoryRepository(), drafts, persistent: true }}>
                <SharedGraphBanner
                    slug={slug}
                    session={current as unknown as DocumentSession}
                    working={working}
                    guard={guard}
                    api={api}
                />
            </StorageProvider>
        </AuthProvider>
    );
    const view = render(element(session));
    return { api, session, drafts, guard, view, element, user: userEvent.setup() };
}

describe('SharedGraphBanner', () => {
    describe('opening the link', () => {
        it('says it is opening, then opens the graph as a copy', async () => {
            const { api, session } = renderBanner();

            expect(screen.getByRole('status').textContent).toBe('Opening the shared graph…');
            await screen.findByText(/You are looking at “Shared triangle”/);

            expect(api.getShared).toHaveBeenCalledWith(slug);
            expect(session.importDocument).toHaveBeenCalledWith(shared);
            expect(screen.getByText(/nothing you do here changes the original/)).toBeTruthy();
        });

        it('opens the graph once, even if the page re-renders with a new function', async () => {
            const { api, session, view, element } = renderBanner();
            await screen.findByText(/You are looking at/);

            view.rerender(element({ ...session, importDocument: vi.fn() }));

            expect(api.getShared).toHaveBeenCalledTimes(1);
            expect(session.importDocument).toHaveBeenCalledTimes(1);
        });

        it('explains a link that does not work, and goes back to the plain page when dismissed', async () => {
            const { session, user } = renderBanner({ api: fakeApi({ getShared: vi.fn().mockResolvedValue(null) }) });

            expect((await screen.findByRole('alert')).textContent).toMatch(/This link does not work/);
            expect(session.importDocument).not.toHaveBeenCalled();

            await user.click(screen.getByRole('button', { name: 'Dismiss' }));

            expect(window.location.pathname).toBe('/');
            expect(screen.queryByRole('alert')).toBeNull();
        });

        it('says why a link could not be opened', async () => {
            renderBanner({ api: fakeApi({ getShared: vi.fn().mockRejectedValue(new Error('Could not reach the server.')) }) });
            expect((await screen.findByRole('alert')).textContent).toBe('Could not open the shared graph. Could not reach the server.');
        });
    });

    describe('a signed-in person who has not changed the copy', () => {
        it('saves a copy to their account, opens it, and goes back to the plain page', async () => {
            const { api, session, drafts, user } = renderBanner();
            const deleteDraft = vi.spyOn(drafts, 'delete');
            await user.click(await screen.findByRole('button', { name: 'Save a copy to my account' }));

            await waitFor(() => expect(session.open).toHaveBeenCalledWith('forked-id'));
            expect(api.fork).toHaveBeenCalledWith(slug);
            // The autosaved draft of the graph on screen is no use now that the real copy exists.
            expect(deleteDraft).toHaveBeenCalledWith('imported-id');
            await waitFor(() => expect(window.location.pathname).toBe('/'));
            expect(screen.queryByText(/You are looking at/)).toBeNull();
        });

        it('keeps the banner, and says why, when the copy could not be saved', async () => {
            const api = fakeApi({ fork: vi.fn().mockRejectedValue(new Error('You have reached the limit of graphs.')) });
            const { session, user } = renderBanner({ api });

            await user.click(await screen.findByRole('button', { name: 'Save a copy to my account' }));

            expect((await screen.findByRole('alert')).textContent).toBe('You have reached the limit of graphs.');
            expect(session.open).not.toHaveBeenCalled();
            expect(window.location.pathname).toBe(`/g/${slug}`);
            expect(screen.getByRole('button', { name: 'Save a copy to my account' })).toBeTruthy();
        });

        it('stays on the page when opening the saved copy did not work', async () => {
            const session = sessionLike();
            session.open.mockResolvedValue(false);
            const { user } = renderBanner({ session });

            await user.click(await screen.findByRole('button', { name: 'Save a copy to my account' }));

            await waitFor(() => expect(session.open).toHaveBeenCalled());
            expect(window.location.pathname).toBe(`/g/${slug}`);
        });
    });

    describe('somebody who changed the copy', () => {
        it('is told to use Save instead, because "save a copy" would hand over the original', async () => {
            renderBanner({ working: { name: 'My own version', graph: triangle } });

            expect(await screen.findByText(/You changed your copy of “Shared triangle”. Use Save to keep your version\./)).toBeTruthy();
            expect(screen.queryByRole('button', { name: 'Save a copy to my account' })).toBeNull();
        });

        it('notices a change to the graph itself, not only to the name', async () => {
            const moved = { ...triangle, nodes: [{ ...triangle.nodes[0], x: 99 }, triangle.nodes[1]] };
            renderBanner({ working: { name: shared.name, graph: moved } });
            expect(await screen.findByText(/You changed your copy/)).toBeTruthy();
        });

        it('is told the version stays on this device when not signed in', async () => {
            renderBanner({ signedIn: false, working: { name: 'My own version', graph: triangle } });
            expect(await screen.findByText(/keep your version on this device/)).toBeTruthy();
        });
    });

    describe('a guest', () => {
        it('is offered to sign in, and the sign-in dialog opens', async () => {
            const { user } = renderBanner({ signedIn: false });

            await user.click(await screen.findByRole('button', { name: 'Sign in to save a copy' }));

            expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
        });

        it('is asked about unsaved changes first, when they changed the copy', async () => {
            const guard = { run: vi.fn() } as unknown as UnsavedGuard & { run: ReturnType<typeof vi.fn> };
            const { user } = renderBanner({ signedIn: false, guard, working: { name: 'My own version', graph: triangle } });

            await user.click(await screen.findByRole('button', { name: 'Sign in' }));

            expect(guard.run).toHaveBeenCalledTimes(1);
            expect(screen.queryByRole('heading', { name: 'Sign in' })).toBeNull();
        });
    });

    describe('closing the banner', () => {
        it('goes back to the plain address and leaves the graph where it is', async () => {
            const { session, user } = renderBanner();
            await user.click(await screen.findByRole('button', { name: 'Close' }));

            expect(window.location.pathname).toBe('/');
            expect(screen.queryByText(/You are looking at/)).toBeNull();
            expect(session.importDocument).toHaveBeenCalledTimes(1);
            expect(session.open).not.toHaveBeenCalled();
        });
    });
});