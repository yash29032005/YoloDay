import express, { Express } from 'express';
import { corsMiddleware } from '../middleware/cors';
import { errorHandler, notFound } from '../middleware/error';
import healthRouter from '../controllers/health.controller';
import authRouter from '../controllers/auth.controller';
import accountRouter from '../controllers/account.controller';
import tasksRouter from '../controllers/tasks.controller';
import notesTagsRouter from '../controllers/notesTags.controller';
import graphRouter from '../controllers/graph.controller';
import integrationsRouter from '../controllers/integrations.controller';
import webhookRouter from '../controllers/webhook.controller';
import slackRouter from '../controllers/slack.controller';
import legacyProfileRouter from '../controllers/legacyProfile.controller';
import { paymentsRouter, rawPaymentsRouter } from '../controllers/payments.controller';

// Mount order matters: raw-body webhook/command routes run before the
// JSON/form parsers so signatures verify over the exact bytes.
export function registerRoutes(app: Express): void {
  app.use(corsMiddleware);
  app.use(rawPaymentsRouter);
  app.use(slackRouter);
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));
  app.use(express.text({ type: 'text/plain', limit: '64kb' }));
  app.use(healthRouter);
  app.use(authRouter);
  app.use(accountRouter);
  app.use(tasksRouter);
  app.use(notesTagsRouter);
  app.use(graphRouter);
  app.use(integrationsRouter);
  app.use(webhookRouter);
  app.use(paymentsRouter);
  app.use(legacyProfileRouter);
  app.use(notFound);
  app.use(errorHandler);
}
