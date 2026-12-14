const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../lib/db');
const auth = require('../lib/auth');
const { jobCard } = require('../lib/workshop');
const { dhakaDate, reminderStage } = require('../lib/notifications');

const card = {
  workCompleted: 'Replaced filter',
  labor: [{ mechanic: 'Ali', hours: 1.25 }, { mechanic: 'Mira', hours: 0.5 }],
  parts: [{ name: 'Filter', quantity: 2 }],
  invoiceTotal: 1,
};

test('job card preserves approved pricing and totals labor and parts', () => {
  const result = jobCard(card, { price: 500, quotation: { amount: 750 } }, { name: 'Manager' });
  assert.equal(result.invoiceTotal, 750);
  assert.equal(result.laborHours, 1.75);
  assert.equal(result.partsUsed, 'Filter × 2');
  assert.throws(() => jobCard({ ...card, labor: [{ mechanic: 'Ali', hours: -1 }] }, {}, {}));
  assert.throws(() => jobCard({ ...card, parts: [{ name: 'Filter', quantity: 1.5 }] }, {}, {}));
});

test('renewal window follows Bangladesh midnight and skips expired policies', () => {
  const today = dhakaDate(new Date('2026-12-31T18:00:00Z'));
  assert.equal(today, '2027-01-01');
  assert.equal(reminderStage('2027-01-08', today), 'upcoming');
  assert.equal(reminderStage('2027-01-09', today), null);
  assert.equal(reminderStage(today, today), 'today');
  assert.equal(reminderStage('2026-12-31', today), null);
});

test('status changes queue one alert per channel and retries skip completed deliveries', async t => {
  const jobs = new Map();
  const queue = {
    async updateOne({ _id }, update) {
      if (update.$setOnInsert && !jobs.has(_id)) jobs.set(_id, { ...update.$setOnInsert, _id });
      const row = jobs.get(_id);
      Object.assign(row, update.$set);
      for (const field of Object.keys(update.$unset || {})) delete row[field];
    },
    async findOneAndUpdate({ _id, nextAttempt }, update) {
      const row = jobs.get(_id);
      if (!row.nextAttempt || row.nextAttempt > nextAttempt.$lte) return null;
      row.attempts++;
      Object.assign(row, update.$set);
      return row;
    },
  };
  const users = { findOne: async () => ({ email: 'fixture@example.com', phone: '01700000000' }) };
  t.mock.method(db, 'col', async name => ({ notifications: queue, users })[name]);
  t.mock.method(auth, 'writeAuditLog', async () => {});
  const previous = process.env;
  process.env = {};
  t.after(() => { process.env = previous; });
  delete require.cache[require.resolve('../lib/notifications')];
  const { notifyStatus } = require('../lib/notifications');
  const loan = { _id: 'fixture', type: 'finance', applicantId: 'owner', status: 'under_review', statusHistory: [{}] };
  await notifyStatus(loan);
  await notifyStatus(loan);
  assert.equal(jobs.size, 2);
  for (const row of jobs.values()) {
    assert.equal(row.attempts, 1);
    assert.equal(row.status, 'simulated');
    assert.match(row.message, /under review/);
  }
});
