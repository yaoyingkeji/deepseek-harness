/**
 * Browser-safe subagent projection and control vocabulary.
 *
 * @module @deepseek-ai/dsh-subagent/client
 */

export type * from './control-types.ts'
// Run/outcome vocabulary and the `subagent/finished` Cordis declaration for ctx.remote.$on.
export type * from './run-types.ts'
export type { SubagentCatalogEntry, SubagentIdentityProjection, SubagentTimingProjection } from './projection-types.ts'
