import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// The draft's movie picker (V2MoviePicker), presented as a large sheet over
/// the draft room. Anyone can browse; Pick is live only on your own turn and
/// always asks to confirm.
struct DraftMoviePickerSheet: View {
    let room: DraftRoomModel

    var body: some View {
        NavigationStack {
            DraftMoviePickerView(room: room, presentation: .sheet)
                .navigationDestination(for: LeagueRoute.self) { route in
                    LeagueDestinationView(route: route)
                }
        }
        .frZoomNamespace()
        .environment(\.leagueSelection, room.selection)
        .presentationDetents([.large])
    }
}

/// The picker's list, in the sheet or beside the board (the open iPhone Duo,
/// `DraftRoomLayout`). Both read the room's one `DraftMoviePickerModel`, so
/// opening or closing the Duo keeps the search, tab, filters and results.
struct DraftMoviePickerView: View {
    enum Presentation {
        /// A sheet with its own navigation bar, search field and Close.
        case sheet
        /// The right-hand pane of the side-by-side room: its own title, filter
        /// button and search field, no Close. Movie links push on the tab.
        case pane
    }

    let room: DraftRoomModel
    let presentation: Presentation

    @Environment(ShellRouter.self) private var router
    @Environment(\.projectionStore) private var projections
    @Environment(WishlistStore.self) private var wishlist
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var pendingPick: MovieSearchResult?

    var body: some View {
        Group {
            if let picker = room.picker {
                switch presentation {
                case .sheet: sheet(picker)
                case .pane: pane(picker)
                }
            }
        }
        .frHaptic(.pickPressed, trigger: room.pickMoment.token)
        .confirmationDialog(
            pendingPick.map { "Draft \($0.title)?" } ?? "",
            isPresented: Binding(get: { pendingPick != nil }, set: { if !$0 { pendingPick = nil } }),
            titleVisibility: .visible,
            presenting: pendingPick
        ) { movie in
            Button("Pick") { pick(movie) }
            Button("Cancel", role: .cancel) {}
        } message: { movie in
            Text(confirmationMessage(movie))
        }
    }

    private func sheet(_ picker: DraftMoviePickerModel) -> some View {
        list(picker)
            .searchable(text: Bindable(picker).query, placement: .navigationBarDrawer(displayMode: .always), prompt: "Search movies")
            .background(Color.frSheetBackground)
            .navigationTitle("Choose a Movie")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Close", systemImage: "xmark", role: .close) { router.dismissSheet() }
                }
                if picker.filtersApply {
                    ToolbarItem(placement: .primaryAction) { filterMenu(picker) }
                }
            }
    }

    private func pane(_ picker: DraftMoviePickerModel) -> some View {
        VStack(spacing: 0) {
            VStack(spacing: FRMetrics.sectionSpacing) {
                HStack(spacing: 12) {
                    Text("Choose a Movie")
                        .frFont(.panelTitle)
                        .foregroundStyle(Color.frText)
                        .accessibilityAddTraits(.isHeader)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if picker.filtersApply {
                        filterMenu(picker)
                            .font(.title3)
                            .foregroundStyle(Color.frGold)
                            .frame(width: FRMetrics.minTapTarget, height: FRMetrics.minTapTarget)
                            .background(Color.frElevated, in: Circle())
                    }
                }
                .frame(minHeight: FRMetrics.minTapTarget)
                DraftPickerSearchField(text: Bindable(picker).query)
            }
            .padding(.horizontal, FRMetrics.pageMargin)
            .padding(.vertical, 8)
            .frReadableColumn()
            list(picker)
        }
        .background(Color.frBackground)
    }

    private func filterMenu(_ picker: DraftMoviePickerModel) -> some View {
        DraftCatalogFilterMenu(model: picker, seasonYear: room.selection.season.seasonYear)
    }

    @ViewBuilder
    private func list(_ picker: DraftMoviePickerModel) -> some View {
        ScrollView {
            LazyVStack(spacing: FRMetrics.sectionSpacing) {
                turnLine
                DraftSubmissionNotice(model: room)
                WishlistFailureBanner()
                FRSegmentedControl("Movie lists", selection: Bindable(picker).tab, options: CatalogTab.allCases, title: { $0.title })
                results(
                    picker,
                    drafted: room.snapshot?.draftedTMDbIDs ?? [],
                    drafters: room.snapshot?.draftersByTMDbID ?? [:]
                )
                TMDbAttribution()
            }
            .padding(.horizontal, FRMetrics.pageMargin)
            .padding(.bottom, 24)
        }
        // Not an FRPage: the sheet keeps its own background. A sheet on the
        // Duo's open screen can be wider than a phone, so the list takes the
        // same reading width, centered (no effect on a phone).
        .frReadableScrollContent()
        // One reload per settled change; typing waits 300 ms like the web. The
        // model outlives the sheet and the pane, so a reopened picker shows
        // what it had.
        .task(id: picker.reloadKey) { [picker] in
            await picker.reloadIfNeeded(excluding: room.snapshot?.draftedTMDbIDs ?? [])
        }
        // The bookmarks stay disabled until the wishlist has loaded.
        .task { await wishlist.loadIfNeeded() }
        .frAnimation(.change, value: wishlist.failure)
        // Projected scores (Beta) for what's listed, in one batch per page.
        .task(id: picker.movies.map(\.tmdbID)) { projections?.request(picker.movies.map(\.tmdbID)) }
    }

    private func pick(_ movie: MovieSearchResult) {
        let fromSheet = presentation == .sheet
        Task {
            await room.draftWithMoment(movie, fromSheet: fromSheet, reduceMotion: reduceMotion) {
                guard fromSheet, case .draftMoviePicker = router.sheet else { return }
                router.dismissSheet()
                // Land once the sheet is out of the way, on the row beneath it.
                try? await Task.sleep(for: .milliseconds(350))
            }
        }
    }

    @ViewBuilder
    private var turnLine: some View {
        if let turn = room.snapshot?.currentDraftTurn {
            let text = turn.isMine(room.userID)
                ? "Round \(turn.round) · Pick \(turn.overallPick) of \(room.snapshot?.totalDraftPicks ?? 0)"
                : "\(turn.participant.teamName) is on the clock. Research now; you can pick on your turn."
            Text(text)
                .frFont(.meta)
                .foregroundStyle(Color.frTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    /// `drafted` excludes every picked movie; `drafters` only names who
    /// picked it, and skips teams with no active member.
    @ViewBuilder
    private func results(_ model: DraftMoviePickerModel, drafted: Set<TMDbID>, drafters: [TMDbID: LeagueMember]) -> some View {
        switch model.phase {
        case .loading:
            LoadingPlaceholder(label: "Loading movies…") {
                SkeletonText(.label, width: 180).frGlimmer()
                SkeletonRowGroup(count: 6, trailing: .button)
            }
        case .failed(let message):
            ErrorStateView(title: "Couldn't load movies", message: message, layout: .card) {
                Task { await model.reload(excluding: drafted) }
            }
        case .loaded where model.movies.isEmpty:
            EmptyStateView(
                title: model.tab == .wishlist && model.trimmedQuery.isEmpty ? "Your wishlist is empty" : "No movies found",
                message: emptyMessage(model),
                systemImage: model.tab == .wishlist ? "heart" : "film"
            )
        case .loaded:
            let available = model.movies.filter { !drafted.contains($0.tmdbID) }.count
            Text(available == 1 ? "1 available movie loaded" : "\(available) available movies loaded")
                .frFont(.label)
                .foregroundStyle(Color.frTextSecondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            LazyVStack(spacing: 0) {
                ForEach(model.movies) { movie in
                    row(movie, isDrafted: drafted.contains(movie.tmdbID), drafter: drafters[movie.tmdbID])
                        .overlay(alignment: .top) {
                            if movie.id != model.movies.first?.id {
                                Divider().padding(.leading, FRMetrics.separatorInset)
                            }
                        }
                        .onAppear {
                            if movie.id == model.movies.last?.id {
                                Task { await model.loadMore(excluding: drafted) }
                            }
                        }
                }
            }
            .background(Color.frSurface)
            .clipShape(RoundedRectangle(cornerRadius: FRMetrics.cardRadius, style: .continuous))
            if model.isLoadingMore {
                LoadingView(label: "Loading more movies…", rows: 2, trailing: .button)
            } else if let message = model.loadMoreError {
                InlineBanner(tone: .warning, title: "Couldn't load more", message: message, actionTitle: "Try Again") {
                    Task { await model.loadMore(excluding: drafted) }
                }
            } else if model.hasMore {
                Button("Load More") { Task { await model.loadMore(excluding: drafted) } }
                    .buttonStyle(.fr(.neutral, size: .medium))
            }
        }
    }

    /// The link, bookmark and Pick are siblings, so a tap on a control never
    /// pushes the detail and VoiceOver reaches each one.
    private func row(_ movie: MovieSearchResult, isDrafted: Bool, drafter: LeagueMember?) -> some View {
        let date = movie.releaseDate?.formatted(.medium)
        let draftedBy = isDrafted
            ? drafter.map { "Drafted by \($0.userID == room.userID ? "you" : $0.firstName)" } ?? "Drafted"
            : nil
        let meta = [draftedBy, date, isDrafted ? nil : MovieGenre.primaryName(of: movie.genreIDs)]
            .compactMap { $0 }
            .joined(separator: " · ")
        let moment = room.pickMoment
        // Read inside the reader, so a moment phase redraws this row only.
        return DraftPickMomentReader(phase: { moment.phase(forMovie: movie.tmdbID) }) { phase in
            let isSaving = phase?.isSaving == true
            HStack(spacing: 0) {
                NavigationLink(value: LeagueRoute.movie(movie.tmdbID)) {
                    MovieRow(
                        title: movie.title, meta: meta, posterURL: movie.posterURL,
                        accessory: isDrafted ? nil : ProjectionAccessory(projections?.projection(for: movie.tmdbID))?.view,
                        posterTravel: phase?.pickerEnd ?? FRTravelEnd(),
                        zoomSource: movie.tmdbID
                    )
                }
                .buttonStyle(.frRow)
                .accessibilityHint("Shows movie details")
                if !isDrafted {
                    WishlistToggleButton(candidate: WishlistCandidate(movie))
                        // Its tap area reaches over the link's trailing padding and the
                        // blank beside the icon, to leave the title and projection room.
                        .padding(.leading, -(FRMetrics.rowPadding + 10))
                    // Fills gold the moment it's confirmed, before the server answers.
                    Button("Pick") { pendingPick = movie }
                        .buttonStyle(.fr(isSaving ? .primary : .secondary, size: .compact, isLoading: isSaving))
                        .disabled(!room.canSubmit || room.myTurn?.kind != .draft)
                        .accessibilityLabel("Pick \(movie.title)")
                        .padding(.trailing, FRMetrics.rowPadding)
                }
            }
            // The row it left fades while its poster travels to the board.
            .opacity(phase?.fadesRow == true ? 0.45 : 1)
        }
    }

    private func emptyMessage(_ model: DraftMoviePickerModel) -> String {
        if model.tab == .wishlist, model.trimmedQuery.isEmpty {
            return "Add movies from search to see them here."
        }
        if !model.trimmedQuery.isEmpty {
            return "No eligible movie matches “\(model.trimmedQuery)”. Try another title."
        }
        return "No eligible movies for these filters. Try a wider release window or fewer genres."
    }

    private func confirmationMessage(_ movie: MovieSearchResult) -> String {
        guard let turn = room.myTurn else { return "" }
        let date = movie.releaseDate.map { " It releases \($0.formatted(.full))." } ?? ""
        return "This is your round \(turn.round) pick (pick \(turn.overallPick)).\(date)"
    }
}

/// Release window (All tab) and genres, as a menu with checkmarks.
private struct DraftCatalogFilterMenu: View {
    @Bindable var model: DraftMoviePickerModel
    let seasonYear: Int

    var body: some View {
        Menu {
            if model.tab == .all {
                Picker("Release window", selection: $model.window) {
                    ForEach(MovieBrowseRequest.ReleaseWindow.allCases, id: \.self) { window in
                        Text(window.title(seasonYear: seasonYear)).tag(window)
                    }
                }
            }
            Section("Genres") {
                ForEach(MovieGenre.tmdbMovieGenres) { genre in
                    Toggle(genre.name, isOn: Binding(
                        get: { model.genres.contains(genre.id) },
                        set: { isOn in
                            if isOn { model.genres.insert(genre.id) } else { model.genres.remove(genre.id) }
                        }
                    ))
                }
            }
            if model.activeFilterCount > 0 {
                Button("Clear Filters", role: .destructive) {
                    model.genres = []
                    model.window = .year
                }
            }
        } label: {
            Image(systemName: model.activeFilterCount > 0 ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease.circle")
        }
        .accessibilityLabel(model.activeFilterCount > 0 ? "Filters, \(model.activeFilterCount) on" : "Filters")
    }
}

/// The pane's search field (the sheet uses the navigation bar's).
private struct DraftPickerSearchField: View {
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass")
                .foregroundStyle(Color.frTextSecondary)
                .accessibilityHidden(true)
            TextField("Search movies", text: $text)
                .frFont(.input)
                .foregroundStyle(Color.frText)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !text.isEmpty {
                Button("Clear Search", systemImage: "xmark.circle.fill") { text = "" }
                    .labelStyle(.iconOnly)
                    .foregroundStyle(Color.frTextSecondary)
                    .frame(minWidth: FRMetrics.minTapTarget, minHeight: FRMetrics.minTapTarget)
            }
        }
        .padding(.leading, 14)
        .padding(.trailing, text.isEmpty ? 14 : 0)
        .frame(minHeight: FRMetrics.minTapTarget)
        .background(Color.frElevated, in: Capsule())
    }
}
