import { useEffect, useId, useRef, useState } from 'react';
import { Link2, LinkIcon, Unlink } from 'lucide-react';
import { shareLink } from '../sharing/shareLink';
import type { ShareStatus, SharingApi } from '../sharing/sharingApi';
import { Button } from './ui/Button';
import styles from './ShareDialog.module.css';

interface ShareDialogProps {
    open: boolean;
    graphId: string;
    graphName: string;
    // The link shows the last saved version, so unsaved changes are not part of it.
    hasUnsavedChanges: boolean;
    api: SharingApi;
    onClose: () => void;
}

type Loaded = { phase: 'loading' } | { phase: 'ready'; status: ShareStatus } | { phase: 'failed'; message: string };

function ShareBody({ titleId, graphId, graphName, hasUnsavedChanges, api, onClose }: Omit<ShareDialogProps, 'open'> & { titleId: string }) {
    const [loaded, setLoaded] = useState<Loaded>({ phase: 'loading' });
    const [working, setWorking] = useState(false);
    const [copied, setCopied] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);
    const linkRef = useRef<HTMLInputElement>(null);

    // Finds out whether the graph is shared already. Opening this dialog never turns sharing on by itself.
    useEffect(() => {
        let cancelled = false;
        api.status(graphId)
            .then((status) => {
                if (!cancelled) setLoaded({ phase: 'ready', status });
            })
            .catch((error: unknown) => {
                if (!cancelled) setLoaded({ phase: 'failed', message: error instanceof Error ? error.message : 'Could not load.' });
            });
        return () => {
            cancelled = true;
        };
    }, [api, graphId]);

    async function change(action: () => Promise<ShareStatus>) {
        setWorking(true);
        setProblem(null);
        setCopied(false);
        try {
            setLoaded({ phase: 'ready', status: await action() });
        } catch (error) {
            setProblem(error instanceof Error ? error.message : 'That did not work.');
        } finally {
            setWorking(false);
        }
    }

    async function copy(link: string) {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setProblem(null);
        } catch {
            // Some browsers only allow copying in secure pages. Select the link so Ctrl+C works.
            setCopied(false);
            setProblem('Could not copy automatically. The link is selected, so you can copy it yourself.');
            linkRef.current?.select();
        }
    }

    const status = loaded.phase === 'ready' ? loaded.status : null;
    const link = status?.slug ? shareLink(status.slug, window.location.origin) : null;

    return (
        <div className={styles.body}>
            <h2 id={titleId} className={styles.title}>
                Share “{graphName}”
            </h2>

            {loaded.phase === 'loading' && (
                <p className={styles.message} role="status">
                    Checking…
                </p>
            )}

            {loaded.phase === 'failed' && (
                <p className={styles.problem} role="alert">
                    {loaded.message}
                </p>
            )}

            {status && !status.shared && (
                <p className={styles.message}>
                    This graph is private. Creating a link lets anybody who has it open a copy of this graph, without an
                    account. They cannot change yours, and you can turn the link off whenever you like.
                </p>
            )}

            {status?.shared && link && (
                <>
                    <p className={styles.message}>
                        Anybody with this link can open a copy of this graph, and signed-in people can save it to their own
                        account. They cannot change yours.
                    </p>
                    <input
                        ref={linkRef}
                        className={styles.link}
                        aria-label="Share link"
                        readOnly
                        value={link}
                        onFocus={(event) => event.currentTarget.select()}
                    />
                    {copied && (
                        <p className={styles.message} role="status">
                            Link copied.
                        </p>
                    )}
                </>
            )}

            {status && hasUnsavedChanges && (
                <p className={styles.warning}>You have unsaved changes. The link shows the version you saved last.</p>
            )}

            {problem && (
                <p className={styles.problem} role="alert">
                    {problem}
                </p>
            )}

            <div className={styles.actions}>
                <Button onClick={onClose}>Close</Button>
                {status && !status.shared && (
                    <Button variant="primary" icon={LinkIcon} disabled={working} onClick={() => void change(() => api.enable(graphId))}>
                        Create link
                    </Button>
                )}
                {status?.shared && link && (
                    <>
                        <Button icon={Unlink} variant="danger" disabled={working} onClick={() => void change(() => api.disable(graphId))}>
                            Stop sharing
                        </Button>
                        <Button variant="primary" icon={Link2} disabled={working} onClick={() => void copy(link)}>
                            Copy link
                        </Button>
                    </>
                )}
            </div>
        </div>
    );
}

// Turn the public link of a saved graph on and off, and copy it. Built like AuthDialog: a real <dialog>,
// with its content mounted only while it is open, so every opening starts by asking the server again.
export function ShareDialog(props: ShareDialogProps) {
    const { open, onClose } = props;
    const dialogRef = useRef<HTMLDialogElement>(null);
    const titleId = useId();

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
                onClose();
            }}
            onClick={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            {open && <ShareBody titleId={titleId} {...props} />}
        </dialog>
    );
}