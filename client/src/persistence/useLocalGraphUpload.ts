import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { GraphRepository, GraphSummary } from "./repository";
import { getAppStorage } from "./storage";
import { StorageContext } from "./storageContext";
import { findGraphsToUpload, uploadLocalGraphs, type UploadReport } from "./uploadLocalGraphs";

export type UploadState = 
    | { phase: 'idle' }
    | { phase: 'uploading' }
    | { phase: 'done'; report: UploadReport }
    | { phase: 'failed'; message: string }

type Options = {
    // Where the graphs on this device are kept. Tests hand in their own.
    loadLocal?: () => Promise<GraphRepository>;
};

// The graphs a guest saved in this browser live in the app's shared guest storage.
const guestRepository = async () => (await getAppStorage()).repository;

// One shared empty list, so "nothing to upload" is always the very same object.
const NOTHING: GraphSummary[] = [];

const dismissedKey = (userId: string) => `graph-playground: upload-offer-dismissed:${userId}`;

// localStorage can be missing or refuse to work (private windows, blocked storage). Then the offer simply comes back.
function wasDissmissed(userId: string | null): boolean {
    if (userId === null) return false;
    try {
        return localStorage.getItem(dismissedKey(userId)) === 'yes';
    } catch {
        return false;
    }
}

function rememberDismissed(userId: string) {
    try {
        localStorage.setItem(dismissedKey(userId), 'yes')
    } catch {
        // Nothing to do.
    }
}

// For a signed-in user: which graphs on this device are not in the account yet, and how to upload them.
export function useLocalGraphUpload(userId: string | null, { loadLocal = guestRepository }: Options = {}) {
    // Optional on purpose: with no storage there is no account to upload to, and the hook quietly does nothing.
    const storage = useContext(StorageContext);
    const account = userId !== null && storage !== null ? storage.repository : null;

    const [found, setFound] = useState<GraphSummary[]>(NOTHING);
    const [checks, setChecks] = useState(0);
    const [state, setState] = useState<UploadState>({ phase: 'idle' });
    const [dismissed, setDismissed] = useState(() => wasDissmissed(userId));

    // loadLocal is read through a ref, so a caller that passes a new function on every render cannot make the effect
    // below run again and again: look, set state, render, look... forever.
    const loadLocalRef = useRef(loadLocal);
    useEffect(() => {
        loadLocalRef.current = loadLocal;
    });

    // Looks again whenever the account changes, and after every upload.
    useEffect(() => {
        if (account === null) return;

        let cancelled = false;
        loadLocalRef.current()
            .then((local) => findGraphsToUpload(local, account))
            .then((list) => {
                if (!cancelled) setFound(list);
            })
            .catch((problem: unknown) => {
                // A server that cannot be reached just means no offer for now.
                    console.warn('Could not check for graphs to upload.', problem);
            });
        return () => {
            cancelled = true;
        };
    }, [account, checks]);

    const pending = account === null ? NOTHING : found;
    const upload = useCallback(async () => {
        if (account === null) return;

        setState({ phase: 'uploading' });
        try {
            const report = await uploadLocalGraphs(await loadLocalRef.current(), account);
            setState({ phase: 'done', report });
        } catch (problem) {
            setState({
                phase: 'failed', 
                message: problem instanceof Error ?  problem.message : 'The upload did not work.', 
            });
        }
        setChecks((count) => count + 1);
    }, [account]);

    // The person has seen the result and moved on.
    const finish = useCallback(() => setState({ phase: 'idle' }), []);

    // "Not now" stop opening the question by itself. The account menu still offers the upload.
    const dismissOffer = useCallback(() => {
        if (userId !== null) rememberDismissed(userId);
        setDismissed(true);
    }, [userId]);

    return {
        pending, 
        state, 
        // True when the question should open by itself: there is something to upload and it was not turned down before.
        shouldOffer: pending.length > 0 && !dismissed && state.phase === 'idle', 
        upload, 
        finish, 
        dismissOffer,
    };
}