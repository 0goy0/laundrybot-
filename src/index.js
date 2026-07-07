require('dotenv').config();
const { db } = require('./db');
const { bot }            = require('./bot');
const { startScheduler } = require('./scheduler');

if (process.env.SEED_ON_START === 'true') {
  db.exec(`DELETE FROM Queue; DELETE FROM Booking; DELETE FROM Machine;
    DELETE FROM sqlite_sequence WHERE name IN ('Machine','Booking','Queue');`);
  const ins = db.prepare(`INSERT INTO Machine (type, label, status) VALUES (?, ?, 'free')`);
  for (let i = 1; i <= 4; i++) ins.run('washer', `Washer ${i}`);
  for (let i = 1; i <= 2; i++) ins.run('dryer',  `Dryer ${i}`);
  console.log('DB seeded.');
}

startScheduler(bot.telegram);

const domain = process.env.WEBHOOK_DOMAIN;
const port   = parseInt(process.env.PORT) || 3000;

if (domain) {
  // Webhook mode (production)
  bot.launch({
    webhook: { domain, port },
  }).then(() => console.log(`LaundryBot running via webhook on port ${port}`));
} else {
  // Long polling mode (local dev)
  bot.launch(() => console.log('LaundryBot running (long polling)'));
}

process.once('SIGINT',  () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
