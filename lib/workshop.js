const { col, toObjectId } = require('./db');

async function managesBooking(user, booking) {
  if (user.role === 'admin') return true;
  if (user.role !== 'garage') return false;
  const garages = await col('garages');
  return Boolean(await garages.findOne({ _id: toObjectId(booking.garageId), ownerId: user.id }));
}

function jobCard(body, booking, user) {
  const workCompleted = String(body.workCompleted || '').trim();
  if (!workCompleted || workCompleted.length > 500) throw new Error('Enter a work summary up to 500 characters.');
  if (!Array.isArray(body.labor) || !body.labor.length || body.labor.length > 50) {
    throw new Error('Add at least one labor entry (maximum 50).');
  }
  const labor = body.labor.map(({ mechanic, hours }) => {
    if (typeof mechanic !== 'string' || !mechanic.trim() || mechanic.length > 80 ||
        !Number.isFinite(hours) || hours <= 0 || hours > 24 || !Number.isInteger(hours * 4)) {
      throw new Error('Each mechanic needs a name and 0.25–24 hours in quarter-hour steps.');
    }
    return { mechanic: mechanic.trim(), hours };
  });
  if (!Array.isArray(body.parts) || body.parts.length > 100) throw new Error('Supply up to 100 parts.');
  const parts = body.parts.map(({ name, quantity }) => {
    if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 10000) {
      throw new Error('Each part needs a name and a whole quantity from 1 to 10,000.');
    }
    return { name: name.trim(), quantity };
  });
  return {
    workCompleted, labor, parts,
    laborHours: labor.reduce((sum, row) => sum + row.hours, 0),
    partsUsed: parts.map(row => row.name + ' × ' + row.quantity).join(', '),
    invoiceTotal: booking.quotation?.amount ?? booking.price ?? 0,
    updatedBy: user.name, updatedAt: new Date(),
  };
}

module.exports = { managesBooking, jobCard };
