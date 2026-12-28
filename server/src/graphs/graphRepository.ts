import type { ForkResult, GraphInput, SaveResult, SharedGraph, ShareStatus, StoredGraph } from './types';

// Every method takes the owner's id, so there is no way to ask for "any graph", only "this user's graph".
// The methods are async even though SQLite is synchronous, so a different database later changes nothing for the callers.
export interface GraphRepository {
    list(ownerId: string): Promise<StoredGraph[]>; // Lists all graphs acc. to update date.
    
    get(ownerId: string, id: string): Promise<StoredGraph | null>; // This user's graph with this id, or null

    save(ownerId: string, input: GraphInput, expectedRevision: number): Promise<SaveResult>; // Replaces the graph, but only if expectedRevision is still the stored revision.

    delete(ownerId: string, id: string): Promise<boolean>; // Removes the graph. Returns false if there was nothing to return.

    getShareStatus(ownerId: string, id: string): Promise<ShareStatus | null>; // Is this graph shared, and under which link? Null if the owner has no such graph.

     // Turns the public link on or off. Turning it on again while it is on changes nothing.
    // Turning it off throws the link away for good: sharing again makes a new one. Null if the owner has no such graph.
    setSharing(ownerId: string, id: string, enabled: boolean): Promise<ShareStatus | null>;

    getShared(slug: string): Promise<SharedGraph | null>; // The graph behind a public link, or null if the link is unknown or sharing was turned off.

    fork(ownerId: string, slug: string): Promise<ForkResult>; // Copies the graph behind a public link into this user's account, under a new id.
}