require('dotenv').config();
const { db } = require('./db');
const { bot }            = require('./bot');
const { startScheduler } = require('./scheduler');

if (process.env.SEED_ON_START === 'true') {
  try { db.exec(`DELETE FROM Queue`); }    catch (_) {}
  try { db.exec(`DELETE FROM Booking`); }  catch (_) {}
  try { db.exec(`DELETE FROM Machine`); }  catch (_) {}
  try { db.exec(`DELETE FROM sqlite_sequence WHERE name IN ('Machine','Booking','Queue')`); } catch (_) {}
  const ins = db.prepare(`INSERT INTO Machine (type, label, status) VALUES (?, ?, 'free')`);
  for (let i = 1; i <= 4; i++) ins.run('washer', `Washer ${i}`);
  for (let i = 1; i <= 2; i++) ins.run('dryer',  `Dryer ${i}`);
  console.log('DB seeded: 4 washers, 2 dryers.');
}

startScheduler(bot.telegram);

const domain = process.env.WEBHOOK_DOMAIN;
const port   = parseInt(process.env.PORT) || 3000;

if (domain) {
  bot.launch({
    webhook: { domain, port },
  }).then(() => console.log(`LaundryBot running via webhook on port ${port}`));
} else {
  bot.launch(() => console.log('LaundryBot running (long polling)'));
}

process.once('SIGINT',  () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
