// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../test/dialogPolyfill';
import { createDocument } from '../persistence/convert';
import { ConflictDialog } from './ConflictDialog';

afterEach(cleanup);

const theirs = createDocument(
    {
        directed: false,
        weighted: false,
        nodes: [
            { id: 'a', x: 1, y: 1, label: 'A' },
            { id: 'b', x: 2, y: 2, label: 'B' },
            { id: 'c', x: 3, y: 3, label: 'C' },
        ],
        edges: [{ id: 'e1', source: 'a', destination: 'b' }],
    },
    'Road trip',
    'g1',
    new Date('2026-10-31T10:00:00.000Z'),
);

function renderDialog(options: { open?: boolean; busy?: boolean } = {}) {
    const handlers = { onLoadTheirs: vi.fn(), onKeepMine: vi.fn(), onKeepBoth: vi.fn(), onClose: vi.fn() };
    render(
        <ConflictDialog
            theirs={options.open === false ? null : theirs}
            mine={{ name: 'Road trip', nodeCount: 5, edgeCount: 4 }}
            busy={options.busy ?? false}
            {...handlers}
        />,
    );
    return { ...handlers, user: userEvent.setup() };
}

describe('ConflictDialog', () => {
    it('shows nothing when there is no conflict', () => {
        renderDialog({ open: false });
        expect(screen.queryByRole('heading')).toBeNull();
    });

    it('says which graph it is about, and that nothing was overwritten', () => {
        renderDialog();
        expect(screen.getByRole('heading', { name: 'Saved somewhere else' })).toBeTruthy();
        expect(screen.getByText(/“Road trip” was saved again/)).toBeTruthy();
        expect(screen.getByText(/Nothing has been overwritten/)).toBeTruthy();
    });

    it('compares the two versions', () => {
        renderDialog();
        expect(screen.getByText('3 nodes, 1 edge')).toBeTruthy();
        expect(screen.getByText('5 nodes, 4 edges')).toBeTruthy();
        expect(screen.getByText('Not saved yet')).toBeTruthy();
    });

    it('explains each choice in plain words', () => {
        renderDialog();
        expect(screen.getByText(/Keeps both/)).toBeTruthy();
        expect(screen.getByText('Your unsaved changes are thrown away.')).toBeTruthy();
        expect(screen.getByText(/overwritten and cannot be brought back/)).toBeTruthy();
    });

    it.each([
        ['Save mine as a copy', 'onKeepBoth'],
        ['Load their version', 'onLoadTheirs'],
        ['Replace theirs with mine', 'onKeepMine'],
        ['Decide later', 'onClose'],
    ] as const)('"%s" does exactly that and nothing else', async (label, handlerName) => {
        const handlers = renderDialog();
        await handlers.user.click(screen.getByRole('button', { name: label }));

        for (const name of ['onKeepBoth', 'onLoadTheirs', 'onKeepMine', 'onClose'] as const) {
            expect(handlers[name]).toHaveBeenCalledTimes(name === handlerName ? 1 : 0);
        }
    });

    it('can be put off with Escape', () => {
        const { onClose } = renderDialog();
        fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
        expect(onClose).toHaveBeenCalled();
    });

    describe('while a choice is being carried out', () => {
        it('disables every button', () => {
            renderDialog({ busy: true });
            for (const name of ['Save mine as a copy', 'Load their version', 'Replace theirs with mine', 'Decide later']) {
                expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled, name).toBe(true);
            }
        });

        it('cannot be closed with Escape or by clicking outside', () => {
            const { onClose } = renderDialog({ busy: true });
            const dialog = screen.getByRole('dialog');

            fireEvent(dialog, new Event('cancel', { cancelable: true }));
            fireEvent.click(dialog);

            expect(onClose).not.toHaveBeenCalled();
        });
    });
});