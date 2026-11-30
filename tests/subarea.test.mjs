import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/subarea.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
});
const { subareaCubre, esSubarea, esAreaDigital } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
);

// Espejo de public.mi_subarea_cubre (migración subareas_digital, 30-nov-2026).
test('Técnico con sub-departamento: solo lo suyo dentro de Digital', () => {
  assert.equal(subareaCubre('SRD', 'Digital', 'SRD'), true);
  assert.equal(subareaCubre('SRD', 'Digital', 'PPD'), false);
  assert.equal(subareaCubre('OPC', ' digital ', 'SRD'), false);
});

test('Sin sub-departamento (rol o incidencia) o fuera de Digital, cubre', () => {
  assert.equal(subareaCubre(null, 'Digital', 'PPD'), true);
  assert.equal(subareaCubre('', 'Digital', 'PPD'), true);
  assert.equal(subareaCubre('SRD', 'Digital', null), true);
  assert.equal(subareaCubre('SRD', 'Mantenimiento', 'PPD'), true);
  assert.equal(subareaCubre('SRD', null, 'PPD'), true);
});

test('Valores válidos', () => {
  assert.equal(esSubarea('PPD'), true);
  assert.equal(esSubarea('OPB'), false);
  assert.equal(esSubarea(null), false);
  assert.equal(esAreaDigital('Digital'), true);
  assert.equal(esAreaDigital('TI'), false);
});
