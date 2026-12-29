import FantasyReelAPI
import FantasyReelCore
import SwiftUI

extension EnvironmentValues {
    /// The signed-in user's profile row, once loaded (display name, avatar).
    @Entry var currentProfile: Profile? = nil
}

/// Everything that exists only while one account is signed in: the league
/// directory, navigation state, the inbox badge, the admin check, and the
/// single sheet.
struct SignedInRootView: View {
    let account: AuthService.Account

    @Environment(AppEnvironment.self) private var environment
    @Environment(SessionStore.self) private var session
    @State private var directory: LeagueDirectoryStore
    @State private var inbox: InboxStore
    @State private var admin: AdminStore
    @State private var wishlist: WishlistStore
    @State private var research: LeagueResearchStore
    @State private var searchHistory = MovieSearchHistory()
    @State private var router = ShellRouter()
    @State private var profiles: ProfileStore

    init(account: AuthService.Account, environment: AppEnvironment) {
        self.account = account
        _directory = State(initialValue: LeagueDirectoryStore(userID: account.id, repository: environment.leagues))
        _inbox = State(initialValue: InboxStore(userID: account.id, repository: environment.notifications))
        _profiles = State(initialValue: ProfileStore(userID: account.id, repository: environment.profiles))
        _admin = State(initialValue: AdminStore(repository: environment.admin))
        _wishlist = State(initialValue: WishlistStore(userID: account.id, repository: environment.wishlists))
        _research = State(initialValue: LeagueResearchStore(leagues: environment.leagues, leagueMovies: environment.leagueMovies))
    }

    var body: some View {
        @Bindable var router = router
        content
            .environment(router)
            .environment(directory)
            .environment(inbox)
            .environment(profiles)
            .environment(\.currentProfile, profiles.profile)
            .environment(admin)
            .environment(wishlist)
            .environment(research)
            .environment(searchHistory)
            .sheet(item: $router.sheet) { sheet in
                ShellSheetView(sheet: sheet)
                    .environment(router)
                    .environment(directory)
                    .environment(inbox)
                    .environment(profiles)
                    .environment(\.currentProfile, profiles.profile)
                    .environment(admin)
                    .environment(wishlist)
                    .environment(research)
                    .environment(searchHistory)
            }
            .alert(
                "Link unavailable",
                isPresented: Binding(
                    get: { router.unavailableLinkMessage != nil },
                    set: { if !$0 { router.unavailableLinkMessage = nil } }
                ),
                actions: { Button("OK", role: .cancel) {} },
                message: { Text(router.unavailableLinkMessage ?? "") }
            )
            .task {
                async let profileLoaded: Void = profiles.refresh()
                async let inboxLoaded: Void = inbox.refresh()
                async let wishlistLoaded: Void = wishlist.load()
                await directory.load()
                // Route a shared link as soon as we know which leagues are visible.
                routePendingLink()
                await profileLoaded
                await inboxLoaded
                await wishlistLoaded
            }
            .onChange(of: session.pendingDeepLink) { routePendingLink() }
            // A link that arrived before a failed load is replayed after Try Again.
            .onChange(of: directory.isReady) { routePendingLink() }
            .onChange(of: directory.selectedSeasonID, initial: true) {
                router.showSeason(directory.selectedSeasonID, defaultTab: directory.selection?.defaultTab ?? .home)
            }
            .onChange(of: directory.selection?.season.status) { oldStatus, newStatus in
                // A phase change swaps the tab set (draft → active). Land on the
                // new phase's default tab rather than a tab that vanished.
                guard oldStatus != nil, oldStatus != newStatus else { return }
                router.phaseDidChange(defaultTab: directory.selection?.defaultTab ?? .home)
            }
            .alert(
                "Discard your changes?",
                isPresented: Binding(
                    get: { router.pendingSheet != nil },
                    set: { if !$0 { router.cancelReplacingSheet() } }
                ),
                actions: {
                    Button("Discard", role: .destructive) { router.confirmReplacingSheet() }
                    Button("Keep Editing", role: .cancel) { router.cancelReplacingSheet() }
                },
                message: { Text("You have unsaved changes in the open form.") }
            )
            .refreshOnForeground {
                async let inboxRefreshed: Void = inbox.refresh()
                await directory.refresh()
                await inboxRefreshed
            }
            // A push that lands while the app is open is already in the inbox.
            // Opening a push reads it, as opening it in the inbox does. It is
            // usually newer than the loaded inbox, so that is re-read first.
            .task(id: environment.push.openedNotification) {
                guard let id = environment.push.openedNotification else { return }
                await inbox.refresh()
                await inbox.markRead(id)
            }
            // A burst of pushes (a score run) becomes one inbox read.
            .task(id: environment.push.receivedWhileOpen) {
                guard environment.push.receivedWhileOpen > 0,
                      (try? await Task.sleep(for: .milliseconds(500))) != nil
                else { return }
                await inbox.refresh()
            }
            // The app icon badge is the inbox's unread count (as pushes set it).
            .task(id: inbox.hasLoaded ? inbox.unreadCount : nil) {
                if inbox.hasLoaded { await environment.push.setBadge(inbox.unreadCount) }
            }
    }

    @ViewBuilder
    private var content: some View {
        switch directory.state {
        case .idle, .loading:
            LaunchView()
        case .failed(let message):
            ErrorStateView(message: message) {
                Task { await directory.refresh() }
            }
        case .empty:
            NoLeagueShellView()
        case .loaded:
            if let selection = directory.selection {
                LeagueShellView(selection: selection)
                    // Screen state is per season: switching leagues rebuilds
                    // every tab instead of carrying view models across.
                    .id(selection.season.id)
            } else {
                NoLeagueShellView()
            }
        }
    }

    /// Replays a link that arrived while signed out or while the app was busy,
    /// once the directory knows which leagues this account can open.
    private func routePendingLink() {
        guard case .loaded = directory.state else {
            if case .empty = directory.state, let link = session.consumePendingDeepLink() {
                router.open(link, directory: directory)
            }
            return
        }
        guard let link = session.consumePendingDeepLink() else { return }
        router.open(link, directory: directory)
    }
}

/// Renders whichever single sheet is up. Also used by the screenshot scenes.
struct ShellSheetView: View {
    let sheet: ShellSheet

    @Environment(AppEnvironment.self) private var environment
    @Environment(ShellRouter.self) private var router
    @Environment(LeagueDirectoryStore.self) private var directory
    /// The season the sheet opened in. A link can switch seasons while a sheet
    /// with unsaved input stays up; the sheet keeps acting on its own season
    /// rather than sending a bid or trade to the new one.
    @State private var pinnedStore: LeagueSeasonStore?

    var body: some View {
        let store = pinnedStore ?? router.seasonStore
        Group {
            if sheet.needsSeason, store == nil {
                NavigationStack {
                    EmptyStateView(
                        title: "This season isn't open",
                        message: "Close this and open the league again.",
                        systemImage: "film.stack"
                    )
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button("Close") { router.dismissSheet() }
                        }
                    }
                }
            } else {
                content
            }
        }
        .environment(\.leagueSelection, store?.selection ?? directory.selection)
        .modifier(SeasonStoreEnvironment(store: store))
        .onAppear { if pinnedStore == nil { pinnedStore = router.seasonStore } }
    }

    @ViewBuilder
    private var content: some View {
        switch sheet {
        case .menu:
            MenuSheetView()
        case .createLeague:
            NavigationStack {
                CreateLeagueView(lifecycle: environment.leagueLifecycle, directory: directory)
            }
        case .joinLeague(let input):
            NavigationStack {
                JoinLeagueView(input: input, lifecycle: environment.leagueLifecycle, directory: directory)
            }
        case .draftMoviePicker(let room):
            DraftMoviePickerSheet(room: room.model)
        case .editTeam:
            NavigationStack { EditTeamView() }
        case .dropMovie(let holdingID):
            NavigationStack { DropMovieView(holdingID: holdingID) }
        case .proposeTrade(let teamID):
            NavigationStack { TradeComposerView(mode: .propose(teamID)) }
        case .counterTrade(let offerID):
            NavigationStack { TradeComposerView(mode: .counter(offerID)) }
        case .tradeAction(let offerID, let action):
            NavigationStack { TradeActionSheetView(offerID: offerID, sheet: action) }
        case .placeBid(let target):
            NavigationStack { PlaceBidView(target: target) }
        case .teamProjection(let teamID):
            NavigationStack { TeamProjectionView(teamID: teamID) }
        }
    }
}

private extension ShellSheet {
    /// Sheets that act on the open season and read its store.
    var needsSeason: Bool {
        switch self {
        case .menu, .createLeague, .joinLeague, .draftMoviePicker: false
        case .editTeam, .dropMovie, .proposeTrade, .counterTrade, .tradeAction, .placeBid, .teamProjection: true
        }
    }
}

/// Hands the open season's store to a sheet when there is one.
private struct SeasonStoreEnvironment: ViewModifier {
    let store: LeagueSeasonStore?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let store {
            content
                .environment(store)
                .environment(\.projectionStore, store.projections)
        } else {
            content
        }
    }
}
