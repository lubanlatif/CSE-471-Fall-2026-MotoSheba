// api/garages/locator.js — GET /api/garages/locator (Geolocation & Workshop Locator with Distance & Directions)
const { col } = require('../../lib/db');
const { sanitize, clampNumber } = require('../../lib/validate');
const {
  BD_CITY_COORDS,
  getGoogleMapsConfig,
  haversineKm,
  geocodeLocation,
  buildDirectionsUrl,
} = require('../../lib/googleMaps');

function getGarageCoords(garage) {
  if (garage.location && Number.isFinite(Number(garage.location.lat)) && Number.isFinite(Number(garage.location.lng))) {
    return { lat: Number(garage.location.lat), lng: Number(garage.location.lng) };
  }
  const cityKey = String(garage.city || 'dhaka').toLowerCase();
  const addrLower = String(garage.address || '').toLowerCase();
  for (const [k, coords] of Object.entries(BD_CITY_COORDS)) {
    if (addrLower.includes(k)) return coords;
  }
  return BD_CITY_COORDS[cityKey] || BD_CITY_COORDS.dhaka;
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  try {
    const q = req.query || {};
    const garagesCol = await col('garages');
    const baysCol = await col('serviceBays');
    const appointmentsCol = await col('appointments');

    let originLat = q.lat !== undefined && q.lat !== '' ? Number(q.lat) : null;
    let originLng = q.lng !== undefined && q.lng !== '' ? Number(q.lng) : null;
    let searchLocationLabel = null;

    if ((originLat === null || !Number.isFinite(originLat) || originLng === null || !Number.isFinite(originLng)) && q.q) {
      const geo = await geocodeLocation(sanitize(q.q, 100));
      if (geo) {
        originLat = geo.lat;
        originLng = geo.lng;
        searchLocationLabel = geo.label;
      }
    }

    const filter = {};
    if (q.city) filter.city = new RegExp(sanitize(q.city, 40), 'i');
    if (q.verifiedOnly === 'true') filter.verified = true;
    if (q.service) {
      const rx = new RegExp(sanitize(q.service, 60).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter['services.name'] = rx;
    }

    const allGarages = await garagesCol.find(filter).toArray();
    const todayStr = new Date().toISOString().split('T')[0];

    const [allBays, todaysAppointments] = await Promise.all([
      baysCol.find({ active: { $ne: false } }).toArray(),
      appointmentsCol.find({ date: todayStr, status: { $nin: ['cancelled', 'completed'] } }).toArray(),
    ]);

    const radiusKm = q.radiusKm ? clampNumber(q.radiusKm, 1, 500, 50) : null;
    const textQuery = sanitize(q.q || '', 80).toLowerCase();

    let items = allGarages.map((g) => {
      const gid = String(g._id);
      const coords = getGarageCoords(g);
      const distanceKm =
        originLat !== null && originLng !== null && Number.isFinite(originLat) && Number.isFinite(originLng)
          ? haversineKm(originLat, originLng, coords.lat, coords.lng)
          : null;

      const bayCount = Math.max(2, allBays.filter((b) => b.garageId === gid).length);
      const bookedToday = todaysAppointments.filter((a) => a.garageId === gid).length;
      const dailyCapacity = bayCount * 8;
      const openSlotsToday = Math.max(0, dailyCapacity - bookedToday);

      return {
        ...g,
        location: {
          lat: coords.lat,
          lng: coords.lng,
          area: g.location?.area || g.address || g.city,
        },
        distanceKm,
        directionsUrl: buildDirectionsUrl(coords.lat, coords.lng, originLat, originLng),
        bayCount,
        openSlotsToday,
        availabilityStatus: openSlotsToday > 3 ? 'available_today' : openSlotsToday > 0 ? 'limited_slots' : 'fully_booked',
        verificationBadge: g.verified ? 'Certified Partner Workshop' : 'Unverified Listing',
      };
    });

    if (radiusKm !== null && originLat !== null && originLng !== null) {
      items = items.filter((g) => g.distanceKm === null || g.distanceKm <= radiusKm);
    } else if (textQuery && !searchLocationLabel) {
      items = items.filter(
        (g) =>
          String(g.name || '').toLowerCase().includes(textQuery) ||
          String(g.city || '').toLowerCase().includes(textQuery) ||
          String(g.address || '').toLowerCase().includes(textQuery)
      );
    }

    items.sort((a, b) => {
      if (a.distanceKm !== null && b.distanceKm !== null) return a.distanceKm - b.distanceKm;
      if (Boolean(b.verified) !== Boolean(a.verified)) return Number(Boolean(b.verified)) - Number(Boolean(a.verified));
      return (b.rating || 0) - (a.rating || 0);
    });

    const mapsCfg = getGoogleMapsConfig();
    return res.status(200).json({
      mapsConfig: {
        mode: mapsCfg.mode,
        hasLiveKey: mapsCfg.hasLiveKey,
        apiKey: mapsCfg.apiKey,
      },
      origin: originLat !== null && originLng !== null ? { lat: originLat, lng: originLng, label: searchLocationLabel } : null,
      total: items.length,
      items,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
