import FantasyReelCore
import SwiftUI

/// Standings tab (F-14, mockup V2Standings): the league summary strip, then
/// every team ranked with ties shared ("T-3"), your row marked, last season's
/// champion crowned. A completed season shows its frozen final table. Where the
/// server turns projections on (F-19), a Current / Projected toggle adds the
/// projected table, which never changes the real ranks.
struct StandingsView: View {
    @Environment(LeagueSeasonStore.self) private var store

    var body: some View {
        // One column even when wide: a ranked table reads top to bottom.
        FRPage {
            ScreenHeader(
                "Standings",
                eyebrow: "\(store.season.name) · \(String(store.season.seasonYear)) Season"
            )
            LoadStateView(
                store.state,
                loadingLabel: "Loading standings…",
                retry: { Task { await store.refresh() } },
                content: { snapshot in StandingsContent(snapshot: snapshot) },
                empty: { EmptyView() },
                placeholder: {
                    SkeletonText(.meta, width: 220).padding(.horizontal, 4).frGlimmer()
                    SkeletonRowGroup(count: 6, leading: .rankAvatar)
                }
            )
        }
        .refreshable { await store.refresh() }
    }
}

private enum StandingsMode: Hashable, CaseIterable {
    case current, projected
}

private struct StandingsContent: View {
    let snapshot: LeagueSeasonStore.Snapshot

    @Environment(LeagueSeasonStore.self) private var store
    @Environment(\.frArrivalLog) private var arrivalLog
    /// My rank when I last looked at this season's standings, read once per
    /// visit (`FRArrivalLog`: opening a team and coming back is the same
    /// visit); "▲ 2" shows beside my row when I've climbed since (M5).
    @State private var rankAtLastVisit: Int?

    var body: some View {
        let season = store.season
        let summary = StandingsSummary.make(holdings: snapshot.holdings, counterpicks: snapshot.counterpicks)
        let rows = store.standings
        // Nil (and so no toggle at all) unless the league has projections on
        // and some movie still to come rests on one.
        let projected = store.projectedStandings
        let mode = Binding(
            get: { store.showsProjectedStandings ? StandingsMode.projected : .current },
            set: { store.showsProjectedStandings = $0 == .projected }
        )

        if season.isCompleted {
            ChampionCard(champions: store.champions, seasonYear: season.seasonYear)
        }
        Text(summaryLine(summary, completed: season.isCompleted))
            .frFont(.meta)
            .foregroundStyle(Color.frTextSecondary)
            .padding(.horizontal, 4)
            .accessibilityLabel("\(summary.movies) movies, \(summary.scored) scored, \(summary.pending) pending")

        if projected != nil {
            FRSegmentedControl("Standings view", selection: mode.animation(), options: StandingsMode.allCases, label: { option in
                HStack(spacing: 6) {
                    Text(option == .current ? "Current" : "Projected")
                    if option == .projected { BetaBadge() }
                }
            })
            .onChange(of: mode.wrappedValue) { _, newMode in
                Announcer.announce(newMode == .projected
                    ? "Showing projected standings, Beta. Rank and champions still come from real points only."
                    : "Showing current standings.")
            }
        }

        if let projected, mode.wrappedValue == .projected {
            ProjectedStandingsList(standings: projected)
        } else {
            currentTable(summary: summary, rows: rows)
        }
    }

    @ViewBuilder
    private func currentTable(summary: StandingsSummary, rows: [FinalStandingRow]) -> some View {
        let season = store.season
        if summary.scored == 0, !season.isCompleted, !rows.isEmpty {
            InlineBanner(
                tone: .info,
                title: "No points counted yet",
                message: "Scores update nightly, and a movie's points count once it releases. Check back after movies in your draft have been released!"
            )
        }

        if rows.isEmpty {
            EmptyStateView(
                title: "No teams yet",
                message: "Teams will appear here once the draft begins.",
                systemImage: "trophy"
            )
        } else {
            FRRowGroup(separatorInset: 108) {
                ForEach(rows) { row in
                    StandingRowView(row: row, climbed: row.userID == store.userID ? climbed : nil)
                }
            }
            // Rows slide to their new places and totals roll (M5, M2).
            .frAnimation(.change, value: rows.map { "\($0.teamID.rawValue):\($0.rank):\($0.totalPoints)" })
            .onAppear {
                rankAtLastVisit = StandingsRankMemory.rankBeforeVisit(
                    key: rankKey, log: arrivalLog ?? .shared
                )
                remember(myRank)
            }
            .onChange(of: myRank) { _, rank in remember(rank) }
            Text("Points count from each movie's release day. Tied teams share a rank.")
                .frFont(.caption)
                .foregroundStyle(Color.frTextSecondary)
                .padding(.horizontal, 16)
        }
    }

    private var myRank: Int? {
        store.season.isCompleted ? nil : store.standings.first { $0.userID == store.userID }?.rank
    }

    /// Places climbed since the last visit, when I've climbed.
    private var climbed: Int? {
        guard let rankAtLastVisit, let myRank, myRank < rankAtLastVisit else { return nil }
        return rankAtLastVisit - myRank
    }

    private var rankKey: String {
        "fr.standingsRank.\(store.userID.rawValue).\(store.season.id.rawValue)"
    }

    private func remember(_ rank: Int?) {
        guard let rank else { return }
        UserDefaults.standard.set(rank, forKey: rankKey)
    }

    private func summaryLine(_ summary: StandingsSummary, completed: Bool) -> String {
        let counts = "\(summary.movies) movies · \(summary.scored) scored · \(summary.pending) pending"
        return completed ? "Final · \(String(store.season.seasonYear)) season · \(counts)" : counts
    }
}

/// One ranked team: rank, avatar, name, owner (or crown), points.
private struct StandingRowView: View {
    let row: FinalStandingRow
    /// Places my team climbed since I last looked, shown as "▲ 2".
    var climbed: Int?

    @Environment(LeagueSeasonStore.self) private var store
    @Environment(ShellRouter.self) private var router

    var body: some View {
        let team = store.team(row.teamID)
        // A completed season reads its frozen names, like the champion card.
        let isFrozen = store.season.finalStandings != nil
        let name = isFrozen ? row.teamName : team?.team.name ?? row.teamName
        let isMe = row.userID == store.userID
        let crown = store.crownYear(for: row.teamID, userID: row.userID)
        let owner = (isFrozen ? row.displayName : team?.ownerDisplayName ?? row.displayName) ?? "Former member"
        let rankLabel = CompetitionRank.label(rank: row.rank, isTied: row.isTied)

        Button {
            router.push(.team(row.teamID))
        } label: {
            ListRow(
                title: name,
                meta: crown.map { "\(String($0)) champion" } ?? owner,
                showsChevron: true,
                accessibilityLabel: accessibilityLabel(name: name, owner: owner, isMe: isMe, crown: crown)
            ) {
                HStack(spacing: FRMetrics.rowGap) {
                    Text(rankLabel)
                        .frFont(.number)
                        .foregroundStyle(rankColor)
                        .frame(minWidth: 32, alignment: .leading)
                        .fixedSize()
                    Avatar(name: name, imageURL: team?.team.avatarURL, size: .medium, corners: .rounded)
                        .overlay(alignment: .topTrailing) {
                            if crown != nil {
                                Image(systemName: "crown.fill")
                                    .font(.system(size: 11, weight: .bold))
                                    .foregroundStyle(Color.frGold)
                                    .offset(x: 4, y: -6)
                                    .accessibilityHidden(true)
                            }
                        }
                }
            } trailing: {
                HStack(spacing: 8) {
                    if let climbed {
                        Text("▲ \(climbed)")
                            .frFont(.captionStrong)
                            .foregroundStyle(Color.frSuccess)
                            .fixedSize()
                    }
                    if isMe { FRBadge("You", tone: .gold) }
                    TrailingValue(FantasyPoints.whole(row.totalPoints), tone: row.totalPoints < 0 ? .negative : .neutral)
                        .frNumericTransition(value: row.totalPoints)
                }
            }
            .background(isMe ? Color.frGoldTint : Color.clear)
        }
        .buttonStyle(.frRow)
    }

    private var rankColor: Color {
        switch row.rank {
        case 1: .frGold
        case 2: .frSilver
        case 3: .frBronze
        default: .frTextSecondary
        }
    }

    private func accessibilityLabel(name: String, owner: String, isMe: Bool, crown: Int?) -> String {
        var parts = [
            CompetitionRank.spokenLabel(rank: row.rank, isTied: row.isTied),
            name,
            owner,
        ]
        if isMe { parts.append("your team") }
        if let climbed { parts.append("up \(climbed) \(climbed == 1 ? "place" : "places") since you last looked") }
        if let crown { parts.append("\(String(crown)) champion") }
        parts.append("\(FantasyPoints.whole(row.totalPoints)) points")
        return parts.joined(separator: ", ")
    }
}

/// The completed season's champion (co-champions when tied).
private struct ChampionCard: View {
    let champions: [Champion]
    let seasonYear: Int

    var body: some View {
        if !champions.isEmpty {
            FRCard(tone: .gold) {
                HStack(spacing: 12) {
                    Image(systemName: "crown.fill")
                        .font(.title2)
                        .foregroundStyle(Color.frGold)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(champions.count > 1 ? "\(String(seasonYear)) co-champions" : "\(String(seasonYear)) champion")
                            .frFont(.overline)
                            .foregroundStyle(Color.frTextSecondary)
                        Text(SeasonResults.joinNames(champions.map(\.displayName)))
                            .frFont(.cardTitle)
                            .foregroundStyle(Color.frText)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .accessibilityElement(children: .combine)
        }
    }
}

/// One team's movies, pickups and counterpicks (F-14, mockup V2TeamDetail).
struct TeamDetailView: View {
    let teamID: TeamID

    @Environment(LeagueSeasonStore.self) private var store
    @Environment(ShellRouter.self) private var router

    var body: some View {
        // Wide: the team card on the left, its movies on the right.
        FRPage {
            if let team = store.team(teamID) {
                header(team)
            } else if store.snapshot == nil {
                LoadStateView(
                    store.state,
                    loadingLabel: "Loading team…",
                    retry: { Task { await store.refresh() } },
                    content: { _ in EmptyView() },
                    empty: { EmptyView() },
                    placeholder: { SkeletonTeamCard() }
                )
            } else {
                EmptyStateView(title: "Team not found", message: "This team is no longer in the season.", systemImage: "person.2")
            }
        } trailing: {
            if let team = store.team(teamID) {
                movies(team)
            } else if store.snapshot == nil, store.state.isLoading {
                LoadingPlaceholder(label: nil) {
                    SkeletonSectionHeader(width: 96)
                    SkeletonRowGroup(count: 5)
                }
            }
        }
        .navigationTitle(store.team(teamID)?.team.name ?? "Team")
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await store.refresh() }
    }

    @ViewBuilder
    private func movies(_ team: SeasonTeam) -> some View {
        let holdings = store.holdings(of: team.id)
        let drafted = holdings.filter { $0.source == .draft }
        let pickups = holdings.filter { $0.source != .draft }
        let counterpicks = store.counterpicks(by: team.id)

        if holdings.isEmpty, counterpicks.isEmpty {
            EmptyRowsCard(message: "No movies drafted yet")
        } else {
            if !drafted.isEmpty {
                SectionHeader("Drafted", detail: String(drafted.count))
                rows(drafted)
            }
            if !pickups.isEmpty {
                SectionHeader("Pickups", detail: String(pickups.count))
                rows(pickups)
            }
            if !counterpicks.isEmpty {
                SectionHeader("Counterpicks", detail: String(counterpicks.count))
                FRRowGroup {
                    ForEach(counterpicks) { counterpick in
                        CounterpickRow(counterpick: counterpick, targetName: store.team(counterpick.targetTeamID)?.team.name)
                    }
                }
                Text("A counterpick scores the movie's points inverted.")
                    .frFont(.caption)
                    .foregroundStyle(Color.frTextSecondary)
                    .padding(.horizontal, 16)
            }
        }
    }

    private func rows(_ holdings: [TeamHolding]) -> some View {
        FRRowGroup {
            ForEach(holdings) { holding in
                let projection = ProjectionAccessory(holding.fantasyPoints == nil ? store.projections.projection(for: holding.tmdbID) : nil)
                Button {
                    router.push(.movie(holding.tmdbID))
                } label: {
                    ScoreReveal(id: holding.holdingID.rawValue, points: holding.fantasyPoints) { points in
                        MovieRow(
                            title: holding.title,
                            meta: SeasonFormat.rosterMeta(holding),
                            posterURL: holding.posterURL,
                            points: points,
                            preRelease: holding.isPreReleaseScore(),
                            showsChevron: true,
                            accessory: projection?.view,
                            accessoryLabel: projection?.spokenLabel,
                            zoomSource: holding.tmdbID
                        )
                    }
                }
                .buttonStyle(.frRow)
            }
        }
    }

    private func header(_ team: SeasonTeam) -> some View {
        let isMe = team.userID == store.userID
        return FRCard {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 12) {
                    Avatar(name: team.team.name, imageURL: team.team.avatarURL, size: .large, corners: .rounded)
                    VStack(alignment: .leading, spacing: 0) {
                        Text(team.team.name)
                            .frFont(.cardTitle)
                            .foregroundStyle(Color.frText)
                            .lineLimit(2)
                            .accessibilityAddTraits(.isHeader)
                        Text("\(team.ownerDisplayName)\(isMe ? " · You" : "") · \(String(store.season.seasonYear)) Season")
                            .frFont(.meta)
                            .foregroundStyle(Color.frTextSecondary)
                            .lineLimit(2)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                FRHairline()
                StatColumns(stats(team))
                if store.canProposeTrade(to: team.id) {
                    Button("Propose Trade") { router.present(.proposeTrade(team.id)) }
                        .buttonStyle(.fr(.secondary, size: .medium, fullWidth: true))
                }
            }
        }
    }

    private func stats(_ team: SeasonTeam) -> [StatItem] {
        var items: [StatItem] = []
        if let standing = store.standing(of: team.id) {
            items.append(StatItem(
                "Rank",
                value: CompetitionRank.label(rank: standing.rank, isTied: standing.isTied),
                suffix: "of \(store.teamCount)",
                accessibilityLabel: "\(CompetitionRank.spokenLabel(rank: standing.rank, isTied: standing.isTied)) of \(store.teamCount)"
            ))
        }
        let points = store.standing(of: team.id)?.totalPoints ?? team.totalPoints
        items.append(StatItem("Points", value: FantasyPoints.whole(points), accessibilityLabel: "Points, \(FantasyPoints.whole(points))"))
        if store.showsBudget {
            let remaining = team.remainingBudget(startingBudget: store.season.faabBudget)
            items.append(StatItem(
                "Budget",
                value: SeasonFormat.budget(remaining),
                caption: "\(SeasonFormat.budget(team.budget?.totalSpent ?? 0)) spent",
                accessibilityLabel: "Fantasy Budget, \(remaining) dollars left, \(team.budget?.totalSpent ?? 0) spent"
            ))
        }
        return items
    }
}

/// The rank I had before this visit to a season's standings, per stored key.
/// It is read from storage on the visit's first appearance only, so a later
/// appearance in the same visit (back from a team) still compares with it,
/// after `remember` has already stored the current rank.
@MainActor
private enum StandingsRankMemory {
    private static var rankBefore: [String: Int] = [:]

    static func rankBeforeVisit(key: String, log: FRArrivalLog) -> Int? {
        if log.claim("standings-rank:\(key)") {
            rankBefore[key] = UserDefaults.standard.object(forKey: key) as? Int
        }
        return rankBefore[key]
    }
}
