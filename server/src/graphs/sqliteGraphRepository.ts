import { and, count, desc, eq, sql } from 'drizzle-orm';
import type { Db } from "../db/connection";
import { graphs, type GraphRow } from "../db/schema";
import type { GraphRepository } from "./graphRepository";
import type { ShareStatus, StoredGraph } from "./types";
import { CURRENT_SCHEMA_VERSION, LIMITS } from '@graph-playground/shared';
import { randomBytes, randomUUID } from 'node:crypto';

function toStoredGraph(row: GraphRow): StoredGraph {
    return {
        id: row.id,
        name: row.name,
        graph: row.data, 
        schemaVersion: row.schemaVersion,
        revision: row.revision,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    };
}

function toShareStatus(row: GraphRow): ShareStatus {
    const shared = row.isPublic && row.shareSlug !== null;
    return { shared, slug: shared? row.shareSlug : null };
}

function newSlug(): string {
    return randomBytes(12).toString('base64url');
}

export function createGraphRepository(db: Db, clock: () => string = () => new Date().toISOString()): GraphRepository {
    async function get(ownerId: string, id: string) {
        const row = db
            .select()
            .from(graphs)
            .where(and(eq(graphs.id, id), eq(graphs.ownerId, ownerId)))
            .get();
        return row ? toStoredGraph(row) : null;
    }

    function countGraphs(ownerId: string): number {
        return db.select({ value: count() }).from(graphs).where(eq(graphs.ownerId, ownerId)).get()?.value ?? 0;
    }

    function findOwned(ownerId: string, id: string) {
        return db
            .select()
            .from(graphs)
            .where(and(eq(graphs.id, id), eq(graphs.ownerId, ownerId)))
            .get();
    }

    function findShared(slug: string) {
        return db
            .select()
            .from(graphs)
            .where(and(eq(graphs.shareSlug, slug), eq(graphs.isPublic, true)))
            .get();
    }

    return {
        async list(ownerId) {
            const rows = db
                .select()
                .from(graphs)
                .where(eq(graphs.ownerId, ownerId))
                .orderBy(desc(graphs.updatedAt))
                .all();
            return rows.map(toStoredGraph);
        },

        get,

        async save(ownerId, input, expectedRevision) {
            if (expectedRevision === 0) {
                // "This graph is new": insert it, unless this owner already has one with that id.
                const existing = await get(ownerId, input.id);
                if (existing) return { ok: false, reason: 'conflict', current: existing };

                if (countGraphs(ownerId) >= LIMITS.maxGraphsPerUser) return { ok: false, reason: 'limit_reached' };
                
                const [created] = db
                    .insert(graphs)
                    .values({
                        id: input.id, 
                        ownerId, 
                        name: input.name, 
                        data: input.graph, 
                        schemaVersion: CURRENT_SCHEMA_VERSION, 
                        createdAt: input.createdAt,
                        updatedAt: input.updatedAt,
                    })
                    .onConflictDoNothing()
                    .returning()
                    .all();
                if (created) return { ok: true, graph: toStoredGraph(created) };
                    
                // It already exists, so the caller was wrong about it being new.
                const current = await get(ownerId, input.id);
                if (!current) return { ok: false, reason: 'not_found' };
                return { ok: false, reason: 'conflict', current };
            }


            // The revision check is part of the UPDATE itself, so "check, then write" happens as one step
            // and two requests can never both pass the check.
            const [updated] = db
                .update(graphs)
                .set({
                    name: input.name, 
                    data: input.graph, 
                    schemaVersion: CURRENT_SCHEMA_VERSION, 
                    revision: sql`${graphs.revision} + 1`, 
                    updatedAt: input.updatedAt, 
                })
                .where(and(eq(graphs.id, input.id), eq(graphs.ownerId, ownerId), eq(graphs.revision, expectedRevision)))
                .returning()
                .all();
            
            if (updated) return { ok: true, graph: toStoredGraph(updated) };

            // Nothing was updated. Either the graph is not there, or it has moved on to a newer revision.
            const current = await get(ownerId, input.id);
            if (!current) return { ok: false, reason: 'not_found' };
            return { ok: false, reason: 'conflict', current };
        },

        async delete(ownerId, id) {
            const removed = db
                .delete(graphs)
                .where(and(eq(graphs.id, id), eq(graphs.ownerId, ownerId)))
                .returning({ id: graphs.id })
                .all();
            return removed.length > 0;
        },

        async getShareStatus(ownerId, id) {
            const row = findOwned(ownerId, id);
            return row ? toShareStatus(row) : null;
        },

        async setSharing(ownerId, id, enabled) {
            const row = findOwned(ownerId, id);
            if (!row) return null;

            if (enabled) {
                if (row.isPublic && row.shareSlug) return toShareStatus(row);
                const [updated] = db
                    .update(graphs)
                    .set({ isPublic: true, shareSlug: newSlug() })
                    .where(and(eq(graphs.id, id), eq(graphs.ownerId, ownerId)))
                    .returning()
                    .all();
                return toShareStatus(updated);
            }

            const [updated] = db
                .update(graphs)
                .set({ isPublic: false, shareSlug: null })
                .where(and(eq(graphs.id, id), eq(graphs.ownerId, ownerId)))
                .returning()
                .all();
            return toShareStatus(updated);
        }, 

        async getShared(slug) {
            const row = findShared(slug);
            if (!row) return null;
            return {
                slug, 
                name: row.name, 
                graph: row.data, 
                schemaVersion: row.schemaVersion, 
                createdAt: row.updatedAt, 
                updatedAt: row.updatedAt
            };
        },

        async fork(ownerId, slug) {
            const source = findShared(slug);
            if (!source) return { ok: false, reason: 'not_found' };
            if (countGraphs(ownerId) >= LIMITS.maxGraphsPerUser) return { ok: false, reason: 'limit_reached' };

            // A brand-new graph: its own id, the time of the copy, revision 1, and not shared. Nothing ties it to the original.
            const timestamp = clock();
            const [created] = db
                .insert(graphs)
                .values({
                    id: randomUUID(), 
                    ownerId, 
                    name: source.name, 
                    data: source.data, 
                    schemaVersion: source.schemaVersion, 
                    createdAt: timestamp, 
                    updatedAt: timestamp
                })
                .returning()
                .all();
            return { ok: true, graph: toStoredGraph(created) };
        },
    };
}