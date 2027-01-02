import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Markdown link to a movie's Rotten Tomatoes page, or to a search for its
 * title when the page isn't known or can't be read.
 */
export async function rottenTomatoesLink(supabase: SupabaseClient, tmdbId: number, title: string): Promise<string> {
  const { data } = await supabase
    .from('rotten_tomatoes_pages')
    .select('path')
    .eq('tmdb_id', tmdbId)
    .maybeSingle<{ path: string | null }>()

  if (data?.path) return `[View on Rotten Tomatoes](https://www.rottentomatoes.com${data.path})`

  // A bare parenthesis would end the Markdown link early.
  const query = encodeURIComponent(title).replace(/\(/g, '%28').replace(/\)/g, '%29')
  return `[Search Rotten Tomatoes](https://www.rottentomatoes.com/search?search=${query})`
}
