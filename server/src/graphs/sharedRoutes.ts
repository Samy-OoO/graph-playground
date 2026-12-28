import { Router, type Request, type RequestHandler, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { GraphRepository } from "./graphRepository";

const SLUG_FORMAT = /^[A-Za-z0-9_-]{8,64}$/;

export type SharedRouterOptions = {
    graphs: GraphRepository;
    authenticate: RequestHandler; // Used only for forking.
    rateLimit: { windowMs: number; limit: number }; // How many requests one IP address gets per time window.
};

// Express types a route parameter as "string or list of strings" once a middleware sits in front of the handler.
// A link is always one string, so say so in one place.
function slugOf(req: Request): string {
    return String(req.params.slug);
}

function sendNotFound(res: Response) {
    res.status(404).json({ error: 'This link does not work. The graph may no longer be shared.' });
}


export function createSharedRouter({ graphs, authenticate, rateLimit: limits }: SharedRouterOptions): Router {
    const router = Router();

    router.use(
        rateLimit({
            ...limits, 
            standardHeaders: 'draft-7', 
            legacyHeaders: false, 
            message: { error: 'Too many requests. Please wait a moment and try again.' }, 
        }), 
    );

    // Public: anybodywith the link, signed in or not.
    router.get('/:slug', async (req, res) => {
        res.set('Cache-Control', 'no-store');

        const slug = slugOf(req);
        if (!SLUG_FORMAT.test(slug)) return sendNotFound(res);

        const shared = await graphs.getShared(slug);
        if (!shared) return sendNotFound(res);
        res.json(shared);
    });

    // Copies the shared graph into the signed-in user's own account.
    // Who owns the copy comes from the session (res.locals.userId), never from anything in the request.
    router.post('/:slug/fork', authenticate, async (req, res) => {
        const slug = slugOf(req);
        if (!SLUG_FORMAT.test(slug)) return sendNotFound(res);

        const result = await graphs.fork(res.locals.userId as string, slug);
        if (result.ok) {
            res.status(201).json(result.graph);
            return;
        }
        if (result.reason === 'limit_reached') {
            res.status(403).json({ error: 'You have reached the limit of graphs. Delete some to save more.' });
            return;
        }
        sendNotFound(res);
    });

    return router;
}
