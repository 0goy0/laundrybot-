require('dotenv').config();
const { db } = require('./db');

db.exec(`DELETE FROM Queue`);
db.exec(`DELETE FROM Booking`);
db.exec(`DELETE FROM Machine`);
db.exec(`DELETE FROM sqlite_sequence WHERE name IN ('Machine','Booking','Queue')`);

const insert = db.prepare(`INSERT INTO Machine (type, label, status) VALUES (?, ?, 'free')`);

// Adjust counts to match your actual hall laundry room
for (let i = 1; i <= 4; i++) insert.run('washer', `Washer ${i}`);
for (let i = 1; i <= 2; i++) insert.run('dryer',  `Dryer ${i}`);

console.log('Seeded 4 washers and 2 dryers.');
