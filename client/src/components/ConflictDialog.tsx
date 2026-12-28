import type { GraphDocument } from "@graph-playground/shared";
import { useEffect, useId, useRef } from "react";
import styles from './ConflictDialog.module.css';
import { pluralize } from "../utils/math";
import { Button } from "./ui/Button";

interface ConflictDialogProps {
    // The version that was saved somewhere else. The dialog is open while there is one.
    theirs: GraphDocument | null;
    // What is on the screen now, so the two versions can be compared.
    mine: { name: string; nodeCount: number; edgeCount: number };
    busy: boolean;
    onLoadTheirs: () => void; 
    onKeepMine: () => void; 
    onKeepBoth: () => void;
    onClose: () => void;
}

// A save was refused because the graph was saved again, in another tab or on another device, after this copy was opened.
// There is no single right answer, so the person chooses what happens to each version.
export function ConflictDialog({ theirs, mine, busy, onLoadTheirs, onKeepMine, onKeepBoth, onClose }: ConflictDialogProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleId = useId();
    const open = theirs !== null;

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
                if (!busy) onClose();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget && !busy) onClose();
            }}
        >
            {theirs && (
                <div className={styles.body}>
                    <h2 id={titleId} className={styles.title}>
                        Saved somewhere else
                    </h2>
                    <p className={styles.message}>
                        “{theirs.name}” was saved again after you opened it, maybe in another tab or on another device.
                        Nothing has been overwritten. Choose what should happen.
                    </p>

                    <dl className={styles.versions}>
                        <div className={styles.version}>
                            <dt>Their version</dt>
                            <dd>
                                {pluralize(theirs.graph.nodes.length, 'node')}, {pluralize(theirs.graph.edges.length, 'edge')}
                            </dd>
                            <dd>Saved {new Date(theirs.updatedAt).toLocaleString()}</dd>
                        </div>
                        <div className={styles.version}>
                            <dt>Your version</dt>
                            <dd>
                                {pluralize(mine.nodeCount, 'node')}, {pluralize(mine.edgeCount, 'edge')}
                            </dd>
                            <dd>Not saved yet</dd>
                        </div>
                    </dl>

                    <div className={styles.choices}>
                        <div className={styles.choice}>
                            <Button variant="primary" disabled={busy} onClick={onKeepBoth}>
                                Save mine as a copy
                            </Button>
                            <p>Keeps both. Your version becomes a new graph, and theirs stays exactly as it is.</p>
                        </div>
                        <div className={styles.choice}>
                            <Button disabled={busy} onClick={onLoadTheirs}>
                                Load their version
                            </Button>
                            <p>Your unsaved changes are thrown away.</p>
                        </div>
                        <div className={styles.choice}>
                            <Button variant="danger" disabled={busy} onClick={onKeepMine}>
                                Replace theirs with mine
                            </Button>
                            <p>Their version is overwritten and cannot be brought back.</p>
                        </div>
                    </div>

                    <div className={styles.actions}>
                        <Button disabled={busy} onClick={onClose}>
                            Decide later
                        </Button>
                    </div>
                </div>
            )}
        </dialog>
    );
}