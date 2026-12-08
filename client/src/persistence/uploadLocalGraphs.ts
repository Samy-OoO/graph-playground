import { ConflictError } from './conflictError';
import type { GraphRepository, GraphSummary } from './repository';
import { UnauthorizedError } from './unauthorizedError';

export type UploadReport = {
    uploaded: number;
    // Graphs the account turned out to have already, for example because another tab uploaded them a moment ago.
    alreadyThere: number;
    failed: { name: string; message: string }[];
};

// The graphs on this device that the account does not have yet. Graphs are matched by id, and a graph keeps its id
// when it is uploaded, so uploading the same graph twice never makes a duplicate.
export async function findGraphsToUpload(local: GraphRepository, account: GraphRepository): Promise<GraphSummary[]> {
    const onDevice = await local.list();

    // Nothing on this device, so there is nothing to compare, and no reason to ask the server anything.
    if (onDevice.length === 0) return [];

    const inAccount = new Set((await account.list()).map((graph) => graph.id));
    return onDevice.filter((graph) => !inAccount.has(graph.id));
}

// Copies the graphs that are only on this device into the account. The copies on this device are left alone.
// One graph that cannot be uploaded does not stop the others. It is listed in the report instead.
export async function uploadLocalGraphs(local: GraphRepository, account: GraphRepository): Promise<UploadReport> {
    const report: UploadReport = { uploaded: 0, alreadyThere: 0, failed: [] };

    // One at a time: simple, gentle on the server, and the report stays in a sensible order.
    for (const summary of await findGraphsToUpload(local, account)) {
        try {
            const document = await local.get(summary.id);
            // It was removed from this device after the list was made, so there is nothing left to upload.
            if (!document) continue;

            await account.save(document);
            report.uploaded += 1;
        } catch (error) {
            // Every remaining graph would fail the same way, so stop instead of reporting them one by one.
            if (error instanceof UnauthorizedError) throw error;

            // A save of a "new" graph is refused when the account already has that id. That is fine here:
            // never overwrite what is in the account.
            if (error instanceof ConflictError) {
                report.alreadyThere += 1;
                continue;
            }

            report.failed.push({
                name: summary.name,
                message: error instanceof Error ? error.message : 'An unknown problem came up.',
            });
        }
    }

    return report;
}