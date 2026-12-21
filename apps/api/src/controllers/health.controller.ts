import { Router } from 'express';
import { databaseStatus } from '../config/db';
import { isProduction } from '../services/auth';
import { syncSchedulerStatus } from '../services/integrationSync';
import { INTEGRATION_PROVIDERS, encryptionConfigured, missingEnvFor } from '../services/integrations';
import { redisConfigured } from '../services/redisCache';

const router = Router();

router.get('/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'yoloday-api',
    version: '0.3.0',
    database: databaseStatus(),
    auth: {
      email: Boolean(process.env.BREVO_API_KEY) || !isProduction(),
      google: Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
      github: Boolean(process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET),
    },
    payments: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
    integrations: {
      encryption: encryptionConfigured(),
      configured: INTEGRATION_PROVIDERS.filter(
        (provider) => missingEnvFor(provider).length === 0,
      ).map((provider) => provider.id),
      // Optional cache + hourly scheduler (counts only, no accounts).
      redisConfigured: redisConfigured(),
      syncScheduler: syncSchedulerStatus(),
    },
  });
});


export default router;
