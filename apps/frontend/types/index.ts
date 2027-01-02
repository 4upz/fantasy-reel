// TypeScript interfaces for Fantasy Reel data types

/**
 * The lifecycle of one season. Exported because season-aware surfaces (the
 * switcher, the history rows, the tab visibility map) reason about a status
 * without holding a whole `League`.
 */
export type LeagueStatus = 'setup' | 'drafting' | 'counterpicking' | 'active' | 'completed'

export interface League {
  id: string
  name: string
  owner_id: string
  invite_only: boolean
  status: LeagueStatus
  max_participants: number
  draft_start_date: string | null
  draft_end_date: string | null
  // Bidding configuration
  total_slots: number
  draft_slots: number
  drop_limit: number
  counterbid_hours: number
  /**
   * Hours before the weekly processing deadline after which no new bids may be
   * opened -- only raises and counters on movies already being bid on. 48 puts
   * the cutoff at Thursday 8pm UTC; 0 disables it.
   */
  new_bid_cutoff_hours: number
  // Trading configuration
  trades_enabled: boolean
  /** Last DATE a trade may happen, `YYYY-MM-DD`. Null = no season deadline. */
  trade_deadline: string | null
  trade_review_enabled: boolean
  trade_veto_hours: number
  /**
   * Per-league offer-window rules. NULL means "use the app default" rather than
   * "no bound", so a league stores only what it disagrees with -- see
   * resolveExpiryBounds in utils/tradeExpiry.ts, the one place that resolves them.
   */
  trade_offer_expiry_default_hours: number | null
  trade_offer_expiry_min_hours: number | null
  trade_offer_expiry_max_days: number | null
  // Counterpick configuration
  draft_counterpick_slots: number
  bidding_counterpick_slots: number
  counterpicks_block_drops: boolean
  /**
   * The season's 90+ points rule. false (the default for new seasons): 1 point
   * per Tomatometer point all the way to 100, so 96% earns 36. true: 2 points
   * per point above 90, so 96% earns 42. Counterpicks invert whichever applies.
   * The owner can change it during setup and the draft; it locks once the draft
   * is over.
   */
  double_points_over_90: boolean
  // Draft order customization
  custom_draft_order: boolean
  // Season identity. A league row is one season of a series; `league_series`
  // carries the identity that survives across them.
  series_id: string
  /** The season label, e.g. 2026. Drives movie eligibility, not the wall clock. */
  season_year: number
  /** `YYYY-MM-DD`. The day scores freeze and the champion is recorded. */
  season_end: string
  /** Stamped once, when the season completes. */
  completed_at: string | null
  /** Every team tied at rank 1 when the season completed - co-champions share the title. */
  winner_team_ids: string[] | null
  /**
   * The final table, frozen at completion. Null while the season is running.
   *
   * It is a snapshot, not a view: it keeps the owner names inline and keeps
   * teams whose participant has since left, both of which the live
   * `league_standings` RPC drops. Every completed-season surface reads this
   * and falls back to the RPC only when it is null.
   */
  final_standings: FinalStandingRow[] | null
  created_at: string
  updated_at: string
}

/** One season of a series, as the switcher and the history page list them. */
export interface SeasonSummary {
  id: string
  season_year: number
  status: LeagueStatus
  completed_at: string | null
  winner_team_ids: string[] | null
}

/** The durable league identity across seasons. */
export interface LeagueSeries {
  id: string
  name: string
  owner_id: string
  seasons: SeasonSummary[]
}

/**
 * One row of the `league_standings(p_league_id)` RPC - the only source of rank
 * in the app. Competition ranking (1, 2, 2, 4); `is_tied` marks a rank shared
 * with another team, which is what makes a champion a co-champion.
 */
export interface StandingRow {
  team_id: string
  team_name: string
  participant_id: string
  user_id: string
  total_points: number
  rank: number
  is_tied: boolean
}

/**
 * A standings row with the owner's name resolved, as the completion notifiers
 * (email, Discord) send it. The RPC itself returns no profile columns.
 */
export interface FinalStandingRow extends StandingRow {
  display_name: string | null
}

export interface LeagueParticipant {
  id: string
  league_id: string
  user_id: string
  role: 'owner' | 'admin' | 'member'
  status: 'pending' | 'active' | 'left' | 'kicked'
  draft_order: number
  joined_at: string
  created_at: string
  updated_at: string
}

export interface Team {
  id: string
  participant_id: string
  name: string
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export interface Movie {
  id: string
  tmdb_id: number
  imdb_id: string | null
  title: string
  overview: string | null
  release_date: string | null
  poster_url: string | null
  backdrop_url: string | null
  popularity: number | null
  vote_average: number | null
  vote_count: number | null
  status: 'upcoming' | 'released' | 'canceled'
  combined_score: number | null
  /**
   * Points under the default rule. League surfaces show the season's points,
   * which `team_holdings` and `counterpicks` rows already carry.
   */
  fantasy_points: number | null
  scores_updated_at: string | null
  last_synced_at: string
  created_at: string
  updated_at: string
}

export interface DraftPick {
  id: string
  league_id: string
  team_id: string
  movie_id: string
  round: number
  pick_number: number
  picked_at: string
  created_at: string
  dropped_at: string | null
  counterpicked_by_team_id: string | null
  /** The auto-draft bot made this pick. */
  auto_drafted?: boolean
}

// ============================================================================
// Auto-draft
// ============================================================================

export type AutoDraftMode = 'wishlist' | 'projected' | 'popular'

/** What league-mates may read of a `team_auto_draft` row. The mode is never among it. */
export interface AutoDraftSwitch {
  team_id: string
  enabled: boolean
  set_by: string | null
}

/** A movie auto-draft would take, and why. Mirrors get-auto-draft's `next_picks`. */
export interface AutoDraftPick {
  tmdb_id: number
  title: string
  poster_url: string | null
  release_date: string | null
  reason:
    | { type: 'ranked'; rank: number }
    | { type: 'projected' | 'scored'; points: number }
    | { type: 'wishlist' | 'popular' | 'unpopular' }
}

/** get-auto-draft's answer for a league that has auto-draft: the caller's own settings. */
export interface AutoDraftSettings {
  available: true
  team_id: string
  enabled: boolean
  set_by_commissioner: boolean
  mode: AutoDraftMode
  modes: AutoDraftMode[]
  /** Null when the movies could not be looked up. */
  next_picks: AutoDraftPick[] | null
}

// ============================================================================
// Roster holdings (the `team_holdings` view)
// ============================================================================

/** How a team came by a movie. Mirrors `team_holdings.source`. */
export type HoldingSource = 'draft' | 'pickup'

/**
 * The same distinction in base-table vocabulary, which is what the trade tables
 * and the dashboard's release board speak. `holdingSourceName()` converts.
 */
export type HoldingSourceName = 'draft_pick' | 'pickup'

/**
 * What a trade item refers to: a roster holding, or a counterpick.
 *
 * A counterpick is an asset in its own right -- the inverted bet a team owns
 * against somebody else's movie -- and is tradeable like any holding, so trade
 * items speak a slightly wider vocabulary than rosters do. `source_id` points
 * at `counterpicks.id` for that case.
 */
export type TradeItemSource = HoldingSourceName | 'counterpick'

/**
 * One movie a team holds right now, read from the `team_holdings` view.
 *
 * The view unions `draft_picks` and `pickups` with dropped rows already
 * excluded, so a reader can no longer forget a leg. PostgREST cannot embed
 * through a UNION view, which is why the team and movie columns arrive flat
 * (`title`, `team_name`, `counterpicked_by_name`) instead of nested, and why
 * the movie's own status is `movie_status`.
 */
export interface TeamHolding {
  /** The `draft_picks` / `pickups` row id -- what drop-movie and trades take. */
  holding_id: string
  source: HoldingSource
  league_id: string
  team_id: string
  movie_id: string
  acquired_at: string
  counterpicked_by_team_id: string | null
  counterpicked_by_name: string | null
  /** Draft holdings only; null on a pickup. */
  round: number | null
  pick_number: number | null
  /** Pickup holdings only; null on a draft pick. */
  bid_id: string | null
  amount_paid: number | null
  team_name: string
  tmdb_id: number
  title: string
  release_date: string | null
  poster_url: string | null
  movie_status: Movie['status']
  imdb_id: string | null
  combined_score: number | null
  /** Already under this season's 90+ points rule, unlike a raw `movies` row. */
  fantasy_points: number | null
  overview: string | null
  backdrop_url: string | null
  vote_average: number | null
  vote_count: number | null
  popularity: number | null
  scoring_bonuses: Record<string, unknown> | null
  scores_updated_at: string | null
}

/**
 * The `team_holdings` columns the conditional-drop picker needs: enough to name
 * a holding, and enough to explain why one cannot be dropped.
 */
export type DroppableHolding = Pick<
  TeamHolding,
  'holding_id' | 'source' | 'title' | 'release_date' | 'counterpicked_by_team_id' | 'poster_url'
>

/**
 * The movie a holding is for, lifted back out of the flat view row.
 *
 * Narrower than `Movie` on purpose: these are the fields the roster and
 * standings surfaces actually read, and the shape is a superset of
 * `LeagueMovieRef` so a row opens the shared movie dialog without converting.
 */
export interface HoldingMovie {
  id: string
  tmdb_id: number
  title: string
  overview: string | null
  release_date: string | null
  poster_url: string | null
  status: Movie['status']
  vote_average: number | null
  popularity: number | null
  combined_score: number | null
  fantasy_points: number | null
}

export interface Review {
  id: string
  movie_id: string
  source: 'imdb' | 'rotten_tomatoes' | 'metacritic'
  score: number | null
  raw_score: string | null
  review_count: number | null
  fetched_at: string
  created_at: string
  updated_at: string
}

export interface TeamScore {
  id: string
  team_id: string
  total_points: number
  draft_points: number
  pickup_points: number
  counterpick_points: number
  counterpicks_made: number
  counterpicks_scored: number
  movies_scored: number
  movies_pending: number
  average_score: number
  last_calculated_at: string
  created_at: string
  updated_at: string
}

export interface Invitation {
  id: string
  league_id: string
  invited_by: string
  email: string
  token: string
  status: 'pending' | 'accepted' | 'declined' | 'expired' | 'cancelled'
  sent_at: string
  expires_at: string
  responded_at: string | null
  created_at: string
  updated_at: string
}

/**
 * An invitation as its league owner sees it (`get_league_invitations`).
 * Username invites carry the invitee's display name instead of their email,
 * which the owner never typed and must not see.
 */
export interface LeagueInvitation extends Omit<Invitation, 'email'> {
  email: string | null
  invited_user_id: string | null
  invitee_display_name: string | null
}

export interface Profile {
  id: string
  user_id: string
  display_name: string | null
  avatar_url: string | null
  wishlist_public: boolean
  created_at: string
  updated_at: string
}

// Joined types for queries with relations
export interface ParticipantWithTeam extends LeagueParticipant {
  teams: Team | null
}

export interface DraftPickWithDetails extends DraftPick {
  movies: Movie
  teams: Team
}

export interface InvitationWithLeague extends Invitation {
  leagues: {
    id: string
    name: string
    status: 'setup' | 'drafting' | 'counterpicking' | 'active' | 'completed'
    owner_id: string
  } | null
}

// Standings page types
export interface TeamWithScore extends Team {
  team_scores: TeamScore | null
  /** Every league member can read every budget, so standings show all of them. */
  team_budgets: TeamBudget | null
}

export interface ParticipantWithTeamScore extends LeagueParticipant {
  teams: TeamWithScore | null
  profiles: Profile | null
}

/** A drafted holding as the standings show it: the pick, plus its movie. */
export interface DraftHolding {
  id: string
  team_id: string
  movie_id: string
  round: number
  pick_number: number
  counterpicked_by_team_id: string | null
  movie: HoldingMovie
}

/** An auction win as the standings show it: the pickup, plus its movie. */
export interface PickupHolding {
  id: string
  team_id: string
  movie_id: string
  amount_paid: number
  counterpicked_by_team_id: string | null
  movie: HoldingMovie
}

export interface RankedTeam {
  rank: number
  participant: ParticipantWithTeamScore
  draftPicks: DraftHolding[]
  isTied: boolean
}

// Counterpick with its movie and target team name for standings display
export interface CounterpickWithScores extends Counterpick {
  movies: HoldingMovie
  target_team: { name: string }
}

// Full ranked team with all roster types
export interface RankedTeamFull extends RankedTeam {
  pickups: PickupHolding[]
  counterpicks: CounterpickWithScores[]
}

// Settings page types
export interface ParticipantWithProfile extends LeagueParticipant {
  teams: Team | null
  profiles: Profile | null
}

export interface NextPickInfo {
  round: number
  pick_number: number
  team_id: string
  participant_id: string
  user_id: string
}

// TMDb API types (from Edge Functions)
export interface TMDbSearchResult {
  tmdb_id: number
  title: string
  overview: string | null
  release_date: string | null
  poster_url: string | null
  vote_average: number
  popularity: number
  genre_ids: number[]
}

export interface WishlistedMovie {
  id: string
  user_id: string
  tmdb_id: number
  title: string
  poster_url: string | null
  added_at: string
}

export interface TMDbSearchResponse {
  /** Counts/paging belong to the upstream query, before eligibility exclusions. */
  has_more?: boolean
  total_results_scope?: 'upstream'
  page: number
  total_pages: number
  total_results: number
  results: TMDbSearchResult[]
}

/** One prior film in a movie's franchise (from get-franchise-history). */
export interface FranchiseFilm {
  tmdb_id: number
  title: string
  release_date: string | null
  poster_url: string | null
  /** Tomatometer 0-100, or null when it has no RT score. */
  rt_score: number | null
}

/**
 * The Tomatometer record of the films before this one in its TMDb collection.
 * Null from the API means the movie is standalone or the first of its series.
 */
export interface FranchiseHistory {
  collection_id: number
  collection_name: string
  /** Where this movie falls in the series by release order, 1-based. */
  entry_number: number
  /** Prior released films, oldest first (capped to the most recent eight). */
  films: FranchiseFilm[]
  average_rt: number | null
  last_rt: number | null
}

/** One factor's push on a projection, in Tomatometer points from the genre baseline. */
export interface ProjectionContribution {
  factor: string
  label: string
  delta_rt: number
}

/**
 * A movie's projected Tomatometer (Beta), as `get-movie-projections` returns
 * it. Only ever reached through that function, which applies the league's
 * feature gate; a released and scored movie never has one.
 */
export interface MovieProjection {
  tmdb_id: number
  /** Point estimate, 0-100. */
  projected_rt: number
  /** The middle 50% of likely outcomes, calibrated. */
  range50: [number, number]
  range80: [number, number]
  /** range50 is wider than 15 points: show the point estimate, tagged. */
  low_confidence: boolean
  /** Too little history to say anything: show no number at all. */
  insufficient_history: boolean
  p_rotten: number
  p_fresh: number
  p_90: number
  /** Already under this league's 90+ points rule. A counterpick scores its negation. */
  expected_points: number
  /** The genre baseline the contributions stack on. */
  baseline_rt: number
  contributions: ProjectionContribution[]
  coverage: number
  /** Predecessors are still being collected, so the estimate may move. */
  partial: boolean
  includes_early_reviews: boolean
  early_rt: { score: number; reviews: number } | null
  computed_at: string
}

export type GetMovieProjectionsResponse =
  | { enabled: false }
  | { enabled: true; model_version: number; projections: Record<string, MovieProjection | null> }

export interface TMDbCastMember {
  id: number
  name: string
  character: string
  profile_url: string | null
}

export interface TMDbMovieDetails {
  tmdb_id: number
  imdb_id: string | null
  title: string
  tagline: string | null
  overview: string | null
  release_date: string | null
  runtime: number | null
  status: string
  poster_url: string | null
  backdrop_url: string | null
  vote_average: number
  vote_count: number
  genres: Array<{ id: number; name: string }>
  cast: TMDbCastMember[]
  director: string | null
  /** The movie's Rotten Tomatoes page; null when we don't know it. */
  rotten_tomatoes_url?: string | null
}

// TMDb genre IDs for filtering
export const TMDB_GENRES = [
  { id: 28, name: 'Action' },
  { id: 12, name: 'Adventure' },
  { id: 16, name: 'Animation' },
  { id: 35, name: 'Comedy' },
  { id: 80, name: 'Crime' },
  { id: 99, name: 'Documentary' },
  { id: 18, name: 'Drama' },
  { id: 10751, name: 'Family' },
  { id: 14, name: 'Fantasy' },
  { id: 36, name: 'History' },
  { id: 27, name: 'Horror' },
  { id: 10402, name: 'Music' },
  { id: 9648, name: 'Mystery' },
  { id: 10749, name: 'Romance' },
  { id: 878, name: 'Science Fiction' },
  { id: 10770, name: 'TV Movie' },
  { id: 53, name: 'Thriller' },
  { id: 10752, name: 'War' },
  { id: 37, name: 'Western' },
] as const

// ============================================================================
// Bidding system types
// ============================================================================

export type BidStatus = 'active' | 'outbid' | 'won' | 'lost' | 'cancelled'

export type BidResolutionReason =
  | 'outbid'
  | 'no_slots'
  | 'insufficient_budget'
  | 'movie_released'
  | 'movie_scored'
  | 'movie_dropped'
  | 'target_owned'
  | 'target_missing'
  | 'user_cancelled'
  | 'season_completed'

export interface PickupBid {
  id: string
  league_id: string
  team_id: string
  tmdb_id: number
  movie_data: TMDbSearchResult | null
  amount: number
  status: BidStatus
  /** Null for pending/won bids or historical outcomes with no recorded reason. */
  resolution_reason: BidResolutionReason | null
  created_at: string
  countered_at: string | null
  response_deadline: string | null
  processing_deadline: string
  /**
   * Team-chosen rank among its own pending bids; 1 is the one it wants most.
   * Never decides who wins a contest -- only which of a team's own wins it
   * keeps when it wins more than it has room for.
   */
  priority: number
  /** Holding released only if this bid wins. At most one is ever set. */
  conditional_drop_draft_pick_id: string | null
  conditional_drop_pickup_id: string | null
}

export interface TeamBudget {
  id: string
  team_id: string
  remaining_budget: number
  total_spent: number
  created_at: string
  updated_at: string
}

export interface Pickup {
  id: string
  league_id: string
  team_id: string
  movie_id: string
  bid_id: string
  amount_paid: number
  picked_up_at: string
  dropped_at: string | null
  counterpicked_by_team_id: string | null
  created_at: string
}

export interface TeamDrop {
  id: string
  team_id: string
  movie_id: string
  pickup_id: string | null
  draft_pick_id: string | null
  dropped_at: string
  created_at: string
}

export type NotificationType =
  | 'outbid'
  | 'bid_won'
  | 'bid_lost'
  | 'pickup_available'
  | 'trade_proposed'
  | 'trade_countered'
  | 'trade_accepted'
  | 'trade_rejected'
  | 'trade_cancelled'
  | 'trade_completed'
  | 'trade_vetoed'
  | 'season_completed'
  | 'season_started'
  | 'league_ownership_transferred'
  | 'draft_turn'
  | 'movie_scored'
  | 'movie_released'
  | 'league_movie_scored'

export interface Notification {
  id: string
  user_id: string
  league_id: string | null
  type: NotificationType
  title: string
  body: string
  data: Record<string, unknown> | null
  read_at: string | null
  created_at: string
}

// Extended bidding types for queries with relations
export interface PickupWithMovie extends Pickup {
  movies: Movie
}

export interface PickupBidWithTeam extends PickupBid {
  teams: Team
}

export interface TeamWithBudget extends Team {
  team_budgets: TeamBudget | null
}

export interface ParticipantWithTeamBudget extends LeagueParticipant {
  teams: TeamWithBudget | null
  profiles: Profile | null
}

// ============================================================================
// Dashboard types
// ============================================================================

export interface MovieTimelineItem {
  id: string
  tmdb_id: number
  title: string
  poster_url: string | null
  release_date: string | null
  status: 'scored' | 'releasing_soon' | 'upcoming'
  /** The Tomatometer - the only critic score that affects fantasy points. */
  combined_score: number | null
  fantasy_points: number | null
  /** Decides how the overview labels the movie: a draft slot or a winning bid. */
  source: HoldingSource
  /** Where the movie was drafted. Null on a pickup. */
  round: number | null
  pick_number: number | null
  /** What the pickup cost. Null on a draft pick. */
  amount_paid: number | null
}

export interface DashboardTeam {
  id: string
  name: string
  avatar_url: string | null
  total_points: number
  /** Null when the league does not use a Fantasy Budget. */
  remaining_budget: number | null
  rank: number
  movies: MovieTimelineItem[]
}

/**
 * One unreleased movie held by any team in the league, for the dashboard's
 * league-wide release board. Flat by design: the board prints who holds it, not
 * the whole team row, and the shape is a superset of `LeagueMovieRef` so a row
 * opens the shared movie dialog without converting first.
 */
export interface LeagueUpcomingRelease {
  id: string
  tmdb_id: number
  title: string
  poster_url: string | null
  /** Never null in practice - the query only returns dated, future releases. */
  release_date: string
  /** How the holding was acquired. Drafted movies win a tie against a pickup. */
  source: HoldingSourceName
  team_id: string
  team_name: string
  /** profiles.display_name is nullable, so the board falls back to the team. */
  owner_name: string | null
  /** Lets a row mark itself yours without the client re-deriving your team. */
  is_current_user_team: boolean
}

export interface StandingEntry {
  rank: number
  isTied: boolean
  team: {
    id: string
    name: string
    avatar_url: string | null
  }
  total_points: number
  topMovie: {
    title: string
    score: number
  } | null
  isCurrentUser: boolean
}

// ============================================================================
// Trading system types
// ============================================================================

export type TradeStatus =
  | 'proposed'
  | 'countered'
  | 'accepted'
  | 'review'
  | 'completed'
  | 'rejected'
  | 'cancelled'
  | 'vetoed'
  | 'expired'

export interface TradeMovieItem {
  movie_id: string
  source: TradeItemSource
  source_id: string
  // Cached movie data for display
  title?: string
  poster_url?: string | null
  release_date?: string | null
}

export interface TradeItems {
  movies: TradeMovieItem[]
  faab: number
}

/**
 * The outcome of a trade action (propose, counter, accept).
 *
 * `error` is UI copy the server already wrote — render it as-is rather than
 * rewriting it client-side, or the two drift. `invalidSourceIds` names the
 * items the failure was about so the offending rows can be marked; it is empty
 * when the problem is the deal as a whole, like budget or roster size.
 */
export interface TradeActionResult {
  success: boolean
  error?: string
  invalidSourceIds?: string[]
}

export interface TradeOffer {
  id: string
  league_id: string
  initiator_team_id: string
  recipient_team_id: string
  initiator_items: TradeItems
  recipient_items: TradeItems
  status: TradeStatus
  proposed_at: string
  responded_at: string | null
  accepted_at: string | null
  review_ends_at: string | null
  completed_at: string | null
  initiator_message: string | null
  response_message: string | null
  veto_reason: string | null
  /**
   * Commissioner who approved the trade before its review window expired;
   * NULL when it completed on the review clock instead. Audit only -- the UI
   * deliberately doesn't distinguish the two, since a completed trade had the
   * commissioner's blessing either way.
   */
  approved_by?: string | null
  created_at: string
  updated_at: string
  /**
   * source_ids in this offer that at least one other open offer also names.
   * Populated by get-trades; absent on offers loaded from anywhere else.
   *
   * Several offers may compete for the same movie (see migration
   * 20260809120000) and only the first to execute wins, so a contested movie
   * means this deal may lose. Counts are deliberately not exposed -- who else is
   * bidding is private to those trades' own participants.
   */
  contested_source_ids?: string[]
  /**
   * When this unanswered offer lapses. NULL means it stands forever -- the
   * pre-expiry behavior, still a first-class choice, and what every offer
   * created before the feature keeps.
   *
   * Not to be confused with `review_ends_at` (the post-accept commissioner
   * window) or the league's season-level `trade_deadline`.
   */
  expires_at?: string | null
  /**
   * How `expires_at` was derived. 'fixed' never moves; 'movie_release' waits on
   * `expiry_anchor_movie_id` and is re-resolved by the process-trades cron
   * whenever that movie's release date shifts.
   */
  expiry_anchor?: ExpiryAnchor | null
  /** The movie a 'movie_release' offer waits on. */
  expiry_anchor_movie_id?: string | null
  /**
   * That movie's title, resolved by get-trades from the live movies table.
   * Absent on offers loaded from anywhere else.
   */
  anchor_movie_title?: string | null
  /**
   * Why an expired offer expired. NULL on offers that expired for a reason
   * `veto_reason` explains instead (a competing trade executed, or the offer
   * stopped validating).
   */
  expired_reason?: ExpiredReason | null
}

export type ExpiryAnchor = 'fixed' | 'movie_release'
export type ExpiredReason = 'offer_window' | 'movie_released' | 'league_deadline' | 'season_completed'

export interface TradeAsset {
  id: string
  trade_offer_id: string
  from_team_id: string
  to_team_id: string
  movie_id: string | null
  draft_pick_id: string | null
  pickup_id: string | null
  faab_amount: number | null
  transferred_at: string
  created_at: string
}

// Extended types for queries with relations
export interface TradeOfferWithTeams extends TradeOffer {
  initiator_team: Team
  recipient_team: Team
}

export interface TradeOfferWithDetails extends TradeOfferWithTeams {
  trade_assets?: TradeAsset[]
}

// For the trade proposal UI - team's available movies
export interface TradeableMovie {
  movie_id: string
  source: TradeItemSource
  source_id: string
  title: string
  poster_url: string | null
  release_date: string | null
  /**
   * For a counterpick, the team currently holding the movie it targets -- the
   * only way to tell "Dune" from "the bet against whoever holds Dune" in a
   * list. Null for roster holdings.
   */
  counterpick_target_team_name?: string | null
  /** Tomatometer score (0-100), for context only - not a points value. */
  combined_score: number | null
  /** Fantasy points the movie is actually worth; null until it has an RT score. */
  fantasy_points: number | null
}

// ============================================================================
// Team display types (used in trading, draft, etc.)
// ============================================================================

/**
 * Team info with owner's display name for UI components
 * Used when showing team name + owner name together
 */
export interface TeamWithOwner {
  id: string
  name: string
  avatar_url: string | null
  display_name: string | null
}

// ============================================================================
// Counterpick system types
// ============================================================================

export interface Counterpick {
  id: string
  league_id: string
  counterpicker_team_id: string
  target_team_id: string
  movie_id: string
  draft_pick_id: string | null
  pickup_id: string | null
  pick_order: number
  phase: 'draft' | 'bidding'
  fantasy_points: number | null
  created_at: string
  updated_at: string
  /** The auto-draft bot made this counterpick. */
  auto_drafted?: boolean
}

export interface CounterpickOption {
  draft_pick_id: string | null
  movie_id: string
  movie_title: string
  poster_url: string | null
  release_date: string | null
  owner_team_id: string
  owner_team_name: string
  fantasy_points: number | null
  source: 'draft' | 'pickup'
  pickup_id: string | null
}

export interface CounterpickTurnInfo {
  round: number
  pick_number: number
  team_id: string
  participant_id: string
  user_id: string
  counterpicks_remaining: number
}

// Extended counterpick types for queries with relations
export interface CounterpickWithDetails extends Counterpick {
  movies: Movie
  target_team: Team
  counterpicker_team: Team
}

export interface CounterpickBid {
  id: string
  league_id: string
  team_id: string
  movie_id: string
  target_team_id: string
  draft_pick_id: string | null
  pickup_id: string | null
  amount: number
  /**
   * The team's own ranking of its pending counterpick bids, 1 first. Decides
   * which counterpicks it keeps when more bids win than it has slots for.
   */
  priority: number
  status: BidStatus
  /** Null for pending/won bids or historical outcomes with no recorded reason. */
  resolution_reason: BidResolutionReason | null
  created_at: string
  countered_at: string | null
  response_deadline: string | null
  processing_deadline: string
  // Joined fields (from query)
  movies?: { title: string; poster_url: string | null; release_date: string | null; fantasy_points: number | null }
  target_team?: { name: string }
}

// ============================================================================
// Bid history types
// ============================================================================

/** One team's settled bid within a contest. */
export interface BidHistoryEntry {
  bidId: string
  teamId: string
  amount: number
  /** Voided at processing (the movie released, was traded…) rather than beaten. */
  cancelled: boolean
  /** Null for a win, or an old outcome with no recorded reason. */
  reason: BidResolutionReason | null
}

/**
 * Every settled bid on one movie from a single contest, including bids voided
 * at processing. Bids a team withdrew itself are left out - it never competed.
 */
export interface BidHistoryResult {
  kind: 'pickup' | 'counterpick'
  /** Unique per contest, so a movie won twice in a season yields two results. */
  id: string
  title: string
  posterUrl: string | null
  releaseDate: string | null
  /** The bid that took the movie, or null when no bid survived processing. */
  winner: BidHistoryEntry | null
  /** Beaten and voided bids, highest first. */
  losers: BidHistoryEntry[]
  /** Counterpicks only: the team whose movie was targeted. */
  targetTeamId?: string
}

/** One processing run's results. */
export interface BidHistoryRound {
  /** UTC calendar date (YYYY-MM-DD) the round's bids were processed on. */
  date: string
  results: BidHistoryResult[]
}

// ============================================================================
// API response types
// ============================================================================

export interface GenerateJoinLinkResponse {
  join_code: string
  join_token: string
  join_url: string
  league_id: string
  league_name: string
}
