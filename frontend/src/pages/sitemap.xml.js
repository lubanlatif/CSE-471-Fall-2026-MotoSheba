export async function GET() {
  const baseUrl = (process.env.SITE_URL || 'https://www.motosheba.com').replace(/\/+$/, '');
  const today = new Date().toISOString().split('T')[0];
  const paths = [
    '/', '/listings', '/compare', '/loan-calculator', '/lenders',
    '/insurance-quote', '/policies', '/claim-prep', '/renewals',
    '/garages', '/booking', '/vehicle-passport', '/inspection-report',
    '/health-dashboard', '/subscriptions', '/sos-dispatch', '/used-parts',
    '/ai-review', '/login', '/register',
  ];
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...paths.flatMap((p) => [
      '  <url>',
      `    <loc>${baseUrl}${p}</loc>`,
      `    <lastmod>${today}</lastmod>`,
      '  </url>',
    ]),
    '</urlset>',
  ].join('\n');
  return new Response(xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8' } });
}
