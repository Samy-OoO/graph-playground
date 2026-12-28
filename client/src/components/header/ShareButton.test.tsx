// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../test/dialogPolyfill';
import { AuthProvider } from '../../auth/AuthProvider';
import { ann, createFakeAuthApi } from '../../auth/fakeAuthApi';
import type { DocumentSession } from '../../hooks/useDocumentSession';
import type { SharingApi } from '../../sharing/sharingApi';
import { ShareButton } from './ShareButton';

afterEach(cleanup);

function sessionLike(overrides: Partial<Record<'isSaved' | 'dirty', boolean>> = {}) {
    return { id: 'g1', name: 'Triangle', isSaved: true, dirty: false, ...overrides } as unknown as DocumentSession;
}

function fakeApi() {
    return {
        status: vi.fn().mockResolvedValue({ shared: false, slug: null }),
        enable: vi.fn(),
        disable: vi.fn(),
        getShared: vi.fn(),
        fork: vi.fn(),
    } as unknown as SharingApi & { status: ReturnType<typeof vi.fn> };
}

function renderButton(session: DocumentSession, options: { signedIn?: boolean; api?: SharingApi } = {}) {
    const auth = createFakeAuthApi({ me: vi.fn().mockResolvedValue(options.signedIn === false ? null : ann) });
    render(
        <AuthProvider api={auth}>
            <ShareButton session={session} api={options.api ?? fakeApi()} />
        </AuthProvider>,
    );
}

describe('ShareButton', () => {
    it('shows nothing without an AuthProvider', () => {
        const { container } = render(<ShareButton session={sessionLike()} api={fakeApi()} />);
        expect(container.textContent).toBe('');
    });

    it('is not offered to a guest, because a link needs an account to point at', async () => {
        renderButton(sessionLike(), { signedIn: false });
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    });

    it('is not offered for a graph that is not saved yet', async () => {
        renderButton(sessionLike({ isSaved: false }));
        await new Promise((resolve) => setTimeout(resolve, 30));
        expect(screen.queryByRole('button', { name: 'Share' })).toBeNull();
    });

    it('is offered for a saved graph of a signed-in user, and opens the dialog', async () => {
        const api = fakeApi();
        renderButton(sessionLike(), { api });

        await userEvent.setup().click(await screen.findByRole('button', { name: 'Share' }));

        expect(await screen.findByRole('heading', { name: 'Share “Triangle”' })).toBeTruthy();
        await waitFor(() => expect(api.status).toHaveBeenCalledWith('g1'));
    });

    it('tells the dialog about unsaved changes', async () => {
        const api = fakeApi();
        api.status.mockResolvedValue({ shared: true, slug: 'AbCdEfGh12345678' });
        renderButton(sessionLike({ dirty: true }), { api });

        await userEvent.setup().click(await screen.findByRole('button', { name: 'Share' }));

        expect(await screen.findByText(/The link shows the version you saved last/)).toBeTruthy();
    });
});