/**
 * Resolve the filesystem directory of a workspace registry entry across DSH
 * host versions.
 *
 * DSH <= 0.3 exposed `Workspace.path`; DSH 0.4 removed that field and the
 * directory is provided by `workspaceRegistry.environments.mainDirectory(id)`.
 * Returns `undefined` when no directory can be resolved, so callers can skip
 * the workspace instead of failing the whole request.
 */
export function workspaceDirOf(registry, workspace) {
    if (workspace !== null && typeof workspace === 'object' && typeof workspace.path === 'string' && workspace.path !== '')
        return workspace.path;
    const environmentId = workspace?.defaultEnvironmentId;
    if (environmentId === undefined || environmentId === null)
        return undefined;
    try {
        const directory = registry?.environments?.mainDirectory?.(environmentId);
        return typeof directory === 'string' && directory !== '' ? directory : undefined;
    }
    catch {
        return undefined;
    }
}
