require('dotenv').config();
const { Telegraf, Markup, session } = require('telegraf');
const {
  getAllMachines,
  getMachinesByType,
  getMachineById,
  getFreeMachinesByType,
  updateMachineStatus,
  createBooking,
  getBookingById,
  getActiveBookingForUser,
  getActiveBookingsForUser,
  getActiveBookingForMachine,
  startBooking,
  endBooking,
  getNextFreeBookingForType,
  addToQueue,
  getQueueForType,
  isUserInQueue,
} = require('./db');
const { notifyQueue } = require('./notifications');

const MAX_BOOKINGS = 2;

const bot = new Telegraf(process.env.BOT_TOKEN);

bot.use(session({ defaultSession: () => ({ step: null, machineId: null }) }));

// ── /start ───────────────────────────────────────────────────────────────────
bot.start(async (ctx) => {
  ctx.session = { step: null, machineId: null };
  await ctx.reply(
    'Welcome to LaundryBot!\nWhat would you like to use?',
    mainMenu()
  );
});

// ── Type selection ────────────────────────────────────────────────────────────
bot.action(/^type:(washer|dryer)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const type   = ctx.match[1];
  const userId = ctx.from.id;

  // Block if user already has 2 active bookings
  const activeBookings = getActiveBookingsForUser.all(userId);
  if (activeBookings.length >= MAX_BOOKINGS) {
    const lines = activeBookings.map((b) => {
      const word = b.status === 'in_use' ? 'in use' : 'booked';
      return `• ${b.machine_label} — ${word}`;
    });
    await ctx.editMessageText(
      `You already have ${MAX_BOOKINGS} active bookings:\n${lines.join('\n')}\n\nEnd one before booking another.`,
      Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]])
    );
    return;
  }

  // Show all machines of this type with live status
  const machines     = getMachinesByType.all(type);
  const statusLines  = machines.map((m) => machineStatusLine(m));
  const free         = machines.filter((m) => m.status === 'free');
  const typeName     = capitalize(pluralType(type));

  if (machines.length === 0) {
    await ctx.editMessageText(
      `No ${pluralType(type)} have been set up yet. Ask your hall admin to seed the bot.`,
      Markup.inlineKeyboard([[Markup.button.callback('Back', 'menu')]])
    );
    return;
  }

  if (free.length === 0) {
    const next      = getNextFreeBookingForType.get(type);
    const timeNote  = next
      ? `\nSoonest free: ~${minsRemaining(next.expected_end_at)} min`
      : '';
    await ctx.editMessageText(
      `${typeName}:\n${statusLines.join('\n')}\n\nAll ${pluralType(type)} are in use.${timeNote}`,
      Markup.inlineKeyboard([
        [Markup.button.callback('Get in line', `queue:${type}`)],
        [Markup.button.callback('Back', 'menu')],
      ])
    );
    return;
  }

  const buttons = free.map((m) => [Markup.button.callback(m.label, `machine:${m.id}`)]);
  buttons.push([Markup.button.callback('Back', 'menu')]);

  await ctx.editMessageText(
    `${typeName}:\n${statusLines.join('\n')}\n\nPick a free machine to book:`,
    Markup.inlineKeyboard(buttons)
  );
});

// ── Machine selection ─────────────────────────────────────────────────────────
bot.action(/^machine:(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const machineId = parseInt(ctx.match[1]);
  const machine   = getMachineById.get(machineId);

  if (!machine || machine.status !== 'free') {
    await ctx.editMessageText(
      'That machine just became unavailable. Please try again.',
      Markup.inlineKeyboard([[Markup.button.callback('Back to menu', 'menu')]])
    );
    return;
  }

  ctx.session.machineId = machineId;

  await ctx.editMessageText(
    `You selected ${machine.label}. How long do you need?`,
    durationKeyboard(machineId, machine.type)
  );
});

// ── Duration selection (preset) ───────────────────────────────────────────────
bot.action(/^dur:(\d+):(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  await doBook(ctx, parseInt(ctx.match[1]), parseInt(ctx.match[2]), false);
});

// ── Duration selection (custom) ───────────────────────────────────────────────
bot.action(/^dur:(\d+):custom$/, async (ctx) => {
  await ctx.answerCbQuery();
  ctx.session.step      = 'awaiting_custom_duration';
  ctx.session.machineId = parseInt(ctx.match[1]);
  await ctx.editMessageText('How many minutes do you need? (Type a number, e.g. 75)');
});

// ── /status ───────────────────────────────────────────────────────────────────
bot.command('status', async (ctx) => {
  const machines = getAllMachines.all();
  const lines    = machines.map((m) => machineStatusLine(m));
  await ctx.reply('Machine status:\n\n' + lines.join('\n'));
});

// ── Incoming text (custom duration input) ─────────────────────────────────────
bot.on('text', async (ctx) => {
  if (ctx.session?.step === 'awaiting_custom_duration') {
    const minutes = parseInt(ctx.message.text.trim());
    if (isNaN(minutes) || minutes < 5 || minutes > 300) {
      await ctx.reply('Please enter a whole number between 5 and 300.');
      return;
    }
    ctx.session.step = null;
    await doBook(ctx, ctx.session.machineId, minutes, true);
    return;
  }
  await ctx.reply('Use /start to open the main menu.');
});

// ── Start machine ─────────────────────────────────────────────────────────────
bot.action(/^start:(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const bookingId = parseInt(ctx.match[1]);
  const booking   = getBookingById.get(bookingId);

  if (!booking || booking.status !== 'booked' || booking.telegram_user_id !== ctx.from.id) {
    await ctx.editMessageText(
      'This booking is no longer valid.',
      Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]])
    );
    return;
  }

  startBooking.run(bookingId);
  updateMachineStatus.run('in_use', booking.machine_id);

  const updated = getBookingById.get(bookingId);
  const machine  = getMachineById.get(booking.machine_id);
  const mins     = minsRemaining(updated.expected_end_at);

  await ctx.editMessageText(
    `${machine.label} is now in use.\n${mins} min remaining.\n\nPress End when you collect your laundry.`,
    Markup.inlineKeyboard([[Markup.button.callback('End', `end:${bookingId}`)]])
  );
});

// ── End machine ───────────────────────────────────────────────────────────────
bot.action(/^end:(\d+)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const bookingId = parseInt(ctx.match[1]);
  const booking   = getBookingById.get(bookingId);

  if (!booking || booking.status !== 'in_use' || booking.telegram_user_id !== ctx.from.id) {
    await ctx.editMessageText(
      'This session is no longer active.',
      Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]])
    );
    return;
  }

  endBooking.run(bookingId);
  const machine = getMachineById.get(booking.machine_id);
  updateMachineStatus.run('free', machine.id);

  await ctx.editMessageText(`${machine.label} is now free. All done!`);

  await notifyQueue(ctx.telegram, machine.type);
});

// ── Queue ─────────────────────────────────────────────────────────────────────
bot.action(/^queue:(washer|dryer)$/, async (ctx) => {
  await ctx.answerCbQuery();
  const type   = ctx.match[1];
  const userId = ctx.from.id;
  const chatId = ctx.chat.id;

  const alreadyQueued = isUserInQueue.get(type, userId);
  if (!alreadyQueued) {
    addToQueue.run(type, userId, chatId);
  }

  const queue    = getQueueForType.all(type);
  const position = queue.findIndex((q) => q.telegram_user_id === userId) + 1;
  const machines = getMachinesByType.all(type);
  const statusLines = machines.map((m) => machineStatusLine(m));

  const queueNote = position === 1
    ? `You're next in line.`
    : `You're #${position} in line (${position - 1} person${position - 1 > 1 ? 's' : ''} ahead of you).`;

  await ctx.editMessageText(
    `${capitalize(pluralType(type))}:\n${statusLines.join('\n')}\n\n${queueNote}\nWe'll notify you when one is free.`,
    Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]])
  );
});

// ── Main menu callback ────────────────────────────────────────────────────────
bot.action('menu', async (ctx) => {
  await ctx.answerCbQuery();
  ctx.session = { step: null, machineId: null };
  await ctx.editMessageText('What would you like to use?', mainMenu());
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function mainMenu() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('Wash', 'type:washer')],
    [Markup.button.callback('Dry',  'type:dryer')],
  ]);
}

function durationKeyboard(machineId, type) {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback('30 min', `dur:${machineId}:30`),
      Markup.button.callback('45 min', `dur:${machineId}:45`),
    ],
    [
      Markup.button.callback('60 min', `dur:${machineId}:60`),
      Markup.button.callback('90 min', `dur:${machineId}:90`),
    ],
    [Markup.button.callback('Custom', `dur:${machineId}:custom`)],
    [Markup.button.callback('Back',   `type:${type}`)],
  ]);
}

function machineStatusLine(m) {
  if (m.status === 'free') return `• ${m.label} — Free`;
  const booking = getActiveBookingForMachine.get(m.id);
  if (m.status === 'booked') return `• ${m.label} — Booked (not started yet)`;
  if (booking?.expected_end_at) {
    const mins = minsRemaining(booking.expected_end_at);
    return `• ${m.label} — In use, ${mins} min left`;
  }
  return `• ${m.label} — In use`;
}

async function doBook(ctx, machineId, duration, isReply) {
  const machine = getMachineById.get(machineId);

  if (!machine || machine.status !== 'free') {
    const msg = 'That machine just became unavailable. Please start over.';
    const kb  = Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]]);
    isReply ? await ctx.reply(msg, kb) : await ctx.editMessageText(msg, kb);
    return;
  }

  // Final guard: recheck limit at booking time
  const activeBookings = getActiveBookingsForUser.all(ctx.from.id);
  if (activeBookings.length >= MAX_BOOKINGS) {
    const msg = `You already have ${MAX_BOOKINGS} active bookings. End one before booking another.`;
    const kb  = Markup.inlineKeyboard([[Markup.button.callback('Main menu', 'menu')]]);
    isReply ? await ctx.reply(msg, kb) : await ctx.editMessageText(msg, kb);
    return;
  }

  const { lastInsertRowid: bookingId } = createBooking.run(machineId, ctx.from.id, ctx.chat.id, duration);
  updateMachineStatus.run('booked', machineId);

  const text = `${machine.label} is booked for ${duration} min.\n\nGo start the machine, then press Start.`;
  const kb   = Markup.inlineKeyboard([[Markup.button.callback('Start now', `start:${bookingId}`)]]);

  isReply ? await ctx.reply(text, kb) : await ctx.editMessageText(text, kb);
}

function parseSqliteUTC(str) {
  return new Date(str.replace(' ', 'T') + 'Z');
}

function minsRemaining(endAtStr) {
  const diff = parseSqliteUTC(endAtStr) - Date.now();
  return Math.max(0, Math.round(diff / 60000));
}

function pluralType(type) {
  return type === 'washer' ? 'washers' : 'dryers';
}

function capitalize(str) {
  return str.charAt(0).toUpperCase() + str.slice(1);
}

module.exports = { bot };
