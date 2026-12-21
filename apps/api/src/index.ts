import app from './app';
import { connectMongo, mongoConfigured } from './db';
import { startSyncScheduler } from './integrationSync';

const port = Number(process.env.PORT) || 4000;

async function main(): Promise<void> {
  if (mongoConfigured()) {
    // Connect + create indexes before serving; on failure connectMongo
    // schedules background retries and requests fail until Mongo is up
    // (never a silent JSON fallback once MONGO_URL is set).
    await connectMongo().catch(() => undefined);
  } else {
    console.log(
      'MONGO_URL not set — using JSON file store (local dev only; ' +
        'set MONGO_URL to your MongoDB Atlas connection string in production)',
    );
  }
  app.listen(port, () => {
    console.log(`yoloday-api listening on http://localhost:${port}`);
    // Hourly Google Calendar + Jira sync for all connected accounts
    // (SYNC_INTERVAL_MINUTES, default 60, 0 disables). Single
    // instance on Render free, so the in-process scheduler is the
    // only runner; see integrationSync.ts.
    startSyncScheduler();
  });
}

void main();
