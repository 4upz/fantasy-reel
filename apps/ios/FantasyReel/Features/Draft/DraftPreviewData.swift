#if DEBUG
import FantasyReelAPI
import FantasyReelCore
import SwiftUI

/// Draft rooms seeded for previews and PR screenshots, following the v2
/// mockups (V2DraftSetup, V2Draft, V2MoviePicker, V2Counterpick, V2DraftOffline).
@MainActor
enum DraftPreviewData {
    static let alice: UserID = "00000000-0000-4000-8000-00000000a11c"
    private static let names: [(team: String, owner: String)] = [
        ("Nolan's Notebook", "Bob Nolan"),
        ("Coppola Cut", "Carol Coppola"),
        ("Reel Deal", "Alice Spielberg"),
        ("Kubrick's Cube", "Dave Kubrick"),
        ("Final Cut Pros", "Eve Lumet"),
        ("Box Office Poison", "Frank Wilder"),
    ]

    static func league(
        _ name: String,
        year: Int,
        status: LeagueStatus,
        draftSlots: Int = 5,
        counterpickSlots: Int = 1,
        customOrder: Bool = true
    ) -> League {
        League(
            id: "00000000-0000-4000-8000-0000000000d1",
            name: name,
            ownerID: alice,
            status: status,
            draftSlots: draftSlots,
            draftCounterpickSlots: counterpickSlots,
            customDraftOrder: customOrder,
            joinCode: "K7Q2MX",
            seriesID: "00000000-0000-4000-8000-0000000000e1",
            seasonYear: year,
            seasonEnd: DateOnly(year: year, month: 12, day: 31)!,
            createdAt: Date(timeIntervalSince1970: 1_790_000_000),
            updatedAt: Date(timeIntervalSince1970: 1_790_000_000)
        )
    }

    /// `count` members in draft order, with Alice (the signed-in owner) at
    /// position `alicePosition`.
    static func members(_ count: Int, alicePosition: Int, leagueID: LeagueID) -> [LeagueMember] {
        var others = names.filter { $0.owner != "Alice Spielberg" }.prefix(count - 1).makeIterator()
        return (1...count).map { position in
            let isAlice = position == alicePosition
            let entry = isAlice ? names[2] : others.next()!
            let userID: UserID = isAlice ? alice : UserID(rawValue: "00000000-0000-4000-8000-00000000000\(position)")
            let participantID = ParticipantID(rawValue: "00000000-0000-4000-8000-0000000001\(position)0")
            return LeagueMember(
                participant: LeagueParticipant(id: participantID, leagueID: leagueID, userID: userID, draftOrder: position),
                team: Team(id: teamID(position), participantID: participantID, name: entry.team),
                profile: Profile(id: userID.rawValue, userID: userID, displayName: entry.owner)
            )
        }
    }

    static func teamID(_ position: Int) -> TeamID {
        TeamID(rawValue: "00000000-0000-4000-8000-0000000002\(position)0")
    }

    static let titles: [(String, String)] = [
        ("Avengers: Secret Wars", "2027-12-17"),
        ("Spider-Man: Beyond the Spider-Verse", "2027-06-18"),
        ("The Batman Part II", "2027-10-01"),
        ("Shrek 5", "2027-06-30"),
        ("Frozen III", "2027-11-24"),
        ("The Legend of Zelda", "2027-05-07"),
        ("Minecraft 2", "2027-07-23"),
        ("Man of Tomorrow", "2027-07-09"),
        ("Star Wars: Starfighter", "2027-05-28"),
        ("Godzilla x Kong: Supernova", "2027-03-26"),
        ("Minions 3", "2027-07-01"),
        ("Toy Story 5", "2027-06-19"),
        ("The Mandalorian & Grogu", "2027-05-22"),
        ("Ice Age: Boiling Point", "2027-02-05"),
    ]

    private static let genres: [Int: [Int]] = [
        4: [16], 5: [12], 8: [878], 9: [28], 10: [16], 11: [16],
    ]

    static func movie(_ index: Int) -> Movie {
        Movie(
            id: MovieID(rawValue: "00000000-0000-4000-8000-0000000003\(String(format: "%02d", index))"),
            tmdbID: TMDbID(rawValue: 1000 + index),
            title: titles[index].0,
            releaseDate: DateOnly(titles[index].1)
        )
    }

    /// The first snake picks of `snapshot`'s board, one per title index.
    static func picks(_ titleIndexes: [Int], in snapshot: DraftSnapshot) -> [DraftPickRecord] {
        titleIndexes.enumerated().compactMap { index, titleIndex in
            guard let turn = snapshot.draftTurn(at: index), let teamID = turn.participant.team?.id else { return nil }
            let movie = movie(titleIndex)
            return DraftPickRecord(
                id: HoldingID(rawValue: "00000000-0000-4000-8000-0000000004\(String(format: "%02d", index))"),
                leagueID: snapshot.league.id,
                teamID: teamID,
                movieID: movie.id,
                round: turn.round,
                pickNumber: turn.pickNumber,
                movie: movie
            )
        }
    }

    /// The picker's catalog: what's still undrafted in the live room.
    static var catalog: [MovieSearchResult] {
        [5, 8, 4, 9, 10, 11].map { index in
            let movie = movie(index)
            return MovieSearchResult(tmdbID: movie.tmdbID, title: movie.title, releaseDate: movie.releaseDate, genreIDs: genres[index] ?? [])
        }
    }

    /// Projected scores (Beta) for every title, for the projected variants.
    static var projections: MovieProjectionsResponse {
        let ranges: [ClosedRange<Double>] = [
            74...82, 84...92, 76...84, 62...70, 59...67, 66...74, 38...57,
            69...77, 45...68, 38...46, 54...62, 83...91, 75...83, 31...39,
        ]
        return ProjectionPreviewData.response(titles.indices.map { index in
            ProjectionPreviewData.projection(
                movie(index).tmdbID, range50: ranges[index],
                lowConfidence: index == 8, insufficientHistory: index == 6
            )
        })
    }

    // MARK: Rooms

    struct Room {
        let environment: AppEnvironment
        let selection: LeagueSelection
    }

    /// The live room's season and an empty board, in Alice's draft order.
    private static func liveBoard() -> DraftSnapshot {
        let league = league("Office Movie Club", year: 2027, status: .drafting)
        return DraftSnapshot(league: league, participants: members(6, alicePosition: 4, leagueID: league.id), picks: [], counterpicks: [])
    }

    private static let liveRoomPicks = [0, 1, 2, 3, 12, 13, 6, 7]

    /// Alice's pick in the live room (9th overall, The Legend of Zelda), as
    /// the board shows it once saved.
    static var liveRoomNextPick: DraftPickRecord? {
        picks(liveRoomPicks + [5], in: liveBoard()).last
    }

    static func setupRoom() -> Room {
        let league = league("Saturday Matinee Society", year: 2027, status: .setup)
        let members = members(4, alicePosition: 3, leagueID: league.id)
        return room(league, members: members)
    }

    /// - Parameter picksSaveAfter: when set, Alice's pick of The Legend of
    ///   Zelda answers after this long and lands on the board, so a pick
    ///   plays from start to finish.
    static func liveRoom(projected: Bool = false, picksSaveAfter: Duration? = nil) -> Room {
        let board = liveBoard()
        return room(
            board.league, members: board.participants, picks: picks(liveRoomPicks, in: board),
            projected: projected, picksSaveAfter: picksSaveAfter
        )
    }

    static func counterpickRoom(projected: Bool = false) -> Room {
        let league = league("Popcorn Syndicate", year: 2026, status: .counterpicking, draftSlots: 2, counterpickSlots: 2)
        let members = members(4, alicePosition: 3, leagueID: league.id)
        let board = DraftSnapshot(league: league, participants: members, picks: [], counterpicks: [])
        let picks = picks(Array(0..<8), in: board)
        let turns = [board.currentCounterpickTurn].compactMap { $0 } + board.upcomingCounterpickTurns(limit: 5)
        var counterpicks: [DraftCounterpick] = []
        for (index, turn) in turns.enumerated() {
            guard let teamID = turn.participant.team?.id,
                  let target = picks.first(where: { pick in
                      pick.teamID != teamID && !counterpicks.contains { $0.movieID == pick.movieID }
                  })
            else { continue }
            counterpicks.append(DraftCounterpick(
                id: CounterpickID(rawValue: "00000000-0000-4000-8000-0000000005\(index)0"),
                leagueID: league.id,
                counterpickerTeamID: teamID,
                targetTeamID: target.teamID,
                movieID: target.movieID,
                pickOrder: index + 1,
                movie: target.movie
            ))
        }
        let taken = Set(counterpicks.map(\.movieID))
        let options = picks
            .filter { $0.teamID != teamID(3) && !taken.contains($0.movieID) }
            .map { pick in
                CounterpickOption(
                    movieID: pick.movieID,
                    title: pick.movie?.title ?? "",
                    releaseDate: pick.movie?.releaseDate,
                    ownerTeamID: pick.teamID,
                    ownerTeamName: board.teamName(pick.teamID),
                    draftPickID: pick.id
                )
            }
        return room(league, members: members, picks: picks, counterpicks: counterpicks, options: options, projected: projected)
    }

    private static func room(
        _ league: League,
        members: [LeagueMember],
        picks: [DraftPickRecord] = [],
        counterpicks: [DraftCounterpick] = [],
        options: [CounterpickOption] = [],
        projected: Bool = false,
        picksSaveAfter: Duration? = nil
    ) -> Room {
        let draft = InMemoryDraftRepository(picks: picks, counterpicks: counterpicks, options: options)
        let environment = AppEnvironment.preview(
            leagues: InMemoryLeagueRepository(seasons: [league], members: members),
            movies: InMemoryMovieRepository(catalog: catalog, projections: projected ? projections : .disabled),
            draft: picksSaveAfter.map { PreviewPickingDraftRepository(base: draft, delay: $0, saves: liveRoomNextPick) } ?? draft
        )
        return Room(environment: environment, selection: LeagueSelection(userID: alice, season: league, seriesSeasons: [league]))
    }
}

/// The live room's draft repository for previews: Alice's pick answers after
/// `delay` and then appears on the board, as the server would put it there.
private actor PreviewPickingDraftRepository: DraftRepository {
    let base: InMemoryDraftRepository
    let delay: Duration
    let saves: DraftPickRecord?
    private var saved: DraftPickRecord?

    init(base: InMemoryDraftRepository, delay: Duration, saves: DraftPickRecord?) {
        self.base = base
        self.delay = delay
        self.saves = saves
    }

    func fetchPicks(_ leagueID: LeagueID) async throws(APIError) -> [DraftPickRecord] {
        try await base.fetchPicks(leagueID) + [saved].compactMap { $0 }
    }

    func fetchCounterpicks(_ leagueID: LeagueID) async throws(APIError) -> [DraftCounterpick] {
        try await base.fetchCounterpicks(leagueID)
    }

    func fetchCounterpickOptions(_ leagueID: LeagueID, teamID: TeamID) async throws(APIError) -> [CounterpickOption] {
        try await base.fetchCounterpickOptions(leagueID, teamID: teamID)
    }

    func submit(_ attempt: DraftAttempt) async throws(APIError) -> DraftSubmissionResult {
        try? await Task.sleep(for: delay)
        let result = try await base.submit(attempt)
        if let saves, attempt.selection == .movie(saves.movie?.tmdbID ?? TMDbID(rawValue: 0)) { saved = saves }
        return result
    }

    func startDraft(_ leagueID: LeagueID) async throws(APIError) { try await base.startDraft(leagueID) }
    func startCounterpickRound(_ leagueID: LeagueID) async throws(APIError) { try await base.startCounterpickRound(leagueID) }
    func skipCounterpickRound(_ leagueID: LeagueID, endRemaining: Bool) async throws(APIError) {
        try await base.skipCounterpickRound(leagueID, endRemaining: endRemaining)
    }
}

/// A draft room screen inside the league tab bar and top bar, as the app shows it.
private struct PreviewEnvironment: ViewModifier {
    let room: DraftPreviewData.Room
    let router: ShellRouter
    let inbox: InboxStore
    let wishlist: WishlistStore
    let projections: ProjectionStore?

    func body(content: Content) -> some View {
        content
            .environment(room.environment)
            .environment(router)
            .environment(inbox)
            .environment(wishlist)
            .environment(\.leagueSelection, room.selection)
            .environment(\.projectionStore, projections)
    }
}

struct DraftPreviewScreen: View {
    enum Variant {
        case setup, live, picker, counterpick, offline
        /// The live room mid-pick: the slot says "Saving your pick…".
        case saving
        /// Alice's pick has landed; the gold ring stays for the screenshot.
        case landed
        /// Plays Alice's pick a few seconds after opening, for a recording.
        case autoPick
    }

    let variant: Variant

    @State private var room: DraftPreviewData.Room
    /// Projected scores (Beta) for the projected variants; nil otherwise.
    @State private var projections: ProjectionStore? = nil
    @State private var router = ShellRouter()
    @State private var inbox: InboxStore
    @State private var wishlist: WishlistStore
    @State private var model: DraftRoomModel?
    @State private var tab = 1
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// Plays the pick as Reduce Motion does whatever the system setting
    /// (`accessibilityReduceMotion` can't be set from a scene).
    private let forcesReduceMotion: Bool

    init(_ variant: Variant, projected: Bool = false, reduceMotion: Bool = false) {
        self.variant = variant
        self.forcesReduceMotion = reduceMotion
        let room: DraftPreviewData.Room = switch variant {
        case .setup: DraftPreviewData.setupRoom()
        case .offline: DraftPreviewData.liveRoom(projected: projected)
        // Holds the slot at "Saving your pick…" for the screenshot.
        case .saving: DraftPreviewData.liveRoom(projected: projected, picksSaveAfter: .seconds(3600))
        case .live, .picker, .landed, .autoPick: DraftPreviewData.liveRoom(projected: projected, picksSaveAfter: .milliseconds(900))
        case .counterpick: DraftPreviewData.counterpickRoom(projected: projected)
        }
        _room = State(initialValue: room)
        if projected {
            let store = ProjectionStore(leagueID: room.selection.season.id, seasonIsLive: true, repository: room.environment.movies)
            store.learn(DraftPreviewData.titles.indices.map { (DraftPreviewData.movie($0).id, DraftPreviewData.movie($0).tmdbID) })
            _projections = State(initialValue: store)
        }
        _inbox = State(initialValue: InboxStore(userID: DraftPreviewData.alice, repository: InMemoryNotificationRepository()))
        _wishlist = State(initialValue: WishlistStore(userID: DraftPreviewData.alice, repository: room.environment.wishlists))
    }

    var body: some View {
        Group {
            if let model {
                if variant == .picker {
                    DraftMoviePickerSheet(room: model)
                } else {
                    TabView(selection: $tab) {
                        Tab(LeagueTab.home.title, systemImage: LeagueTab.home.systemImage, value: 0) { Color.frBackground }
                        Tab(LeagueTab.draft.title, systemImage: LeagueTab.draft.systemImage, value: 1) {
                            NavigationStack {
                                DraftRoomContent(model: model)
                                    .background(Color.frBackground)
                                    .leagueTopBar()
                            }
                        }
                        Tab(LeagueTab.roster.title, systemImage: LeagueTab.roster.systemImage, value: 2) { Color.frBackground }
                    }
                }
            } else {
                Color.frBackground
            }
        }
        .modifier(environment)
        // The picker sheet, as SignedInRootView presents it.
        .sheet(item: $router.sheet) { sheet in
            if case .draftMoviePicker(let handle) = sheet {
                DraftMoviePickerSheet(room: handle.model).modifier(environment)
            }
        }
        .task {
            let environment = room.environment
            let model = DraftRoomModel(
                selection: room.selection,
                leagues: environment.leagues,
                lifecycle: environment.leagueLifecycle,
                draft: environment.draft,
                changeFeed: nil,
                picker: DraftMoviePickerModel(movies: environment.movies, wishlist: wishlist, seasonYear: room.selection.season.seasonYear)
            )
            await model.refresh()
            if variant == .offline { await simulateLostConnection(model) }
            self.model = model
            await playPick(model)
        }
    }

    private var environment: PreviewEnvironment {
        PreviewEnvironment(room: room, router: router, inbox: inbox, wishlist: wishlist, projections: projections)
    }

    /// `.saving`, `.landed` and `.autoPick` make Alice's pick themselves;
    /// in the others a pick tapped in the picker plays the same way.
    private func playPick(_ model: DraftRoomModel) async {
        guard [.saving, .landed, .autoPick].contains(variant),
              let movie = DraftPreviewData.liveRoomNextPick?.movie
        else { return }
        if variant == .landed { model.pickMoment.ringDuration = .seconds(3600) }
        // Let the picker's first page load and the screen settle first.
        try? await Task.sleep(for: variant == .autoPick ? .seconds(3) : .seconds(1.5))
        let result = MovieSearchResult(tmdbID: movie.tmdbID, title: movie.title, posterURL: movie.posterURL)
        await model.draftWithMoment(result, fromSheet: false, reduceMotion: forcesReduceMotion || reduceMotion)
    }

    /// V2DraftOffline: a pick whose response was lost, then the connection drops.
    private func simulateLostConnection(_ model: DraftRoomModel) async {
        guard let draft = room.environment.draft as? InMemoryDraftRepository else { return }
        await draft.setFailure(.timedOut(requestID: "preview"))
        let zelda = DraftPreviewData.movie(5)
        await model.submit(.movie(zelda.tmdbID), title: zelda.title)
        await draft.setFailure(.network(code: .notConnectedToInternet, requestID: "preview"))
        await model.refresh()
    }
}

#Preview("Setup") { DraftPreviewScreen(.setup) }
#Preview("Live") { DraftPreviewScreen(.live) }
#Preview("Picker") { DraftPreviewScreen(.picker) }
#Preview("Counterpick") { DraftPreviewScreen(.counterpick) }
#Preview("Offline") { DraftPreviewScreen(.offline) }
#Preview("Saving a pick") { DraftPreviewScreen(.saving) }
#Preview("Pick landed") { DraftPreviewScreen(.landed) }
#Preview("Picker, projected") { DraftPreviewScreen(.picker, projected: true) }
#Preview("Counterpick, projected") { DraftPreviewScreen(.counterpick, projected: true) }
#endif
