import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const models = {
  ben: '@tesseract.js-data/ben/4.0.0_best_int/ben.traineddata.gz',
  eng: '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
};

export function getStaticPaths() {
  return Object.keys(models).map(language => ({ params: { member_c_language: language } }));
}

export async function GET({ params }) {
  const language = params.member_c_language;
  if (!Object.hasOwn(models, language)) return new Response(null, { status: 404 });
  const model = await readFile(require.resolve(models[language]));
  return new Response(model, { headers: { 'Content-Type': 'application/gzip' } });
}
