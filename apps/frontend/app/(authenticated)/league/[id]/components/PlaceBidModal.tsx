'use client'

import { useState, useEffect, useId, useRef, useMemo, useCallback } from 'react'
import { X, DollarSign, Search, Film, TrendingUp, Calendar, ArrowLeft, Heart, Swords } from 'lucide-react'
import Modal from '@/app/components/Modal'
import MoviePoster from '@/app/components/MoviePoster'
import type { TMDbSearchResult, TeamBudget, PickupBid, DroppableHolding } from '@/types'
import { useDraftMovies } from '../hooks/useDraftMovies'
import { getReleaseYear, formatReleaseDateFull, isMovieBiddable, formatDeadlineShort } from './utils'
import { savedDropHoldingId } from './bidFitForecast'
import { useAsyncAction } from '@/hooks/useAsyncAction'
import { WishlistToggle } from '@/components/WishlistToggle'
import FranchiseSummary from '@/app/components/FranchiseSummary'
import ScoreLockLabel from '@/app/components/ScoreLockLabel'
import { MovieProjectionChip } from '@/app/components/projections/ProjectionChip'
import { useViewedMovieProjection } from '@/hooks/useMovieProjections'
import { useWishlist } from '@/hooks/useWishlist'
import { useFranchiseHistory } from '@/hooks/useFranchiseHistory'

interface PlaceBidModalProps {
  isOpen: boolean
  /** The league's season year, which decides which movies are still in play. */
  seasonYear: number
  /**
   * Closes the dialog. After a successful bid it carries the confirmation, so
   * the opener can show it once the dialog -- and the page's inertness -- is gone.
   */
  onClose: (successMessage?: string) => void
  teamId: string
  budget: TeamBudget | null
  existingBids: PickupBid[]
  bidsReady: boolean
  bidsError: boolean
  ownedTmdbIds: number[]
  /** Movies that already have a score: listed, but locked against bids. */
  scoredTmdbIds: ReadonlySet<number>
  onPlaceBid: (
    tmdbId: number,
    amount: number,
    movieData: Record<string, unknown>,
    conditionalDrop?: { source: 'draft' | 'pickup'; holdingId: string } | null,
  ) => Promise<{ success: boolean; error?: string }>
  /** The team's active holdings, offered as conditional drop targets. */
  myHoldings: DroppableHolding[]
  /** Roster slots still open. Zero means this bid needs a drop to be honored. */
  freeRosterSlots: number
  counterBidTarget?: PickupBid | null
  /**
   * Past the new-bid cutoff the modal stops being a movie search and becomes a
   * picker over the contest already running: searching a catalogue you are not
   * allowed to bid from is a dead end, and the movies in play are the actual
   * choice available.
   */
  isCounterBidPhase?: boolean
  newBidCutoffAt?: string | null
}

// Quick bid amount buttons for common values
const QUICK_BID_AMOUNTS = [0, 5, 10, 25, 50]

/** Overviews longer than this are clamped to two lines until expanded. */
const OVERVIEW_CLAMP_CHARS = 150

/** The current high active bid on a movie, and whether it belongs to this team. */
interface ActiveBidInfo {
  high: number
  mine: boolean
}

interface ActiveBidChipProps {
  tmdbId: number
  info: ActiveBidInfo | undefined
}

/** Badge on a search result showing the leading bid already placed on a movie. */
function ActiveBidChip({ tmdbId, info }: ActiveBidChipProps): React.ReactElement | null {
  if (!info) return null

  return (
    <span
      className={`type-meta inline-flex items-center gap-1 mt-1.5 px-2 py-0.5 rounded-full border ${
        info.mine
          ? 'bg-gold-muted text-gold border-gold/30'
          : 'bg-warning-bg/30 text-warning border-warning/20'
      }`}
      data-testid={`bid-chip-${tmdbId}`}
    >
      <DollarSign className="w-3 h-3" aria-hidden="true" />
      {info.mine ? `Your bid $${info.high}` : `High bid $${info.high}`}
    </span>
  )
}

function getModalTitle(
  counterBidTarget: PickupBid | null | undefined,
  teamId: string,
  hasSelectedMovie: boolean,
  isCounterBidPhase: boolean,
): string {
  if (counterBidTarget) {
    return counterBidTarget.team_id === teamId ? 'Raise your bid' : 'Counter bid'
  }
  if (hasSelectedMovie) return 'Set your bid'
  return isCounterBidPhase ? 'Counter a bid' : 'Place a bid'
}

type BidResultsState = 'loading' | 'no-contests' | 'no-results' | 'no-wishlist-matches' | 'list'

/**
 * Which of the results panel's states to show.
 *
 * Past the cutoff the panel is a fixed list of the contests already running:
 * nothing is fetched and the wishlist filter isn't offered, so the only two
 * outcomes are the list itself or "nobody bid this week".
 */
function getBidResultsState(params: {
  isCounterBidPhase: boolean
  loading: boolean
  searchResultCount: number
  displayedCount: number
}): BidResultsState {
  const { isCounterBidPhase, loading, searchResultCount, displayedCount } = params

  if (isCounterBidPhase) {
    return displayedCount === 0 ? 'no-contests' : 'list'
  }
  if (loading) return 'loading'
  if (searchResultCount === 0) return 'no-results'
  if (displayedCount === 0) return 'no-wishlist-matches'
  return 'list'
}

function getValidationErrorMessage(bidAmount: number, remainingBudget: number | null, highestBid: number | null): string {
  if (remainingBudget === null) return 'Your budget is unavailable. Close this dialog and try again.'
  if (bidAmount > remainingBudget) {
    return `Exceeds your budget of $${remainingBudget}`
  }
  if (bidAmount > 100) {
    return 'Maximum bid is $100'
  }
  if (highestBid !== null && bidAmount <= highestBid) {
    return `Must be higher than current bid of $${highestBid}`
  }
  return 'Bid must be $0 or more'
}

/** A bid's captured TMDb data as the search result the amount step expects. */
function movieFromBid(bid: PickupBid | null | undefined): TMDbSearchResult | null {
  if (!bid?.movie_data) return null
  const movieData = bid.movie_data as {
    title: string
    overview?: string | null
    poster_url?: string | null
    release_date?: string | null
    vote_average?: number
    popularity?: number
    genre_ids?: number[]
  }
  return {
    tmdb_id: bid.tmdb_id,
    title: movieData.title,
    overview: movieData.overview || null,
    poster_url: movieData.poster_url || null,
    release_date: movieData.release_date || null,
    vote_average: movieData.vote_average ?? 0,
    popularity: movieData.popularity ?? 0,
    genre_ids: movieData.genre_ids || [],
  }
}

/** What the results panel says to a screen reader once a search settles. */
function describeResults(params: {
  state: BidResultsState
  /** The count line shown above the list. */
  listSummary: string
  hasMore: boolean
  searchQuery: string
}): string {
  const { state, listSummary, hasMore, searchQuery } = params
  switch (state) {
    case 'loading': return ''
    case 'no-contests': return 'No bids in play'
    case 'no-wishlist-matches': return 'No wishlisted movies in loaded results'
    case 'no-results':
      if (hasMore) return 'No available movies in these pages. Load more to keep looking.'
      return searchQuery ? 'No movies found' : ''
    case 'list': return listSummary
  }
}

/** @design-system Modals */
export default function PlaceBidModal({
  isOpen,
  seasonYear,
  onClose,
  teamId,
  budget,
  existingBids,
  bidsReady,
  bidsError,
  ownedTmdbIds,
  scoredTmdbIds,
  onPlaceBid,
  myHoldings,
  freeRosterSlots,
  counterBidTarget,
  isCounterBidPhase: counterBidPhaseNow = false,
  newBidCutoffAt = null,
}: PlaceBidModalProps) {
  // Current high active bid per movie, so search results can flag movies that
  // already have a bid and the amount step can enforce outbidding it.
  const activeBidsByTmdbId = useMemo(() => {
    const map = new Map<number, ActiveBidInfo>()
    for (const bid of existingBids) {
      if (bid.status !== 'active') continue
      const current = map.get(bid.tmdb_id)
      if (!current || bid.amount > current.high) {
        map.set(bid.tmdb_id, { high: bid.amount, mine: bid.team_id === teamId })
      }
    }
    return map
  }, [existingBids, teamId])

  // The cutoff can pass while the dialog is open. Keep the shape it opened in
  // rather than swapping the search out from under the user (and their
  // focus); the server has the final word, and the shell announces the change.
  const [isCounterBidPhase] = useState(counterBidPhaseNow)
  // Initialized for the first paint, not in an effect: the dialog takes focus
  // as it opens, so a counter bid has to open straight onto its amount step.
  const [selectedMovie, setSelectedMovie] = useState<TMDbSearchResult | null>(() => movieFromBid(counterBidTarget))
  // Choosing a movie to bid on counts as opening it: the chip below reads the result.
  useViewedMovieProjection(selectedMovie?.tmdb_id)
  // A counter opens at the smallest amount that takes the lead.
  const [bidAmount, setBidAmount] = useState(() =>
    counterBidTarget?.movie_data ? (activeBidsByTmdbId.get(counterBidTarget.tmdb_id)?.high ?? 0) + 1 : 0
  )
  /** The drop picked in this dialog ('' for none), or null while it is untouched. */
  const [dropChoice, setDropChoice] = useState<string | null>(null)
  // holding_id of the movie to release if this bid wins, or '' for none. Until
  // the player picks, it follows the drop already saved on their bid, which can
  // load after the dialog opens.
  const dropHoldingId = dropChoice ?? savedDropHoldingId(existingBids, teamId, selectedMovie?.tmdb_id, myHoldings)
  const [searchQuery, setSearchQuery] = useState('')
  const [showWishlistedOnly, setShowWishlistedOnly] = useState(false)
  const [overviewExpanded, setOverviewExpanded] = useState(false)

  const { isWishlisted } = useWishlist()

  const titleId = useId()
  const descriptionId = useId()
  const amountId = useId()
  const amountHintId = useId()
  const submitErrorId = useId()
  const rosterWarningId = useId()
  const overviewId = useId()
  const searchInputRef = useRef<HTMLInputElement>(null)
  const amountInputRef = useRef<HTMLInputElement>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)

  // Only movies already on someone's roster (drafted or picked up) are
  // unavailable. Movies with pending bids stay searchable so teams can compete
  // for them. Memoized to prevent infinite re-renders.
  const excludedTmdbIds = useMemo(() => new Set(ownedTmdbIds), [ownedTmdbIds])

  const {
    movies: results,
    loading,
    loadingMore,
    hasMore,
    error: searchError,
    loadMore,
    retry,
    search,
    clearSearch,
  } = useDraftMovies({
    draftedTmdbIds: excludedTmdbIds,
    seasonYear,
    enabled: isOpen && !isCounterBidPhase,
  })

  // Store clearSearch in a ref to avoid dependency issues
  const clearSearchRef = useRef(clearSearch)
  clearSearchRef.current = clearSearch

  // Initialization reads the current high bid once. Later bid refreshes still
  // revalidate the amount below, but must not discard the user's selection.
  const activeBidsRef = useRef(activeBidsByTmdbId)
  activeBidsRef.current = activeBidsByTmdbId

  const submitBidAction = useCallback(async () => {
    if (!selectedMovie || !budget || !bidsReady) return

    // Guard against a stale movie list: the search results were fetched when the
    // modal opened, so a movie can release while it's still sitting on screen.
    if (!isMovieBiddable(selectedMovie.release_date)) {
      throw new Error(`${selectedMovie.title} has already released and can no longer be bid on`)
    }
    if (scoredTmdbIds.has(selectedMovie.tmdb_id)) {
      throw new Error(`${selectedMovie.title} already has a score and can no longer be bid on`)
    }

    const movieData = {
      title: selectedMovie.title,
      overview: selectedMovie.overview,
      poster_url: selectedMovie.poster_url,
      release_date: selectedMovie.release_date,
      vote_average: selectedMovie.vote_average,
      popularity: selectedMovie.popularity,
      genre_ids: selectedMovie.genre_ids,
    }

    const drop = myHoldings.find((holding) => holding.holding_id === dropHoldingId)

    const { success, error } = await onPlaceBid(
      selectedMovie.tmdb_id,
      bidAmount,
      movieData,
      drop ? { source: drop.source, holdingId: drop.holding_id } : null,
    )

    // A toast would be hidden behind the open dialog, so the error is shown
    // inline (see submitError) and the dialog stays open to try again.
    if (!success) throw new Error(error || 'Failed to place bid')

    onClose(
      drop
        ? `Bid of $${bidAmount} placed on ${selectedMovie.title}. ${drop.title} drops if it wins.`
        : `Bid of $${bidAmount} placed on ${selectedMovie.title}`
    )
  }, [selectedMovie, budget, bidsReady, scoredTmdbIds, bidAmount, dropHoldingId, myHoldings, onPlaceBid, onClose])

  // A submit error is about the bid that was sent. Anything that changes the
  // bid -- its movie, amount or drop -- clears it, so a stale error is never
  // shown (or announced) against the next one.
  const {
    execute: submitBid,
    isLoading: isSubmitting,
    error: submitError,
    reset: resetSubmitError,
  } = useAsyncAction(submitBidAction)

  // State is initialized on mount. Reset only when the dialog is reopened or
  // retargeted without remounting.
  const openedFor = useRef({ isOpen, counterBidTarget })
  useEffect(() => {
    const previous = openedFor.current
    openedFor.current = { isOpen, counterBidTarget }
    if (!isOpen || (previous.isOpen && previous.counterBidTarget === counterBidTarget)) return

    const movie = movieFromBid(counterBidTarget)
    setSelectedMovie(movie)
    setBidAmount(movie ? (activeBidsRef.current.get(movie.tmdb_id)?.high ?? 0) + 1 : 0)
    // A drop chosen for a previous bid must never carry over to the next one.
    setDropChoice(null)
    setSearchQuery('')
    clearSearchRef.current()
    resetSubmitError()
  }, [isOpen, counterBidTarget, resetSubmitError])

  // Choosing a movie or going back swaps the step and unmounts the control
  // that had focus. Put focus where the next step starts.
  const pendingFocus = useRef<{ step: 'amount' } | { step: 'search'; tmdbId: number } | null>(null)
  useEffect(() => {
    const target = pendingFocus.current
    if (!target) return
    pendingFocus.current = null
    if (target.step === 'amount') {
      const input = amountInputRef.current
      if (input && !input.disabled) input.focus()
      else titleRef.current?.focus()
      return
    }
    const previousResult = document.querySelector<HTMLElement>(`[data-testid="bid-movie-result-${target.tmdbId}"]`)
    ;(previousResult ?? searchInputRef.current ?? titleRef.current)?.focus()
  }, [selectedMovie])

  const handleSearchChange = (value: string) => {
    setSearchQuery(value)
    search(value)
  }

  const clearSearchQuery = () => {
    handleSearchChange('')
    // The clear button disappears with the query; keep focus in the field.
    searchInputRef.current?.focus()
  }

  // Selecting a movie that already has an active bid starts the amount at the
  // minimum needed to take the lead.
  const selectMovie = useCallback((movie: TMDbSearchResult) => {
    pendingFocus.current = { step: 'amount' }
    resetSubmitError()
    setSelectedMovie(movie)
    setDropChoice(null)
    setOverviewExpanded(false)
    const bidInfo = activeBidsByTmdbId.get(movie.tmdb_id)
    setBidAmount(bidInfo ? bidInfo.high + 1 : 0)
  }, [activeBidsByTmdbId, resetSubmitError])

  const backToSearch = () => {
    if (selectedMovie) pendingFocus.current = { step: 'search', tmdbId: selectedMovie.tmdb_id }
    resetSubmitError()
    setSelectedMovie(null)
  }

  const selectedBidInfo = selectedMovie ? activeBidsByTmdbId.get(selectedMovie.tmdb_id) : undefined
  const { history: selectedFranchise } = useFranchiseHistory(selectedMovie?.tmdb_id)
  const highestBid = selectedBidInfo?.high ?? null

  const remainingBudget = budget?.remaining_budget ?? null
  const isValidBid = bidsReady && remainingBudget !== null && bidAmount >= 0 && bidAmount <= remainingBudget && bidAmount <= 100 &&
    (highestBid === null || bidAmount > highestBid)

  // The button stays focusable while unavailable (aria-disabled), so a
  // keyboard user keeps their place and hears why; the click is ignored.
  const handleSubmit = () => {
    if (!isValidBid || isSubmitting) return
    void submitBid().catch(() => { /* Shown inline as submitError. */ })
  }

  const changeBidAmount = (amount: number) => {
    resetSubmitError()
    setBidAmount(amount)
  }

  const changeDropHolding = (holdingId: string) => {
    resetSubmitError()
    setDropChoice(holdingId)
  }

  // The movies still in play, rebuilt from the bids themselves. 'outbid' rows
  // count: that contest is live and its team can counter back. movie_data was
  // captured from TMDb when the bid was placed, so it already carries
  // everything a search result would.
  const contestedMovies = useMemo(() => {
    const byTmdbId = new Map<number, TMDbSearchResult>()
    for (const bid of existingBids) {
      if (bid.status !== 'active' && bid.status !== 'outbid') continue
      if (excludedTmdbIds.has(bid.tmdb_id) || byTmdbId.has(bid.tmdb_id)) continue

      const data = bid.movie_data as Partial<TMDbSearchResult> | null

      // A released or scored movie can no longer be bid on, so listing one here
      // would be a dead end -- the server rejects it once the amount is filled
      // in. The bid cards gate their "Counter bid" button the same way.
      if (!isMovieBiddable(data?.release_date ?? null) || scoredTmdbIds.has(bid.tmdb_id)) continue

      byTmdbId.set(bid.tmdb_id, {
        tmdb_id: bid.tmdb_id,
        title: data?.title ?? `Movie #${bid.tmdb_id}`,
        overview: data?.overview ?? null,
        release_date: data?.release_date ?? null,
        poster_url: data?.poster_url ?? null,
        vote_average: data?.vote_average ?? 0,
        popularity: data?.popularity ?? 0,
        genre_ids: data?.genre_ids ?? [],
      })
    }
    // Highest bid first: the contests that need answering are the loud ones.
    return [...byTmdbId.values()].sort(
      (a, b) => (activeBidsByTmdbId.get(b.tmdb_id)?.high ?? 0) - (activeBidsByTmdbId.get(a.tmdb_id)?.high ?? 0)
    )
  }, [existingBids, excludedTmdbIds, scoredTmdbIds, activeBidsByTmdbId])

  const searchResults = showWishlistedOnly
    ? results.filter(m => isWishlisted(m.tmdb_id))
    : results

  const displayedResults = isCounterBidPhase ? contestedMovies : searchResults
  const biddableCount = displayedResults.filter((movie) => !scoredTmdbIds.has(movie.tmdb_id)).length

  const resultsState = getBidResultsState({
    isCounterBidPhase,
    loading,
    searchResultCount: results.length,
    displayedCount: displayedResults.length,
  })
  const listSummary = isCounterBidPhase
    ? `${displayedResults.length} ${displayedResults.length === 1 ? 'movie' : 'movies'} still being bid on`
    : `${biddableCount} available ${biddableCount === 1 ? 'movie' : 'movies'} loaded`
  const resultsAnnouncement = searchError ? '' : describeResults({
    state: resultsState,
    listSummary,
    hasMore,
    searchQuery,
  })

  const showRosterWarning = freeRosterSlots === 0 && !dropHoldingId
  const amountDescription = showRosterWarning ? `${amountHintId} ${rosterWarningId}` : amountHintId
  const submitDescription = submitError ? `${amountDescription} ${submitErrorId}` : amountDescription
  const longOverview = (selectedMovie?.overview?.length ?? 0) > OVERVIEW_CLAMP_CHARS

  if (!isOpen) return null

  return (
    <Modal onClose={onClose} preventClose={isSubmitting} labelledBy={titleId} describedBy={descriptionId}>
      <div
        className="glass modal-panel max-w-2xl w-full max-h-[85dvh] overflow-y-auto overscroll-contain rounded-2xl border border-border shadow-heavy [overflow-wrap:anywhere] motion-reduce:animate-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-[min(1.25rem,20px)] border-b border-border">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {selectedMovie && !counterBidTarget && (
              <button
                type="button"
                onClick={backToSearch}
                className="btn btn-ghost shrink-0 p-[8px] -ml-[8px]"
                aria-label={isCounterBidPhase ? 'Back to movies in play' : 'Back to search'}
              >
                <ArrowLeft className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
            <div className="min-w-0 flex-1">
              <h2 ref={titleRef} id={titleId} tabIndex={-1} className="type-panel break-words text-foreground focus:outline-none">
                {getModalTitle(counterBidTarget, teamId, !!selectedMovie, isCounterBidPhase)}
              </h2>
              <p id={descriptionId} className="type-body-sm text-foreground-secondary mt-0.5">
                {selectedMovie
                  ? 'Choose your bid amount'
                  : isCounterBidPhase
                    ? 'Pick a movie already being bid on'
                    : 'Search for a movie to bid on'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onClose()}
            disabled={isSubmitting}
            className="btn btn-ghost min-h-[44px] min-w-[44px] shrink-0 p-[8px] hover:bg-surface-hover rounded-full"
            aria-label="Close bid dialog"
          >
            <X className="w-[20px] h-[20px]" aria-hidden="true" />
          </button>
        </div>

        {/* Budget display */}
        <div className="px-[min(1.25rem,20px)] py-3 bg-elevated/30 border-b border-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="type-body-sm text-foreground-secondary">Available budget</span>
            <span className="type-number bid-amount-display whitespace-nowrap">
              {remainingBudget === null ? 'Unavailable' : `$${remainingBudget}`}
            </span>
          </div>
        </div>

        {/* One scroll region keeps content and actions reachable with enlarged text. */}
        <div className="min-w-0">
          {!selectedMovie ? (
            <div className="p-[min(1.25rem,20px)]">
              {isCounterBidPhase ? (
                /* No search: after the cutoff the only legal targets are the
                   movies already in play, so those are what the modal offers. */
                <div
                  className="flex gap-3 p-3.5 mb-5 rounded-lg border border-gold/25 bg-gold-muted"
                  data-testid="counter-bid-phase-notice"
                >
                  <Swords className="w-4 h-4 text-gold flex-shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <p className="type-label text-foreground">
                      New bids closed{newBidCutoffAt ? ` ${formatDeadlineShort(newBidCutoffAt)}` : ''}
                    </p>
                    <p className="type-meta text-foreground-secondary mt-1">
                      Raise your bid or counter another team&apos;s on the movies below. Movies
                      nobody has bid on reopen once this week&apos;s bids are processed.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Search Input */}
                  <div className="relative mb-5">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-foreground-muted" aria-hidden="true" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      value={searchQuery}
                      onChange={(e) => handleSearchChange(e.target.value)}
                      placeholder="Search for a movie..."
                      aria-label="Search movies to bid on"
                      className="type-input input w-full pl-12 py-3"
                      data-testid="bid-movie-search-input"
                      data-dialog-initial-focus
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={clearSearchQuery}
                        className="absolute right-3 top-1/2 -translate-y-1/2 btn btn-ghost p-1.5 rounded-full"
                        aria-label="Clear search"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>

                  {/* Filter Toggle */}
                  <div className="flex items-center gap-2 mb-4">
                    <button
                      type="button"
                      onClick={() => setShowWishlistedOnly(prev => !prev)}
                      className={`type-control flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all cursor-pointer ${
                        showWishlistedOnly
                          ? 'bg-crimson/20 text-crimson-text border border-crimson/30'
                          : 'bg-elevated text-foreground-secondary border border-border hover:border-border-hover'
                      }`}
                      aria-pressed={showWishlistedOnly}
                    >
                      <Heart className="w-3.5 h-3.5" fill={showWishlistedOnly ? 'currentColor' : 'none'} aria-hidden="true" />
                      Wishlisted
                    </button>
                  </div>
                </>
              )}

              {!isCounterBidPhase && searchError && (
                <div className="alert alert-error mb-4">
                  <p role="alert">{searchError}</p>
                  <button type="button" onClick={retry} className="btn btn-secondary mt-3" data-testid="retry-bid-movies-button">
                    Retry loading movies
                  </button>
                </div>
              )}

              {/* One persistent live region, so results that arrive after
                  typing are announced once they settle. */}
              <p className="sr-only" role="status">{resultsAnnouncement}</p>

              {/* Results */}
              <div className="space-y-2">
                {resultsState === 'loading' && (
                  <div className="flex flex-col items-center justify-center py-12">
                    <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin mb-3" aria-hidden="true" />
                    <p className="text-foreground-secondary">Searching movies...</p>
                  </div>
                )}

                {resultsState === 'no-contests' && (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Swords className="w-12 h-12 text-foreground-muted mb-4" aria-hidden="true" />
                    <p className="text-foreground-secondary font-medium">No bids in play</p>
                    <p className="type-body-sm text-foreground-secondary mt-1 max-w-xs">
                      Nobody placed a bid before the deadline. Bidding reopens once this
                      week&apos;s bids are processed.
                    </p>
                  </div>
                )}

                {resultsState === 'no-results' && !searchError && !loadingMore && (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Film className="w-12 h-12 text-foreground-muted mb-4" aria-hidden="true" />
                    <p className="text-foreground-secondary font-medium">
                      {hasMore ? 'No available movies in these pages' : searchQuery ? 'No movies found' : 'Search for a movie'}
                    </p>
                    <p className="type-body-sm text-foreground-secondary mt-1">
                      {hasMore ? 'More pages may have matches. Load more below.' : searchQuery
                        ? 'Try a different search term'
                        : 'Type a movie title above to get started'}
                    </p>
                  </div>
                )}

                {resultsState === 'no-wishlist-matches' && !searchError && (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Heart className="w-12 h-12 text-foreground-muted mb-4" aria-hidden="true" />
                    <p className="text-foreground-secondary font-medium">No wishlisted movies in loaded results</p>
                    <p className="type-body-sm text-foreground-secondary mt-1">
                      Search by title or load more results to find a wishlisted movie
                    </p>
                  </div>
                )}

                {resultsState === 'list' && (
                  <>
                    <p className="type-body-sm text-foreground-secondary mb-3">
                      {listSummary}
                    </p>
                    <ul role="list" className="space-y-2">
                      {displayedResults.map((movie, index) => {
                        // Listed rather than hidden, so a search for it explains
                        // itself instead of coming up empty.
                        const locked = scoredTmdbIds.has(movie.tmdb_id)
                        return (
                          <li key={movie.tmdb_id} className="relative">
                            {/* The wishlist toggle sits beside this button rather
                                than inside it: a button can't hold another. Locked
                                rows stay focusable so their reason can be heard.
                                Past the cutoff there is no search, so the first
                                movie in play takes focus when the dialog opens. */}
                            <button
                              type="button"
                              aria-disabled={locked || undefined}
                              onClick={locked ? undefined : () => selectMovie(movie)}
                              data-testid={`bid-movie-result-${movie.tmdb_id}`}
                              data-dialog-initial-focus={isCounterBidPhase && index === 0 ? true : undefined}
                              className={`w-full card p-3 flex gap-4 text-left ${
                                locked ? 'opacity-70 cursor-not-allowed' : 'card-interactive group cursor-pointer'
                              }`}
                              style={{ animationDelay: `${index * 30}ms` }}
                            >
                              <span className="relative block w-14 h-20 flex-shrink-0 rounded-lg overflow-hidden bg-elevated shadow-soft">
                                <MoviePoster
                                  src={movie.poster_url}
                                  alt=""
                                  sizes="56px"
                                  posterSize="w154"
                                />
                              </span>
                              <span className="block flex-1 min-w-0 py-0.5">
                                <span className="type-row-title block text-foreground break-words group-hover:text-gold transition-colors">
                                  {movie.title}
                                </span>
                                {movie.release_date && (
                                  <span className="type-body-sm flex items-center gap-1 mt-1.5 text-foreground-secondary">
                                    <Calendar className="w-3.5 h-3.5" aria-hidden="true" />
                                    {getReleaseYear(movie.release_date)}
                                  </span>
                                )}
                                {locked ? (
                                  <ScoreLockLabel className="type-meta mt-1.5">can&apos;t be bid on</ScoreLockLabel>
                                ) : (
                                  <>
                                    <ActiveBidChip
                                      tmdbId={movie.tmdb_id}
                                      info={activeBidsByTmdbId.get(movie.tmdb_id)}
                                    />
                                    {/* The row is the select control, so this chip only reads (as
                                        part of the row's name); its breakdown opens from the chosen
                                        movie below. */}
                                    <MovieProjectionChip tmdbId={movie.tmdb_id} size="sm" interactive={false} className="mt-1.5" />
                                  </>
                                )}
                              </span>
                              {!locked && (
                                <span className="flex items-center text-foreground-secondary group-hover:text-gold transition-colors">
                                  <TrendingUp className="w-5 h-5" aria-hidden="true" />
                                </span>
                              )}
                            </button>
                            {!locked && (
                              <WishlistToggle movie={movie} size="sm" variant="overlay" className="absolute top-[15px] left-[39px]" />
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </>
                )}
                {!isCounterBidPhase && (hasMore || loadingMore) && (
                  <button
                    type="button"
                    onClick={() => { if (!loadingMore) loadMore() }}
                    disabled={loading || Boolean(searchError)}
                    aria-disabled={loadingMore || undefined}
                    className="btn btn-secondary w-full mt-3 aria-disabled:cursor-wait aria-disabled:opacity-50"
                    data-testid="load-more-bid-movies-button"
                  >
                    {loadingMore ? 'Loading more movies...' : 'Load more movies'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="p-[min(1.25rem,20px)]">
              {/* Selected Movie Card */}
              <div className="card p-[min(1rem,16px)] mb-6 bg-surface/50">
                <div className="flex flex-wrap gap-4">
                  <div className="relative w-[min(6rem,96px)] aspect-[2/3] flex-shrink-0 rounded-lg overflow-hidden bg-elevated shadow-medium">
                    <MoviePoster
                      src={selectedMovie.poster_url}
                      alt=""
                      sizes="96px"
                      posterSize="w342"
                    />
                  </div>
                  <div className="flex-1 min-w-[min(100%,8rem)]">
                    <h3 className="type-card break-words text-foreground">
                      {selectedMovie.title}
                    </h3>
                    <p className="text-foreground-secondary mt-1 flex items-center gap-1.5">
                      <Calendar className="w-4 h-4" aria-hidden="true" />
                      {formatReleaseDateFull(selectedMovie.release_date) || 'Release date TBA'}
                    </p>
                    <MovieProjectionChip tmdbId={selectedMovie.tmdb_id} className="mt-2" />
                    {highestBid !== null && (
                      <div className="mt-3 px-3 py-1.5 bg-warning-bg/30 border border-warning/20 rounded-lg inline-flex items-center gap-1.5">
                        <DollarSign className="w-4 h-4 text-warning" aria-hidden="true" />
                        <span className="type-label text-warning">
                          {selectedBidInfo?.mine
                            ? `Your current bid: $${highestBid}`
                            : `Current high bid: $${highestBid}`}
                        </span>
                      </div>
                    )}
                    {selectedMovie.overview && (
                      <>
                        <p
                          id={overviewId}
                          className={`type-body-sm text-foreground-secondary mt-3 ${longOverview && !overviewExpanded ? 'line-clamp-2' : ''}`}
                        >
                          {selectedMovie.overview}
                        </p>
                        {/* The clamp hides text at large zoom; let it open. */}
                        {longOverview && (
                          <button
                            type="button"
                            onClick={() => setOverviewExpanded((open) => !open)}
                            aria-expanded={overviewExpanded}
                            aria-controls={overviewId}
                            className="type-meta mt-1 text-gold hover:text-gold-hover underline-offset-4 hover:underline cursor-pointer"
                          >
                            {overviewExpanded ? 'Show less' : 'Show more'}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                {selectedFranchise && (
                  <FranchiseSummary
                    history={selectedFranchise}
                    className="mt-4 pt-3 border-t border-border"
                  />
                )}
              </div>

              {/* Sits above the amount step on purpose: whether this bid can
                  land at all matters more than what it costs, and below the
                  amount input it was easy to miss at common viewport heights.
                  The wrapper stays mounted so the warning is announced when a
                  drop choice brings it back. */}
              <div role="status">
                {showRosterWarning && (
                  <div id={rosterWarningId} className="alert alert-warning mb-6" data-testid="full-roster-warning">
                    {myHoldings.length > 0
                      ? 'Your roster is full. You can still place this bid, but it can only be honored if you choose a movie to drop below, or a slot frees up before bids are processed.'
                      : 'Your roster is full and none of your movies can be dropped — they have all released or been counterpicked. You can still place this bid, but it can only be honored if a slot frees up before bids are processed.'}
                  </div>
                )}
              </div>

              {/* Bid Amount Section */}
              <div className="space-y-4">
                <label htmlFor={amountId} className="type-label block text-foreground">
                  Your bid amount<span className="sr-only"> in dollars</span>
                </label>

                {/* Quick Amount Buttons */}
                <div className="flex flex-wrap gap-2" role="group" aria-label="Quick bid amounts">
                  {QUICK_BID_AMOUNTS.filter(amt => remainingBudget !== null && amt <= remainingBudget).map(amount => (
                    <button
                      type="button"
                      key={amount}
                      onClick={() => changeBidAmount(amount)}
                      aria-pressed={bidAmount === amount}
                      className={`type-numeric type-control btn px-4 py-2 ${
                        bidAmount === amount
                          ? 'btn-primary'
                          : 'btn-secondary'
                      }`}
                    >
                      ${amount}
                    </button>
                  ))}
                </div>

                {/* Custom Amount Input */}
                <div className="relative">
                  <DollarSign className="absolute left-[16px] top-1/2 -translate-y-1/2 w-[24px] h-[24px] text-gold" aria-hidden="true" />
                  <input
                    ref={amountInputRef}
                    id={amountId}
                    type="number"
                    value={bidAmount}
                    onChange={(e) => changeBidAmount(Math.max(0, Math.min(100, parseInt(e.target.value) || 0)))}
                    min={0}
                    max={Math.min(100, remainingBudget ?? 0)}
                    disabled={remainingBudget === null}
                    aria-invalid={bidsReady && !isValidBid}
                    aria-describedby={amountDescription}
                    className={`type-input type-numeric input w-full pl-[56px] py-4 text-center ${
                      bidsReady && !isValidBid ? 'border-error focus:border-error' : 'focus:border-gold'
                    }`}
                    data-testid="bid-amount-input"
                    data-dialog-initial-focus={counterBidTarget ? true : undefined}
                  />
                </div>

                {/* An invalid amount is an alert so it is heard as it appears;
                    the hint that replaces it is plain text read on focus. */}
                {!bidsReady ? (
                  <p id={amountHintId} className="type-body-sm text-foreground-secondary" role={bidsError ? 'alert' : 'status'}>
                    {bidsError
                      ? 'Current bids are unavailable. Close this dialog and try again.'
                      : 'Loading current bids before you submit…'}
                  </p>
                ) : !isValidBid ? (
                  <p id={amountHintId} className="type-body-sm text-error flex items-center gap-1.5" role="alert">
                    {getValidationErrorMessage(bidAmount, remainingBudget, highestBid)}
                  </p>
                ) : (
                  <p id={amountHintId} className="type-body-sm text-foreground-secondary">
                    {bidAmount === 0
                      ? 'Claim this movie for free if no one else bids'
                      : `You'll spend $${bidAmount} from your budget if you win`}
                  </p>
                )}
              </div>

              {/* Conditional drop: a movie released only if this bid wins, which
                  is what lets a full roster keep bidding. Only holdings that
                  could actually be dropped reach this list -- a released or
                  counterpicked movie would fail at processing, too late to
                  choose again. */}
              {myHoldings.length > 0 && (
                <div className="mt-6 space-y-2">
                  <label
                    htmlFor="conditional-drop"
                    className="type-label block text-foreground"
                  >
                    If this bid wins, also drop
                  </label>
                  <select
                    id="conditional-drop"
                    className="input w-full"
                    value={dropHoldingId}
                    onChange={(e) => changeDropHolding(e.target.value)}
                    data-testid="conditional-drop-select"
                  >
                    <option value="">Nothing — keep my whole roster</option>
                    {myHoldings.map((holding) => (
                      <option key={holding.holding_id} value={holding.holding_id}>
                        {holding.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer - Submit Button */}
        {selectedMovie && (
          <div className="p-[min(1.25rem,20px)] border-t border-border bg-elevated/30">
            {submitError && (
              <p id={submitErrorId} role="alert" className="alert alert-error type-body-sm mb-3">
                {submitError}
              </p>
            )}
            <button
              type="button"
              onClick={handleSubmit}
              aria-disabled={!isValidBid || isSubmitting}
              aria-describedby={submitDescription}
              className="btn btn-primary w-full py-3 text-base font-semibold aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-gold aria-disabled:hover:shadow-none"
              data-testid="submit-bid-button"
            >
              {isSubmitting ? (
                <span className="flex min-w-0 flex-wrap items-center justify-center gap-2">
                  <span className="w-5 h-5 border-2 border-foreground-inverse border-t-transparent rounded-full animate-spin" aria-hidden="true" />
                  Placing Bid...
                </span>
              ) : (
                <span className="flex min-w-0 flex-wrap items-center justify-center gap-2">
                  <DollarSign className="w-5 h-5" aria-hidden="true" />
                  Place ${bidAmount} Bid
                </span>
              )}
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}
