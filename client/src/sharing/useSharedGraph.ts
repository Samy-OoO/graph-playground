import type { GraphDocument } from "@graph-playground/shared";
import type { SharingApi } from "./sharingApi";
import { useCallback, useEffect, useRef, useState } from "react";

export type SharedViewState = 
    | { phase: 'loading' }
    | { phase: 'ready'; original: GraphDocument } // The graph is open on screen. `original` is exactly what the link showed, to tell later whether it was changed.
    | { phase: 'not-found' }
    | { phase: 'failed'; message: string }
    | { phase: 'closed' } // The person closed the banner. The graph stays open, but the address goes back to the plain page.


// Opens the graph behind a link as a copy of its own, the way an imported file opens: unsaved, with a new identity,
// so it can never overwrite anything. The link itself is never changed by anything done here.
export function useSharedGraph(slug: string, api: SharingApi, importDocument: (document: GraphDocument) => void) {
    const [state, setState] = useState<SharedViewState>({ phase: 'loading' });

    // The latest importDocument, read through a ref, so that a new function on a later render
    // cannot start the loading all over again.
    const importRef = useRef(importDocument);
    useEffect(() => {
        importRef.current = importDocument;
    });

    useEffect(() => {
        let cancelled = false;
        api.getShared(slug)
            .then((document) => {
                if (cancelled) return;
                if (document === null) {
                    setState({ phase: 'not-found' });
                    return;
                }
                importRef.current(document);
                setState({ phase: 'ready', original: document });
            })
            .catch((error: unknown) => {
                if (cancelled) return;
                setState({ phase: 'failed', message: error instanceof Error ? error.message : 'Could not open the link.' });
            });
        return () => { cancelled = true; };
    }, [slug, api]);

    const close = useCallback(() => {
        window.history.replaceState(null, '', '/');
        setState({ phase: 'closed' });
    }, []);

    return { state, close };
}