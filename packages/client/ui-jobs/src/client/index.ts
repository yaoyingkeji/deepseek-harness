/**
 * Background-job plugin, browser half: contributes the Session panel's
 * background-jobs section and reports each Session's jobs as Session activities, and desktop notifications when
 * jobs settle. Job rows, per-row observation streams, and the
 * human kill all go through the `jobs` client service; this plugin holds no
 * transport state of its own.
 */
import { createElement, type ReactNode } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { JobId } from '@deepseek-ai/dsh-jobs/types'
import { IconLayersOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionActivity, SessionActivityStatus } from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type { JobStatus } from '@deepseek-ai/dsh-jobs/view'
import { JobsSection } from './JobsSection.tsx'
import type { JobsSectionInjected } from './JobsSection.tsx'
import { createJobsSectionStore } from './jobs-store.ts'
import type { JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { en, ja, es, fr, de, ru, pt, NS, zh, type JobKey } from './locales.ts'
import { desktopNotify } from '@deepseek-ai/dsh-client-ui-primitives/client'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Background-job list copy. */
    'job': JobKey
  }
}

export type { JobsSectionProps, JobsSectionInjected } from './JobsSection.tsx'

/** Required services: the jobs rosters, observations, and kill, the slot registry, and dictionaries. */
export const inject = ['jobs', 'slots', 'locale']

/** Empty job-row list reused when a Session has no rows entry yet. */
const NO_ROWS: readonly JobView[] = []

/**
 * The Session activity status of each job status. A killed job ended on
 * request, and a completed job ended on its own whatever its exit code; both
 * are `done`.
 */
const ACTIVITY_STATUS: Record<JobView['status'], SessionActivityStatus> = {
  running: 'running',
  stopping: 'stopping',
  completed: 'done',
  killed: 'done',
  failed: 'failed',
}

/** 16px background-jobs glyph rendered in the Session island's keyed activity icon slot. */
function JobsActivityIcon(): ReactNode {
  return createElement(IconLayersOutlineRegular, { size: 16 })
}

/**
 * Client plugin body: register the dictionaries, the Session panel section, and the activity source of its jobs.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }), 'ui-jobs: dictionaries')
  // Desktop notifications when background jobs settle while the window is
  // not focused; the jobs panel already covers focused use.
  const settled: Record<string, JobStatus> = {}
  const notifyOnSettle = (): void => {
    const snapshot = ctx.jobs.state.getSnapshot()
    const current = new Set<string>()
    for (const jobs of Object.values(snapshot.rows)) {
      for (const job of jobs) {
        current.add(job.id)
        const previous = settled[job.id]
        if ((previous === 'running' || previous === 'stopping')
          && (job.status === 'completed' || job.status === 'failed')) {
          const finished = job.status === 'completed'
          desktopNotify(
            'job',
            finished ? '任务完成' : '任务失败',
            `${job.label} ${finished ? '已完成' : '已失败'}`,
            finished ? 'Task finished' : 'Task failed',
            `${job.label} ${finished ? 'finished' : 'failed'}`,
            job.owner,
          )
        }
        settled[job.id] = job.status
      }
    }
    for (const id of Object.keys(settled)) {
      // oxlint-disable-next-line typescript/no-delete -- the key set is fully local to this tracker
      if (!current.has(id)) delete settled[id]
    }
  }
  ctx.effect(() => ctx.jobs.state.subscribe(notifyOnSettle), 'ui-jobs: desktop notification subscription')
  const t = ctx.locale.bind(NS)
  const jobs = ctx.jobs
  // The Session panel provides the service; the section below does not wait for it.
  ctx.inject(['sessionActivities'], (scope) => {
    scope.effect(() => scope.sessionActivities.registerSource({
      id: 'background-jobs',
      title: () => t('list.aria'),
      // The section may not be mounted while the source is observed, so subscribing
      // keeps the Session's roster stream open itself; the client service counts watchers.
      observe: (sessionId) => {
        const key = String(sessionId)
        let cachedRows: readonly JobView[] | undefined
        let cached: readonly SessionActivity[] = []
        return {
          getSnapshot: () => {
            const rows = jobs.state.getSnapshot().rows[key] ?? NO_ROWS
            if (rows !== cachedRows) {
              cachedRows = rows
              cached = rows.map(job => ({ id: String(job.id), status: ACTIVITY_STATUS[job.status] }))
            }
            return cached
          },
          subscribe: (listener) => {
            const offs = [jobs.state.subscribe(listener), jobs.watchRows(sessionId)]
            return () => {
              for (const off of offs) off()
            }
          },
        }
      },
    }), 'ui-jobs: activity source')
  })
  ctx.slots.inject(
    'conversation.session.panel.activity.icon',
    () => ctx.slots.register({
      name: 'conversation.session.panel.activity.icon',
      key: 'background-jobs',
    }, JobsActivityIcon),
  )
  ctx.slots.inject(
    'conversation.session.panel.section',
    () => ctx.slots.register({
      name: 'conversation.session.panel.section',
      id: 'background-jobs',
      // After change requests (100) and subagents (200).
      order: 300,
      label: () => t('list.aria'),
      locale: NS,
      store: createJobsSectionStore(),
      inject: (): JobsSectionInjected => ({
        hooks: { jobs: ctx.jobs.state },
        watchRows: sessionId => ctx.jobs.watchRows(sessionId),
        observe: (sessionId, id) => ctx.jobs.observe(sessionId, id),
        // The brand is nominal typing only; the row key is the registry id the
        // roster stream delivered, so the wire boundary stamps it back here.
        killJob: async (sessionId, jobId) => (await ctx.jobs.kill(sessionId, jobId as JobId)).ok,
      }),
    }, JobsSection),
  )
}
