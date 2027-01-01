import { createClient, type SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { jsonResponse, errorResponse, handleCorsPreflightRequest, isValidUUID, internalErrorResponse, hasReleased, utcDate, isAuthorizedCronRequest } from '../_shared/utils.ts'
import { fetchMDBListRatings, MDBLIST_NOT_FOUND } from '../_shared/scoring.ts'
import type { MovieRecord } from '../_shared/scoring.ts'
import { captureScoreContext, sendScoreNotifications } from '../_shared/score-notifications.ts'
import { createLogger, serializeError } from '../_shared/logger.ts'
import { startJobRun, type JobRun, type JobRunsClient } from '../_shared/job-runs.ts'
import { alertOps } from '../_shared/ops-alerts.ts'
import { freezeProjection } from '../_shared/projection-freeze.ts'
import { backfillRottenTomatoesPages, saveRottenTomatoesPage } from '../_shared/rotten-tomatoes.ts'

const log = createLogger('update-scores')

interface UpdateScoresRequest {
  movie_ids?: string[]
  league_id?: string
}

/** A MovieRecord's columns: what a lookup needs, and the release date it is judged by. */
const MOVIE_RECORD_COLUMNS = 'id, tmdb_id, imdb_id, title, release_date'

/** The team_holdings columns needed to build a MovieRecord. */
interface HoldingRow {
  movie_id: string
  tmdb_id: number
  imdb_id: string | null
  title: string
  release_date: string | null
}

function parseRequestBody(body: string): UpdateScoresRequest {
  try {
    return body ? JSON.parse(body) : {}
  } catch {
    return {}
  }
}

/**
 * Ceiling on how many movies one invocation will score.
 *
 * The nightly cron branch has always had its own `.limit(30)`; the explicit
 * `movie_ids[]` and `league_id` branches had none, so a large league (or a
 * caller passing every movie it knows about) could fan out into hundreds of
 * sequential MDBList lookups in a single request -- past the Edge Function
 * wall clock and well into MDBList's rate limit. Callers needing more can
 * invoke again; nothing here is stateful across invocations.
 */
const MAX_MOVIES_PER_RUN = 100

/**
 * Truncation is reported in-band (response body and job_runs metadata), not
 * just logged: a caller that asked for 250 movies and silently got 100 scored
 * has no way to know it must invoke again.
 */
interface Truncation {
  truncated: true
  remaining: number
}

function capMovies(
  movies: MovieRecord[],
  source: string
): { movies: MovieRecord[]; truncation?: Truncation } {
  if (movies.length <= MAX_MOVIES_PER_RUN) return { movies }

  const remaining = movies.length - MAX_MOVIES_PER_RUN
  log.warn('Movie batch capped', {
    source,
    requested: movies.length,
    processed: MAX_MOVIES_PER_RUN,
    dropped: remaining,
  })
  return { movies: movies.slice(0, MAX_MOVIES_PER_RUN), truncation: { truncated: true, remaining } }
}

/** How many movies the nightly (no-body) mode scores per run. */
const AUTO_BATCH_LIMIT = 30

/**
 * How many rostered, not-yet-released movies the nightly mode looks up per
 * run, on top of AUTO_BATCH_LIMIT. A Tomatometer often appears days or weeks
 * before release, and that pre-release score is posted as soon as MDBList
 * has it. Its own batch means these lookups never crowd out released movies,
 * whose scores count; together the two stay well inside the cron proxy's 55s.
 */
const PRERELEASE_BATCH_LIMIT = 15

/**
 * Backlog visibility for the nightly mode: how many eligible movies this run
 * could see vs. how many it was allowed to take.
 *
 * A nonzero backlog is normal — a release-heavy week queues more than one
 * batch, and it drains at AUTO_BATCH_LIMIT per run. What throughput metrics
 * alone can never show is a backlog that GROWS run over run: that was the
 * signature of the batch-starvation bug (every run reported 30 processed, ok,
 * while newly released movies never got their first score). Recording
 * eligible/backlog in job_runs metadata makes that gap observable, and
 * alertIfBacklogGrowing turns sustained growth into an ops ping.
 */
type BacklogMetrics = {
  eligible: number
  backlog: number
}

/**
 * Ping ops when the nightly backlog is more than a full batch behind AND
 * worse than the previous instrumented run. Draining (shrinking) backlogs and
 * ordinary spikes stay quiet; sustained growth alerts on every run while it
 * lasts (at most twice a day). Best-effort: never throws, never blocks the
 * run's outcome.
 */
async function alertIfBacklogGrowing(client: SupabaseClient, metrics: BacklogMetrics): Promise<void> {
  if (metrics.backlog <= AUTO_BATCH_LIMIT) return

  try {
    const { data, error } = await client
      .from('job_runs')
      .select('metadata')
      .eq('job_name', 'update-scores')
      .not('metadata->backlog', 'is', null)
      .order('started_at', { ascending: false })
      .limit(1)

    if (error) throw error

    // Stay quiet with no instrumented baseline to compare against, or when
    // this run is no worse than the last one.
    const previous = (data?.[0]?.metadata as { backlog?: unknown } | undefined)?.backlog
    if (typeof previous !== 'number' || metrics.backlog <= previous) return

    await alertOps('update-scores backlog growing', {
      eligible: metrics.eligible,
      backlog: metrics.backlog,
      previous_backlog: previous,
      batch_limit: AUTO_BATCH_LIMIT,
    })
  } catch (err) {
    log.warn('Backlog growth check failed', { error: serializeError(err) })
  }
}

/**
 * Stamp scores_updated_at without scoring: this run learned everything it can
 * about the movie, and the answer was "no score" -- there is no TMDb id to look
 * up, or MDBList answered authoritatively that it has no entry / no ratings.
 *
 * Left NULL, such a movie re-qualifies for the default batch on every run and
 * sorts to its front under NULLS FIRST, permanently occupying a slot. Stamping
 * sends it to the back of the queue like any processed movie, so it retries
 * daily instead of every run. Transient failures (network errors, rate limits)
 * deliberately stay unstamped so they retry on the next run.
 */
async function markScoreChecked(client: SupabaseClient, movie: MovieRecord): Promise<void> {
  const { error } = await client
    .from('movies')
    .update({ scores_updated_at: new Date().toISOString() })
    .eq('id', movie.id)

  if (error) {
    log.warn('Failed to stamp scores_updated_at', { movie_title: movie.title, error: serializeError(error) })
  }
}

/**
 * Movies on a live roster whose score was posted before they released, and
 * which have now released: their points start counting this run, and each is
 * owed a post saying so (see score-notifications). Explicit runs pass the
 * movies they were asked about; the nightly run takes every live roster.
 */
async function fetchNewlyCountingMovies(
  client: SupabaseClient,
  today: string,
  movieIds?: string[]
): Promise<{ movies: MovieRecord[]; error: unknown }> {
  if (movieIds?.length === 0) return { movies: [], error: null }

  let query = client
    .from('score_update_candidates')
    .select(MOVIE_RECORD_COLUMNS)
    .eq('in_live_season', true)
    .eq('announced_before_release', true)
    .not('fantasy_points', 'is', null)
    .lte('release_date', today)
  if (movieIds) query = query.in('id', movieIds)

  const { data, error } = await query
  return { movies: (data as MovieRecord[]) ?? [], error }
}

/**
 * Rescores every team holding or counterpicking each movie. Team totals only
 * count released movies, so this is the moment a pre-release score starts to
 * count. Done here rather than through the MDBList loop so a release counts
 * even when MDBList is down. Returns the ids that could not be rescored.
 */
async function countReleasedScores(
  client: SupabaseClient,
  movies: MovieRecord[],
  errors: Array<{ movie_id: string; title: string; error: string }>
): Promise<Set<string>> {
  const failed = new Set<string>()
  for (const movie of movies) {
    const { error } = await client.rpc('recalculate_teams_for_movie', { p_movie_id: movie.id })
    if (error) {
      log.error('Failed to count released score', { movie_title: movie.title, error: serializeError(error) })
      errors.push({ movie_id: movie.id, title: movie.title, error: 'Failed to count released score' })
      failed.add(movie.id)
    }
  }
  return failed
}

Deno.serve(async (req) => {
  const corsResponse = handleCorsPreflightRequest(req)
  if (corsResponse) return corsResponse

  let run: JobRun | undefined
  let runClient: JobRunsClient | undefined

  try {
    if (!isAuthorizedCronRequest(req)) {
      return errorResponse('Forbidden', 403)
    }

    run = startJobRun('update-scores')
    const startedAt = Date.now()

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceRoleKey) {
      log.error('Missing required env: SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')
      return errorResponse('Score update service not configured', 503)
    }

    const serviceClient = createClient(supabaseUrl, serviceRoleKey)
    runClient = serviceClient

    const params = req.method === 'POST'
      ? parseRequestBody(await req.text())
      : {}

    const today = utcDate()
    let moviesToUpdate: MovieRecord[] = []
    let truncation: Truncation | undefined
    let backlogMetrics: BacklogMetrics | undefined
    let isNightly = false

    if (params.movie_ids && params.movie_ids.length > 0) {
      // Update specific movies
      const validIds = [...new Set(params.movie_ids.filter(id => isValidUUID(id)))]
      if (validIds.length === 0) {
        return errorResponse('No valid movie_ids provided', 400)
      }

      const { data, error } = await serviceClient
        .from('movies')
        .select(MOVIE_RECORD_COLUMNS)
        .in('id', validIds)

      if (error) {
        log.error('Error fetching movies', { error: serializeError(error) })
        return errorResponse('Failed to fetch movies', 500)
      }

      const capped = capMovies((data as MovieRecord[]) || [], 'movie_ids')
      moviesToUpdate = capped.movies
      truncation = capped.truncation
    } else if (params.league_id) {
      // Update movies currently rostered in a specific league. team_holdings
      // covers both acquisition paths; reading draft_picks alone left every
      // auction pickup out of the league's score refresh.
      if (!isValidUUID(params.league_id)) {
        return errorResponse('Invalid league_id', 400)
      }

      const { data, error } = await serviceClient
        .from('team_holdings')
        .select('movie_id, tmdb_id, imdb_id, title, release_date')
        .eq('league_id', params.league_id)

      if (error) {
        log.error('Error fetching league holdings', { error: serializeError(error) })
        return errorResponse('Failed to fetch rostered movies', 500)
      }

      // At most one team holds a movie per league, but collapse by movie id
      // anyway so a duplicate could never double the MDBList lookups.
      const byMovieId = new Map<string, MovieRecord>()
      for (const row of (data ?? []) as HoldingRow[]) {
        byMovieId.set(row.movie_id, {
          id: row.movie_id,
          tmdb_id: row.tmdb_id,
          imdb_id: row.imdb_id,
          title: row.title,
          release_date: row.release_date,
        })
      }
      const capped = capMovies([...byMovieId.values()], 'league_id')
      moviesToUpdate = capped.movies
      truncation = capped.truncation
    } else {
      // The view excludes movies that only affect completed seasons before the
      // limit and count are applied. It also includes retained counterpicks
      // after the original owner drops the movie.
      //
      // The ordering is what guarantees every eligible movie eventually gets a
      // turn. More movies can qualify than the limit allows (every released
      // movie re-qualifies daily), and an unordered LIMIT lets Postgres return
      // an arbitrary-but-stable subset -- in practice the oldest rows, which
      // starved newly released movies of their first score indefinitely.
      // NULLS FIRST puts never-checked movies at the front; processing stamps
      // scores_updated_at, sending each movie to the back of the queue.
      isNightly = true
      const oneDayAgo = new Date()
      oneDayAgo.setDate(oneDayAgo.getDate() - 1)
      const notCheckedToday = `scores_updated_at.is.null,scores_updated_at.lt.${oneDayAgo.toISOString()}`

      // count: 'exact' rides along on the same request and reports how many
      // rows matched BEFORE the limit -- the eligible set this run can see.
      const { data, error, count } = await serviceClient
        .from('score_update_candidates')
        .select(MOVIE_RECORD_COLUMNS, { count: 'exact' })
        .lte('release_date', today)
        .neq('status', 'canceled')
        .or(notCheckedToday)
        .order('scores_updated_at', { ascending: true, nullsFirst: true })
        .order('id', { ascending: true })
        .limit(AUTO_BATCH_LIMIT)

      if (error) {
        log.error('Error fetching movies', { error: serializeError(error) })
        return errorResponse('Failed to fetch movies', 500)
      }

      moviesToUpdate = (data as MovieRecord[]) || []
      if (typeof count === 'number') {
        backlogMetrics = {
          eligible: count,
          backlog: Math.max(0, count - moviesToUpdate.length),
        }
      }

      // Rostered movies that have not released yet, watched for an early
      // Tomatometer. Soonest release first: that is when reviews land, so
      // when more qualify than the batch takes, distant releases wait.
      const { data: upcoming, error: upcomingError } = await serviceClient
        .from('score_update_candidates')
        .select(MOVIE_RECORD_COLUMNS)
        .eq('in_live_season', true)
        .gt('release_date', today)
        .neq('status', 'canceled')
        .or(notCheckedToday)
        .order('release_date', { ascending: true })
        .order('id', { ascending: true })
        .limit(PRERELEASE_BATCH_LIMIT)

      if (upcomingError) {
        log.error('Error fetching unreleased movies', { error: serializeError(upcomingError) })
        return errorResponse('Failed to fetch movies', 500)
      }

      moviesToUpdate = [...moviesToUpdate, ...((upcoming as MovieRecord[]) || [])]
    }

    // In an explicit run, only the movies asked about can start counting.
    const counting = await fetchNewlyCountingMovies(
      serviceClient,
      today,
      isNightly ? undefined : moviesToUpdate.map((m) => m.id)
    )
    if (counting.error) {
      log.error('Error fetching released movies', { error: serializeError(counting.error) })
      return errorResponse('Failed to fetch movies', 500)
    }

    const mdblistApiKey = Deno.env.get('MDBLIST_API_KEY') ?? ''

    if (moviesToUpdate.length === 0 && counting.movies.length === 0) {
      const rt_pages = isNightly ? await backfillRottenTomatoesPages(serviceClient, mdblistApiKey, startedAt) : undefined

      // Still record backlog metrics on quiet runs so the growth baseline
      // resets to 0 instead of lingering at the last busy run's value
      const job_status = await run.finish(serviceClient, {
        processed: 0,
        failed: 0,
        metadata: { ...backlogMetrics, ...(rt_pages ? { rt_pages } : {}) },
      })
      return jsonResponse({
        movies_fetched: 0,
        scores_updated: 0,
        errors: [],
        unscored: [],
        job_status
      })
    }

    // Only require MDBLIST_API_KEY when there are movies that need external score lookups
    const needsApiKey = moviesToUpdate.some(m => m.tmdb_id > 0)
    if (needsApiKey && !mdblistApiKey) {
      log.error('MDBLIST_API_KEY not configured')
      return errorResponse('Score update service not configured', 503)
    }

    // `errors` holds genuine failures (network, auth, rate limit, upsert, RPC)
    // and drives job_status -- a non-ok status is relayed as HTTP 500 by the
    // cron proxy and fires an ops alert. `unscored` holds the expected pending
    // states: MDBList answered fine but has no score for the movie yet. A new
    // or obscure release waiting on its Tomatometer is not a degraded run, so
    // it must not turn the cron red; it is still reported (response body and
    // job_runs metadata) so a movie stuck pending forever remains findable.
    // A movie that has not released yet is expected to have no Tomatometer,
    // so those lookups are counted (prerelease_checked) instead of listed.
    const results = {
      movies_fetched: 0,
      scores_updated: 0,
      errors: [] as Array<{ movie_id: string; title: string; error: string }>,
      unscored: [] as Array<{ movie_id: string; title: string; reason: string }>,
      prerelease_checked: moviesToUpdate.filter((m) => !hasReleased(m.release_date, today)).length,
      releases_counted: 0,
    }

    const recordUnscored = (movie: MovieRecord, reason: string) => {
      if (hasReleased(movie.release_date, today)) {
        results.unscored.push({ movie_id: movie.id, title: movie.title, reason })
      }
    }

    // Snapshot scores and standings before recalculation so we can report
    // exactly what moved once the run finishes
    const runMovieIds = [...new Set([...moviesToUpdate, ...counting.movies].map((m) => m.id))]
    const scoreContext = await captureScoreContext(serviceClient, runMovieIds, today)

    // Released movies whose pre-release score was posted start counting now.
    // One that could not be rescored gets no post this run (see
    // sendScoreNotifications), so its release post never claims points its
    // team total does not show yet; it is still owed, so the next run retries.
    const uncounted = await countReleasedScores(serviceClient, counting.movies, results.errors)
    results.releases_counted = counting.movies.length - uncounted.size

    // Process each movie
    for (const movie of moviesToUpdate) {
      if (!movie.tmdb_id) {
        // Unscoreable until someone fixes the row; stamp so it can't hog a
        // batch slot every run
        await markScoreChecked(serviceClient, movie)
        results.errors.push({
          movie_id: movie.id,
          title: movie.title,
          error: 'No TMDb ID available'
        })
        continue
      }

      try {
        const { ratings, rt_path, error: fetchError } = await fetchMDBListRatings(movie.tmdb_id, mdblistApiKey)
        if (rt_path) await saveRottenTomatoesPage(serviceClient, movie.tmdb_id, rt_path)

        if (fetchError) {
          if (fetchError === MDBLIST_NOT_FOUND) {
            // MDBList definitively has no entry: pending, not a failure
            await markScoreChecked(serviceClient, movie)
            recordUnscored(movie, 'not_on_mdblist')
          } else {
            results.errors.push({
              movie_id: movie.id,
              title: movie.title,
              error: fetchError
            })
          }
          continue
        }

        if (ratings.length === 0) {
          await markScoreChecked(serviceClient, movie)
          recordUnscored(movie, 'no_ratings')
          continue
        }

        results.movies_fetched++

        // Batch all valid ratings into a single upsert
        const now = new Date().toISOString()
        const reviewRows = ratings
          .filter((r) => r.source && r.score !== null)
          .map((r) => ({
            movie_id: movie.id,
            source: r.source,
            score: r.score,
            raw_score: r.raw,
            fetched_at: now,
          }))

        let ratingsStored = 0
        if (reviewRows.length > 0) {
          const { error: reviewError } = await serviceClient
            .from('reviews')
            .upsert(reviewRows, { onConflict: 'movie_id,source' })

          if (reviewError) {
            log.error('Error upserting reviews', { movie_title: movie.title, error: serializeError(reviewError) })
          } else {
            ratingsStored = reviewRows.length
          }
        }

        // Calculate fantasy points via PostgreSQL function
        // This also cascades to recalculate_teams_for_movie() and updates scores_updated_at
        if (ratingsStored > 0) {
          const { data: fantasyPts, error: calcError } = await serviceClient.rpc(
            'calculate_movie_score',
            { p_movie_id: movie.id }
          )

          if (calcError) {
            log.error('Score calculation failed', { movie_title: movie.title, error: serializeError(calcError) })
            results.errors.push({
              movie_id: movie.id,
              title: movie.title,
              error: 'Score calculation failed'
            })
          } else if (fantasyPts === null) {
            // Ratings were stored, but none of them was a Tomatometer score, so
            // the movie stays unscored under RT-only scoring: pending, not a
            // score update and not a failure.
            log.info('No Rotten Tomatoes score; left unscored', { movie_title: movie.title })
            recordUnscored(movie, 'no_rt_score')
          } else {
            log.info('Calculated score', { movie_title: movie.title, fantasy_points: fantasyPts })
            results.scores_updated++

            // Freeze the projection (if any) once the movie has released, so
            // projected-vs-actual is never rewritten and a pre-release score
            // is never recorded as the outcome. No row is fine.
            await freezeProjection(serviceClient, movie.tmdb_id, ratings, hasReleased(movie.release_date, today))
          }
        }

        // Small delay to respect rate limits
        await new Promise(resolve => setTimeout(resolve, 50))

      } catch (error) {
        log.error('Error processing movie', { movie_title: movie.title, error: serializeError(error) })
        results.errors.push({
          movie_id: movie.id,
          title: movie.title,
          error: 'Failed to fetch or process ratings'
        })
      }
    }

    // Must be awaited -- the runtime may abort in-flight fetches after we respond
    const notifications = await sendScoreNotifications(serviceClient, scoreContext, uncounted)

    // After scoring and its posts, with whatever time the run has left
    const rt_pages = isNightly ? await backfillRottenTomatoesPages(serviceClient, mdblistApiKey, startedAt) : undefined

    // Reads the PREVIOUS run's recorded backlog, so it must happen before
    // run.finish inserts this run's row
    if (backlogMetrics) {
      await alertIfBacklogGrowing(serviceClient, backlogMetrics)
    }

    const job_status = await run.finish(serviceClient, {
      processed: runMovieIds.length,
      failed: results.errors.length,
      errors: results.errors,
      metadata: {
        movies_fetched: results.movies_fetched,
        scores_updated: results.scores_updated,
        prerelease_checked: results.prerelease_checked,
        releases_counted: results.releases_counted,
        notifications,
        ...(rt_pages ? { rt_pages } : {}),
        ...(results.unscored.length > 0 ? { unscored: results.unscored } : {}),
        ...backlogMetrics,
        ...truncation,
      },
    })

    return jsonResponse({ ...results, ...backlogMetrics, ...truncation, notifications, job_status })

  } catch (error) {
    if (run && runClient) await run.fail(runClient, error)
    return internalErrorResponse(error, log)
  }
})
