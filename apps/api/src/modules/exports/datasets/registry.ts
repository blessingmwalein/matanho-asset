import { EXPORT_DATASET_KEYS, type ExportDatasetKey } from '@nexus/shared';
import type { ExportDataset } from '../export.types';
import { cashDatasets } from './cash.datasets';
import { clientDatasets } from './clients.datasets';
import { controlDatasets } from './control.datasets';
import type { ExportDeps } from './deps';
import { investmentDatasets } from './investment.datasets';
import { operationsDatasets } from './operations.datasets';
import { riskDatasets } from './risk.datasets';

/**
 * The dataset registry: one definition per exportable table. A key that is listed in `@nexus/shared` but has no definition (or two
 * definitions) stops the API at boot, so the web's `dataset` prop can never point at nothing.
 */
export function buildRegistry(deps: ExportDeps): Map<ExportDatasetKey, ExportDataset<any>> {
  const all = [...investmentDatasets(deps), ...clientDatasets(deps), ...operationsDatasets(deps), ...cashDatasets(deps), ...riskDatasets(deps), ...controlDatasets(deps)];
  const registry = new Map<ExportDatasetKey, ExportDataset<any>>();
  for (const ds of all) {
    if (registry.has(ds.key)) throw new Error(`Export dataset "${ds.key}" is defined twice`);
    registry.set(ds.key, ds);
  }
  const missing = EXPORT_DATASET_KEYS.filter((k) => !registry.has(k));
  if (missing.length) throw new Error(`Export datasets without a definition: ${missing.join(', ')}`);
  return registry;
}
