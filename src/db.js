const { DatabaseSync } = require('node:sqlite');
const path = require('path');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'laundrybot.db');
const db = new DatabaseSync(dbPath);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

// Schema must exist before any db.prepare() calls
db.exec(`
  CREATE TABLE IF NOT EXISTS Machine (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    type   TEXT NOT NULL CHECK(type IN ('washer','dryer')),
    label  TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'free' CHECK(status IN ('free','booked','in_use'))
  );

  CREATE TABLE IF NOT EXISTS Booking (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_id       INTEGER NOT NULL REFERENCES Machine(id),
    telegram_user_id INTEGER NOT NULL,
    telegram_chat_id INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL,
    booked_at        TEXT NOT NULL DEFAULT (datetime('now')),
    started_at       TEXT,
    expected_end_at  TEXT,
    status           TEXT NOT NULL DEFAULT 'booked'
                         CHECK(status IN ('booked','in_use','done','cancelled')),
    done_notified    INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS Queue (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    machine_type     TEXT NOT NULL CHECK(machine_type IN ('washer','dryer')),
    telegram_user_id INTEGER NOT NULL,
    telegram_chat_id INTEGER NOT NULL,
    requested_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

// Migrate existing DBs that don't have done_notified yet
try { db.exec(`ALTER TABLE Booking ADD COLUMN done_notified INTEGER NOT NULL DEFAULT 0`); } catch (_) {}

// ── Machine ──────────────────────────────────────────────────────────────────
const getAllMachines        = db.prepare('SELECT * FROM Machine ORDER BY type, id');
const getMachinesByType     = db.prepare('SELECT * FROM Machine WHERE type = ? ORDER BY id');
const getMachineById        = db.prepare('SELECT * FROM Machine WHERE id = ?');
const getFreeMachinesByType = db.prepare(`SELECT * FROM Machine WHERE type = ? AND status = 'free'`);
const updateMachineStatus   = db.prepare('UPDATE Machine SET status = ? WHERE id = ?');

// ── Booking ──────────────────────────────────────────────────────────────────
const createBooking = db.prepare(`
  INSERT INTO Booking (machine_id, telegram_user_id, telegram_chat_id, duration_minutes, booked_at)
  VALUES (?, ?, ?, ?, datetime('now'))
`);

const getBookingById = db.prepare('SELECT * FROM Booking WHERE id = ?');

const getActiveBookingForUser = db.prepare(`
  SELECT b.*, m.label AS machine_label, m.type AS machine_type
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE b.telegram_user_id = ? AND b.status IN ('booked','in_use')
  ORDER BY b.id DESC LIMIT 1
`);

const getActiveBookingsForUser = db.prepare(`
  SELECT b.*, m.label AS machine_label, m.type AS machine_type
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE b.telegram_user_id = ? AND b.status IN ('booked','in_use')
  ORDER BY b.id ASC
`);

const getActiveBookingForMachine = db.prepare(`
  SELECT * FROM Booking WHERE machine_id = ? AND status IN ('booked','in_use') LIMIT 1
`);

const startBooking = db.prepare(`
  UPDATE Booking
  SET started_at      = datetime('now'),
      expected_end_at = datetime('now', '+' || duration_minutes || ' minutes'),
      status          = 'in_use'
  WHERE id = ?
`);

const endBooking    = db.prepare(`UPDATE Booking SET status = 'done'      WHERE id = ?`);
const cancelBooking = db.prepare(`UPDATE Booking SET status = 'cancelled' WHERE id = ?`);

// Soonest in_use booking to finish for a machine type
const getNextFreeBookingForType = db.prepare(`
  SELECT b.expected_end_at, m.label AS machine_label
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE m.type = ? AND b.status = 'in_use' AND b.expected_end_at IS NOT NULL
  ORDER BY b.expected_end_at ASC
  LIMIT 1
`);

// in_use bookings past expected_end_at but not yet notified
const getBookingsToNotify = db.prepare(`
  SELECT b.*, m.label AS machine_label, m.type AS machine_type
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE b.status = 'in_use'
    AND b.expected_end_at IS NOT NULL
    AND b.expected_end_at < datetime('now')
    AND b.done_notified = 0
`);

const markDoneNotified = db.prepare(`UPDATE Booking SET done_notified = 1 WHERE id = ?`);

// in_use bookings past expected_end_at + 15-minute grace
const getExpiredBookings = db.prepare(`
  SELECT b.*, m.label AS machine_label, m.type AS machine_type
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE b.status = 'in_use'
    AND b.expected_end_at IS NOT NULL
    AND datetime(b.expected_end_at, '+15 minutes') < datetime('now')
`);

// booked (unstarted) bookings older than 20 minutes
const getStalledBookings = db.prepare(`
  SELECT b.*, m.label AS machine_label, m.type AS machine_type
  FROM Booking b JOIN Machine m ON b.machine_id = m.id
  WHERE b.status = 'booked'
    AND datetime(b.booked_at, '+20 minutes') < datetime('now')
`);

// ── Queue ────────────────────────────────────────────────────────────────────
const addToQueue      = db.prepare(`INSERT INTO Queue (machine_type, telegram_user_id, telegram_chat_id) VALUES (?, ?, ?)`);
const getQueueForType = db.prepare(`SELECT * FROM Queue WHERE machine_type = ? ORDER BY requested_at ASC`);
const isUserInQueue   = db.prepare(`SELECT * FROM Queue WHERE machine_type = ? AND telegram_user_id = ?`);
const removeFromQueue = db.prepare(`DELETE FROM Queue WHERE id = ?`);

module.exports = {
  db,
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
  cancelBooking,
  getNextFreeBookingForType,
  getBookingsToNotify,
  markDoneNotified,
  getExpiredBookings,
  getStalledBookings,
  addToQueue,
  getQueueForType,
  isUserInQueue,
  removeFromQueue,
};
