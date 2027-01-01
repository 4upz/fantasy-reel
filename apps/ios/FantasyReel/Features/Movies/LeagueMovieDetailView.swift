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

    @Environment(\.leagueSelection) private var tabSelection
    @Environment(LeagueDirectoryStore.self) private var directory
    @Environment(LeagueResearchStore.self) private var research
    @Environment(WishlistStore.self) private var wishlist
    @Environment(\.projectionStore) private var projections

    /// The menu sheet has no league in its environment; fall back to the
    /// season the app is showing.
    private var selection: LeagueSelection? { tabSelection ?? directory.selection }

    var body: some View {
        LoadStateView(model.state, loadingLabel: "Loading movie…", emptyTitle: "Movie not found", retry: reload) { details in
            // A detail page reads top to bottom: one reading-width column.
            FRPage {
                MovieHeader(details: details)
                WishlistFailureBanner(tmdbIDs: [model.tmdbID])
                if let error = model.leagueError {
                    InlineBanner(tone: .warning, title: "Some details are missing", message: error, actionTitle: "Retry", action: reload)
                }
                // Our row's date is what the server's release gate uses.
                let releaseDate = model.holding?.releaseDate ?? model.movie?.releaseDate ?? details.releaseDate
                ScoreCard(
                    releaseDate: releaseDate,
                    movie: model.movie,
                    holding: model.holding,
                    season: selection?.season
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
            .frAnimation(.change, value: wishlist.failure)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                geometry.contentOffset.y + geometry.contentInsets.top > Self.headerHeight
            } action: { _, scrolledPast in
                withAnimation(.easeInOut(duration: 0.2)) { showsBarTitle = scrolledPast }
            }
            .refreshable { await refresh() }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    WishlistToggleButton(candidate: WishlistCandidate(details), style: .toolbar)
                }
            }
        }
        .background(Color.frBackground)
        .navigationTitle(model.state.value?.title ?? "Movie")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            // The header draws the title; the bar fades it in once the
            // header scrolls away, as App Store detail pages do.
            ToolbarItem(placement: .principal) {
                Text(model.state.value?.title ?? "")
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
    }

    /// Roughly where the header's title passes under the bar.
    private static let headerHeight: CGFloat = 120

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

// MARK: - Header

private struct MovieHeader: View {
    let details: MovieDetails

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // At accessibility sizes the title gets the full width under the poster.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 16))
            : AnyLayout(HStackLayout(alignment: .bottom, spacing: 16))
        layout {
            PosterImage(posterURL: details.posterURL, title: details.title, size: CGSize(width: 96, height: 144), cornerRadius: 12)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
                Text(details.title)
                    .frFont(.pageTitle)
                    .foregroundStyle(Color.frText)
                    .accessibilityAddTraits(.isHeader)
                    .fixedSize(horizontal: false, vertical: true)
                if let facts = facts {
                    Text(facts)
                        .frFont(.label)
                        .foregroundStyle(Color.frTextSecondary)
                        .accessibilityLabel(spokenFacts ?? facts)
                }
                if !details.genres.isEmpty {
                    Text(details.genres.prefix(3).map(\.name).joined(separator: " · "))
                        .frFont(.label)
                        .foregroundStyle(Color.frTextSecondary)
                }
                Label(MovieFacts.releaseLine(details.releaseDate), systemImage: "calendar")
                    .frFont(.label)
                    .foregroundStyle(Color.frTextSecondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.top, 8)
    }

    private var facts: String? {
        let parts = [MovieFacts.year(details.releaseDate), MovieFacts.runtime(details.runtime)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    private var spokenFacts: String? {
        let parts = [MovieFacts.year(details.releaseDate), MovieFacts.spokenRuntime(details.runtime)].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: ", ")
    }
}

// MARK: - Score

/// The Tomatometer of record and what it's worth here. A holding's points
/// already follow the season's rule; a raw `movies` row gets the rule applied.
private struct ScoreCard: View {
    let releaseDate: DateOnly?
    let movie: Movie?
    let holding: TeamHolding?
    let season: League?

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
        FRCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(alignment: .firstTextBaseline) {
                    Text("Rotten Tomatoes")
                        .frFont(.label)
                        .foregroundStyle(Color.frTextSecondary)
                    Spacer()
                    if preRelease {
                        FRBadge("Pre-release", tone: .info)
                    } else if points == nil {
                        FRBadge("Pending", tone: .neutral)
                    }
                }
                HStack(alignment: .firstTextBaseline) {
                    Text(rtScore.map { FranchiseText.tomatometer($0) } ?? "--")
                        .frFont(.numberHero)
                        .foregroundStyle(preRelease ? Color.frTextSecondary : Color.frText)
                        .accessibilityLabel(rtScore.map { "Critic score \(FranchiseText.tomatometer($0))" } ?? "No critic score yet")
                    Spacer()
                    PointsTrail(points: points, preRelease: preRelease, caption: preRelease ? "at release" : "points", valueRole: .numberLarge, columnWidth: nil)
                }
                FRHairline()
                Text(note)
                    .frFont(.bodySmall)
                    .foregroundStyle(Color.frTextSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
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
                            meta: [MovieFacts.year(film.releaseDate), "Earlier film in the series"].compactMap { $0 }.joined(separator: " · "),
                            posterURL: film.posterURL,
                            accessibilityLabel: "\(film.title), \(MovieFacts.year(film.releaseDate) ?? "earlier film"), critic score \(FranchiseText.tomatometer(film.rtScore))"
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

/// Prior films' Tomatometers in release order against the 60% break-even.
/// The rows below carry the same numbers for VoiceOver.
private struct FranchiseChart: View {
    let films: [FranchiseFilm]

    var body: some View {
        Chart {
            RuleMark(y: .value("Break-even", FranchiseText.breakEven))
                .foregroundStyle(Color.frTextSecondary)
                .lineStyle(StrokeStyle(lineWidth: 1, dash: [4, 3]))
                .annotation(position: .top, alignment: .leading) {
                    Text("60% break-even")
                        .frFont(.caption)
                        .foregroundStyle(Color.frTextSecondary)
                }
            ForEach(Array(films.enumerated()), id: \.element.id) { index, film in
                LineMark(x: .value("Film", index + 1), y: .value("Critic score", film.rtScore ?? 0))
                    .foregroundStyle(Color.frGold)
                PointMark(x: .value("Film", index + 1), y: .value("Critic score", film.rtScore ?? 0))
                    .foregroundStyle((film.rtScore ?? 0) >= FranchiseText.breakEven ? Color.frGold : Color.frCrimson)
            }
        }
        .chartYScale(domain: 0...100)
        .chartXScale(domain: 0.5...(Double(films.count) + 0.5))
        .chartXAxis(.hidden)
        .chartYAxis {
            AxisMarks(values: [0, 50, 100]) { value in
                AxisGridLine().foregroundStyle(Color.frSeparator)
                AxisValueLabel {
                    if let number = value.as(Double.self) { Text("\(Int(number))%").frFont(.caption) }
                }
            }
        }
        .frame(height: 140)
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
