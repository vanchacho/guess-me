import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createBank, createDemoBank } from './bank.js';
import { createSms, demoSms } from './sms.js';
import { createService } from './service.js';
import { createApp } from './app.js';

let config;
try { config = loadConfig(process.env, process.argv.includes('--demo')); } catch (e) {
  console.error(e.message);
  process.exit(1);
}
const bank = config.demo ? createDemoBank(config) : createBank(config);
const service = createService({
  db: openDb(config.dbPath), bank, baseUrl: config.baseUrl,
  sendSms: config.demo ? demoSms : createSms(config),
});
service.recover();

let sweeping = false;
setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  try { await service.sweep(); } catch (e) { console.error(e); } finally { sweeping = false; }
}, 60_000);

const app = createApp({ service, config, demoBank: config.demo ? bank : null });
app.listen(config.port, config.demo ? '127.0.0.1' : undefined, () => {
  console.log(`Guess Me${config.demo ? ' (DEMO)' : ''}: ${config.demo ? config.baseUrl : `port ${config.port}`}`);
});
