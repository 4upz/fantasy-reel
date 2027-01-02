import FantasyReelCore
import SwiftUI

/// The live snake draft (V2Draft): the turn card with Choose a Movie, owner
/// controls once the board is full, then the board by round, newest first.
struct LiveDraftSection: View {
    let model: DraftRoomModel
    let snapshot: DraftSnapshot
    /// The picker is the pane beside the board (`DraftRoomLayout`), so the
    /// turn card points at it instead of opening a sheet.
    var pickerIsBeside = false

    @Environment(ShellRouter.self) private var router

    var body: some View {
        DraftTurnCard(
            turn: snapshot.currentDraftTurn,
            totalPicks: snapshot.totalDraftPicks,
            upNext: snapshot.upcomingDraftTurns(limit: 3),
            userID: model.userID,
            isPaused: model.connection == .offline
        ) {
            if pickerIsBeside, model.myTurn != nil {
                PickBesideHint()
            } else if !pickerIsBeside, snapshot.currentDraftTurn != nil {
                Button(model.myTurn == nil ? "Browse Movies" : "Choose a Movie") {
                    router.present(.draftMoviePicker(DraftRoomHandle(model)))
                }
                .buttonStyle(.fr(model.myTurn == nil ? .secondary : .primary, isLoading: model.submissionStatus == .submitting))
                .disabled(model.connection == .offline)
            }
        }
        DraftSubmissionNotice(model: model)
        if snapshot.isDraftBoardFull {
            DraftCompleteOwnerControls(model: model, snapshot: snapshot)
        }
        DraftBoardList(snapshot: snapshot, userID: model.userID)
    }
}

/// "Pick from the list on the right": the side-by-side room's turn card.
private struct PickBesideHint: View {
    @Environment(\.layoutDirection) private var layoutDirection

    var body: some View {
        // The picker is the trailing pane: on the left in a right-to-left language.
        HStack(spacing: 4) {
            Text("Pick from the list on the \(layoutDirection == .rightToLeft ? "left" : "right")")
            Image(systemName: "chevron.forward")
                .imageScale(.small)
                .accessibilityHidden(true)
        }
        .frFont(.label)
        .foregroundStyle(Color.frSuccess)
    }
}

/// The board is full but the phase hasn't moved: the owner opens the
/// counterpick round or skips it; everyone else waits.
private struct DraftCompleteOwnerControls: View {
    let model: DraftRoomModel
    let snapshot: DraftSnapshot
    @State private var confirmSkip = false

    var body: some View {
        let actions = model.ownerActions
        FRCard {
            VStack(alignment: .leading, spacing: 12) {
                Text("Every pick is in")
                    .frFont(.cardTitle)
                    .foregroundStyle(Color.frText)
                Text(actions.isEmpty
                    ? "Waiting for the commissioner to start the counterpick round or begin the season."
                    : "Start the counterpick round, or skip it and begin the season.")
                    .frFont(.bodySmall)
                    .foregroundStyle(Color.frTextSecondary)
                if actions.contains(.startCounterpicks) {
                    Button("Start Counterpick Round") { model.startCounterpickRound() }
                        .buttonStyle(.fr(.primary, isLoading: model.phaseAction.isRunning))
                }
                if actions.contains(.skipCounterpicks) {
                    Button("Skip Counterpicks…") { confirmSkip = true }
                        .buttonStyle(.fr(actions.contains(.startCounterpicks) ? .neutral : .primary))
                        .disabled(model.phaseAction.isRunning)
                }
                if let message = model.phaseAction.errorMessage {
                    Text(message)
                        .frFont(.label)
                        .foregroundStyle(Color.frError)
                }
            }
        }
        .confirmationDialog("Skip the counterpick round?", isPresented: $confirmSkip, titleVisibility: .visible) {
            Button("Skip and Start Season", role: .destructive) { model.skipCounterpickRound() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Teams won't be able to claim draft-phase counterpicks.")
        }
    }
}

/// Every round of the board, newest first. Open slots of the round in
/// progress show whose they are; this user's are labelled.
struct DraftBoardList: View {
    let snapshot: DraftSnapshot
    let userID: UserID

    @Environment(ShellRouter.self) private var router
    @Environment(\.draftPickMoment) private var moment

    var body: some View {
        let rounds = snapshot.draftBoardRounds
        if rounds.isEmpty {
            EmptyStateView(title: "No picks yet", message: "Picks appear here as they're made.", systemImage: "list.number")
        }
        // A finished board is every round at once; build what's on screen.
        LazyVStack(spacing: FRMetrics.sectionSpacing) {
            ForEach(rounds) { round in
                VStack(spacing: 8) {
                    SectionHeader("Round \(round.round)", detail: round.pickRange.map { "Picks \($0.lowerBound)–\($0.upperBound)" } ?? "")
                    FRRowGroup(separatorInset: 108) {
                        ForEach(round.slots) { slot in
                            // Read inside the reader, so a moment phase redraws this slot only.
                            DraftPickMomentReader(phase: { moment?.phase(atSlot: slot.overallPick) }) { phase in
                                slotRow(slot, moment: phase)
                                    .scaleEffect(phase.map(isSettling) == true ? 0.97 : 1)
                                    .overlay {
                                        if case .settled = phase { LandedRing() }
                                    }
                            }
                        }
                    }
                }
            }
        }
    }

    /// A pick from the sheet waits slightly small, and settles once it lands.
    private func isSettling(_ phase: DraftPickMoment.Phase) -> Bool {
        if case .saving(let pick) = phase { pick.fromSheet } else { false }
    }

    /// `moment` is the pick moment's phase when it is filling this slot.
    @ViewBuilder
    private func slotRow(_ slot: DraftBoardSlot, moment phase: DraftPickMoment.Phase?) -> some View {
        if let pick = slot.pick, let movie = pick.movie {
            Button {
                router.push(.movie(movie.tmdbID))
            } label: {
                BoardRow(label: slot.label) {
                    MovieRow(
                        title: movie.title,
                        meta: [DateOnly.display(movie.releaseDate, style: .medium), teamLabel(pick.teamID)].joined(separator: " · "),
                        posterURL: movie.posterURL,
                        showsChevron: true,
                        // Only the live room's board takes part in the moment.
                        posterTravel: moment == nil ? nil : (phase?.slotEnd ?? FRTravelEnd()),
                        zoomSource: movie.tmdbID
                    )
                }
            }
            .buttonStyle(.frRow)
        } else if case .saving(let pending) = phase {
            BoardRow(label: slot.label) {
                ListRow(title: pending.title, meta: "Saving your pick…") {
                    SavingPosterPlaceholder()
                } trailing: {
                    EmptyView()
                }
            }
        } else {
            let current = snapshot.currentDraftTurn?.overallPick
            let isCurrent = current == slot.overallPick
            let member = slot.turn?.participant
            let isMine = member?.userID == userID
            BoardRow(label: slot.label, isOnTheClock: isCurrent) {
                ListRow(
                    title: member?.teamName ?? "Open pick",
                    attributedMeta: openSlotMeta(
                        member?.displayName,
                        status: isCurrent ? "on the clock" : (current.map { $0 + 1 } == slot.overallPick ? "up next" : nil),
                        isCurrent: isCurrent
                    )
                ) {
                    Avatar(name: member?.teamName ?? "?", imageURL: member?.team?.avatarURL, size: .custom(36), corners: .rounded, fill: isCurrent ? .brand : .neutral)
                } trailing: {
                    // The turn card already says it's yours when it's on the clock.
                    if isMine && !isCurrent {
                        Text("Your pick")
                            .frFont(.label)
                            .foregroundStyle(Color.frGold)
                    }
                }
            }
        }
    }

    /// "Alice Spielberg · on the clock", the status green when it's on the clock.
    private func openSlotMeta(_ name: String?, status: String?, isCurrent: Bool) -> AttributedString {
        var meta = AttributedString(name ?? "")
        guard let status else { return meta }
        if name != nil { meta += AttributedString(" · ") }
        var statusText = AttributedString(status)
        if isCurrent { statusText.foregroundColor = Color.frSuccess }
        return meta + statusText
    }

    private func teamLabel(_ teamID: TeamID) -> String {
        let member = snapshot.participant(forTeam: teamID)
        let name = snapshot.teamName(teamID)
        return member?.userID == userID ? "\(name) (you)" : name
    }
}

/// Where a pick being saved will go: a dashed poster outline.
private struct SavingPosterPlaceholder: View {
    var body: some View {
        RoundedRectangle(cornerRadius: FRMetrics.posterThumbRadius, style: .continuous)
            .strokeBorder(Color.frGold, style: StrokeStyle(lineWidth: 1.5, dash: [4, 3]))
            .frame(width: FRMetrics.posterThumb.width, height: FRMetrics.posterThumb.height)
            .accessibilityHidden(true)
    }
}

/// The gold ring a landed pick settles with; it fades after about a second.
private struct LandedRing: View {
    var body: some View {
        RoundedRectangle(cornerRadius: FRMetrics.highlightRadius, style: .continuous)
            .strokeBorder(Color.frGold, lineWidth: 2)
            .padding(2)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// A board row: the "2.9" slot label, then the row.
private struct BoardRow<Content: View>: View {
    let label: String
    /// The open slot on the clock: a faint gold tint and a gold leading edge.
    /// Its meta line says so in words too.
    var isOnTheClock = false
    @ViewBuilder let content: () -> Content

    @ScaledMetric(relativeTo: .body) private var labelWidth: CGFloat = 44

    /// "2.3" reads as a decimal; say "Round 2, pick 3".
    private var spokenLabel: String {
        let parts = label.split(separator: ".")
        guard parts.count == 2 else { return "Pick \(label)" }
        return "Round \(parts[0]), pick \(parts[1])"
    }

    var body: some View {
        HStack(spacing: 0) {
            Text(label)
                .frFont(.number)
                .foregroundStyle(Color.frTextSecondary)
                .frame(width: labelWidth)
                .padding(.leading, 8)
                .accessibilityLabel(spokenLabel)
            content()
                .padding(.leading, -8)
        }
        .background {
            if isOnTheClock {
                Color.frGold.opacity(0.10)
                    .overlay(alignment: .leading) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(Color.frGold)
                            .frame(width: 3)
                            .padding(.vertical, 10)
                    }
                    .accessibilityHidden(true)
            }
        }
        .accessibilityElement(children: .combine)
    }
}
