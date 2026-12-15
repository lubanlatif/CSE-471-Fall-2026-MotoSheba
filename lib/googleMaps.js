// lib/googleMaps.js — Google Maps Platform Adapter + Haversine Distance & Bangladesh Location Fallback
// Official Docs: https://developers.google.com/maps/documentation

const BD_CITY_COORDS = {
  dhaka: { lat: 23.8103, lng: 90.4125 },
  gulshan: { lat: 23.7925, lng: 90.4078 },
  banani: { lat: 23.7937, lng: 90.4066 },
  tejgaon: { lat: 23.7638, lng: 90.3995 },
  dhanmondi: { lat: 23.7461, lng: 90.3742 },
  uttara: { lat: 23.8759, lng: 90.3795 },
  mirpur: { lat: 23.8223, lng: 90.3654 },
  chattogram: { lat: 22.3569, lng: 91.7832 },
  chittagong: { lat: 22.3569, lng: 91.7832 },
  agrabad: { lat: 22.3237, lng: 91.8124 },
  sylhet: { lat: 24.8949, lng: 91.8687 },
  rajshahi: { lat: 24.3745, lng: 88.6042 },
  khulna: { lat: 22.8456, lng: 89.5403 },
};

function getGoogleMapsConfig() {
  const apiKey = (process.env.GOOGLE_MAPS_API_KEY || '').trim();
  const hasLiveKey = Boolean(apiKey);
  return {
    apiKey: hasLiveKey ? apiKey : null,
    hasLiveKey,
    mode: hasLiveKey ? 'google_maps_platform' : 'openstreetmap_leaflet_fallback',
  };
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(2));
}

async function geocodeLocation(query) {
  const clean = String(query || '').trim();
  if (!clean) return null;
  const lower = clean.toLowerCase();
  for (const [k, coords] of Object.entries(BD_CITY_COORDS)) {
    if (lower.includes(k)) {
      return { ...coords, label: clean, source: 'local_bd_gazetteer' };
    }
  }

  const cfg = getGoogleMapsConfig();
  if (cfg.hasLiveKey) {
    try {
      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(clean + ', Bangladesh')}&key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      const loc = data.results?.[0]?.geometry?.location;
      if (loc) {
        return { lat: loc.lat, lng: loc.lng, label: data.results[0].formatted_address || clean, source: 'google_maps_geocode' };
      }
    } catch {}
  }

  return null;
}

function buildDirectionsUrl(destLat, destLng, originLat = null, originLng = null) {
  const base = 'https://www.google.com/maps/dir/?api=1';
  const dest = `&destination=${encodeURIComponent(`${destLat},${destLng}`)}`;
  const orig = originLat != null && originLng != null
    ? `&origin=${encodeURIComponent(`${originLat},${originLng}`)}`
    : '';
  return `${base}${orig}${dest}&travelmode=driving`;
}

module.exports = {
  BD_CITY_COORDS,
  getGoogleMapsConfig,
  haversineKm,
  geocodeLocation,
  buildDirectionsUrl,
};
