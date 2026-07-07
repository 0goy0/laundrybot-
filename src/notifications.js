const { getQueueForType, removeFromQueue } = require('./db');

async function notifyQueue(telegram, machineType) {
  const queue = getQueueForType.all(machineType);
  if (queue.length === 0) return;

  const next = queue[0];
  removeFromQueue.run(next.id);

  try {
    await telegram.sendMessage(
      next.telegram_chat_id,
      `A ${machineType} is now free! Use /start to book it.`
    );
  } catch (e) {
    console.error(`Failed to notify queued user ${next.telegram_user_id}:`, e.message);
  }
}

module.exports = { notifyQueue };
