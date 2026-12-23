import { relative, sep } from 'node:path';
import { BaseSequencer } from 'vitest/node';

const integrationCosts = new Map([
  ['tests/skill/understand/test_ruby_incremental_resolution.test.mjs', 145],
  ['tests/skill/understand/test_incremental_recovery.test.mjs', 125],
  ['tests/skill/understand/test_incremental_checkpoints.test.mjs', 110],
  ['tests/skill/understand/test_prepare_incremental.test.mjs', 105],
  ['tests/skill/understand/test_incremental_symbol_publication.test.mjs', 100],
  ['tests/skill/understand/test_incremental_symbol_retry.test.mjs', 95],
  ['tests/skill/understand/test_incremental_inbound_edges.test.mjs', 90],
  ['tests/skill/understand/test_full_analysis.test.mjs', 85],
  ['tests/skill/understand/test_incremental_dynamic_symbols.test.mjs', 70],
  ['tests/skill/understand/test_incremental_symbol_deletion.test.mjs', 65],
  ['tests/skill/understand/test_full_analysis_checkpoints.test.mjs', 65],
  ['tests/skill/understand/test_finalize_incremental.test.mjs', 65],
  ['tests/skill/understand/test_extract_import_map.test.mjs', 65],
  ['tests/skill/understand/test_incremental_overload_publication.test.mjs', 55],
  ['tests/skill/understand/test_import_workspace.test.mjs', 50],
  ['tests/benchmark/test_large_repo_benchmark.test.mjs', 50],
  ['tests/skill/understand-chat/query-graph.test.mjs', 50],
  ['tests/skill/understand/test_analysis_dependencies.test.mjs', 40],
  ['tests/skill/understand/test_core_build.test.mjs', 40],
  ['tests/skill/understand/test_import_languages.test.mjs', 30],
  ['tests/skill/understand/test_import_contracts.test.mjs', 25],
  ['tests/skill/understand/test_compute_batches.test.mjs', 25],
  ['tests/skill/understand/test_incremental_namespace_recovery.test.mjs', 25],
  ['tests/skill/understand/test_csharp_resolution.test.mjs', 20],
  ['tests/skill/understand/test_import_csharp_ruby.test.mjs', 20],
  ['tests/skill/understand/test_kotlin_receiver_identity.test.mjs', 20],
  ['tests/skill/understand-domain/test_domain_curation.test.mjs', 20],
  ['understand-anything-plugin/src/__tests__/merge-recover-imports.test.mjs', 20],
  ['tests/skill/understand/test_materialize_batch.test.mjs', 15],
  ['tests/skill/understand/test_scan_project.test.mjs', 15],
  ['tests/skill/understand/test_incremental_semantic_context.test.mjs', 15],
  ['tests/skill/understand/test_analysis_cache.test.mjs', 15],
]);

export class IntegrationSequencer extends BaseSequencer {
  cost(file) {
    return integrationCosts.get(this.path(file)) ?? 1;
  }

  path(file) {
    return relative(this.ctx.config.root, file.moduleId).split(sep).join('/');
  }

  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const shards = Array.from({ length: count }, () => ({ files: [], cost: 0 }));
    const ordered = [...files].sort((first, second) => {
      const difference = this.cost(second) - this.cost(first);
      if (difference !== 0) return difference;
      const firstPath = this.path(first);
      const secondPath = this.path(second);
      return firstPath < secondPath ? -1 : firstPath > secondPath ? 1 : 0;
    });
    for (const file of ordered) {
      const target = shards.reduce((smallest, candidate) => candidate.cost < smallest.cost ? candidate : smallest);
      target.files.push(file);
      target.cost += this.cost(file);
    }
    return shards[index - 1].files;
  }

  async sort(files) {
    const ordered = await super.sort(files);
    return ordered.sort((first, second) => this.cost(second) - this.cost(first));
  }
}
