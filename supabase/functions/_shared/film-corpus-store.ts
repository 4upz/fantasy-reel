/**
 * Writes to the film corpus shared by ingest-film-corpus (the crons) and
 * on-view projection (`projection-on-demand.ts`), plus the priority tiers
 * that decide how each row is looked after. Service role only.
 */
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'
import type { CorpusMetadata, CorpusStub } from './tmdb-corpus.ts'

/** Rows on a roster or an active wishlist: first in every queue. */
export const LEAGUE_PRIORITY = 100
/**
 * Other upcoming movies that get a projection: the season's most popular ones
 * and any movie a player opened. Every row at or above this tier has its
 * metadata refreshed until release, the people behind it expanded, and its
 * projection recomputed daily.
 */
export const PROJECTED_PRIORITY = 75
/** Predecessors of projected movies. Never expanded themselves: expansion is one level deep. */
export const PREDECESSOR_PRIORITY = 50

/** Ids per `.in()` filter, to keep request URLs short. */
const IN_CHUNK = 200

export function chunks<T>(items: readonly T[], size = IN_CHUNK): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

/** Inserts stubs, never touching an existing row. Returns how many were new. */
export async function insertStubs(client: SupabaseClient, stubs: CorpusStub[]): Promise<number> {
  if (stubs.length === 0) return 0
  const { data, error } = await client
    .from('film_corpus')
    .upsert(stubs, { onConflict: 'tmdb_id', ignoreDuplicates: true })
    .select('tmdb_id')
  if (error) throw error
  return data?.length ?? 0
}

/**
 * Raises rows already in the corpus to `priority`, never lowering one, and
 * without writing any other column (a merging upsert would overwrite the
 * TMDb-sourced title and dates with the stub's copy).
 */
export async function promote(client: SupabaseClient, tmdbIds: number[], priority: number): Promise<void> {
  for (const chunk of chunks(tmdbIds)) {
    const { error } = await client.from('film_corpus').update({ priority }).in('tmdb_id', chunk).lt('priority', priority)
    if (error) throw error
  }
}

/**
 * Writes one film's metadata. People, credits and collection go first and the
 * corpus row (which stamps metadata_fetched_at) last, so a failure part-way
 * leaves the row due for the next run. Credits are replaced, not merged: a
 * refreshed league movie's cast can change before release.
 */
export async function storeMetadata(client: SupabaseClient, meta: CorpusMetadata, fetchedAt: string): Promise<void> {
  if (meta.people.length > 0) {
    const { error: peopleError } = await client.from('film_people').upsert(
      meta.people.map((p) => ({ tmdb_person_id: p.tmdb_person_id, name: p.name })),
      { onConflict: 'tmdb_person_id', ignoreDuplicates: true }
    )
    if (peopleError) throw peopleError
  }
  const { error: clearError } = await client.from('film_credits').delete().eq('tmdb_id', meta.tmdb_id)
  if (clearError) throw clearError
  if (meta.people.length > 0) {
    const { error: creditsError } = await client.from('film_credits').upsert(
      meta.people.map((p) => ({ tmdb_id: meta.tmdb_id, tmdb_person_id: p.tmdb_person_id, role: p.role, billing: p.billing })),
      { onConflict: 'tmdb_id,tmdb_person_id,role', ignoreDuplicates: true }
    )
    if (creditsError) throw creditsError
  }
  if (meta.collection_id !== null) {
    const { error: collError } = await client.from('film_collections').upsert(
      { collection_id: meta.collection_id, name: meta.collection_name ?? '' },
      { onConflict: 'collection_id', ignoreDuplicates: true }
    )
    if (collError) throw collError
  }

  const { error: updateError } = await client.from('film_corpus').update({
    title: meta.title,
    release_date: meta.release_date,
    us_wide_date: meta.us_wide_date,
    us_limited_date: meta.us_limited_date,
    us_digital_date: meta.us_digital_date,
    festival_premiere: meta.festival_premiere,
    keyword_flags: meta.keyword_flags,
    label_id: meta.label_id,
    original_language: meta.original_language,
    collection_id: meta.collection_id,
    genre_ids: meta.genre_ids,
    company_ids: meta.company_ids,
    budget: meta.budget,
    runtime: meta.runtime,
    certification: meta.certification,
    us_release_type: meta.us_release_type,
    vote_average: meta.vote_average,
    vote_count: meta.vote_count,
    metadata_fetched_at: fetchedAt,
  }).eq('tmdb_id', meta.tmdb_id)
  if (updateError) throw updateError
}
