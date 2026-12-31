import { createChecker } from './checker.js';
import { loadConfig } from './config.js';
import { openDb } from './db.js';
import { createKeepz } from './keepz.js';
import { createManualPayments } from './manual.js';
import { createSms, demoSms } from './sms.js';
import { createService } from './service.js';
import { createApp } from './app.js';

let config; let payments;
try {
  config = loadConfig(process.env, process.argv.includes('--demo'));
  payments = config.manual ? createManualPayments() : createKeepz(config); // throws on malformed keys
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
const service = createService({
  db: openDb(config.dbPath), payments, baseUrl: config.baseUrl,
  readProof: config.manual && config.aiKey ? createChecker(config) : null,
  recipient: config.recipient, autoSend: config.autoSend,
  sendSms: config.test ? demoSms : createSms(config),
});
service.recover();

let sweeping = false;
setInterval(async () => {
  if (sweeping) return;
  sweeping = true;
  try { await service.sweep(); } catch (e) { console.error(e); } finally { sweeping = false; }
}, 60_000);

const app = createApp({ service, config, payments });
app.listen(config.port, config.demo ? '127.0.0.1' : undefined, () => {
  if (config.demo) console.log(`ადმინი: ${config.baseUrl}/admin  პაროლი: ${config.adminPassword}`);
  console.log(`Guess Me${config.demo ? ' (DEMO)' : config.test ? ' (TEST)' : ''}: ${config.demo ? config.baseUrl : `port ${config.port}`}`);
});
