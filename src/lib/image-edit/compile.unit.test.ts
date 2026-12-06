import { expect, it } from 'vitest';
import { makeAnnotationSet } from '../../../tests/factories';
import { providerCatalog } from '../provider-config/catalog';
import { compileRegionControl, composeAnnotationNote } from './index';

it('CMP-1 compiles the note and the raster for every model declaring region control', async () => {
  const annotations = makeAnnotationSet();
  const models = providerCatalog.flatMap(p => p.models).filter(m => m.imageInput?.regionControl);
  expect(models.length).toBeGreaterThan(0);
  for (const model of models) {
    const kind = model.imageInput!.regionControl!;
    expect(composeAnnotationNote(annotations, kind)).toContain('标记 1（点）：把杯子换成红色');
    const data = await compileRegionControl(annotations, kind, { width: 128, height: 64 });
    expect(data).toMatchObject({ kind, layer: { width: 128, height: 64, contentType: 'image/png' } });
    expect(data.layer.bytes.subarray(1, 4).toString()).toBe('PNG');
  }
});
