const {
  getBookingsToNotify,
  markDoneNotified,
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
  await notifyTimesUp(telegram);
  await autoExpireInUse(telegram);
  await autoCancelStalled(telegram);
}

// Ping user when their expected_end_at is reached
async function notifyTimesUp(telegram) {
  const bookings = getBookingsToNotify.all();
  for (const booking of bookings) {
    markDoneNotified.run(booking.id);
    try {
      await telegram.sendMessage(
        booking.telegram_chat_id,
        `Your laundry on ${booking.machine_label} should be done now! Go collect it and press End.`
      );
    } catch (e) {
      console.error(`Failed to notify done for booking ${booking.id}:`, e.message);
    }
  }
}

// Auto-free machines that ran 15 min past their end time
async function autoExpireInUse(telegram) {
  const expired = getExpiredBookings.all();
  for (const booking of expired) {
    endBooking.run(booking.id);
    updateMachineStatus.run('free', booking.machine_id);
    try {
      await telegram.sendMessage(
        booking.telegram_chat_id,
        `${booking.machine_label} has been automatically freed — it ran 15 min past the expected end time.`
      );
    } catch (e) {
      console.error(`Failed to notify expired booking ${booking.id}:`, e.message);
    }
    await notifyQueue(telegram, booking.machine_type);
  }
}

// Auto-cancel bookings that were never started after 20 min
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
      console.error(`Failed to notify stalled booking ${booking.id}:`, e.message);
    }
    await notifyQueue(telegram, booking.machine_type);
  }
}

module.exports = { startScheduler };
