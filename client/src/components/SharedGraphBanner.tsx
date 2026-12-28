import { useMemo, useState } from "react";
import { useAuth } from "../auth/useAuth";
import type { DocumentSession } from "../hooks/useDocumentSession";
import type { UnsavedGuard } from "../hooks/useUnsavedGuard";
import { hasUnsavedChanges } from "../persistence/session";
import { useStorage } from "../persistence/useStorage";
import { createSharingApi, type SharingApi } from "../sharing/sharingApi";

import styles from './SharedGraphBanner.module.css';
import { useSharedGraph } from "../sharing/useSharedGraph";
import { Button } from "./ui/Button";
import { AuthDialog } from "./AuthDialog";
import { LogIn, Save } from "lucide-react";

interface SharedGraphBannerProps {
    slug: string; 
    session: DocumentSession;
    working: Parameters<typeof hasUnsavedChanges>[0];
    guard: UnsavedGuard;
    api?: SharingApi;
}

export function SharedGraphBanner({ slug, session, working, guard, api }: SharedGraphBannerProps) {
    const auth = useAuth();
    const storage = useStorage();
    const [signingIn, setSigningIn] = useState(false);
    const [saving, setSaving] = useState(false);
    const [problem, setProblem] = useState<string | null>(null);

    const { sessionEnded } = auth;
    const sharing = useMemo(() => api ?? createSharingApi('/api', undefined, sessionEnded), [api, sessionEnded]);
    const { state, close } = useSharedGraph(slug, sharing, session.importDocument);

    if (state.phase === 'closed') return null;

    if (state.phase === 'loading') {
        return (
            <div className={styles.banner}>
                <p className={styles.text} role="status">
                    Opening the shared graph…
                </p>
            </div>
        );
    }

    if (state.phase === 'not-found' || state.phase === 'failed') {
        return (
            <div className={styles.banner} data-tone='problem'>
                <p className={`${styles.text} ${styles.problem}`} role='alert'>
                    {state.phase === 'not-found'
                        ? 'This link does not work. The graph may no longer be shared.'
                        : `Could not open the shared graph. ${state.message}`}
                </p>
                <div className={styles.actions}>
                    <Button onClick={close}>Dismiss</Button>
                </div>
            </div>
        );
    }

    const { original } = state;
    const edited = hasUnsavedChanges(working, original);
    const signedIn = auth.state.status === 'signedIn';

    async function saveCopy() {
        setSaving(true);
        setProblem(null);
        try {
            const copy = await sharing.fork(slug);

            try {
                await storage.drafts.delete(session.id);
            } catch (error) {
                console.warn("The copy was saved, but the draft of the shared graph could not be removed: ", error);
            }

            if (await session.open(copy.id)) close();
        } catch (error) {
            setProblem(error instanceof Error ? error.message : 'The copy could not be saved.');
        } finally {
            setSaving(false);
        }
    }

    
    return (
        <div className={styles.banner}>
            <div className={styles.text}>
                <p>
                    {edited
                        ? `You changed your copy of “${original.name}”. Use Save to keep your version${signedIn ? '.' : ' on this device.'}`
                        : `You are looking at “${original.name}”, shared with you by link. This is a copy: nothing you do here changes the original.`}
                </p>
                {problem && (
                    <p className={styles.problem} role='alert'>
                        {problem}
                    </p>
                )}
            </div>

            <div className={styles.actions}>
                {!edited && signedIn && (
                    <Button variant="primary" icon={Save} disabled={saving} onClick={() => void saveCopy()}>
                        {saving ? 'Saving' : 'Save a copy to my account'}
                    </Button>
                )}
                {!edited && !signedIn && (
                    <Button variant="primary" icon={LogIn} onClick={() => setSigningIn(true)}>
                        Sign in to save a copy
                    </Button>
                )}
                {edited && !signedIn && (
                    <Button icon={LogIn} onClick={() => guard.run(() => setSigningIn(true))}>
                        Sign in
                    </Button>
                )}
                <Button disabled={saving} onClick={close}>
                    Close
                </Button>
            </div>

            <AuthDialog open={signingIn} onClose={() => setSigningIn(false)} />
        </div>
    );
}