import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// The Draft tab (F-08, F-09): the setup room, the live snake draft, or the
/// counterpick round, by the season's saved phase.
struct DraftView: View {
    @Environment(\.leagueSelection) private var selection

    var body: some View {
        if let selection {
            DraftRoomView(selection: selection)
                .id(selection.season.id)
        }
    }
}

/// Owns the room model for one season and keeps it current.
private struct DraftRoomView: View {
    let selection: LeagueSelection

    @Environment(AppEnvironment.self) private var environment
    @Environment(WishlistStore.self) private var wishlist
    @Environment(\.scenePhase) private var scenePhase
    @State private var model: DraftRoomModel?

    var body: some View {
        Group {
            if let model {
                DraftRoomContent(model: model)
                    .task { await model.watchChanges() }
                    .task(id: scenePhase == .active) {
                        guard scenePhase == .active else { return }
                        await model.reconcileLoop()
                    }
                    .refreshOnForeground { await model.refresh() }
            } else {
                DraftRoomSkeleton(league: selection.season)
            }
        }
        .background(Color.frBackground)
        .task {
            guard model == nil else { return }
            let model = DraftRoomModel(
                selection: selection,
                leagues: environment.leagues,
                lifecycle: environment.leagueLifecycle,
                draft: environment.draft,
                changeFeed: environment.changeFeed,
                picker: DraftMoviePickerModel(movies: environment.movies, wishlist: wishlist, seasonYear: selection.season.seasonYear)
            )
            self.model = model
            await model.refresh()
        }
    }
}

/// The room's screen for whatever phase the latest read shows. Screenshot
/// scenes render this directly with a seeded model.
struct DraftRoomContent: View {
    let model: DraftRoomModel

    var body: some View {
        switch model.state {
        case .idle, .loading:
            DraftRoomSkeleton(league: model.selection.season)
        case .failed(let message):
            FRPage {
                DraftHeader(model: model)
                ErrorStateView(title: "Draft didn't load", message: message, layout: .card) {
                    Task { await model.refresh() }
                }
            }
        case .empty:
            EmptyView()
        case .loaded(let snapshot):
            DraftRoomLayout(model: model, snapshot: snapshot)
                .frHaptic(.pickSaved, trigger: model.savedPickCount)
                .frHaptic(.leagueMilestone, trigger: model.startedDraftCount)
                // A light tap when this user goes on the clock.
                .frHaptic(.yourTurn, trigger: model.myTurn?.overallPick) { _, new in new != nil }
        }
    }
}

/// The loaded room. During the live draft on a page wide enough for two
/// `FRMetrics.minColumnWidth` columns (the open iPhone Duo in the book pose),
/// the board and the movie picker sit side by side, each scrolling on its
/// own (Duo plan P3). Everywhere else, and in every other phase, it is one
/// column with the picker in a sheet.
private struct DraftRoomLayout: View {
    let model: DraftRoomModel
    let snapshot: DraftSnapshot

    @Environment(ShellRouter.self) private var router
    /// `FRPage`'s two-column rule, from the size class and the width offered,
    /// never the device: Split View and the upright open Duo are regular but
    /// too narrow, so they stay single.
    @State private var pageSplits = false

    private var isSideBySide: Bool {
        pageSplits
            && snapshot.league.status == .drafting
            && snapshot.currentDraftTurn != nil
            && model.picker != nil
    }

    var body: some View {
        let moment = model.pickMoment
        arrangement
            .onPageSplitChange { pageSplits = $0 }
            // The pane shows what the sheet did (one picker model), so the sheet goes.
            .onChange(of: isSideBySide, initial: true) { _, beside in
                if beside, case .draftMoviePicker = router.sheet { router.dismissSheet() }
            }
            .environment(\.draftPickMoment, moment)
            .overlayPreferenceValue(FRTravelAnchors.self) { anchors in
                DraftPickTravelOverlay(moment: moment, anchors: anchors)
            }
            // A tap anywhere during the moment ends it; the tap still goes through.
            .simultaneousGesture(TapGesture().onEnded { moment.cutShort() })
    }

    /// The page sits in the same container whether or not the pane is beside
    /// it; only the pane comes and goes. Swapping containers would rebuild the
    /// page's scroll view, so folding or unfolding the Duo would throw the
    /// board back to the top.
    @ViewBuilder
    private var arrangement: some View {
        if #available(iOS 27.1, *) {
            // Apple's two-part layout: it respects the fold. Never inside a
            // scroll view; each part scrolls itself. An empty secondary still
            // keeps its share, so with no pane the page claims all of it.
            ArrangementView {
                page.splitArrangementLayoutRatio(isSideBySide ? nil : 1)
            } secondary: {
                if isSideBySide { pane }
            }
            .arrangementViewStyle(.split.axes(.horizontal))
        } else {
            HStack(spacing: 0) {
                page
                if isSideBySide { pane }
            }
        }
    }

    private var pane: some View {
        DraftMoviePickerView(room: model, presentation: .pane)
    }

    private var page: some View {
        FRPage {
            DraftHeader(model: model)
            DraftConnectionNotice(model: model)
            // Before the draft only: mid-draft it would push the board down.
            if snapshot.league.status == .setup { PushPromptCard() }
            switch snapshot.league.status {
            case .setup:
                DraftSetupSection(model: model, snapshot: snapshot)
            case .drafting:
                LiveDraftSection(model: model, snapshot: snapshot, pickerIsBeside: isSideBySide)
            case .counterpicking:
                CounterpickRoundSection(model: model, snapshot: snapshot)
            case .active, .completed, .unknown:
                DraftRecordSection(snapshot: snapshot, userID: model.userID)
            }
        }
        .refreshable { await model.refresh() }
    }
}

/// The room while its first read loads: the header (known from the season
/// already), the turn card and the board's first picks.
private struct DraftRoomSkeleton: View {
    let league: League?
    var showsTurnCard = true

    var body: some View {
        FRPage {
            if let league {
                ScreenHeader(
                    "Draft",
                    eyebrow: "\(league.name) · \(String(league.seasonYear)) Season",
                    status: league.status
                )
            }
            LoadingPlaceholder(label: "Loading the draft…") {
                if showsTurnCard {
                    SkeletonCard(spacing: 14) {
                        HStack(alignment: .top, spacing: 12) {
                            SkeletonBlock(width: 44, height: 44, cornerRadius: 12)
                            VStack(alignment: .leading, spacing: 2) {
                                SkeletonText(.cardTitle, width: 170)
                                SkeletonText(.meta, width: 110)
                            }
                        }
                        SkeletonBlock(height: 44, cornerRadius: 22)
                    }
                }
                SkeletonSectionHeader(width: 96)
                SkeletonRowGroup(count: 5)
            }
        }
        .scrollDisabled(true)
    }
}

/// "Office Movie Club · 2027 Season", "Draft", the phase badge and the
/// connection indicator once the draft is under way.
private struct DraftHeader: View {
    let model: DraftRoomModel

    var body: some View {
        let league = model.snapshot?.league ?? model.selection.season
        ScreenHeader(
            "Draft",
            eyebrow: "\(league.name) · \(String(league.seasonYear)) Season",
            subtitle: subtitle(league),
            status: league.status
        ) {
            if model.isLive {
                ConnectionStatusIndicator(status: model.connection)
            }
        }
    }

    private func subtitle(_ league: League) -> String? {
        guard let snapshot = model.snapshot else { return nil }
        switch league.status {
        case .setup:
            return "\(snapshot.teamCount) of \(league.maxParticipants) joined"
        case .counterpicking:
            let round = snapshot.currentCounterpickTurn?.round ?? snapshot.counterpickRounds
            return "Round \(round) of \(snapshot.counterpickRounds) · reverse snake"
        default:
            return nil
        }
    }
}

/// The reconnecting/offline banner and a failed refresh over older data. A
/// live connection needs no banner; the header dot says it.
private struct DraftConnectionNotice: View {
    let model: DraftRoomModel

    var body: some View {
        if model.isLive, model.connection == .offline || model.connection == .reconnecting {
            ConnectionStatusBanner(status: model.connection, message: "Showing last saved draft.")
        } else if model.isLive, model.connection == .periodicUpdates {
            ConnectionStatusBanner(status: .periodicUpdates)
        }
        if let message = model.refreshError, model.connection != .offline {
            InlineBanner(
                tone: .warning,
                title: "Couldn't refresh the draft",
                message: message,
                systemImage: "exclamationmark.triangle",
                actionTitle: "Try Again"
            ) {
                Task { await model.refresh() }
            }
        }
    }
}

/// The open turn: "You're on the clock" with the action, or who's picking,
/// plus the next few teams.
struct DraftTurnCard<Action: View>: View {
    let turn: DraftTurn?
    let totalPicks: Int
    let upNext: [DraftTurn]
    let userID: UserID
    /// "scores inverted" for the counterpick round.
    var detail: String?
    /// Offline: picks wait until the connection is back (V2DraftOffline).
    var isPaused = false
    @ViewBuilder let action: () -> Action

    var body: some View {
        let isMine = turn?.isMine(userID) ?? false
        FRCard(tone: isMine ? .success : nil) {
            VStack(alignment: .leading, spacing: 14) {
                if let turn {
                    HStack(alignment: .top, spacing: 12) {
                        Avatar(name: turn.participant.teamName, imageURL: turn.participant.team?.avatarURL, size: .large, corners: .rounded)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(title(turn, isMine: isMine))
                                .frFont(.cardTitle)
                                .foregroundStyle(Color.frText)
                            Text(progress(turn))
                                .frFont(.meta)
                                .foregroundStyle(Color.frTextSecondary)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        if isPaused {
                            FRBadge("Paused", tone: .warning, systemImage: "pause.fill")
                        }
                    }
                    .accessibilityElement(children: .combine)
                    if !upNext.isEmpty {
                        UpNextRow(turns: upNext, userID: userID)
                    }
                    action()
                } else {
                    Text("Waiting for the commissioner")
                        .frFont(.cardTitle)
                        .foregroundStyle(Color.frText)
                }
            }
        }
    }

    private func title(_ turn: DraftTurn, isMine: Bool) -> String {
        switch (turn.kind, isMine) {
        case (.draft, true): "You're on the clock"
        case (.counterpick, true): "Your counterpick"
        case (.draft, false): "\(turn.participant.teamName) is on the clock"
        case (.counterpick, false): "\(turn.participant.teamName) is counterpicking"
        }
    }

    private func progress(_ turn: DraftTurn) -> String {
        var parts = turn.kind == .draft
            ? ["Round \(turn.round) · Pick \(turn.overallPick) of \(totalPicks)"]
            : ["Pick \(turn.overallPick) of \(totalPicks)"]
        if let detail { parts.append(detail) }
        return parts.joined(separator: " · ")
    }
}

private struct UpNextRow: View {
    let turns: [DraftTurn]
    let userID: UserID

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        // The snake's back-to-back turns read "Bob ×2", not "Bob, Bob".
        let runs = turns.collapsedRuns()
        // At accessibility sizes the names stack instead of truncating.
        let layout = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 10))
        layout {
            Text("Up next")
                .frFont(.label)
                .foregroundStyle(Color.frTextSecondary)
            ForEach(runs, id: \.turn.overallPick) { run in
                HStack(spacing: 6) {
                    Avatar(name: run.turn.participant.teamName, imageURL: run.turn.participant.team?.avatarURL, size: .small)
                    Text(run.count > 1 ? "\(name(run.turn)) ×\(run.count)" : name(run.turn))
                        .frFont(.label)
                        .foregroundStyle(Color.frText)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 0)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("Up next: " + runs.map(spoken).joined(separator: ", "))
    }

    private func name(_ turn: DraftTurn) -> String {
        turn.isMine(userID) ? "You" : turn.participant.firstName
    }

    /// "Bob, twice" for VoiceOver.
    private func spoken(_ run: DraftTurnRun) -> String {
        switch run.count {
        case 1: name(run.turn)
        case 2: "\(name(run.turn)), twice"
        default: "\(name(run.turn)), \(run.count) times"
        }
    }
}

extension LeagueMember {
    /// "Bob" for "Bob Nolan": the short name the queue and picker rows use.
    var firstName: String {
        displayName.split(separator: " ").first.map(String.init) ?? displayName
    }
}

/// The lost-response and refused-pick states (V2DraftOffline).
struct DraftSubmissionNotice: View {
    let model: DraftRoomModel

    var body: some View {
        switch model.submissionStatus {
        case .uncertain:
            InlineBanner(
                tone: .warning,
                title: "Couldn't confirm your pick",
                message: "\(model.pendingAttempt?.title ?? "Your pick") · checking the draft first",
                systemImage: "questionmark.circle",
                actionTitle: "Retry Safely",
                actionPlacement: .below
            ) {
                Task { await model.retryPendingAttempt() }
            }
        case .failed(let message):
            InlineBanner(
                tone: .error,
                title: "Pick not saved",
                message: message,
                systemImage: "exclamationmark.triangle",
                actionTitle: "Dismiss"
            ) {
                model.clearSubmissionError()
            }
        case .idle, .submitting:
            EmptyView()
        }
    }
}

/// After the draft: the picks as a read-only record (V2DraftOffline "Read-only").
private struct DraftRecordSection: View {
    let snapshot: DraftSnapshot
    let userID: UserID

    var body: some View {
        Label(
            snapshot.league.status == .completed
                ? "Read-only. Season complete; the draft is a record now."
                : "Read-only. The draft is over; this is the record of every pick.",
            systemImage: "lock.fill"
        )
        .frFont(.meta)
        .foregroundStyle(Color.frTextSecondary)
        .frame(maxWidth: .infinity, alignment: .leading)
        DraftBoardList(snapshot: snapshot, userID: userID)
    }
}

/// Draft results, pushed from the league menu once the season is active.
struct DraftResultsView: View {
    @Environment(\.leagueSelection) private var selection
    @Environment(AppEnvironment.self) private var environment
    @State private var model: DraftRoomModel?

    var body: some View {
        Group {
            if let model, let snapshot = model.snapshot {
                FRPage {
                    DraftBoardList(snapshot: snapshot, userID: model.userID)
                }
                .refreshable { await model.refresh() }
            } else if let message = model?.state.errorMessage {
                ErrorStateView(title: "Draft didn't load", message: message) {
                    Task { await model?.refresh() }
                }
            } else {
                DraftRoomSkeleton(league: nil, showsTurnCard: false)
            }
        }
        .background(Color.frBackground)
        .navigationTitle("Draft Results")
        .navigationBarTitleDisplayMode(.inline)
        .task {
            guard model == nil, let selection else { return }
            let model = DraftRoomModel(
                selection: selection,
                leagues: environment.leagues,
                lifecycle: environment.leagueLifecycle,
                draft: environment.draft,
                changeFeed: nil
            )
            self.model = model
            await model.refresh()
        }
    }
}
