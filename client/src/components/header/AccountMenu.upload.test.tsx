// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../test/dialogPolyfill';
import { AuthProvider } from '../../auth/AuthProvider';
import { ann, createFakeAuthApi } from '../../auth/fakeAuthApi';
import type { UnsavedGuard } from '../../hooks/useUnsavedGuard';
import { createDocument } from '../../persistence/convert';
import { MemoryDraftStore } from '../../persistence/memoryDraftStore';
import { MemoryRepository } from '../../persistence/memoryRepository';
import { StorageProvider } from '../../persistence/StorageProvider';
import { getAppStorage } from '../../persistence/storage';
import { AccountMenu } from './AccountMenu';

// The graphs "on this device" are the ones in the app's shared guest storage, which these tests fill and empty.
async function emptyTheDevice() {
    const { repository } = await getAppStorage();
    for (const graph of await repository.list()) await repository.delete(graph.id);
}

async function saveOnDevice(...names: string[]) {
    const { repository } = await getAppStorage();
    for (const name of names) {
        await repository.save(
            createDocument(
                { directed: false, weighted: false, nodes: [{ id: 'a', x: 1, y: 1, label: 'A' }], edges: [] },
                name,
                `id-${name}`,
                new Date('2026-10-31T09:00:00.000Z'),
            ),
        );
    }
}

afterEach(async () => {
    cleanup();
    localStorage.clear();
    await emptyTheDevice();
    vi.restoreAllMocks();
});

const guard: UnsavedGuard = {
    run: (action) => void action(),
    asking: false,
    cancel: () => {},
    saveAndContinue: async () => {},
    discardAndContinue: async () => {},
};

function renderMenu(options: { signedIn?: boolean; account?: MemoryRepository } = {}) {
    const account = options.account ?? new MemoryRepository();
    const api = createFakeAuthApi({ me: vi.fn().mockResolvedValue(options.signedIn === false ? null : ann) });
    render(
        <AuthProvider api={api}>
            <StorageProvider storage={{ repository: account, drafts: new MemoryDraftStore(), persistent: true }}>
                <AccountMenu guard={guard} />
            </StorageProvider>
        </AuthProvider>,
    );
    return { account, user: userEvent.setup() };
}

const offer = () => screen.findByRole('heading', { name: 'Upload your graphs?' });

describe('uploading local graphs from the account menu', () => {
    it('offers by itself, naming the graphs, when this device has graphs the account lacks', async () => {
        await saveOnDevice('Triangle', 'Square');
        renderMenu();

        await offer();
        expect(screen.getByText(/2 graphs that are not in your account yet/)).toBeTruthy();
        expect(screen.getByText('Triangle')).toBeTruthy();
    });

    it('stays quiet, and does not ask the account anything, when the device has no graphs', async () => {
        const account = new MemoryRepository();
        const list = vi.spyOn(account, 'list');
        renderMenu({ account });

        await screen.findByRole('button', { name: 'Account' });
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(screen.queryByRole('heading', { name: 'Upload your graphs?' })).toBeNull();
        expect(list).not.toHaveBeenCalled();
    });

    it('stays quiet for a guest, however many graphs are on the device', async () => {
        await saveOnDevice('Triangle');
        renderMenu({ signedIn: false });

        await screen.findByRole('button', { name: 'Sign in' });
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(screen.queryByRole('heading', { name: 'Upload your graphs?' })).toBeNull();
    });

    it('stays quiet when the account already has every graph', async () => {
        await saveOnDevice('Triangle');
        const account = new MemoryRepository();
        await account.save((await (await getAppStorage()).repository.get('id-Triangle'))!);
        renderMenu({ account });

        await screen.findByRole('button', { name: 'Account' });
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(screen.queryByRole('heading', { name: 'Upload your graphs?' })).toBeNull();
    });

    it('uploads, shows what happened, and does not come back afterwards', async () => {
        await saveOnDevice('Triangle', 'Square');
        const { account, user } = renderMenu();
        await offer();

        await user.click(screen.getByRole('button', { name: 'Upload 2 graphs' }));

        // While it works there is a different status message, so wait for the result itself.
        await screen.findByText('Uploaded 2 graphs to your account.');
        expect((await account.list()).map((graph) => graph.name).sort()).toEqual(['Square', 'Triangle']);

        await user.click(screen.getByRole('button', { name: 'Done' }));
        await waitFor(() => expect(screen.queryByRole('dialog', { hidden: false })).toBeNull());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(screen.queryByRole('heading', { name: 'Upload your graphs?' })).toBeNull();
        expect((await (await getAppStorage()).repository.list()).length).toBe(2); // the copies on the device are kept
    });

    it('closes with "Not now", does not come back by itself, but stays available in the account menu', async () => {
        await saveOnDevice('Triangle', 'Square');
        const { user } = renderMenu();
        await offer();

        await user.click(screen.getByRole('button', { name: 'Not now' }));
        await waitFor(() => expect(screen.queryByRole('heading', { name: 'Upload your graphs?' })).toBeNull());

        await user.click(screen.getByRole('button', { name: 'Account' }));
        await user.click(await screen.findByRole('button', { name: 'Upload 2 graphs from this device' }));

        await offer();
        expect(screen.getByRole('button', { name: 'Upload 2 graphs' })).toBeTruthy();
    });

    it('shows no upload button in the account menu when there is nothing to upload', async () => {
        const { user } = renderMenu();
        await user.click(await screen.findByRole('button', { name: 'Account' }));

        expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Upload/ })).toBeNull();
    });

    it('says when the upload did not work, and offers to try again', async () => {
        await saveOnDevice('Triangle');
        const account = new MemoryRepository();
        vi.spyOn(account, 'save').mockRejectedValueOnce(new Error('The server is having a bad day.'));
        const { user } = renderMenu({ account });
        await offer();

        await user.click(screen.getByRole('button', { name: 'Upload 1 graph' }));

        // One graph failing is reported in the result. The upload itself did run to the end.
        const dialog = within(await screen.findByRole('dialog'));
        expect((await dialog.findByRole('alert')).textContent).toMatch(/1 graph could not be uploaded/);
        expect(dialog.getByText('Triangle: The server is having a bad day.')).toBeTruthy();
    });
});