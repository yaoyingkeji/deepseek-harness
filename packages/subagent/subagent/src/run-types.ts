/**
 * Client-safe subagent run and terminal-outcome vocabulary, plus the unscoped
 * `subagent/finished` Cordis event declaration forwarded to Client consumers.
 * Kept free of Host entry imports so both compilation faces read one
 * declaration.
 *
 * @module @deepseek-ai/dsh-subagent/run-types
 */

import type { Branded } from '@deepseek-ai/dsh-brand'
import type { ContentBlock } from '@deepseek-ai/dsh-llm/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Identifies one subagent residency epoch across its lifecycle event pair. */
export type SubagentRunId = Branded<'SubagentRunId'>

/**
 * Brand a string as a {@link SubagentRunId}.
 * @param id - the raw run id.
 * @returns the same string, branded.
 */
export function SubagentRunId(id: string): SubagentRunId {
  return id as SubagentRunId
}

/**
 * Observe-only identifying detail for a published subagent run, carried by
 * `subagent/start` and `subagent/end`. Local and external activations share it.
 */
export interface SubagentRunInfo {
  /** Unique identity shared by one residency epoch's start/end pair. */
  readonly runId: SubagentRunId
  /**
   * Provider name recorded when the child was first created, retained even
   * after that provider is unregistered.
   */
  readonly provider: string
  /** Durable direct creator, independent of the live subagent tree root. */
  readonly parentSessionId: SessionId
  /** The child agent's id. */
  readonly id: SessionId
  /** Whether this activation owns a local Agent, fixed at publication. */
  readonly local: boolean
}

/**
 * Why a subagent run ended. Merge-extensible (a backend may add variants);
 * consumers branch on the known cases and fall through `default`. The known
 * cases mirror the harness turn-end vocabulary so the tool layer can map a
 * non-`completed` result to an `isError` tool result.
 */
export interface SubagentStopReasonMap {
  /** The child finished its turn normally. */
  completed: 'completed'
  /** Cancelled through the request signal or disposal. */
  aborted: 'aborted'
  /** Model or transport failure. */
  error: 'error'
  /** The child hit its token ceiling before finishing. */
  'max-tokens': 'max-tokens'
  /** The child declined the task. */
  refusal: 'refusal'
}

/** The union over {@link SubagentStopReasonMap} — widens automatically as backends merge in variants. */
export type SubagentStopReason = SubagentStopReasonMap[keyof SubagentStopReasonMap]

/**
 * The terminal outcome of a subagent run, resolved by {@link SubagentRun.result}.
 */
export interface SubagentResult {
  /**
   * The child's final assistant output is the content of its last non-empty
   * assistant message. Empty-content messages, including usage-only messages,
   * are skipped. Without a non-empty message, the output is its accumulated
   * assistant text stream, or `[]` when the child produced neither.
   */
  readonly output: readonly ContentBlock[]
  /**
   * Provider-authored, non-assistant detail about why a non-`completed`
   * result ended, such as a failure or a user stop. Providers keep this text
   * free of tool inputs, file contents, environment values, credentials, and
   * raw protocol payloads, and limit it to 4096 UTF-8 bytes. Consumers present
   * it separately from {@link output}.
   */
  readonly diagnostic?: string
  /** Why the run ended. A non-`completed` reason means `output` may be partial. */
  readonly stopReason: SubagentStopReason
}

/**
 * Observe-only outcome detail for a settled subagent run, carried by
 * `subagent/end` and paired with one {@link SubagentRunInfo} by `runId`.
 */
export interface SubagentRunEndInfo extends SubagentRunInfo {
  /** The terminal stop reason. */
  readonly stopReason: SubagentStopReason
  /**
   * The child's final assistant output, selected by the same rule as
   * {@link SubagentResult.output}; absent on infrastructure rejection or when
   * the child produced none.
   */
  readonly lastAssistantMessage?: readonly ContentBlock[]
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * Unscoped completion notification published alongside `subagent/end` so
     * the remote event carrier can forward it to client consumers (desktop
     * notifications). The scoped pair stays authoritative for listeners that
     * need parent context.
     * @param info - the run identity and terminal outcome.
     * @mode emit
     */
    'subagent/finished'(info: SubagentRunEndInfo): void
  }
}
