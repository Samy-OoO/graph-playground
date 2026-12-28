// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/dialogPolyfill';
import type { ShareStatus, SharingApi } from '../sharing/sharingApi';
import { ShareDialog } from './ShareDialog';

afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
});

const slug = 'AbCdEfGh12345678';
const private_: ShareStatus = { shared: false, slug: null };
const shared: ShareStatus = { shared: true, slug };
const expectedLink = `${window.location.origin}/g/${slug}`;

function fakeApi(initial: ShareStatus, overrides: Partial<SharingApi> = {}) {
    return {
        status: vi.fn().mockResolvedValue(initial),
        enable: vi.fn().mockResolvedValue(shared),
        disable: vi.fn().mockResolvedValue(private_),
        getShared: vi.fn(),
        fork: vi.fn(),
        ...overrides,
    } as unknown as SharingApi & Record<'status' | 'enable' | 'disable', ReturnType<typeof vi.fn>>;
}

function renderDialog(api: SharingApi, options: { open?: boolean; unsaved?: boolean } = {}) {
    const onClose = vi.fn();
    render(
        <ShareDialog
            open={options.open ?? true}
            graphId="g1"
            graphName="Triangle"
            hasUnsavedChanges={options.unsaved ?? false}
            api={api}
            onClose={onClose}
        />,
    );
    return { onClose, user: userEvent.setup() };
}

describe('ShareDialog', () => {
    it('shows nothing, and asks nothing, while closed', () => {
        const api = fakeApi(private_);
        renderDialog(api, { open: false });
        expect(screen.queryByRole('heading')).toBeNull();
        expect(api.status).not.toHaveBeenCalled();
    });

    describe('a graph that is not shared', () => {
        it('explains that it is private, and does not share it just by opening', async () => {
            const api = fakeApi(private_);
            renderDialog(api);

            expect(await screen.findByText(/This graph is private/)).toBeTruthy();
            expect(screen.getByRole('heading', { name: 'Share “Triangle”' })).toBeTruthy();
            expect(api.status).toHaveBeenCalledWith('g1');
            expect(api.enable).not.toHaveBeenCalled();
            expect(screen.queryByLabelText('Share link')).toBeNull();
        });

        it('creates the link when asked, and then shows it', async () => {
            const api = fakeApi(private_);
            const { user } = renderDialog(api);

            await user.click(await screen.findByRole('button', { name: 'Create link' }));

            expect(api.enable).toHaveBeenCalledWith('g1');
            expect((await screen.findByLabelText('Share link') as HTMLInputElement).value).toBe(expectedLink);
            expect(screen.queryByRole('button', { name: 'Create link' })).toBeNull();
        });

        it('says so when the link could not be created, and stays private', async () => {
            const api = fakeApi(private_, { enable: vi.fn().mockRejectedValue(new Error('Could not reach the server.')) });
            const { user } = renderDialog(api);

            await user.click(await screen.findByRole('button', { name: 'Create link' }));

            expect((await screen.findByRole('alert')).textContent).toBe('Could not reach the server.');
            expect(screen.getByRole('button', { name: 'Create link' })).toBeTruthy();
        });
    });

    describe('a graph that is shared', () => {
        it('shows the link straight away', async () => {
            renderDialog(fakeApi(shared));
            expect((await screen.findByLabelText('Share link') as HTMLInputElement).value).toBe(expectedLink);
            expect(screen.getByText(/Anybody with this link/)).toBeTruthy();
        });

        it('copies the link', async () => {
            const { user } = renderDialog(fakeApi(shared));

            await user.click(await screen.findByRole('button', { name: 'Copy link' }));

            expect(await screen.findByText('Link copied.')).toBeTruthy();
            expect(await navigator.clipboard.readText()).toBe(expectedLink);
        });

        it('says what to do when the browser will not let the page copy', async () => {
            const { user } = renderDialog(fakeApi(shared));
            await screen.findByLabelText('Share link');
            Object.defineProperty(navigator, 'clipboard', {
                configurable: true,
                value: { writeText: () => Promise.reject(new Error('Not allowed')) },
            });

            await user.click(screen.getByRole('button', { name: 'Copy link' }));

            expect((await screen.findByRole('alert')).textContent).toMatch(/copy it yourself/);
            expect(screen.queryByText('Link copied.')).toBeNull();
        });

        it('stops sharing, and goes back to private', async () => {
            const api = fakeApi(shared);
            const { user } = renderDialog(api);

            await user.click(await screen.findByRole('button', { name: 'Stop sharing' }));

            expect(api.disable).toHaveBeenCalledWith('g1');
            expect(await screen.findByText(/This graph is private/)).toBeTruthy();
            expect(screen.queryByLabelText('Share link')).toBeNull();
        });

        it('keeps the link on screen, and says why, when stopping did not work', async () => {
            const api = fakeApi(shared, { disable: vi.fn().mockRejectedValue(new Error('The server is having a bad day.')) });
            const { user } = renderDialog(api);

            await user.click(await screen.findByRole('button', { name: 'Stop sharing' }));

            expect((await screen.findByRole('alert')).textContent).toBe('The server is having a bad day.');
            expect(screen.getByLabelText('Share link')).toBeTruthy();
        });
    });

    it('warns that the link shows the last saved version when there are unsaved changes', async () => {
        renderDialog(fakeApi(shared), { unsaved: true });
        expect(await screen.findByText(/unsaved changes. The link shows the version you saved last/)).toBeTruthy();
    });

    it('does not warn when everything is saved', async () => {
        renderDialog(fakeApi(shared));
        await screen.findByLabelText('Share link');
        expect(screen.queryByText(/unsaved changes/)).toBeNull();
    });

    it('explains when the graph cannot be looked up', async () => {
        const api = fakeApi(private_, { status: vi.fn().mockRejectedValue(new Error('This graph is not saved to your account yet.')) });
        renderDialog(api);

        expect((await screen.findByRole('alert')).textContent).toBe('This graph is not saved to your account yet.');
        expect(screen.queryByRole('button', { name: 'Create link' })).toBeNull();
    });

    it('closes with the Close button', async () => {
        const { onClose, user } = renderDialog(fakeApi(private_));
        await user.click(await screen.findByRole('button', { name: 'Close' }));
        expect(onClose).toHaveBeenCalled();
    });

    it('asks the server again every time it is opened', async () => {
        const api = fakeApi(private_);
        const view = render(
            <ShareDialog open graphId="g1" graphName="Triangle" hasUnsavedChanges={false} api={api} onClose={() => {}} />,
        );
        await waitFor(() => expect(api.status).toHaveBeenCalledTimes(1));

        view.rerender(<ShareDialog open={false} graphId="g1" graphName="Triangle" hasUnsavedChanges={false} api={api} onClose={() => {}} />);
        view.rerender(<ShareDialog open graphId="g1" graphName="Triangle" hasUnsavedChanges={false} api={api} onClose={() => {}} />);

        await waitFor(() => expect(api.status).toHaveBeenCalledTimes(2));
    });
});