const {
  getExpiredBookings,
  getStalledBookings,
  endBooking,
  cancelBooking,
  updateMachineStatus,
} = require('./db');
const { notifyQueue } = require('./notifications');

function startScheduler(telegram) {
  setInterval(() => runChecks(telegram), 60 * 1000);
}

async function runChecks(telegram) {
  await autoExpireInUse(telegram);
  await autoCancelStalled(telegram);
}

async function autoExpireInUse(telegram) {
  const expired = getExpiredBookings.all();
  for (const booking of expired) {
    endBooking.run(booking.id);
    updateMachineStatus.run('free', booking.machine_id);

    try {
      await telegram.sendMessage(
        booking.telegram_chat_id,
        `Your session on ${booking.machine_label} ran past the expected end time + 15 min grace. It has been marked free automatically.`
      );
    } catch (e) {
      console.error(`Failed to notify expired booking user ${booking.telegram_user_id}:`, e.message);
    }

    await notifyQueue(telegram, booking.machine_type);
  }
}

async function autoCancelStalled(telegram) {
  const stalled = getStalledBookings.all();
  for (const booking of stalled) {
    cancelBooking.run(booking.id);
    updateMachineStatus.run('free', booking.machine_id);

    try {
      await telegram.sendMessage(
        booking.telegram_chat_id,
        `Your booking for ${booking.machine_label} was automatically cancelled — it wasn't started within 20 minutes. Use /start to rebook.`
      );
    } catch (e) {
      console.error(`Failed to notify stalled booking user ${booking.telegram_user_id}:`, e.message);
    }

    await notifyQueue(telegram, booking.machine_type);
  }
}

module.exports = { startScheduler };
