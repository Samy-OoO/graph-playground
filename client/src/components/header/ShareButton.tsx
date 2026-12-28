import { useMemo, useState } from "react";
import { useAuth } from "../../auth/useAuth";
import type { DocumentSession } from "../../hooks/useDocumentSession";
import { createSharingApi, type SharingApi } from "../../sharing/sharingApi";
import { Share2 } from "lucide-react";
import { ShareDialog } from '../ShareDialog';
import { Button } from "../ui/Button";

interface ShareButtonProps {
    session: DocumentSession;
    api?: SharingApi; // Tests hand in a fake. Normally the real one is used.
}

// "Share" in the title bar. Only a signed-in person can share, and only a graph that is saved to their account:
// a link needs something on the server to point at.
export function ShareButton({ session, api }: ShareButtonProps) {
    const auth = useAuth();
    const [open, setOpen] = useState(false);

    const { sessionEnded } = auth;
    const sharing = useMemo(() => api ?? createSharingApi('/api', undefined, sessionEnded), [api, sessionEnded]);

    if (!auth.available || auth.state.status !== 'signedIn' || !session.isSaved) return null;

    return (
        <>
            <Button icon={Share2} onClick={() => setOpen(true)}>
                Share
            </Button>
            <ShareDialog 
                open={open}
                graphId={session.id}
                graphName={session.name}
                hasUnsavedChanges={session.dirty}
                api={sharing}
                onClose={() => setOpen(false)}
            />
        </>
    );
}