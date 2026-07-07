require('dotenv').config();
require('./db');
const { bot }            = require('./bot');
const { startScheduler } = require('./scheduler');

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
