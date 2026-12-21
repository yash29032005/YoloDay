import express from 'express';
import { registerRoutes } from './routes';

export {
  verifyRazorpayCheckoutSignature,
  verifyRazorpayWebhookSignature,
} from './services/razorpay';
export { DEFAULT_WEB_URL } from './config/env';

const app = express();
app.set('trust proxy', 1); // Render etc. sit behind one proxy hop (for req.ip)
registerRoutes(app);

export default app;
