// Test data hooks (ARCHITECTURE.md section 2.2). On only when TEST_DATA_ENABLED=true.
import { timingSafeEqual } from 'node:crypto';
import { problems } from '../problems.js';

const sameKey = (a, b) => {
  const x = Buffer.from(String(a ?? ''));
  const y = Buffer.from(String(b ?? ''));
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
};

export async function testDataRoutes(app) {
  const { config, service } = app.deps;

  app.addHook('onRequest', async (request) => {
    if (!config.testDataEnabled) throw problems.notFound('Test data hooks are off.');
    if (!sameKey(request.headers['x-test-data-key'], config.testDataKey)) throw problems.forbidden('The test data key is missing or not correct.');
  });

  app.get('/packs/:packId', async (request) => {
    const counts = await service.packCounts(request.params.packId);
    return { packId: request.params.packId, service: config.service, counts };
  });

  app.delete('/packs/:packId', async (request) => {
    const packId = request.params.packId;
    const deleted = await service.packTeardown(packId, { ...request.ctx, dataPackId: packId });
    return { packId, service: config.service, deleted };
  });
}
