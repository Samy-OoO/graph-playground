import { useEffect, useId, useRef } from "react";
import type { GraphSummary } from "../persistence/repository";
import type { UploadState } from "../persistence/useLocalGraphUpload";
import { pluralize } from "../utils/math";
import { Button } from "./ui/Button";
import styles from './UploadDialog.module.css';

// More names than this would make the dialog tall for no benefit.
const MAX_NAMES = 5;

interface UploadDialogProps {
    open: boolean;
    // The graphs that are only on this device.
    pending: GraphSummary[];
    state: UploadState;
    onUpload: () => void;
    onClose: () => void;
}

interface UploadBodyProps extends Omit<UploadDialogProps, 'open'> {
    titleId: string;
}

function UploadBody({ titleId, pending, state, onUpload, onClose }: UploadBodyProps) {
    if (state.phase === 'uploading') {
        return (
            <div className={styles.body}>
                <h2 id={titleId} className={styles.title}>
                    Uploading…
                </h2>
                <p className={styles.message} role="status">
                    Copying your graphs to your account. This only takes a moment.
                </p>
                <div className={styles.actions}>
                    <Button variant="primary" disabled>
                        Uploading…
                    </Button>
                </div>
            </div>
        );
    }

    if (state.phase === 'done') {
        const { uploaded, alreadyThere, failed } = state.report;
        return (
            <div className={styles.body}>
                <h2 id={titleId} className={styles.title}>
                    {failed.length === 0 ? 'Upload complete' : 'Upload complete with problems'}
                </h2>
                <p className={styles.message} role="status">
                    {uploaded > 0
                        ? `Uploaded ${pluralize(uploaded, 'graph')} to your account.`
                        : failed.length === 0 && alreadyThere === 0
                            ? 'Everything on this device is already in your account.'
                            : 'Nothing new was uploaded.'}
                </p>
                {alreadyThere > 0 && (
                    <p className={styles.message}>
                        {pluralize(alreadyThere, 'graph')} already in your account, left as it was.
                    </p>
                )}
                {failed.length > 0 && (
                    <>
                        <p className={styles.problem} role="alert">
                            {pluralize(failed.length, 'graph')} could not be uploaded.
                        </p>
                        <ul className={styles.problemList}>
                            {failed.map((problem, index) => (
                                <li key={index}>
                                    {problem.name}: {problem.message}
                                </li>
                            ))}
                        </ul>
                    </>
                )}
                <div className={styles.actions}>
                    <Button variant="primary" onClick={onClose}>
                        Done
                    </Button>
                </div>
            </div>
        );
    }

    if (state.phase === 'failed') {
        return (
            <div className={styles.body}>
                <h2 id={titleId} className={styles.title}>
                    The upload did not work
                </h2>
                <p className={styles.problem} role="alert">
                    {state.message}
                </p>
                <div className={styles.actions}>
                    <Button onClick={onClose}>Close</Button>
                    <Button variant="primary" onClick={onUpload}>
                        Try again
                    </Button>
                </div>
            </div>
        );
    }

    const count = pending.length;
    const shown = pending.slice(0, MAX_NAMES);
    return (
        <div className={styles.body}>
            <h2 id={titleId} className={styles.title}>
                Upload your graphs?
            </h2>
            <p className={styles.message}>
                This device has {pluralize(count, 'graph')} that {count === 1 ? 'is' : 'are'} not in your account yet.
                Uploading copies {count === 1 ? 'it' : 'them'} to your account, so you can open{' '}
                {count === 1 ? 'it' : 'them'} on any device. The {count === 1 ? 'copy' : 'copies'} on this device stay
                where {count === 1 ? 'it is' : 'they are'}.
            </p>
            <ul className={styles.list}>
                {shown.map((graph) => (
                    <li key={graph.id}>{graph.name}</li>
                ))}
                {count > shown.length && <li className={styles.more}>and {count - shown.length} more</li>}
            </ul>
            <div className={styles.actions}>
                <Button onClick={onClose}>Not now</Button>
                <Button variant="primary" onClick={onUpload}>
                    Upload {pluralize(count, 'graph')}
                </Button>
            </div>
        </div>
    );
}

// Offers to copy the graphs saved on this device into the account, then shows how it went.
// Built like AuthDialog: a real <dialog>, with its content mounted only while it is open.
export function UploadDialog({ open, pending, state, onUpload, onClose }: UploadDialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleId = useId();
    const busy = state.phase === 'uploading';

    useEffect(() => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        if (open && !dialog.open) dialog.showModal();
        if (!open && dialog.open) dialog.close();
    }, [open]);

    return (
        <dialog
            ref={dialogRef}
            className={styles.dialog}
            aria-labelledby={titleId}
            onCancel={(event) => {
                event.preventDefault();
                // Closing in the middle of an upload would hide the result, so Escape waits until it is over.
                if (!busy) onClose();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget && !busy) onClose();
            }}
        >
            {open && (
                <UploadBody titleId={titleId} pending={pending} state={state} onUpload={onUpload} onClose={onClose} />
            )}
        </dialog>
    );
}