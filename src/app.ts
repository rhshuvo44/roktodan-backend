import express from 'express';
import { setupSecurity } from './common/middleware/security';
import authRouter from './modules/auth/auth.routes';
import healthRouter from './modules/health/health.routes';

const app = express();
setupSecurity(app);
app.use(express.json());

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/health', healthRouter);

export default app;
