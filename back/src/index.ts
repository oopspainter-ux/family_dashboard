import 'dotenv/config';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { log } from './lib/logger.js';

const config = loadConfig();

createApp(config).listen(config.port, () => {
  log('info', `back listening on http://localhost:${config.port}`, { env: config.nodeEnv });
});
