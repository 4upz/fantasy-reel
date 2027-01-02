import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// Trades tab (F-13, mockup V2Trades): my open offers, everything open in
/// the league, and settled history.
///
/// "Pending" is every open offer the viewer is part of, grouped by who acts
/// next: offers to answer, reviews (commissioner), then offers waiting on the
/// other team. Its badge counts only the first two. The web's Pending and All
/// Active lists are the same list, which "League" covers.
struct TradesView: View {
    enum Section: Hashable { case pending, league, history }

    @Environment(LeagueSeasonStore.self) private var season
    @Environment(ShellRouter.self) private var router
    @State private var section: Section = .pending
    /// The page shows its two columns side by side (iPhone Duo open).
    @State private var splits = false

    private var trades: TradesStore { season.trades }

    var body: some View {
        // Side by side (iPhone Duo open): my pending offers on the left, the
        // league's open offers or history on the right. Otherwise, stacked or
        // compact, one list at a time.
        let wide = splits && season.season.tradesEnabled
        FRPage {
            ScreenHeader("Trades", eyebrow: season.season.name)
            if !season.season.tradesEnabled {
                EmptyStateView(
                    title: "Trading is off",
                    message: "The commissioner hasn't turned on trading for this season.",
                    systemImage: "arrow.left.arrow.right"
                )
            } else {
                BudgetLine()
                if let confirmation = trades.confirmation, confirmation.isFresh {
                    ConfirmationBanner(confirmation: confirmation) { trades.clearConfirmation(confirmation.id) }
                }
                if wide {
                    loaded(.pending)
                } else {
                    FRSegmentedControl("Trade lists", selection: $section, options: [.pending, .league, .history]) { option in
                        Text(title(option))
                    }
                    loaded(section)
                }
            }
        } trailing: {
            if wide {
                SectionHeader("League trades")
                FRSegmentedControl("League trades", selection: Binding(
                    get: { section == .pending ? .league : section },
                    set: { section = $0 }
                ), options: [.league, .history]) { option in
                    Text(option == .league ? "Open" : "History")
                }
                // One illustration per screen: the pending column keeps its art.
                loaded(section == .pending ? .league : section, showsArt: false)
            }
        }
        .onPageSplitChange { splits = $0 }
        .bottomActionBar(isPresented: canPropose) {
            Button("Propose Trade", systemImage: "arrow.left.arrow.right") {
                router.present(.proposeTrade(nil))
            }
            .buttonStyle(.fr(.primary, size: .large))
        }
        .refreshable { await trades.refresh() }
        // A new offer card eases in at its place in the list.
        .frAnimation(.change, value: trades.trades.map(\.id))
        .frAnimation(.change, value: trades.confirmation?.id)
        .onDisappear { trades.clearConfirmation() }
    }

    private var canPropose: Bool {
        season.season.status == .active && season.teams.contains { season.canProposeTrade(to: $0.id) }
    }

    private var myPending: PendingTrades {
        TradeLists.pendingForViewer(trades.trades, teamID: season.myTeam?.id, isCommissioner: season.isCommissioner)
    }

    private func title(_ option: Section) -> String {
        switch option {
        case .pending:
            let count = myPending.actionCount
            return count > 0 ? "Pending \(count)" : "Pending"
        case .league: return "League"
        case .history: return "History"
        }
    }

    private func loaded(_ section: Section, showsArt: Bool = true) -> some View {
        LoadStateView(
            trades.state,
            loadingLabel: "Loading trades…",
            retry: { Task { await trades.refresh() } },
            content: { _ in list(section, showsArt: showsArt) },
            empty: { EmptyView() },
            placeholder: {
                // Pending lists open with a group header ("Needs your answer").
                if section == .pending { SkeletonSectionHeader(width: 140) }
                TradeOfferCardSkeleton()
                TradeOfferCardSkeleton(index: 1)
            }
        )
    }

    @ViewBuilder
    private func list(_ section: Section, showsArt: Bool) -> some View {
        switch section {
        case .pending:
            let pending = myPending
            if pending.isEmpty {
                emptyState(section, showsArt: showsArt)
            } else {
                LazyVStack(alignment: .leading, spacing: 12) {
                    group("Needs your answer", pending.needsAnswer)
                    group("Needs your review", pending.needsReview)
                    group("Waiting on others", pending.waiting)
                }
            }
        case .league, .history:
            let offers = section == .league ? trades.pending : trades.history
            if offers.isEmpty {
                emptyState(section, showsArt: showsArt)
            } else {
                LazyVStack(spacing: 12) {
                    ForEach(offers) { card($0) }
                }
            }
        }
    }

    /// One titled group of the Pending list; nothing when it's empty.
    @ViewBuilder
    private func group(_ title: String, _ offers: [TradeOffer]) -> some View {
        if !offers.isEmpty {
            SectionHeader(title, detail: "\(offers.count)")
            ForEach(offers) { card($0) }
        }
    }

    private func card(_ offer: TradeOffer) -> some View {
        TradeOfferCard(offer: offer)
            .frTransition(.move(edge: .top).combined(with: .opacity))
    }

    @ViewBuilder
    private func emptyState(_ section: Section, showsArt: Bool) -> some View {
        if showsArt {
            EmptyStateView(title: emptyTitle(section), message: emptyMessage(section)) { settled in
                MarqueeArt(.trades, settled: settled)
            }
        } else {
            EmptyStateView(
                title: emptyTitle(section), message: emptyMessage(section),
                systemImage: section == .history ? "clock.arrow.circlepath" : "arrow.left.arrow.right"
            )
        }
    }

    private func emptyTitle(_ section: Section) -> String {
        switch section {
        case .pending: "You have no active trades"
        case .league: "No active trades in this league"
        case .history: "No trade history yet"
        }
    }

    private func emptyMessage(_ section: Section) -> String? {
        switch section {
        case .pending: canPropose ? "Propose a trade to swap movies or budget with another team." : nil
        case .league, .history: nil
        }
    }
}

/// "Available budget $54" above the lists.
private struct BudgetLine: View {
    @Environment(LeagueSeasonStore.self) private var season

    var body: some View {
        if season.showsBudget, let team = season.myTeam {
            HStack {
                Text("Available budget")
                    .frFont(.meta)
                    .foregroundStyle(Color.frTextSecondary)
                Spacer()
                Text(team.budget.map { SeasonFormat.budget($0.remainingBudget) } ?? "Unavailable")
                    .frFont(.number)
                    .foregroundStyle(Color.frGold)
            }
            .accessibilityElement(children: .combine)
        } else if season.showsBudget, season.state.isLoading {
            // The team (and its budget) arrives with the season; hold its row.
            LoadingPlaceholder(label: nil) {
                HStack {
                    SkeletonText(.meta, width: 110)
                    Spacer()
                    SkeletonText(.number, width: 40)
                }
                .frGlimmer()
            }
        }
    }
}

// MARK: - Offer card

/// One offer: who, status, both sides, messages, and the viewer's actions.
struct TradeOfferCard: View {
    let offer: TradeOffer

    @Environment(LeagueSeasonStore.self) private var season
    @Environment(ShellRouter.self) private var router
    @State private var action = AsyncAction()

    private var trades: TradesStore { season.trades }
    private var myTeamID: TeamID? { season.myTeam?.id }
    private var permissions: TradePermissions {
        TradePermissions(offer: offer, myTeamID: myTeamID, isCommissioner: season.isCommissioner)
    }

    var body: some View {
        FRCard {
            VStack(alignment: .leading, spacing: 14) {
                header
                badges
                if let message = offer.initiatorMessage { quote(offer.initiatorName, message) }
                if let message = offer.responseMessage { quote(offer.recipientName, message) }
                TradeSideView(
                    title: side(isInitiator: true),
                    items: offer.initiatorItems,
                    contested: offer.contestedSourceIDs,
                    isMine: offer.initiatorTeamID == myTeamID
                )
                TradeSideView(
                    title: side(isInitiator: false),
                    items: offer.recipientItems,
                    contested: offer.contestedSourceIDs,
                    isMine: offer.recipientTeamID == myTeamID
                )
                notes
                if let message = action.errorMessage {
                    InlineBanner(tone: .error, title: message)
                }
                if permissions.hasAny { buttons }
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Trade offer from \(offer.initiatorName) to \(offer.recipientName)")
        .announcesFailure(action.errorMessage)
    }

    // MARK: Parts

    private var header: some View {
        HStack(spacing: 10) {
            ZStack(alignment: .bottomTrailing) {
                Avatar(name: offer.initiatorName, imageURL: offer.initiatorTeam?.avatarURL, size: .medium)
                Avatar(name: offer.recipientName, imageURL: offer.recipientTeam?.avatarURL, size: .small)
                    .offset(x: 12, y: 6)
            }
            .padding(.trailing, 12)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("\(offer.initiatorName) → \(offer.recipientName)")
                    .frFont(.rowTitle)
                    .foregroundStyle(Color.frText)
                    .accessibilityLabel("\(offer.initiatorName) to \(offer.recipientName)")
                Text(offer.proposedAt.formatted(.relative(presentation: .named)))
                    .frFont(.meta)
                    .foregroundStyle(Color.frTextSecondary)
            }
            Spacer(minLength: 8)
            FRBadge(offer.status.displayName, tone: statusTone)
        }
    }

    private var statusTone: FRTone {
        switch offer.status {
        case .proposed, .unknown: .info
        case .countered, .review: .warning
        case .accepted, .completed: .success
        case .rejected, .vetoed: .error
        case .cancelled, .expired: .neutral
        }
    }

    @ViewBuilder
    private var badges: some View {
        let expiry = offer.status.awaitsResponse ? offer.expiresAt : nil
        if expiry != nil || offer.isContested {
            HStack(spacing: 8) {
                if let expiry { ExpiryPill(expiresAt: expiry) }
                if offer.isContested {
                    FRBadge("Contested", tone: .warning, systemImage: "exclamationmark.triangle")
                        .accessibilityLabel("Contested. Another open trade wants a movie in this deal. Only the first trade to go through will happen.")
                }
            }
        }
    }

    private func side(isInitiator: Bool) -> String {
        let teamID = isInitiator ? offer.initiatorTeamID : offer.recipientTeamID
        if teamID == myTeamID { return "You give" }
        let otherIsMe = (isInitiator ? offer.recipientTeamID : offer.initiatorTeamID) == myTeamID
        if otherIsMe { return "You get" }
        return "\(isInitiator ? offer.initiatorName : offer.recipientName) gives"
    }

    private func quote(_ name: String, _ message: String) -> some View {
        Text("“\(message)”")
            .frFont(.bodySmall)
            .italic()
            .foregroundStyle(Color.frTextSecondary)
            .accessibilityLabel("\(name): \(message)")
    }

    @ViewBuilder
    private var notes: some View {
        if offer.status == .review, let ends = offer.reviewEndsAt {
            note(
                "Review period ends \(ends.formatted(.relative(presentation: .named)))"
                    + (season.isCommissioner ? ". It processes automatically then. Approve to process it now, or veto to block it." : ""),
                tone: .warning
            )
        }
        if offer.status == .expired,
           let text = offer.expiredReason?.copy(anchorMovieTitle: offer.anchorMovieTitle) ?? offer.vetoReason {
            note("Expired: \(text)", tone: .neutral)
        }
        if offer.status == .vetoed, let reason = offer.vetoReason {
            note("Veto reason: \(reason)", tone: .error)
        }
    }

    private func note(_ text: String, tone: FRTone) -> some View {
        Text(text)
            .frFont(.meta)
            .foregroundStyle(tone == .neutral ? Color.frTextSecondary : tone.foreground)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(10)
            .background(tone.background, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
    }

    // MARK: Actions

    @ViewBuilder
    private var buttons: some View {
        let permissions = permissions
        VStack(spacing: 8) {
            if permissions.canRespond {
                HStack(spacing: 8) {
                    Button("Counter") { router.present(.counterTrade(offer.id)) }
                        .buttonStyle(.fr(.secondary, size: .medium, fullWidth: true))
                    Button("Accept") { router.present(.tradeAction(offer.id, .accept)) }
                        .buttonStyle(.fr(.primary, size: .medium, fullWidth: true))
                }
                Button(action.isRunning ? "Rejecting…" : "Reject") {
                    action.run { try await trades.reject(offer) }
                }
                .buttonStyle(.fr(.neutral, size: .medium, fullWidth: true))
            }
            if permissions.canExtend || permissions.canCancel {
                HStack(spacing: 8) {
                    if permissions.canExtend {
                        Button("Extend") { router.present(.tradeAction(offer.id, .extend)) }
                            .buttonStyle(.fr(.secondary, size: .medium, fullWidth: true))
                    }
                    if permissions.canCancel {
                        Button(action.isRunning ? "Cancelling…" : "Cancel Trade") {
                            action.run { try await trades.cancel(offer) }
                        }
                        .buttonStyle(.fr(.destructive, size: .medium, fullWidth: true))
                    }
                }
            }
            if permissions.canReview {
                HStack(spacing: 8) {
                    Button("Veto…") { router.present(.tradeAction(offer.id, .veto)) }
                        .buttonStyle(.fr(.destructive, size: .medium, fullWidth: true))
                    Button("Approve Now") { router.present(.tradeAction(offer.id, .approve)) }
                        .buttonStyle(.fr(.primary, size: .medium, fullWidth: true))
                }
            }
        }
        .disabled(action.isRunning)
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Trade actions")
    }
}

/// One side of an offer: its movies and budget.
/// `TradeOfferCard` while trades load: the two teams, then each side's movie.
private struct TradeOfferCardSkeleton: View {
    var index = 0

    var body: some View {
        SkeletonCard(spacing: 14) {
            HStack(spacing: 10) {
                SkeletonBlock(width: 36, height: 36, cornerRadius: 18)
                    .padding(.trailing, 12)
                VStack(alignment: .leading, spacing: 2) {
                    SkeletonText(.rowTitle, width: index == 0 ? 180 : 150)
                    SkeletonText(.meta, width: 72)
                }
                Spacer(minLength: 8)
                SkeletonBlock(width: 68, height: 24, cornerRadius: 12)
            }
            ForEach(0..<2, id: \.self) { side in
                VStack(alignment: .leading, spacing: 6) {
                    SkeletonText(.overline, width: 72)
                    SkeletonRow(trailing: .none, index: index * 2 + side)
                }
            }
        }
    }
}

struct TradeSideView: View {
    let title: String
    let items: TradeItems
    let contested: Set<String>
    /// Items the server refused (`invalid_source_ids`), marked "Can't be traded".
    var invalid: Set<String> = []
    let isMine: Bool

    @Environment(\.projectionStore) private var projections

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(title)
                .frFont(.overline)
                .foregroundStyle(isMine ? Color.frCrimsonText : Color.frSuccess)
                .accessibilityAddTraits(.isHeader)
            if items.isEmpty {
                Text("Nothing")
                    .frFont(.meta)
                    .italic()
                    .foregroundStyle(Color.frTextMuted)
            }
            ForEach(items.movies) { item in
                MovieRow(
                    title: item.displayTitle, meta: meta(item), posterURL: item.posterURL,
                    accessory: ProjectionAccessory(projections?.projection(forMovie: item.movieID), counterpick: item.isCounterpick)?.view
                )
            }
            if items.budget > 0 {
                HStack(spacing: 6) {
                    Text("+ \(SeasonFormat.budget(items.budget))")
                        .frFont(.number)
                        .foregroundStyle(Color.frGold)
                    Text("budget")
                        .frFont(.meta)
                        .foregroundStyle(Color.frTextSecondary)
                }
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func meta(_ item: TradeMovieItem) -> String {
        var parts: [String] = []
        if invalid.contains(item.sourceID) { parts.append("Can't be traded") }
        if item.isCounterpick { parts.append("Counterpick") }
        parts.append(DateOnly.display(item.releaseDate, style: .short))
        if contested.contains(item.sourceID) { parts.append("Also in another trade") }
        return parts.joined(separator: " · ")
    }
}

/// "Expires in 1 day", toned by urgency.
private struct ExpiryPill: View {
    let expiresAt: Date

    var body: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let urgency = TradeExpiry.urgency(expiresAt, now: context.date)
            FRBadge(
                urgency == .lapsed ? "Expired" : "Expires \(expiresAt.formatted(.relative(presentation: .named, unitsStyle: .wide)))",
                tone: tone(urgency),
                systemImage: "clock"
            )
            .accessibilityHint(TradeExpiry.absolute(expiresAt))
        }
    }

    private func tone(_ urgency: TradeExpiry.Urgency) -> FRTone {
        switch urgency {
        case .lapsed, .relaxed: .neutral
        case .urgent: .error
        case .soon: .warning
        }
    }
}
