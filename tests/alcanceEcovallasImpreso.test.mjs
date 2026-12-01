import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/lib/helpers.ts', import.meta.url))],
  bundle: true,
  write: false,
  format: 'esm',
  platform: 'neutral',
});
const { abreModuloEcovallasImpreso, ROLES_PAUTA } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64')
);

// Fijación Externa se borró el 1-dic-2026 (Erik): hoy la regla solo la usa
// Pauta y Monitoreo (y Consulta de Ecovallas Impreso con ['viewer']).
const r = (rol, unidad_negocio = null, medio = null) => ({ rol, unidad_negocio, medio });
const pauta = (roles) => abreModuloEcovallasImpreso(roles, ROLES_PAUTA);
const consulta = (roles) => abreModuloEcovallasImpreso(roles, ['viewer']);

test('el manager abre Pauta', () => {
  assert.equal(pauta([r('manager', 'Biobox')]), true);
});

test('monitorista de Ecovallas abre Pauta; de otra unidad no', () => {
  assert.equal(pauta([r('monitorista', 'Ecovallas')]), true);
  assert.equal(pauta([r('monitorista', ' ecovallas ')]), true);
  assert.equal(pauta([r('monitorista', 'Vía Verde')]), false);
  assert.equal(pauta([r('monitorista', 'Biobox')]), false);
});

test('fila sin unidad cuenta para todas', () => {
  assert.equal(pauta([r('monitorista', null)]), true);
  assert.equal(pauta([r('monitorista', '')]), true);
  assert.equal(consulta([r('viewer', null)]), true);
});

test('rol y unidad se leen de la MISMA fila', () => {
  // El caso real del 8-oct-2026: monitorista de Vía Verde que además es
  // técnico y validador en Ecovallas: no abre Pauta (su monitorista es de
  // Vía Verde).
  const filas = [r('monitorista', 'Vía Verde'), r('reparacion', 'Ecovallas'), r('validador', 'Ecovallas')];
  assert.equal(pauta(filas), false);
  assert.equal(pauta([r('coordinador', 'Biobox'), r('reportante', 'Ecovallas')]), false);
});

test('el medio Digital excluye; Impreso o sin medio pasan', () => {
  assert.equal(pauta([r('monitorista', 'Ecovallas', 'Digital')]), false);
  assert.equal(pauta([r('monitorista', 'Ecovallas', 'Impreso')]), true);
  assert.equal(pauta([r('monitorista', 'Ecovallas', ' impreso ')]), true);
  assert.equal(pauta([r('monitorista', 'Ecovallas', undefined)]), true);
  assert.equal(pauta([r('coordinador', 'Ecovallas', 'Digital'), r('coordinador', 'Ecovallas', 'Impreso')]), true);
  assert.equal(consulta([r('viewer', 'Ecovallas', 'Digital')]), false);
});

test('roles que no son del módulo no abren nada', () => {
  assert.equal(pauta([r('reparacion', 'Ecovallas')]), false);
  assert.equal(pauta([r('validador', 'Ecovallas', 'Impreso'), r('reportante', 'Ecovallas')]), false);
  assert.equal(pauta([r('fijador', 'Ecovallas')]), true);
  assert.equal(pauta([]), false);
});
