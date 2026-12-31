import MoviePoster from '@/app/components/MoviePoster'
import type { AutoDraftPick } from '@/types'

const ORDINALS = ['', '2nd ', '3rd ']

/** `place` counts earlier movies lined up for the same reason, from 0. */
function reasonText({ reason }: AutoDraftPick, place: number, projected: boolean): string {
  switch (reason.type) {
    case 'ranked':
      return `No. ${reason.rank} on your wishlist`
    case 'wishlist':
      return 'On your wishlist'
    case 'projected':
    case 'scored': {
      const points = Math.round(reason.points)
      return `${reason.type === 'scored' ? 'Already scored' : 'Projected'} ${points > 0 ? '+' : points < 0 ? '−' : ''}${Math.abs(points)} pts`
    }
    case 'popular':
      if (projected) return 'Popular, not projected yet'
      return place === 0 ? 'Most popular left' : `${ORDINALS[place]}most popular left`
    case 'unpopular':
      return place === 0 ? 'Least popular left' : `${ORDINALS[place]}least popular left`
  }
}

interface Props {
  pick: AutoDraftPick
  place?: number
  /** The player is on Projected, so a popular movie is the fallback. */
  projected?: boolean
}

/** One movie auto-draft has lined up, and why. */
export default function AutoDraftPickRow({ pick, place = 0, projected = false }: Props): React.ReactElement {
  return (
    <div className="flex items-center gap-3 rounded-lg bg-elevated p-2">
      <div className="relative h-[54px] w-9 shrink-0 overflow-hidden rounded bg-surface">
        <MoviePoster src={pick.poster_url} alt="" sizes="36px" posterSize="w154" />
      </div>
      <div className="min-w-0">
        <p className="type-row-title text-foreground break-words">{pick.title}</p>
        <p className="type-meta text-foreground-secondary">{reasonText(pick, place, projected)}</p>
      </div>
    </div>
  )
}
