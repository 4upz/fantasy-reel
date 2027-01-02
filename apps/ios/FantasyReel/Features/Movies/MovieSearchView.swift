import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// Movie search (F-06): the search tab inside a league, or a pushed screen
/// from the no-league home. Results carry each movie's status in the selected
/// season ("Drafted by …") and a wishlist bookmark; a row opens the movie.
struct MovieSearchView: View {
    /// The league shell's search tab root, which carries the league top bar.
    var isSearchTabRoot = false
    /// Starts with this search (screenshots).
    var initialQuery = ""

    @Environment(AppEnvironment.self) private var environment
    @State private var model: MovieSearchModel?

    var body: some View {
        Group {
            if let model {
                MovieSearchScreen(model: model, isSearchTabRoot: isSearchTabRoot)
            } else {
                Color.frBackground.ignoresSafeArea()
            }
        }
        .onAppear {
            if model == nil {
                let created = MovieSearchModel(movies: environment.movies)
                created.filter.query = initialQuery
                model = created
            }
        }
    }
}

private struct MovieSearchScreen: View {
    let isSearchTabRoot: Bool

    let model: MovieSearchModel
    @Environment(\.leagueSelection) private var selection
    @Environment(WishlistStore.self) private var wishlist
    @Environment(MovieSearchHistory.self) private var history
    @Environment(LeagueResearchStore.self) private var research

    init(model: MovieSearchModel, isSearchTabRoot: Bool) {
        self.model = model
        self.isSearchTabRoot = isSearchTabRoot
    }

    var body: some View {
        @Bindable var model = model
        // One reading-width column on a wide page; side-by-side results and
        // movie is Duo phase 2 (2C).
        FRPage {
            if isSearchTabRoot {
                ScreenHeader("Movies", eyebrow: selection?.season.name)
            }
            YearFilterMenu(year: $model.filter.year)
            WishlistFailureBanner()
            content
        }
        .frAnimation(.change, value: wishlist.failure)
        .scrollDismissesKeyboard(.immediately)
        .modifier(SearchChrome(isSearchTabRoot: isSearchTabRoot && selection != nil, query: $model.filter.query))
        .onSubmit(of: .search) {
            history.record(model.filter.query)
            Task { await model.submit() }
        }
        .task(id: model.filter) { await model.run() }
        .task(id: selection?.season.id) {
            if let selection { await research.load(selection) }
        }
        .refreshable {
            if let selection { await research.load(selection, force: true) }
            if model.normalizedQuery != nil { await model.submit() } else { await wishlist.load() }
        }
    }

    private var holdings: LeagueHoldingsIndex { research.holdings(in: selection?.season.id) }

    private func status(of movie: MovieSearchResult) -> LeagueMovieStatus? {
        selection.map { holdings.status(of: movie.tmdbID, releaseDate: movie.releaseDate, in: $0.season) }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .idle:
            SearchIdleContent { query in
                model.filter.query = query
                history.record(query)
            }
        case .searching:
            LoadingPlaceholder(label: "Searching…") {
                SkeletonSectionHeader(width: 80)
                SkeletonRowGroup(count: 6, trailing: .symbol)
            }
        case .noResults:
            EmptyStateView(
                title: "No movies found",
                message: noResultsMessage,
                systemImage: "magnifyingglass"
            )
            .padding(.top, 24)
        case .failed(let message):
            ErrorStateView(title: "Search didn't finish", message: message, layout: .card) {
                Task { await model.submit() }
            }
        case .results:
            results
        }
    }

    private var noResultsMessage: String {
        let query = model.shownQuery.map { "“\($0)”" } ?? "that search"
        if let year = model.filter.year {
            return "Nothing matches \(query) in \(String(year)). Try another year or check the spelling."
        }
        return "Nothing matches \(query). Check the spelling or try a shorter title."
    }

    private var results: some View {
        VStack(alignment: .leading, spacing: FRMetrics.sectionSpacing) {
            SectionHeader("Results", detail: resultCount)
            LazyRowGroup(items: model.results) { movie in
                ResearchMovieRow(
                    title: movie.title,
                    posterURL: movie.posterURL,
                    detail: MovieMetaText.release(movie.releaseDate),
                    status: status(of: movie),
                    candidate: WishlistCandidate(movie)
                )
                .onAppear {
                    if movie.id == model.results.last?.id { Task { await model.loadMore() } }
                }
            }
            loadMoreFooter
            TMDbAttribution()
        }
    }

    private var resultCount: String {
        let shown = model.results.count
        return model.hasMore ? "\(shown) of \(max(shown, model.totalResults))" : "\(shown)"
    }

    @ViewBuilder
    private var loadMoreFooter: some View {
        if model.isLoadingMore {
            LoadingView(label: "Loading more…", rows: 2, trailing: .symbol)
        } else if let error = model.loadMoreError {
            InlineBanner(tone: .error, title: "Couldn't load more", message: error, actionTitle: "Retry") {
                Task { await model.loadMore() }
            }
        } else if model.hasMore {
            Button("Load More") {
                Task { await model.loadMore() }
            }
            .buttonStyle(.fr(.neutral, size: .medium))
        }
    }
}

/// The search field and navigation chrome: the league top bar on the search
/// tab, a plain titled bar when pushed from the no-league home.
private struct SearchChrome: ViewModifier {
    let isSearchTabRoot: Bool
    @Binding var query: String

    func body(content: Content) -> some View {
        if isSearchTabRoot {
            content
                .leagueTopBar()
                .searchable(text: $query, prompt: "Search movies")
        } else {
            content
                .navigationTitle("Movies")
                .navigationBarTitleDisplayMode(.large)
                .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search movies")
        }
    }
}

/// The year filter: any year (default) or one release year, as on the web.
private struct YearFilterMenu: View {
    @Binding var year: Int?

    var body: some View {
        Menu {
            Picker("Release year", selection: $year) {
                Text("Any year").tag(Int?.none)
                ForEach(MovieSearchQuery.yearOptions(), id: \.self) { option in
                    Text(verbatim: String(option)).tag(Int?.some(option))
                }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: "calendar")
                    .accessibilityHidden(true)
                Text(year.map { String($0) } ?? "Any year")
                Image(systemName: "chevron.down")
                    .font(.caption.weight(.semibold))
                    .accessibilityHidden(true)
            }
            .frFont(.label)
            .foregroundStyle(year == nil ? Color.frText : Color.frGold)
            .padding(.horizontal, 14)
            .frame(minHeight: 36)
            .background(year == nil ? Color.frSurface : Color.frGoldTint, in: Capsule())
            .frame(minHeight: FRMetrics.minTapTarget)
            .contentShape(Rectangle())
        }
        .accessibilityLabel("Release year")
        .accessibilityValue(year.map { String($0) } ?? "Any year")
    }
}

/// Before a search: recent searches and the person's wishlist.
private struct SearchIdleContent: View {
    let searchAgain: (String) -> Void

    @Environment(MovieSearchHistory.self) private var history
    @Environment(WishlistStore.self) private var wishlist
    @Environment(ShellRouter.self) private var router

    var body: some View {
        VStack(alignment: .leading, spacing: FRMetrics.sectionSpacing) {
            if !history.queries.isEmpty {
                SectionHeader("Recent searches", actionTitle: "Clear") { history.clear() }
                RecentSearchChips(searchAgain: searchAgain)
            }
            if !wishlist.movies.isEmpty {
                SectionHeader("Your wishlist", actionTitle: "See all") { router.presentMenu(.wishlist) }
                WishlistPosters(movies: Array(wishlist.movies.prefix(12)))
                TMDbAttribution()
            } else if history.queries.isEmpty {
                EmptyStateView(
                    title: "Find a movie",
                    message: "Search by title to see its release date, franchise track record and who has it in your league. Bookmark movies to keep them on your wishlist.",
                    systemImage: "film.stack"
                )
                .padding(.top, 24)
            }
        }
        .task {
            await wishlist.loadIfNeeded()
        }
    }
}

private struct RecentSearchChips: View {
    let searchAgain: (String) -> Void

    @Environment(MovieSearchHistory.self) private var history

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(history.queries, id: \.self) { query in
                    RecentChip(query: query) { searchAgain(query) }
                }
            }
        }
        .scrollIndicators(.hidden)
        .frCarouselBleed()
    }
}

private struct RecentChip: View {
    let query: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(query, systemImage: "clock")
                .frFont(.label)
                .foregroundStyle(Color.frText)
                .lineLimit(1)
                .padding(.horizontal, 14)
                .frame(minHeight: 36)
                .background(Color.frSurface, in: Capsule())
                .frame(minHeight: FRMetrics.minTapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Search again for \(query)")
    }
}

/// Wishlist posters: a carousel on a phone-width column, and a grid with an
/// even number of columns once four or more posters fit across (the iPhone
/// Duo's open screen, held either way). Decided from the width given, not the
/// size class, so it is right in any pose, in Split View and in a sheet.
private struct WishlistPosters: View {
    let movies: [WishlistedMovie]

    @State private var grid: PosterGrid.Shape?

    var body: some View {
        Group {
            if let grid {
                // Two rows keep it a preview; "See all" opens the rest.
                PosterGrid(movies: Array(movies.prefix(grid.columns * 2)), shape: grid)
            } else {
                WishlistCarousel(movies: movies)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: PosterGrid.Shape?.self) { geometry in
            PosterGrid.Shape(fitting: geometry.size.width)
        } action: { grid = $0 }
    }
}

/// Poster cards in rows that fill the column: an even number of columns
/// (as many as fit at the carousel's card width, rounded down), with the
/// cards widened a little so the last one meets the column's edge.
private struct PosterGrid: View {
    struct Shape: Equatable {
        let columns: Int
        let cardWidth: CGFloat

        /// `nil` below four columns: a phone keeps the carousel. The reading
        /// width (640pt) fits five cards, so it gets four, each ~151pt wide.
        init?(fitting width: CGFloat) {
            let fitting = Int((width + PosterCard.spacing) / (PosterCard.size.width + PosterCard.spacing))
            let columns = fitting - fitting % 2
            guard columns >= 4 else { return nil }
            self.columns = columns
            cardWidth = ((width - PosterCard.spacing * CGFloat(columns - 1)) / CGFloat(columns)).rounded(.down)
        }
    }

    let movies: [WishlistedMovie]
    let shape: Shape

    var body: some View {
        LazyVGrid(
            columns: Array(repeating: GridItem(.fixed(shape.cardWidth), spacing: PosterCard.spacing), count: shape.columns),
            alignment: .leading,
            spacing: 16
        ) {
            ForEach(movies) { movie in
                PosterCard(
                    title: movie.title, posterURL: movie.posterURL, candidate: WishlistCandidate(movie),
                    showsBookmark: false, width: shape.cardWidth
                )
            }
        }
    }
}

/// A row of poster cards (title and release under each, bookmark on top).
private struct WishlistCarousel: View {
    let movies: [WishlistedMovie]

    var body: some View {
        ScrollView(.horizontal) {
            LazyHStack(alignment: .top, spacing: PosterCard.spacing) {
                ForEach(movies) { movie in
                    // Every card here is saved; a bookmark on each would only
                    // invite an accidental removal.
                    PosterCard(title: movie.title, posterURL: movie.posterURL, candidate: WishlistCandidate(movie), showsBookmark: false)
                }
            }
        }
        .scrollIndicators(.hidden)
        .frCarouselBleed()
    }
}

struct PosterCard: View {
    nonisolated static let size = CGSize(width: 110, height: 165)
    /// Between cards in a carousel or grid.
    nonisolated static let spacing: CGFloat = 12

    let title: String
    let posterURL: String?
    var subtitle: String?
    let candidate: WishlistCandidate
    var showsBookmark = true
    /// Wider than `size` only in a grid that fills its column; the poster
    /// keeps its 2:3 shape.
    var width = PosterCard.size.width

    var body: some View {
        LeagueLink(route: .movie(candidate.tmdbID)) {
            VStack(alignment: .leading, spacing: 6) {
                PosterImage(posterURL: posterURL, title: title, size: CGSize(width: width, height: width * 1.5), cornerRadius: 14, zoomSource: candidate.tmdbID)
                Text(title)
                    .frFont(.label)
                    .foregroundStyle(Color.frText)
                    .lineLimit(2, reservesSpace: true)
                if let subtitle {
                    Text(subtitle)
                        .frFont(.meta)
                        .foregroundStyle(Color.frTextSecondary)
                        .lineLimit(1)
                }
            }
            .frame(width: width, alignment: .leading)
            .contentShape(Rectangle())
            .accessibilityElement(children: .combine)
        }
        .buttonStyle(.plain)
        .overlay(alignment: .topTrailing) {
            if showsBookmark {
                WishlistToggleButton(candidate: candidate, style: .overlay)
            }
        }
    }
}
