import FantasyReelAPI
import FantasyReelCore
import SwiftUI

extension View {
    /// The glass top bar on every league tab's root screen (mockup v2): the
    /// league pill on the left opens the menu sheet; on the right, the
    /// notifications bell and the league `⋯` menu. When five league tabs fill
    /// the tab bar, movie search is a button here too.
    ///
    /// In iPhone Duo's vertical bar the pill is the avatar alone (the pill is
    /// too wide to join the bar). Top to bottom: league avatar, bell, the
    /// system's overflow menu, then the tabs. The overflow holds search (when
    /// it isn't a tab; the vertical bar draws the search tab too) and the
    /// league items, flat (`verticalOverflow`).
    ///
    /// `LeagueTabStack` already applies this to every tab root. A tab's main
    /// action ("Place Bid") goes in `bottomActionBar`, not here.
    func leagueTopBar() -> some View {
        modifier(LeagueTopBarModifier())
            .readsToolbarAxis()
    }
}

private struct LeagueTopBarModifier: ViewModifier {
    @Environment(\.leagueSelection) private var selection
    @Environment(ShellRouter.self) private var router
    @Environment(\.toolbarIsVertical) private var toolbarIsVertical

    func body(content: Content) -> some View {
        content
            .navigationTitle(selection?.season.name ?? "")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Roots draw their own large header (ScreenHeader); keep the
                // bar itself free of a duplicate centered title.
                ToolbarItem(placement: .principal) {
                    Text(verbatim: "").accessibilityHidden(true)
                }
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        router.presentMenu()
                    } label: {
                        if toolbarIsVertical {
                            Avatar(name: leagueName, size: .custom(32))
                                .frame(width: FRMetrics.minTapTarget, height: FRMetrics.minTapTarget)
                        } else {
                            GlassPillLabel(title: leagueName)
                        }
                    }
                    .accessibilityLabel("Open menu: leagues, wishlist, account")
                    .accessibilityValue(selection?.season.name ?? "")
                }
                .keptInVerticalBar()
                .prefersVerticalBar()
                if !toolbarIsVertical, showsSearchButton {
                    ToolbarItem(placement: .topBarTrailing) {
                        SearchMoviesButton()
                    }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    NotificationsButton()
                }
                .keptInVerticalBar()
                .prefersVerticalBar()
                if toolbarIsVertical {
                    verticalOverflow
                } else {
                    ToolbarSpacer(.fixed, placement: .topBarTrailing)
                    ToolbarItem(placement: .topBarTrailing) {
                        LeagueMenuButton()
                    }
                }
            }
    }

    /// The vertical bar has no room for search and `⋯` beside five tabs, and
    /// folding them in nests the league items a level deep. So they go
    /// straight into the system's one overflow menu instead.
    @ToolbarContentBuilder
    private var verticalOverflow: some ToolbarContent {
        if #available(iOS 27.0, *) {
            ToolbarOverflowMenu {
                if showsSearchButton {
                    SearchMoviesButton()
                }
                LeagueMenuItems()
            }
        } else {
            ToolbarItem(placement: .topBarTrailing) {
                LeagueMenuButton()
            }
        }
    }

    private var showsSearchButton: Bool {
        selection?.showsSearchTab == false
    }

    private var leagueName: String {
        selection?.season.name ?? "Leagues"
    }
}

/// The bell with an unread count ("9+" cap), opening Notifications in the menu
/// sheet. This is the only way into Notifications; the menu has no row for it.
/// The badge sits at top −2 / right −2 of the 44pt button (V2Home).
///
/// When the count goes up the bell swings once and the badge pops (delight
/// plan M4). Going down, or the first read on launch, is silent. Reduce Motion
/// keeps the count change and drops the movement.
struct NotificationsButton: View {
    @Environment(ShellRouter.self) private var router
    @Environment(InboxStore.self) private var inbox
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var swings = 0

    var body: some View {
        Button {
            router.presentMenu(.notifications)
        } label: {
            Image(systemName: "bell")
                .symbolEffect(.wiggle, options: .nonRepeating, value: swings)
                .frame(width: FRMetrics.minTapTarget, height: FRMetrics.minTapTarget)
                .iconButtonBadge(inbox.unreadCount)
                .frAnimation(.change, value: inbox.unreadCount)
        }
        // nil until the first read, so notifications already waiting at
        // launch (or after signing in again) don't swing the bell.
        .onChange(of: inbox.hasLoaded ? inbox.unreadCount : nil) { old, new in
            if let old, let new, new > old, !reduceMotion { swings += 1 }
        }
        .accessibilityLabel(inbox.unreadCount > 0 ? "Notifications, \(inbox.unreadCount) unread" : "Notifications")
    }
}

/// Movie search pushed onto the current tab, when search isn't a tab.
private struct SearchMoviesButton: View {
    @Environment(ShellRouter.self) private var router

    var body: some View {
        Button {
            router.pushMovieSearch()
        } label: {
            Label("Search movies", systemImage: "magnifyingglass")
        }
        .accessibilityLabel("Search movies")
    }
}

/// The league `⋯` menu: Rules for everyone, then what this phase and role allow.
private struct LeagueMenuButton: View {
    var body: some View {
        Menu {
            LeagueMenuItems()
        } label: {
            Label("League menu", systemImage: "ellipsis")
        }
        .accessibilityLabel("League menu")
    }
}

/// The league menu's rows, in the `⋯` menu or the vertical bar's overflow.
private struct LeagueMenuItems: View {
    @Environment(\.leagueSelection) private var selection
    @Environment(ShellRouter.self) private var router

    var body: some View {
        ForEach(selection?.menuItems ?? [], id: \.self) { item in
            Button(item.title, systemImage: item.systemImage) {
                router.push(item.route)
            }
        }
    }
}

extension LeagueMenuItem {
    var route: LeagueRoute {
        switch self {
        case .rules: .rules
        case .draftResults: .draftResults
        case .history: .history
        case .settings: .settings
        case .shareInvite: .shareInvite
        }
    }
}
