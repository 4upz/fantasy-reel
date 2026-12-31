'use client'

import { useEffect, useId, useMemo, useRef } from 'react'
import { ChevronDown, GripVertical, Plus, X } from 'lucide-react'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import MoviePoster from '@/app/components/MoviePoster'
import { useAfterSeason, useWishlistRanking } from '@/hooks/useWishlistRanking'
import { announce } from '@/utils/announce'
import type { WishlistedMovie } from '@/types'

const ICON_BUTTON = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-foreground-secondary hover:text-gold hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold'

function Poster({ src }: { src: string | null }): React.ReactElement {
  return (
    <div className="relative h-15 w-10 shrink-0 overflow-hidden rounded bg-surface">
      <MoviePoster src={src} alt="" sizes="40px" posterSize="w154" />
    </div>
  )
}

function MovieTitle({ title, skippedSeason }: { title: string; skippedSeason: number | null }): React.ReactElement {
  return (
    <div className="min-w-0 flex-1">
      <p className="type-row-title break-words text-foreground">{title}</p>
      {skippedSeason !== null && (
        <p className="type-meta text-foreground-secondary">Opens after the {skippedSeason} season, so auto-draft skips it</p>
      )}
    </div>
  )
}

function RankedMovie({ movie, skippedSeason, position, count, onMove, onUnrank }: {
  movie: WishlistedMovie
  /** The season this movie opens too late for, or null. */
  skippedSeason: number | null
  position: number
  count: number
  onMove: (position: number) => void
  onUnrank: () => void
}): React.ReactElement {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: movie.tmdb_id })

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid={`ranked-${movie.tmdb_id}`}
      className={`relative flex items-center gap-2 rounded-lg border bg-elevated p-2 motion-reduce:!transition-none sm:gap-3 ${
        isDragging ? 'z-10 border-gold shadow-medium' : 'border-border'
      }`}
    >
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        aria-label={`Reorder ${movie.title}, number ${position}`}
        className={`${ICON_BUTTON} cursor-grab touch-none active:cursor-grabbing`}
      >
        <GripVertical className="h-5 w-5" aria-hidden="true" />
      </button>
      <span className="relative shrink-0">
        <select
          value={position}
          onChange={(event) => onMove(Number(event.target.value))}
          aria-label={`Position of ${movie.title}`}
          className="type-number h-11 w-11 cursor-pointer appearance-none rounded-lg bg-transparent text-center text-gold hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
        >
          {Array.from({ length: count }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute bottom-1 right-0.5 h-3 w-3 text-foreground-secondary" aria-hidden="true" />
      </span>
      <Poster src={movie.poster_url} />
      <MovieTitle title={movie.title} skippedSeason={skippedSeason} />
      <button
        type="button"
        onClick={onUnrank}
        data-unrank-id={movie.tmdb_id}
        aria-label={`Unrank ${movie.title}`}
        title="Unrank"
        className={`${ICON_BUTTON} cursor-pointer`}
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </li>
  )
}

/** Puts a wishlist in the order auto-draft should work down. The ranking is private, whatever the wishlist's sharing. */
export default function DraftRanking({ userId, movies }: { userId: string; movies: WishlistedMovie[] }): React.ReactElement {
  const { ranking, loadFailed, reload, save } = useWishlistRanking(userId)
  const afterSeason = useAfterSeason(movies.length)
  const contextId = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  // Ranking or unranking a movie removes the button that was pressed; this
  // selects the one that takes focus next.
  const focusNext = useRef<string | null>(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  const { ranked, unranked } = useMemo(() => {
    const byId = new Map(movies.map((movie) => [movie.tmdb_id, movie]))
    const rankedMovies = (ranking ?? []).flatMap((id) => byId.get(id) ?? [])
    const rankedIds = new Set(rankedMovies.map((movie) => movie.tmdb_id))
    return { ranked: rankedMovies, unranked: movies.filter((movie) => !rankedIds.has(movie.tmdb_id)) }
  }, [movies, ranking])

  useEffect(() => {
    if (focusNext.current === null) return
    const target = rootRef.current?.querySelector<HTMLElement>(focusNext.current)
    focusNext.current = null
    ;(target ?? rootRef.current?.querySelector<HTMLElement>('h2'))?.focus()
  }, [ranking])

  if (loadFailed) {
    return (
      <div role="alert" className="alert alert-error flex flex-wrap items-center justify-between gap-3">
        <p>Could not load your ranking.</p>
        <button type="button" onClick={() => { void reload() }} className="btn btn-secondary px-4 py-1.5">Try again</button>
      </div>
    )
  }
  if (!ranking) return <p role="status" className="text-foreground-secondary">Loading your ranking…</p>

  const ids = ranked.map((movie) => movie.tmdb_id)
  const titleOf = (id: string | number) => ranked.find((movie) => movie.tmdb_id === id)?.title ?? 'Movie'
  const skippedSeasonOf = (movie: WishlistedMovie) => afterSeason?.tmdbIds.has(movie.tmdb_id) ? afterSeason.seasonYear : null
  const placeOf = (id: string | number) => ids.indexOf(Number(id)) + 1

  function move(from: number, to: number): void {
    if (from === to || from < 0 || to < 0) return
    void save(arrayMove(ids, from, to))
  }

  function rank(movie: WishlistedMovie, index: number): void {
    const neighbour = unranked[index + 1] ?? unranked[index - 1]
    focusNext.current = neighbour ? `[data-rank-id="${neighbour.tmdb_id}"]` : 'h2'
    void save([...ids, movie.tmdb_id])
    announce(`${movie.title} ranked number ${ids.length + 1}`)
  }

  function unrank(movie: WishlistedMovie, index: number): void {
    const neighbour = ranked[index + 1] ?? ranked[index - 1]
    focusNext.current = neighbour ? `[data-unrank-id="${neighbour.tmdb_id}"]` : 'h2'
    void save(ids.filter((id) => id !== movie.tmdb_id))
    announce(`${movie.title} is no longer ranked`)
  }

  return (
    <div ref={rootRef} className="max-w-2xl space-y-8" data-testid="draft-ranking">
      <section aria-labelledby={`${contextId}-ranked`}>
        <h2 id={`${contextId}-ranked`} tabIndex={-1} className="type-section text-foreground focus:outline-none">Draft ranking</h2>
        <p className="mt-1 text-foreground-secondary">
          Drag the movies you want most to the top. Auto-draft works down this list and skips anything already taken.
        </p>
        {ranked.length === 0 ? (
          <p className="card mt-4 p-4 text-foreground-secondary">
            {movies.length === 0
              ? 'Your wishlist is empty. Add movies to it, then rank them here.'
              : 'Nothing is ranked yet. Rank a movie below to start.'}
          </p>
        ) : (
          <DndContext
            id={contextId}
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragEnd={({ active, over }: DragEndEvent) => { if (over) move(placeOf(active.id) - 1, placeOf(over.id) - 1) }}
            accessibility={{
              screenReaderInstructions: {
                draggable: 'Press Space to pick up a movie. Use the arrow keys to move it, then press Space to drop. Press Escape to cancel.',
              },
              announcements: {
                onDragStart: ({ active }: DragStartEvent) => `Picked up ${titleOf(active.id)}, number ${placeOf(active.id)} of ${ids.length}.`,
                onDragOver: ({ active, over }: DragOverEvent) => over ? `${titleOf(active.id)}, number ${placeOf(over.id)} of ${ids.length}.` : undefined,
                onDragEnd: ({ active, over }: DragEndEvent) => over ? `${titleOf(active.id)} dropped at number ${placeOf(over.id)}.` : 'Reorder cancelled.',
                onDragCancel: () => 'Reorder cancelled.',
              },
            }}
          >
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <ol role="list" className="mt-4 space-y-2">
                {ranked.map((movie, index) => (
                  <RankedMovie
                    key={movie.tmdb_id}
                    movie={movie}
                    skippedSeason={skippedSeasonOf(movie)}
                    position={index + 1}
                    count={ranked.length}
                    onMove={(position) => move(index, position - 1)}
                    onUnrank={() => unrank(movie, index)}
                  />
                ))}
              </ol>
            </SortableContext>
          </DndContext>
        )}
      </section>

      {unranked.length > 0 && (
        <section aria-labelledby={`${contextId}-unranked`}>
          <h2 id={`${contextId}-unranked`} className="type-panel text-foreground">Not ranked</h2>
          <p className="type-body-sm mt-1 text-foreground-secondary">Used after your ranking runs out, most popular first.</p>
          <ul role="list" className="mt-3 space-y-2">
            {unranked.map((movie, index) => (
              <li key={movie.tmdb_id} className="flex items-center gap-3 rounded-lg border border-border bg-surface p-2">
                <Poster src={movie.poster_url} />
                <MovieTitle title={movie.title} skippedSeason={skippedSeasonOf(movie)} />
                <button
                  type="button"
                  onClick={() => rank(movie, index)}
                  data-rank-id={movie.tmdb_id}
                  aria-label={`Rank ${movie.title}`}
                  className="btn btn-secondary min-h-11 px-3 py-1.5"
                >
                  <Plus className="mr-1 h-4 w-4" aria-hidden="true" /> Rank
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className="type-body-sm text-foreground-secondary">
        If your whole wishlist is taken, auto-draft picks the most popular movie left. Only you can see this ranking.
      </p>
    </div>
  )
}
