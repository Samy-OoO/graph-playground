// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/dialogPolyfill';
import type { GraphSummary } from '../persistence/repository';
import type { UploadState } from '../persistence/useLocalGraphUpload';
import { UploadDialog } from './UploadDialog';

afterEach(cleanup);

function summaryOf(name: string): GraphSummary {
    return {
        id: `id-${name}`,
        name,
        createdAt: '2026-10-31T09:00:00.000Z',
        updatedAt: '2026-10-31T09:00:00.000Z',
        nodeCount: 3,
        edgeCount: 2,
        thumbnail: '',
    };
}

function renderDialog(options: { names?: string[]; state?: UploadState; open?: boolean } = {}) {
    const onUpload = vi.fn();
    const onClose = vi.fn();
    render(
        <UploadDialog
            open={options.open ?? true}
            pending={(options.names ?? ['Triangle', 'Square']).map(summaryOf)}
            state={options.state ?? { phase: 'idle' }}
            onUpload={onUpload}
            onClose={onClose}
        />,
    );
    return { onUpload, onClose, user: userEvent.setup() };
}

describe('UploadDialog', () => {
    it('shows nothing while closed', () => {
        renderDialog({ open: false });
        expect(screen.queryByRole('heading')).toBeNull();
    });

    describe('asking', () => {
        it('says how many graphs are waiting, and which', () => {
            renderDialog({ names: ['Triangle', 'Square'] });

            expect(screen.getByRole('heading', { name: 'Upload your graphs?' })).toBeTruthy();
            expect(screen.getByText(/2 graphs that are not in your account yet/)).toBeTruthy();
            expect(screen.getByText('Triangle')).toBeTruthy();
            expect(screen.getByText('Square')).toBeTruthy();
            expect(screen.getByText(/copies on this device stay where they are/)).toBeTruthy();
        });

        it('uses the singular for one graph', () => {
            renderDialog({ names: ['Triangle'] });

            expect(screen.getByText(/1 graph that is not in your account yet/)).toBeTruthy();
            expect(screen.getByRole('button', { name: 'Upload 1 graph' })).toBeTruthy();
        });

        it('lists only the first few names, and says how many more there are', () => {
            renderDialog({ names: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] });

            expect(screen.getByText('E')).toBeTruthy();
            expect(screen.queryByText('F')).toBeNull();
            expect(screen.getByText('and 2 more')).toBeTruthy();
        });

        it('uploads when asked to', async () => {
            const { onUpload, user } = renderDialog();
            await user.click(screen.getByRole('button', { name: 'Upload 2 graphs' }));
            expect(onUpload).toHaveBeenCalledTimes(1);
        });

        it('closes with "Not now"', async () => {
            const { onClose, onUpload, user } = renderDialog();
            await user.click(screen.getByRole('button', { name: 'Not now' }));
            expect(onClose).toHaveBeenCalledTimes(1);
            expect(onUpload).not.toHaveBeenCalled();
        });
    });

    describe('while uploading', () => {
        it('shows that it is working, and offers nothing to click', () => {
            renderDialog({ state: { phase: 'uploading' } });

            expect(screen.getByRole('heading', { name: 'Uploading…' })).toBeTruthy();
            expect((screen.getByRole('button', { name: 'Uploading…' }) as HTMLButtonElement).disabled).toBe(true);
            expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
        });

        it('cannot be closed with Escape or by clicking outside, so the result is not missed', () => {
            const { onClose } = renderDialog({ state: { phase: 'uploading' } });
            const dialog = screen.getByRole('dialog');

            fireEvent(dialog, new Event('cancel', { cancelable: true }));
            fireEvent.click(dialog);

            expect(onClose).not.toHaveBeenCalled();
        });
    });

    describe('when it is done', () => {
        it('says how many graphs were uploaded', async () => {
            const { onClose, user } = renderDialog({
                names: [],
                state: { phase: 'done', report: { uploaded: 3, alreadyThere: 0, failed: [] } },
            });

            expect(screen.getByRole('heading', { name: 'Upload complete' })).toBeTruthy();
            expect(screen.getByRole('status').textContent).toBe('Uploaded 3 graphs to your account.');

            await user.click(screen.getByRole('button', { name: 'Done' }));
            expect(onClose).toHaveBeenCalled();
        });

        it('says so when everything was already in the account', () => {
            renderDialog({
                names: [],
                state: { phase: 'done', report: { uploaded: 0, alreadyThere: 0, failed: [] } },
            });
            expect(screen.getByRole('status').textContent).toBe('Everything on this device is already in your account.');
        });

        it('mentions graphs that were already in the account and were left alone', () => {
            renderDialog({
                names: [],
                state: { phase: 'done', report: { uploaded: 1, alreadyThere: 2, failed: [] } },
            });
            expect(screen.getByText(/2 graphs already in your account, left as it was/)).toBeTruthy();
        });

        it('lists every graph that could not be uploaded, with the reason', () => {
            renderDialog({
                names: ['Broken'],
                state: {
                    phase: 'done',
                    report: { uploaded: 1, alreadyThere: 0, failed: [{ name: 'Broken', message: 'The graph is not valid.' }] },
                },
            });

            expect(screen.getByRole('heading', { name: 'Upload complete with problems' })).toBeTruthy();
            expect(screen.getByRole('alert').textContent).toMatch(/1 graph could not be uploaded/);
            expect(screen.getByText('Broken: The graph is not valid.')).toBeTruthy();
        });

        it('can be closed with Escape', () => {
            const { onClose } = renderDialog({
                names: [],
                state: { phase: 'done', report: { uploaded: 1, alreadyThere: 0, failed: [] } },
            });
            fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
            expect(onClose).toHaveBeenCalled();
        });
    });

    describe('when it failed as a whole', () => {
        it('shows the reason and offers to try again', async () => {
            const { onUpload, onClose, user } = renderDialog({
                state: { phase: 'failed', message: 'Your session has ended. Sign in again to keep saving to your account.' },
            });

            expect(screen.getByRole('heading', { name: 'The upload did not work' })).toBeTruthy();
            expect(screen.getByRole('alert').textContent).toMatch(/Sign in again/);

            await user.click(screen.getByRole('button', { name: 'Try again' }));
            expect(onUpload).toHaveBeenCalled();
            await user.click(screen.getByRole('button', { name: 'Close' }));
            expect(onClose).toHaveBeenCalled();
        });
    });
});