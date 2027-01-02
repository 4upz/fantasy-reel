import Charts
import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// A movie in the selected season (F-06, F-19; mockup V2MovieDetail): TMDb
/// details, our Rotten Tomatoes score and the points it's worth under this
/// season's rules, who holds it, the actions the season allows, a Beta
/// projection, franchise history and the cast. Outside a league it shows the
/// same research without the season parts.
struct LeagueMovieDetailView: View {
    let tmdbID: TMDbID

    @Environment(AppEnvironment.self) private var environment
    @State private var model: LeagueMovieDetailModel?

    var body: some View {
        Group {
            if let model {
                MovieDetailScreen(model: model)
            } else {
                Color.frBackground.ignoresSafeArea()
            }
        }
        .onAppear {
            if model == nil {
                model = LeagueMovieDetailModel(tmdbID: tmdbID, movies: environment.movies, leagueMovies: environment.leagueMovies)
            }
        }
    }
}

private struct MovieDetailScreen: View {
    let model: LeagueMovieDetailModel

    /// The header's title has scrolled under the bar, so the bar shows it.
    @State private var showsBarTitle = false
    @State private var heroGeometry = MovieHeroGeometry()
    @State private var pull = MovieHeroPull()
    /// The row this page zoomed open from, if it did.
    @Environment(\.frZoomPreview) private var zoomPreview

    @Environment(\.leagueSelection) private var tabSelection
    @Environment(LeagueDirectoryStore.self) private var directory
    @Environment(LeagueResearchStore.self) private var research
    @Environment(WishlistStore.self) private var wishlist
    @Environment(\.projectionStore) private var projections

    /// The menu sheet has no league in its environment; fall back to the
    /// season the app is showing.
    private var selection: LeagueSelection? { tabSelection ?? directory.selection }

    /// The movie to draw: its details once loaded, or, zoomed open from a
    /// poster and still loading, the title and poster the row already showed,
    /// so the page lands on them rather than on a spinner.
    private var shown: (details: MovieDetails, isPreview: Bool)? {
        if let details = model.state.value { return (details, false) }
        guard model.state.isLoading else { return nil }
        // No row to zoom from: an empty title, which the header draws as a
        // skeleton, so the loading page is the loaded page's own layout.
        return (MovieDetails(tmdbID: model.tmdbID, title: zoomPreview?.title ?? "", posterURL: zoomPreview?.posterURL), true)
    }

    var body: some View {
        Group {
            // One branch for the preview and the loaded movie, so the page
            // keeps its identity as the details arrive: the header stays put,
            // the backdrop fades in over the poster and the sections fade in
            // below, with no cut between.
            if let shown {
                page(shown.details, isPreview: shown.isPreview)
            } else {
                LoadStateView(model.state, loadingLabel: "Loading movie…", emptyTitle: "Movie not found", retry: reload) { details in
                    page(details, isPreview: false)
                } placeholder: {
                    // Never shown: a loading page is `shown`'s preview.
                    EmptyView()
                }
            }
        }
        .onGeometryChange(for: MovieHeroGeometry.self) { MovieHeroGeometry($0) } action: { heroGeometry = $0 }
        .background(Color.frBackground)
        .navigationTitle(model.state.value?.title ?? zoomPreview?.title ?? "Movie")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // The header draws the title; the bar fades it in once the
            // header scrolls away, as App Store detail pages do.
            ToolbarItem(placement: .principal) {
                // Never empty: on the open Duo an empty principal item collapses
                // the bar, and the header would drop when the title arrives.
                Text(model.state.value?.title ?? " ")
                    .font(.headline)
                    .foregroundStyle(Color.frText)
                    .lineLimit(1)
                    .opacity(showsBarTitle ? 1 : 0)
                    .accessibilityHidden(!showsBarTitle)
            }
        }
        // A projection made on the spot for this screen shows in the
        // season's lists too.
        .onChange(of: model.projection) { _, projection in
            if let projection, let season = selection?.season.id { projections?.adopt(projection, league: season) }
        }
        .task(id: selection?.season.id) { await refresh(force: false) }
        // The score ring fills again each time the page is opened.
        .frVisitScope()
    }

    private func page(_ details: MovieDetails, isPreview: Bool) -> some View {
        FRPage {
            MovieHero(details: details, geometry: heroGeometry, pull: pull, isPreview: isPreview, titleUnderBar: showsBarTitle)
        } content: {
            if isPreview {
                LoadingPlaceholder(label: "Loading movie…") { MovieSectionsSkeleton() }
            } else {
                sections(details)
            }
        }
        .frAnimation(.change, value: isPreview)
        .frAnimation(.change, value: wishlist.failure)
        // A soft edge under the bar: over the artwork a hard one draws a
        // seam across the picture.
        .scrollEdgeEffectStyle(.soft, for: .top)
        // Over a backdrop photo the status bar and bar buttons are light in
        // both appearances (the photo is darkened under them). Without one the
        // header is the page's own wash, so the page's appearance holds, as it
        // does once the bar takes over the title.
        .toolbarColorScheme(showsBarTitle || details.backdropURL == nil ? nil : .dark, for: .navigationBar)
        .onScrollGeometryChange(for: CGFloat.self) { geometry in
            max(0, -(geometry.contentOffset.y + geometry.contentInsets.top))
        } action: { _, distance in
            pull.distance = distance
        }
        .onScrollGeometryChange(for: Bool.self) { [titleLine = heroGeometry.artHeight - 24] geometry in
            geometry.contentOffset.y + geometry.contentInsets.top > titleLine
        } action: { _, scrolledPast in
            withAnimation(.easeInOut(duration: 0.2)) { showsBarTitle = scrolledPast }
        }
        .refreshable { await refresh() }
        .toolbar {
            if !isPreview {
                ToolbarItem(placement: .topBarTrailing) {
                    WishlistToggleButton(candidate: WishlistCandidate(details), style: .toolbar)
                }
            }
        }
    }

    @ViewBuilder
    private func sections(_ details: MovieDetails) -> some View {
        WishlistFailureBanner(tmdbIDs: [model.tmdbID])
        if let error = model.leagueError {
            InlineBanner(tone: .warning, title: "Some details are missing", message: error, actionTitle: "Retry", action: reload)
        }
        // Our row's date is what the server's release gate uses.
        let releaseDate = model.holding?.releaseDate ?? model.movie?.releaseDate ?? details.releaseDate
        // A movie released before the season can't score in it: show its
        // plain points, not "Points this season" under this season's rules.
        let scoringSeason = selection.map(\.season).flatMap { season in
            model.holding == nil
                && LeagueMovieStatus.unheld(releaseDate: releaseDate, in: season) == .outOfPlay(.releasedBeforeSeason)
                ? nil : season
        }
        MovieScoreCard(
            tmdbID: model.tmdbID,
            releaseDate: releaseDate,
            movie: model.movie,
            holding: model.holding,
            season: scoringSeason
        )
        if let selection {
            OwnershipSection(
                selection: selection, holding: model.holding, releaseDate: releaseDate,
                isUnknown: model.holdingUnknown, myTeamID: myTeamID
            )
            LeagueMovieActions(context: LeagueMovieContext(
                selection: selection,
                details: details,
                holding: model.holding,
                movie: model.movie,
                myTeamID: myTeamID,
                reload: { await model.load(league: selection.season) }
            ))
        }
        // The server serves none once a released movie is scored.
        if let projection = model.projection {
            ProjectionCard(projection: projection)
        }
        FranchiseSection(
            history: model.franchise,
            error: model.franchiseError,
            doublePointsOver90: selection?.season.doublePointsOver90 ?? false
        )
        AboutSection(details: details)
    }

    private var myTeamID: TeamID? { research.holdings(in: selection?.season.id).myTeamID }

    private func reload() {
        Task { await refresh() }
    }

    private func refresh(force: Bool = true) async {
        let season = selection?.season
        async let modelLoaded: Void = model.load(league: season, force: force)
        if let selection { await research.load(selection, force: force) }
        await wishlist.loadIfNeeded()
        await modelLoaded
    }
}

/// The score card and the "In <season>" rows while the movie loads: the
/// ring and the season's points, then who holds it. (A skeleton fades in
/// after `FRGlimmer.showDelay`, so a fast load shows nothing.)
private struct MovieSectionsSkeleton: View {
    @ScaledMetric(relativeTo: .largeTitle) private var ringDiameter: CGFloat = 112
    @Environment(\.frLayoutWidth) private var layoutWidth

    var body: some View {
        // `MovieScoreCard.scored`'s shape: on a wide page the note sits
        // beside the ring, otherwise under a hairline.
        let noteBeside = layoutWidth == .regular
        SkeletonCard(spacing: 14) {
            HStack(alignment: .center, spacing: 24) {
                SkeletonBlock(width: ringDiameter, height: ringDiameter, cornerRadius: ringDiameter / 2)
                    // The ring's room for its "60" label.
                    .padding(.bottom, 14)
                VStack(alignment: .leading, spacing: 4) {
                    SkeletonText(.label, width: 120)
                    SkeletonText(.numberHero, width: 88)
                    if noteBeside {
                        SkeletonText(.bodySmall, width: 240).padding(.top, 8)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            if !noteBeside {
                FRHairline().opacity(0)
                SkeletonText(.bodySmall, width: 250)
            }
        }
        SkeletonSectionHeader(width: 160)
        // The holder and the counterpick rows.
        SkeletonRowGroup(count: 2, leading: .icon(36), trailing: .none)
    }
}

// MARK: - Ownership

private struct OwnershipSection: View {
    let selection: LeagueSelection
    let holding: TeamHolding?
    let releaseDate: DateOnly?
    let isUnknown: Bool
    let myTeamID: TeamID?

    var body: some View {
        SectionHeader("In \(selection.season.name)")
        FRRowGroup {
            if isUnknown {
                ListRow(title: "Couldn't check who holds it", meta: "Pull down to try again") {
                    IconTile(systemImage: "questionmark.circle")
                } trailing: {
                    EmptyView()
                }
            } else if let holding {
                LeagueLink(route: .team(holding.teamID)) {
                    ListRow(title: holding.teamName, meta: holderMeta(holding), showsChevron: true) {
                        Avatar(name: holding.teamName, size: .medium)
                    } trailing: {
                        EmptyView()
                    }
                }
                .buttonStyle(.frRow)
                ListRow(title: counterpickTitle(holding), meta: counterpickMeta(holding)) {
                    IconTile(systemImage: "arrow.left.arrow.right")
                } trailing: {
                    EmptyView()
                }
            } else {
                let status = LeagueMovieStatus.unheld(releaseDate: releaseDate, in: selection.season)
                let isAvailable = status == .available
                ListRow(title: status.label, meta: unheldMeta(status)) {
                    IconTile(systemImage: isAvailable ? "checkmark.circle" : "minus.circle", tint: isAvailable ? .frSuccess : .frTextSecondary)
                } trailing: {
                    EmptyView()
                }
            }
        }
    }

    private func holderMeta(_ holding: TeamHolding) -> String {
        var parts: [String] = []
        if holding.teamID == myTeamID { parts.append("Your team") }
        switch holding.source {
        case .pickup:
            parts.append(holding.amountPaid.map { "Picked up for $\($0)" } ?? "Picked up")
        default:
            parts.append(holding.round.map { "Drafted round \($0)" } ?? "Drafted")
        }
        return parts.joined(separator: " · ")
    }

    private func counterpickTitle(_ holding: TeamHolding) -> String {
        holding.counterpickedByName.map { "Counterpicked by \($0)" } ?? "No counterpick"
    }

    private func counterpickMeta(_ holding: TeamHolding) -> String {
        holding.isCounterpicked ? "They score the inverse of this movie's points" : "Nobody has counterpicked it"
    }

    private func unheldMeta(_ status: LeagueMovieStatus) -> String {
        let season = selection.season
        switch status {
        case .outOfPlay(.releasedBeforeSeason):
            let year = releaseDate.map { "in \(String($0.year))" } ?? "earlier"
            return "Released \(year), before the \(String(season.seasonYear)) season"
        case .outOfPlay(.released):
            return season.status == .active ? "Released movies can't be picked up" : "Released movies can't be drafted"
        case .outOfPlay(.seasonOver):
            return "Nobody held it at season's end"
        default:
            switch season.status {
            case .setup, .drafting, .counterpicking: return "Not drafted yet"
            default: return "No team holds it this season"
            }
        }
    }
}

/// A 36pt rounded tile with a symbol, in the poster column of a row.
private struct IconTile: View {
    let systemImage: String
    var tint: Color = .frTextSecondary

    var body: some View {
        Image(systemName: systemImage)
            .font(.body.weight(.semibold))
            .foregroundStyle(tint)
            .frame(width: 36, height: 36)
            .background(Color.frElevated, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
            .accessibilityHidden(true)
    }
}

// MARK: - Franchise history

private struct FranchiseSection: View {
    let history: FranchiseHistory?
    let error: String?
    let doublePointsOver90: Bool

    var body: some View {
        if let history, !history.films.isEmpty {
            SectionHeader("Franchise history", detail: FranchiseText.entryLabel(history))
            if history.scoredFilms.count >= 2 {
                FRCard {
                    VStack(alignment: .leading, spacing: 12) {
                        FranchiseChart(films: history.scoredFilms)
                        Text(FranchiseText.summary(history, doublePointsOver90: doublePointsOver90))
                            .frFont(.bodySmall)
                            .foregroundStyle(Color.frTextSecondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            } else {
                Text(FranchiseText.summary(history, doublePointsOver90: doublePointsOver90))
                    .frFont(.bodySmall)
                    .foregroundStyle(Color.frTextSecondary)
                    .padding(.horizontal, 4)
                    .fixedSize(horizontal: false, vertical: true)
            }
            FRRowGroup {
                ForEach(history.films.reversed()) { film in
                    LeagueLink(route: .movie(film.tmdbID)) {
                        MovieRow(
                            title: film.title,
                            meta: MovieFacts.year(film.releaseDate),
                            posterURL: film.posterURL,
                            accessibilityLabel: "\(film.title), \(MovieFacts.year(film.releaseDate) ?? "earlier film"), critic score \(FranchiseText.tomatometer(film.rtScore))",
                            zoomSource: film.tmdbID
                        ) {
                            Text("RT \(FranchiseText.tomatometer(film.rtScore))")
                                .frFont(.numberSmall)
                                .foregroundStyle(scoreColor(film.rtScore))
                        }
                    }
                    .buttonStyle(.frRow)
                }
            }
        } else if let error {
            InlineBanner(tone: .warning, title: "Franchise history unavailable", message: error)
        }
    }

    private func scoreColor(_ score: Double?) -> Color {
        guard let score else { return .frTextSecondary }
        return score >= FranchiseText.breakEven ? .frText : .frCrimsonText
    }
}

/// Prior films' critic scores in release order against the 60% break-even,
/// each labeled with its year. The scale starts just below the lowest score,
/// never above 50 so break-even stays in view: a run of 96-100% films no
/// longer flattens into the top edge of a 0-100 scale. The rows below carry the same numbers for VoiceOver.
private struct FranchiseChart: View {
    let films: [FranchiseFilm]

    private var yDomain: ClosedRange<Double> {
        let lowest = films.compactMap(\.rtScore).min() ?? 0
        let floor = min(50, ((lowest - 10) / 10).rounded(.down) * 10)
        return max(0, floor)...100
    }

    /// 60% and 100%, plus the floor when it's far enough below 60 not to
    /// crowd it (a 50% floor sits right under the 60 line).
    private var yMarks: [Double] {
        yDomain.lowerBound <= FranchiseText.breakEven - 20
            ? [yDomain.lowerBound, FranchiseText.breakEven, 100]
            : [FranchiseText.breakEven, 100]
    }

    /// Charts draws axis labels outside this view's trait environment, so a
    /// light/dark palette color comes out in the wrong appearance there.
    /// Resolved here, they are fixed colors.
    @Environment(\.self) private var environment
    private func resolved(_ color: Color) -> Color { Color(color.resolve(in: environment)) }

    var body: some View {
        Chart {
            // Named by its axis label ("60%", in the text color) beside the
            // chart, not over it, where a line between films could cut it.
            RuleMark(y: .value("Break-even", FranchiseText.breakEven))
                .foregroundStyle(Color.frTextSecondary)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
            ForEach(Array(films.enumerated()), id: \.element.id) { index, film in
                // Points in the score ring's colors (green earned, red lost);
                // gold stays for things you can tap.
                LineMark(x: .value("Film", index + 1), y: .value("Critic score", film.rtScore ?? 0))
                    .foregroundStyle(Color.frTextSecondary)
                PointMark(x: .value("Film", index + 1), y: .value("Critic score", film.rtScore ?? 0))
                    .foregroundStyle((film.rtScore ?? 0) >= FranchiseText.breakEven ? Color.frSuccess : Color.frCrimson)
                    .symbolSize(60)
                PointMark(x: .value("Film", index + 1), y: .value("Critic score", yDomain.lowerBound))
                    .symbolSize(0)
                    .annotation(position: .bottom, spacing: 6, overflowResolution: .init(x: .fit(to: .chart), y: .disabled)) {
                        Text(MovieFacts.year(film.releaseDate) ?? "")
                            .frFont(.caption)
                            .foregroundStyle(resolved(.frTextSecondary))
                    }
            }
        }
        .chartYScale(domain: yDomain)
        .chartXScale(domain: 0.5...(Double(films.count) + 0.5))
        // Years are annotations on the points' own x, not axis labels:
        // Charts drew x-axis labels about 15 pt right of their points.
        .chartXAxis(.hidden)
        .chartYAxis {
            AxisMarks(values: yMarks) { value in
                let number = value.as(Double.self)
                AxisGridLine().foregroundStyle(Color.frSeparator)
                AxisValueLabel {
                    if let number {
                        Text("\(Int(number))%")
                            .frFont(.caption)
                    }
                }
                .foregroundStyle(resolved(number == FranchiseText.breakEven ? .frText : .frTextSecondary))
            }
        }
        .frame(height: 150)
        // Room for the year annotations under the plot.
        .padding(.bottom, 22)
        .accessibilityHidden(true)
    }
}

// MARK: - About

private struct AboutSection: View {
    let details: MovieDetails

    var body: some View {
        if hasOverview {
            SectionHeader("Overview")
            VStack(alignment: .leading, spacing: 8) {
                if let tagline = details.tagline, !tagline.isEmpty {
                    Text(tagline)
                        .frFont(.body)
                        .italic()
                        .foregroundStyle(Color.frText)
                }
                if let overview = details.overview, !overview.isEmpty {
                    Text(overview)
                        .frFont(.body)
                        .foregroundStyle(Color.frTextSecondary)
                }
                if let director = details.director {
                    Text("Directed by \(director)")
                        .frFont(.label)
                        .foregroundStyle(Color.frText)
                }
            }
            .padding(.horizontal, 4)
            .fixedSize(horizontal: false, vertical: true)
        }
        if !details.cast.isEmpty {
            SectionHeader("Cast")
            ScrollView(.horizontal) {
                LazyHStack(alignment: .top, spacing: 12) {
                    ForEach(details.cast.prefix(12)) { member in
                        VStack(spacing: 6) {
                            Avatar(
                                name: member.name,
                                imageURL: TMDbImage.posterURL(member.profileURL, size: .w185)?.absoluteString,
                                size: .extraLarge
                            )
                            Text(member.name)
                                .frFont(.meta)
                                .foregroundStyle(Color.frText)
                            if let character = member.character, !character.isEmpty {
                                Text(character)
                                    .frFont(.caption)
                                    .foregroundStyle(Color.frTextSecondary)
                            }
                        }
                        .lineLimit(2)
                        .multilineTextAlignment(.center)
                        .frame(width: 84)
                        .accessibilityElement(children: .combine)
                    }
                }
            }
            .scrollIndicators(.hidden)
            .frCarouselBleed()
        }
        FRRowGroup(separatorInset: FRMetrics.plainSeparatorInset) {
            if let page = details.rottenTomatoesPageURL {
                externalLink("View on Rotten Tomatoes", to: page)
            } else if let search = details.rottenTomatoesSearchURL {
                externalLink("Search Rotten Tomatoes", to: search)
            }
            if let imdb = details.imdbURL {
                externalLink("View on IMDb", to: imdb)
            }
        }
        .padding(.top, FRMetrics.sectionSpacing)
    }

    private func externalLink(_ label: LocalizedStringKey, to url: URL) -> some View {
        Link(destination: url) {
            HStack {
                Text(label)
                    .frFont(.rowLabel)
                    .foregroundStyle(Color.frGold)
                Spacer()
                Image(systemName: "arrow.up.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color.frTextMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, FRMetrics.rowPadding)
            .frame(minHeight: 48)
            .contentShape(Rectangle())
        }
        .buttonStyle(.frRow)
    }

    private var hasOverview: Bool {
        !(details.overview ?? "").isEmpty || !(details.tagline ?? "").isEmpty || details.director != nil
    }
}
