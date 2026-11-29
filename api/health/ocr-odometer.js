// api/health/ocr-odometer.js — OCR Odometer Scanner (Google Cloud Vision API + Local Deterministic Fallback)
const { col, toObjectId } = require('../../lib/db');
const { requireAuth, writeAuditLog } = require('../../lib/auth');
const { readJsonBody, sanitize, clampNumber } = require('../../lib/validate');
const { computeVehicleHealth } = require('../../lib/predictive');

function extractOdometerDigits(text) {
  const candidates = [...String(text || '').matchAll(/\b(\d{4,6})\b/g)]
    .map((m) => parseInt(m[1], 10))
    .filter((n) => n >= 100 && n <= 999999);
  if (candidates.length === 0) return null;
  // Prefer realistic 5-6 digit odometer readings over 4-digit clock/year numbers
  const odoLike = candidates.filter((n) => n > 2030 || n < 1980);
  return (odoLike.length > 0 ? Math.max(...odoLike) : Math.max(...candidates));
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const user = await requireAuth(req, res);
  if (!user) return;

  try {
    const body = await readJsonBody(req);
    const oid = toObjectId(body.vehicleId);
    if (!oid) return res.status(400).json({ error: 'Valid vehicleId is required.' });

    const vehiclesCol = await col('vehicles');
    const query = user.role === 'admin' ? { _id: oid } : { _id: oid, ownerId: user.id };
    const vehicle = await vehiclesCol.findOne(query);
    if (!vehicle) return res.status(404).json({ error: 'Vehicle not found.' });

    const imageBase64 = String(body.imageBase64 || '').replace(/^data:image\/[a-z]+;base64,/i, '').trim();
    const rawHint = sanitize(body.ocrTextHint || body.fileName || '', 200);
    const visionKey = (process.env.GOOGLE_VISION_API_KEY || '').trim();

    let detectedKm = null;
    let provider = 'local_ocr_simulator';
    let rawDetectedText = '';

    // Live Google Cloud Vision API TEXT_DETECTION when GOOGLE_VISION_API_KEY is configured
    if (visionKey && imageBase64) {
      const visionRes = await fetch(`https://vision.googleapis.com/v1/images:annotate?key=${encodeURIComponent(visionKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [{ image: { content: imageBase64 }, features: [{ type: 'TEXT_DETECTION', maxResults: 5 }] }],
        }),
      });
      const vData = await visionRes.json().catch(() => ({}));
      rawDetectedText = vData?.responses?.[0]?.fullTextAnnotation?.text || '';
      detectedKm = extractOdometerDigits(rawDetectedText);
      provider = 'google_cloud_vision';
    } else {
      // Deterministic fallback for local testing when GOOGLE_VISION_API_KEY is not set
      detectedKm = extractOdometerDigits(rawHint);
      if (!detectedKm) {
        const base = Number(vehicle.mileageKm || 15000);
        detectedKm = base + 420;
        rawDetectedText = `ODO ${detectedKm} km (Simulated Vision OCR — add GOOGLE_VISION_API_KEY in .env for live dashboard photo OCR)`;
      } else {
        rawDetectedText = `ODO ${detectedKm} km`;
      }
    }

    if (!detectedKm) {
      return res.status(422).json({ error: 'Could not detect odometer digits from dashboard image. Please retake in clear lighting.' });
    }

    const updatedKm = Math.round(clampNumber(detectedKm, 0, 1000000, vehicle.mileageKm));
    await vehiclesCol.updateOne({ _id: oid }, { $set: { mileageKm: updatedKm, lastOcrScanAt: new Date(), updatedAt: new Date() } });
    vehicle.mileageKm = updatedKm;

    const baselinesCol = await col('maintenanceBaselines');
    const baseline = await baselinesCol.findOne({ vehicleId: String(oid) });
    const health = computeVehicleHealth(vehicle, baseline);

    await writeAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: 'health.ocr_odometer',
      targetId: oid,
      targetType: 'vehicle',
      details: { detectedKm: updatedKm, provider },
    });

    return res.status(200).json({
      ok: true,
      provider,
      detectedKm: updatedKm,
      rawDetectedText,
      disclaimer: 'OCR reading extracted for owner verification — please confirm against your physical dashboard.',
      health,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
};
