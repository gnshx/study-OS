import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOpenApiDocument } from '../src/openapi.js';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const outputPath = path.resolve(scriptDir, '../openapi/openapi.json');
const isCheckMode = process.argv.includes('--check');

const generated = `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`;

if (isCheckMode) {
  if (!fs.existsSync(outputPath)) {
    process.stderr.write(`OpenAPI file missing: ${outputPath}. Run openapi:generate.\n`);
    process.exit(1);
  }
  const existing = fs.readFileSync(outputPath, 'utf8');
  if (existing !== generated) {
    process.stderr.write(
      `OpenAPI drift detected in ${outputPath}. Run pnpm --filter @studyos/contracts openapi:generate.\n`,
    );
    process.exit(1);
  }
  process.stdout.write(`OpenAPI spec is up to date: ${outputPath}\n`);
} else {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, generated, 'utf8');
  process.stdout.write(`Generated OpenAPI spec: ${outputPath}\n`);
}
