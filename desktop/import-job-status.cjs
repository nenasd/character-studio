// Public IPC representation. Never expose raw packages, credentials, process
// handles, or the complete in-memory inventory to the renderer.
function publicResult(job, root, backends) {
  const result = job.result;
  if (!result) return null;
  if (job.operation === 'find-keys') {
    const { validatedKeyFile, ...report } = result.keyDiscovery;
    return { keyDiscovery: report, keyConnected: !!result.validatedKeyFile };
  }
  if (['export', 'motions'].includes(job.operation)) return {
    name: result.manifest.character.name,
    animations: result.manifest.animations.length,
    hairAudit: result.manifest.hairAudit,
    assemblyVerified: false,
    viewerVerified: false,
    sourceAssembly: result.manifest.extraction?.sourceAssembly,
    motionScope: result.manifest.extraction?.motionSourceScope,
    motionAssessment: result.manifest.extraction?.motionAssessment,
  };
  if (job.state !== 'ready') return null;
  if (job.operation === 'blender') return { blender: {
    meshes: result.blender.meshes.map(({ role, source, files, exported, error }) => ({ role, source, files, exported, error })),
  } };
  if (job.operation === 'postprocessing') return { postProcessing: result.postProcessing };
  const inventory = {
    entries: job.operation === 'index' && !result.entryShards ? [] : result.entries,
    remoteEntries: job.operation === 'index' && !result.entryShards,
    pagedInventory: !!result.entryShards,
    totalEntries: result.totalEntries,
    total: result.totalObjects ?? result.entries.length,
    unreadArchives: result.unloadedArchives ?? 0,
    indexComplete: result.indexComplete ?? null,
    unresolvedInputCount: result.unresolvedInputs?.length ?? 0,
    indexOnlyReaders: (result.readerInventories ?? []).filter(r => backends[r.readerBinding.id]?.operations && !backends[r.readerBinding.id].operations.includes('export')).map(r => r.readerBinding.id),
    catalogOnly: !!result.catalogOnly,
  };
  if (job.operation === 'index') Object.assign(inventory, {
    coverageAlerts: result.coverageAlerts ?? [],
    characters: root.appearances?.characters ?? root.discovery.characters,
    appearanceSummary: root.appearances?.summary ?? null,
    models: root.discovery.models,
    coverage: root.discovery.coverage,
    sharedHairCount: root.discovery.hairPool.length,
    classifiedPackages: result.classifiedPackages ?? null,
    unclassifiedPackages: result.entries.filter(e => e.kind === 'unclassified').length,
    registryDiagnostics: result.registryDiagnostics ?? [],
  });
  if (job.operation === 'inspect') Object.assign(inventory, {
    compositionParts: result.compositionParts ?? [], bones: result.bones ?? [], sockets: result.sockets ?? [],
  });
  if (job.operation === 'parts') Object.assign(inventory, { bones: result.bones, sockets: result.sockets, scope: result.scope });
  return inventory;
}

function importJobStatus(job, { root, backends }) {
  return {
    id: job.id, state: job.state, operation: job.operation,
    versionTrial: job.versionTrial ?? null,
    problem: job.problem ?? null,
    diagnosticBundle: job.diagnosticBundle ?? null,
    diagnostics: job.diagnostics ?? job.result?.archiveDiagnostics ?? null,
    log: job.log, cached: !!job.cached,
    mapping: job.mapping ?? null, mappingProvenance: job.mappingProvenance ?? null,
    result: publicResult(job, root, backends),
  };
}

module.exports = { importJobStatus };
