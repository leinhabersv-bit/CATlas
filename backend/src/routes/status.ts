import { Router, type Request, type Response } from 'express';

export const statusRoutes = ['/api/v1/status', '/api/health'] as const;

export function createStatusRouter(): Router {
  const router = Router();
  router.get('/status', (_req: Request, res: Response) => {
    res.json({
      success: true,
      service: 'CATlas API',
      version: 1,
      provider: 'self-hosted',
      sources: ['vtop', 'lms', 'vitol'],
      release:
        process.env.VERCEL_DEPLOYMENT_ID?.replace(/^dpl_/, '') ??
        process.env.VERCEL_GIT_COMMIT_SHA,
      timetableMatching: 'required-for-semester-classification',
      authentication: 'attended-vtop',
      liveUpstreamHealth: 'not_checked',
    });
  });
  return router;
}
