/**
 * Host half of @dc165015/dsh-custom-plugins-tab.
 *
 * The tab is entirely a browser-side contribution: the client reads the official
 * pluginManager.listBundles Remote and registers one plugins.tab slot. The Host
 * module exists only so the package is a valid DSH bundle entry.
 */
export const name = 'custom-plugins-tab'
export const inject = []

export function apply() {}
