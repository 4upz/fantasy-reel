'use client'

import MoviePoster from '@/app/components/MoviePoster'

import type { BidHistoryResult, TeamWithOwner } from '@/types'
import { explainBidLoss } from './bidHistory'
import { getBidTypeClass } from './utils'

interface Props {
  result: BidHistoryResult
  /** Team lookup for naming bidders; teams that have left may be missing. */
  teamsById: Map<string, TeamWithOwner>
  currentTeamId: string
}

function teamName(teamsById: Map<string, TeamWithOwner>, teamId: string): string {
  const team = teamsById.get(teamId)
  return team?.name || team?.display_name || 'Unknown team'
}

/**
 * What the winner beat the field by. The number a bare list of prices hides:
 * it's the difference between a steal and a bidding war, and it's the reason
 * to read the row underneath.
 */
function marginNote(result: BidHistoryResult): string | null {
  if (!result.winner) return null
  if (result.losers.length === 0) return 'no other bids'
  // A higher bid can lose for lack of room or budget, so the field the winner
  // beat starts at its own price. The rows below say what happened to the rest.
  const { amount: price } = result.winner
  const runnerUp = result.losers.find((loser) => !loser.cancelled && loser.amount <= price)
  if (!runnerUp) return null
  const margin = result.winner.amount - runnerUp.amount
  // process-bids breaks a tie on whoever bid first, so "won by $0" would be
  // true but unhelpful - say what actually decided it.
  if (margin === 0) return 'tied, won on the earlier bid'
  return `won by $${margin}`
}

export default function BidResultCard({
  result,
  teamsById,
  currentTeamId,
}: Props): React.ReactElement {
  const wonByMe = result.winner?.teamId === currentTeamId
  const myLoss = result.losers.find((loser) => loser.teamId === currentTeamId)
  const margin = marginNote(result)

  return (
    <article
      className={`card ${getBidTypeClass(result.kind)} p-3 sm:p-4`}
      aria-label={`${result.title} bid result`}
    >
      <div className="flex gap-3">
        {/* Poster */}
        <div className="relative w-10 h-15 sm:w-12 sm:h-18 flex-none rounded overflow-hidden bg-elevated">
          <MoviePoster
            src={result.posterUrl}
            alt=""
            sizes="(min-width: 640px) 48px, 40px"
            posterSize="w154"
          />
        </div>

        {/* Title and outcome */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="type-row-title text-foreground break-words">
                {result.title}
              </h3>
              {result.kind === 'counterpick' && result.targetTeamId && (
                <p className="type-meta text-crimson-text mt-0.5 break-words">
                  Counterpick on {teamName(teamsById, result.targetTeamId)}
                </p>
              )}
            </div>

            {/* Price, right-aligned so a round's amounts read as one column */}
            <div className="flex-none text-right">
              {result.winner ? (
                <p className="type-number-lg bid-amount-display">
                  <span className="sr-only">Winning bid: </span>${result.winner.amount}
                </p>
              ) : (
                <p className="type-body-sm text-foreground-secondary">
                  No winner
                </p>
              )}
              {(wonByMe || myLoss) && (
                <span
                  className={`type-meta inline-block mt-1.5 px-1.5 py-0.5 rounded ${
                    wonByMe ? 'bg-gold-muted text-gold' : 'bg-elevated text-foreground-secondary'
                  }`}
                >
                  {wonByMe ? 'You won' : myLoss?.cancelled ? 'Cancelled' : 'You lost'}
                </span>
              )}
            </div>
          </div>

          {result.winner && (
            <p className="type-body-sm text-foreground-secondary mt-1 break-words">
              <span className="sr-only">Winner: </span>
              <span className={wonByMe ? 'text-gold' : undefined}>
                {teamName(teamsById, result.winner.teamId)}
              </span>
              {margin && (
                <span className="text-foreground-secondary">
                  {' '}<span aria-hidden="true">·</span><span className="sr-only">,</span> {margin}
                </span>
              )}
            </p>
          )}

          {/*
            The field sits in the same column as the title and price rather than
            spanning the card, so every name shares one left edge and every
            amount one right edge - the drop from the winning price reads as a
            ladder instead of two loose columns.
          */}
          {result.losers.length > 0 && (
            <div className="mt-3 pt-3 border-t border-border">
              <p className="type-meta text-foreground-secondary mb-1.5">
                {result.winner ? 'Also bid' : 'Bids'}
              </p>
              <ul role="list" className="space-y-1">
                {result.losers.map((loser) => {
                  const isMine = loser.teamId === currentTeamId
                  const explanation = explainBidLoss(loser.reason, result.kind)
                  return (
                    <li key={loser.bidId} className="type-body-sm flex items-baseline justify-between gap-3">
                      <span className={`min-w-0 break-words ${isMine ? 'text-gold' : 'text-foreground-secondary'}`}>
                        {teamName(teamsById, loser.teamId)}
                        {/* Gold alone marks your own bid. */}
                        {isMine && <span className="sr-only"> (your bid)</span>}
                        {explanation && (
                          <span className="type-meta block text-foreground-secondary">
                            {loser.cancelled ? `Cancelled: ${explanation}` : explanation}
                          </span>
                        )}
                      </span>
                      <span className="flex-none type-numeric text-foreground-secondary">
                        ${loser.amount}
                      </span>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </article>
  )
}
