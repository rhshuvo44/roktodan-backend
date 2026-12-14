import app from './app';
import { logger } from './infrastructure/logging/logger';

const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  logger.info(`RoktoDan (রক্তদান) Backend running on port ${PORT}`);
});
