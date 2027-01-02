import FantasyReelAPI
import FantasyReelCore
import SwiftUI

// The top of the movie page (F-06): the movie's own artwork edge to edge,
// drawn up under the navigation bar and fading into the page, the title over
// the fade, then the score. Modeled on Apple TV's movie pages, with the
// critic score and points as the one thing on the page that stands out.

/// What the header needs to know about the page it sits on, measured from
/// the page's scroll view (`init(_ proxy:)`).
struct MovieHeroGeometry: Equatable {
    /// The width the page's content gets (inside any side bar).
    var width: CGFloat = 0
    /// The page's height.
    var height: CGFloat = 0
    /// How far the page reaches up under the bars (status bar + navigation bar).
    var topInset: CGFloat = 0
    /// Side bars or the sensor housing beside the content (the iPhone Duo's
    /// vertical bar). The art runs under them; the text doesn't.
    var leadingInset: CGFloat = 0
    var trailingInset: CGFloat = 0

    init(width: CGFloat = 0, height: CGFloat = 0, topInset: CGFloat = 0, leadingInset: CGFloat = 0, trailingInset: CGFloat = 0) {
        self.width = width
        self.height = height
        self.topInset = topInset
        self.leadingInset = leadingInset
        self.trailingInset = trailingInset
    }

    /// From the page's scroll view: its size is the part inside the bars,
    /// and its insets are how far its content scrolls under them.
    init(_ proxy: GeometryProxy) {
        let insets = proxy.safeAreaInsets
        self.init(
            width: proxy.size.width, height: proxy.size.height, topInset: insets.top,
            leadingInset: insets.leading, trailingInset: insets.trailing
        )
    }

    /// Height of the artwork below the bars. Tall enough to feel like a poster
    /// on a phone, never more than about half of a short or wide screen (the
    /// open iPhone Duo on its side).
    var artHeight: CGFloat {
        guard width > 0 else { return 280 }
        let preferred = min(max(width * 0.62, 220), 420)
        return height > 0 ? min(preferred, max(height * 0.42, 200)) : preferred
    }

    /// The art's full size: under the top bars and any side bar.
    var artSize: CGSize {
        CGSize(width: width + leadingInset + trailingInset, height: artHeight + topInset)
    }

    /// Centers the wider art over the screen rather than the content.
    var artOffset: CGFloat { (trailingInset - leadingInset) / 2 }
}

/// How far the page is pulled down past its top, for the header's stretch.
/// Observed only by the backdrop, so a pull redraws the art and nothing else;
/// it stays 0 (and silent) during ordinary scrolling.
@MainActor @Observable
final class MovieHeroPull {
    var distance: CGFloat = 0
}

/// Artwork and title. The `FRPage` header of the movie page.
struct MovieHero: View {
    let details: MovieDetails
    let geometry: MovieHeroGeometry
    var pull: MovieHeroPull?
    /// Only a title and poster, from the row that zoomed open: no facts or
    /// date yet (a missing date would read "not announced").
    var isPreview = false
    /// The bar is showing the title, so the header's fades out rather than
    /// showing through the bar's edge a second time.
    var titleUnderBar = false

    @Environment(\.frPageMargin) private var pageMargin

    /// How far the title rises into the faded bottom of the art.
    static let titleOverlap: CGFloat = 72

    var body: some View {
        VStack(spacing: 0) {
            Color.clear
                .frame(height: geometry.artHeight)
                .overlay(alignment: .bottom) {
                    // Only once the page is measured, so the first pass
                    // doesn't start (and cancel) a load at a guessed size.
                    if geometry.width > 0 {
                        MovieBackdrop(details: details, size: geometry.artSize, pull: pull)
                            .offset(x: geometry.artOffset)
                    }
                }
            MovieTitleBlock(details: details, isPreview: isPreview)
                .opacity(titleUnderBar ? 0 : 1)
                .padding(.horizontal, pageMargin)
                .frReadableColumn()
                .padding(.top, -Self.titleOverlap)
                .padding(.bottom, 20)
        }
    }
}

/// `MovieHero`'s shape while a movie opened without a poster loads: the art's
/// place (its ground color, faded into the page) and the centered title
/// block, so nothing moves when the details arrive.
struct MovieHeroSkeleton: View {
    let geometry: MovieHeroGeometry

    @Environment(\.frPageMargin) private var pageMargin

    var body: some View {
        VStack(spacing: 0) {
            Color.clear
                .frame(height: geometry.artHeight)
                .overlay(alignment: .bottom) {
                    if geometry.width > 0 {
                        VStack(spacing: 0) {
                            Spacer(minLength: 0)
                            LinearGradient(colors: [Color.frBackground.opacity(0), Color.frBackground], startPoint: .top, endPoint: .bottom)
                                .frame(height: min(220, geometry.artSize.height * 0.55))
                        }
                        .frame(width: geometry.artSize.width, height: geometry.artSize.height)
                        .background(Color.frSurface)
                        .offset(x: geometry.artOffset)
                        .accessibilityHidden(true)
                    }
                }
            // Inside the page's `LoadingPlaceholder` (from `LoadStateView`).
            VStack(spacing: 6) {
                SkeletonText(.largeTitle, width: 240)
                SkeletonText(.label, width: 200)
                SkeletonText(.label, width: 150)
            }
            .frame(maxWidth: .infinity)
            .frGlimmer()
            .padding(.horizontal, pageMargin)
            .frReadableColumn()
            .padding(.top, -MovieHero.titleOverlap)
            .padding(.bottom, 20)
        }
    }
}

/// The backdrop, or the poster over its own color when TMDb has no backdrop
/// (upcoming movies often don't), or a plain marquee sunburst when it has
/// neither. Decorative: hidden from VoiceOver.
private struct MovieBackdrop: View {
    let details: MovieDetails
    let size: CGSize
    let pull: MovieHeroPull?

    var body: some View {
        let pulled = pull?.distance ?? 0
        ZStack {
            Color.frSurface
            // One image view whether or not there is a backdrop yet, so when
            // the page's details arrive the backdrop fades in over the poster
            // the page opened on, rather than replacing it with a cut.
            RemoteImage(url: TMDbImage.posterURL(details.backdropURL, size: .w1280), pointSize: size) {
                PosterWash(details: details, size: size)
            }
            scrim
        }
        .frame(width: size.width, height: size.height)
        .clipped()
        // Pulling the page down stretches the art up from its bottom edge, as
        // Apple TV's and the App Store's headers do. Direct manipulation, not
        // scroll-driven motion, so Reduce Motion keeps it.
        .scaleEffect(pulled > 0 ? 1 + pulled / max(size.height, 1) : 1, anchor: .bottom)
        .accessibilityHidden(true)
    }

    /// Darkens the top of a backdrop photo for the status bar and the bar's
    /// buttons, and fades the bottom into the page so the title sits on the
    /// page's own color. The wash needs no darkening: it is the page's own
    /// color, and on the light page a dark band there reads as a smudge.
    private var scrim: some View {
        VStack(spacing: 0) {
            if details.backdropURL != nil {
                LinearGradient(colors: [.black.opacity(0.45), .black.opacity(0)], startPoint: .top, endPoint: .bottom)
                    .frame(height: min(140, size.height * 0.35))
            }
            Spacer(minLength: 0)
            LinearGradient(
                stops: [
                    .init(color: Color.frBackground.opacity(0), location: 0),
                    .init(color: Color.frBackground.opacity(0.75), location: 0.55),
                    .init(color: Color.frBackground, location: 1),
                ],
                startPoint: .top, endPoint: .bottom
            )
            .frame(height: min(220, size.height * 0.55))
        }
    }
}

/// No backdrop: the poster itself, standing on a wash of its own colors (a
/// tiny rendition stretched across the header, which blurs it for free). With
/// no poster either, the Marquee sunburst alone.
private struct PosterWash: View {
    let details: MovieDetails
    let size: CGSize

    @Environment(\.colorScheme) private var colorScheme

    private var posterSize: CGSize {
        let height = min(max(size.height * 0.52, 150), 240)
        return CGSize(width: height / 1.5, height: height)
    }

    var body: some View {
        ZStack {
            if let wash = TMDbImage.posterURL(details.posterURL, size: .w92) {
                // 12 × 18 pixels, drawn full width: a soft color field, not a
                // live blur.
                RemoteImage(url: wash, pointSize: CGSize(width: 4, height: 6)) {
                    Color.frSurface
                } failure: {
                    Color.frSurface
                }
                .scaleEffect(CGSize(width: size.width / 4, height: size.height / 6))
                // On the light page a strong wash reads as a muddy band.
                .opacity(colorScheme == .dark ? 0.55 : 0.3)
                // Until the large rendition loads, the row's thumbnail that
                // zoomed open stands in for it, not a lettered placeholder.
                PosterImage(
                    posterURL: details.posterURL, title: details.title, size: posterSize,
                    cornerRadius: 14, standIn: FRMetrics.posterThumb
                )
                .shadow(color: .black.opacity(0.45), radius: 18, y: 10)
                // Sit a little above center: the fade covers the bottom.
                .offset(y: -size.height * 0.06)
            } else {
                // No poster to stand on the wash: the sunburst alone, in its
                // own flat colors, not a placeholder poster over a faded one.
                Image("Marquee/ChampionSunburst")
                    .resizable()
                    .scaledToFit()
                    .frame(width: MarqueeIllustration.champion.width * 1.6)
                    .offset(y: -size.height * 0.06)
            }
        }
        .frame(width: size.width, height: size.height)
        .clipped()
    }
}

/// Title, facts and release date, centered over the art's fade.
private struct MovieTitleBlock: View {
    let details: MovieDetails
    let isPreview: Bool

    var body: some View {
        VStack(spacing: 6) {
            Text(details.title)
                .frFont(.largeTitle)
                .foregroundStyle(Color.frText)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
            if !isPreview, let facts {
                Text(facts)
                    .frFont(.label)
                    .foregroundStyle(Color.frTextSecondary)
                    .multilineTextAlignment(.center)
                    .accessibilityLabel(spokenFacts ?? facts)
            }
            Label(MovieFacts.releaseLine(details.releaseDate), systemImage: "calendar")
                .frFont(.label)
                .foregroundStyle(Color.frTextSecondary)
                // Keeps the block's height while the details load, so the
                // title doesn't jump when they arrive.
                .opacity(isPreview ? 0 : 1)
                .accessibilityHidden(isPreview)
                // A new line, not the preview's hidden one changing its
                // words mid-fade (which draws both strings at once).
                .id(isPreview)
        }
        .frame(maxWidth: .infinity)
    }

    /// "2026 · 2 hr 12 min · Action · Adventure"
    private var facts: String? {
        let parts = [MovieFacts.year(details.releaseDate), MovieFacts.runtime(details.runtime)].compactMap { $0 }
            + details.genres.prefix(2).map(\.name)
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var spokenFacts: String? {
        let parts = [MovieFacts.year(details.releaseDate), MovieFacts.spokenRuntime(details.runtime)].compactMap { $0 }
            + details.genres.prefix(2).map(\.name)
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

// MARK: - Score

/// The critic score of record and what it's worth here: a ring that fills to
/// the score, and the points beside it. A holding's points already follow the
/// season's rule; a raw `movies` row gets the rule applied.
struct MovieScoreCard: View {
    let tmdbID: TMDbID
    let releaseDate: DateOnly?
    let movie: Movie?
    let holding: TeamHolding?
    let season: League?

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.frLayoutWidth) private var layoutWidth

    private var rtScore: Double? { holding?.combinedScore ?? movie?.combinedScore }

    private var points: Double? {
        if let holding { return holding.fantasyPoints }
        guard let points = movie?.fantasyPoints else { return nil }
        return FantasyPoints.leagueFantasyPoints(
            points: points, rtScore: movie?.combinedScore, doublePointsOver90: season?.doublePointsOver90 ?? false
        )
    }

    private var preRelease: Bool { FantasyPoints.isPreReleaseScore(points: points, releaseDate: releaseDate) }

    var body: some View {
        // No score yet (most movies still to open): one line, so the card
        // doesn't fill the screen with an empty ring and push who holds the
        // movie below the fold. The ring is for a score.
        if rtScore == nil, points == nil {
            unscored
        } else {
            scored
        }
    }

    private var unscored: some View {
        FRCard {
            Label {
                Text(unscoredLine)
                    .frFont(.body)
                    .foregroundStyle(Color.frTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: "clock")
                    .foregroundStyle(Color.frTextMuted)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }

    /// "No score yet · counts from Jun 19": one line at the default size.
    private var unscoredLine: String {
        if let releaseDate, !DateOnly.hasReleased(releaseDate) {
            return "No score yet · counts from \(releaseDate.formatted(.short))"
        }
        return "No critic score yet"
    }

    private var scored: some View {
        // On a wide page (the open Duo) the note sits beside the ring under
        // the points, so the card isn't a ring with an empty half beside it.
        let noteBeside = layoutWidth == .regular && !dynamicTypeSize.isAccessibilitySize
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
            : AnyLayout(HStackLayout(alignment: .center, spacing: 24))
        return FRCard {
            VStack(alignment: .leading, spacing: 14) {
                layout {
                    if dynamicTypeSize.isAccessibilitySize {
                        VStack(alignment: .leading, spacing: 8) {
                            // The ring's own label already says it.
                            Text("Critic score")
                                .frFont(.label)
                                .foregroundStyle(Color.frTextSecondary)
                                .accessibilityHidden(true)
                            ring(showsCaption: false)
                        }
                    } else {
                        ring(showsCaption: true)
                    }
                    // Beside the ring, not pushed to the far edge: the two
                    // numbers read as one score.
                    VStack(alignment: .leading, spacing: 4) {
                        Text(season == nil ? "Fantasy points" : "Points this season")
                            .frFont(.label)
                            .foregroundStyle(Color.frTextSecondary)
                        if let points {
                            Text(FantasyPoints.signed(points))
                                .frFont(.numberHero)
                                .foregroundStyle(preRelease ? Color.frTextMuted : PointsText.tone(for: points).color)
                                .frNumericTransition(value: points)
                                .lineLimit(1)
                                .minimumScaleFactor(0.6)
                                .accessibilityLabel(FantasyPoints.spokenLabel(points, preRelease: preRelease))
                            if preRelease {
                                FRBadge("Counts at release", tone: .info)
                            }
                        } else {
                            // One "Pending", not a badge and a label saying it twice.
                            Text("Pending")
                                .frFont(.panelTitle)
                                .foregroundStyle(Color.frTextMuted)
                        }
                        if noteBeside {
                            noteText
                                .padding(.top, 8)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                if !noteBeside {
                    FRHairline()
                    noteText
                }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private var noteText: some View {
        Text(note)
            .frFont(.bodySmall)
            .foregroundStyle(Color.frTextSecondary)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func ring(showsCaption: Bool) -> some View {
        ScoreRing(
            id: "movie-score-\(tmdbID.rawValue)", score: rtScore, points: points,
            preRelease: preRelease, showsCaption: showsCaption
        )
    }

    private var note: String {
        if preRelease {
            let date = releaseDate.map { $0.formatted(.full) } ?? "release day"
            return "Points count from release day, \(date). Until then the score can still move, and so can the points."
        }
        if points == nil {
            return "No Rotten Tomatoes score yet. Points arrive with the first score: every point above 60% earns one, below 60% costs."
        }
        if season?.doublePointsOver90 == true, (rtScore ?? 0) > 90 {
            return "This season pays double for every point above 90%, included here. Scored movies can't be bid on or traded."
        }
        return season == nil
            ? "Points are the critic score minus 60, with smaller penalties further below 60%."
            : "Scored movies can't be bid on or traded."
    }
}

/// The critic score in a ring that fills to it, in the same color as the
/// points beside it: green when they're earned, red when they're lost, muted
/// before release. A tick labeled "60" marks the break-even. The ring fills
/// once per visit; with Reduce Motion it is drawn full (`FRArrival`). The
/// numbers and words carry the meaning, not the color.
private struct ScoreRing: View {
    let id: String
    let score: Double?
    let points: Double?
    let preRelease: Bool
    /// "Critic score" under the number. At accessibility sizes it no longer
    /// fits inside the ring, so the card labels the ring above it instead.
    var showsCaption = true

    @ScaledMetric(relativeTo: .largeTitle) private var diameter: CGFloat = 112
    /// How far outside the ring the "60" label's center sits, growing with
    /// its text: past the tick's outer end plus half the label's height.
    @ScaledMetric(relativeTo: .caption) private var labelGap: CGFloat = 14
    private let lineWidth: CGFloat = 9

    private var fraction: Double { min(max((score ?? 0) / 100, 0), 1) }

    private var tint: Color {
        guard let score, !preRelease else { return .frTextMuted }
        // Follow the points' own tone, so one number never wears two colors.
        let tone = points.map(PointsText.tone(for:)) ?? (score >= FranchiseText.breakEven ? .positive : .negative)
        return tone == .neutral ? .frTextSecondary : tone.color
    }

    /// Where the tick sits: 60% of the way round, clockwise from the top.
    private var tickAngle: Angle { .degrees(360 * FranchiseText.breakEven / 100) }

    var body: some View {
        FRArrival(id) { settled in
            ZStack {
                Circle()
                    .stroke(Color.frElevated, lineWidth: lineWidth)
                Circle()
                    .trim(from: 0, to: settled ? fraction : 0)
                    .stroke(tint, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                // The 60% break-even, labeled just outside the ring.
                // In the text color, so it still shows where a 60% arc ends on it.
                Capsule()
                    .fill(Color.frText)
                    .frame(width: 2, height: lineWidth + 6)
                    .offset(y: -diameter / 2)
                    .rotationEffect(tickAngle)
                Text("60")
                    .frFont(.caption)
                    // It labels a thin tick that doesn't grow: past the
                    // largest standard size it would float away from it.
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
                    .foregroundStyle(Color.frTextSecondary)
                    .fixedSize()
                    .offset(tickLabelOffset)
                    .accessibilityHidden(true)
                VStack(spacing: 0) {
                    Text(score.map { FranchiseText.tomatometer($0) } ?? "--")
                        .frFont(.numberLarge)
                        .foregroundStyle(preRelease ? Color.frTextSecondary : Color.frText)
                        .minimumScaleFactor(0.6)
                        .lineLimit(1)
                    if showsCaption {
                        Text("Critic score")
                            .frFont(.caption)
                            .foregroundStyle(Color.frTextSecondary)
                            .lineLimit(1)
                            .minimumScaleFactor(0.7)
                    }
                }
                // Inside the ring's inscribed square: text below the center
                // has a shorter chord than the ring's full width.
                .frame(maxWidth: (diameter - lineWidth) * 0.68)
            }
            .frame(width: diameter, height: diameter)
        }
        // Room for the "60", which hangs just below the ring's lower left.
        .padding(.bottom, min(labelGap, 20))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(
            (score.map { "Critic score \(FranchiseText.tomatometer($0))" } ?? "No critic score yet")
                + ", break-even 60%"
        )
    }

    private var tickLabelOffset: CGSize {
        // Capped with the label's text size (about xxxLarge's gap).
        let radius = diameter / 2 + lineWidth / 2 + min(labelGap, 20)
        let radians = tickAngle.radians
        return CGSize(width: radius * sin(radians), height: -radius * cos(radians))
    }
}
