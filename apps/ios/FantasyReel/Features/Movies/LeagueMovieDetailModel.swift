import FantasyReelAPI
import FantasyReelCore
import Foundation
import Observation

/// Everything the movie detail screen shows, read together: TMDb details
/// (required), then the parts that only add to it (our score of record, the
/// season's holding, franchise history, a Beta projection). A failed extra
/// leaves its section out with a note rather than failing the screen.
@Observable
@MainActor
final class LeagueMovieDetailModel {
    private(set) var state: LoadState<MovieDetails> = .idle
    /// Our `movies` row: the Rotten Tomatoes score and default-rule points.
    private(set) var movie: Movie?
    /// The season's holding of this movie (`team_holdings`), if any.
    private(set) var holding: TeamHolding?
    private(set) var franchise: FranchiseHistory?
    private(set) var projection: MovieProjection?
    /// Set when the league or score reads failed (the screen still shows TMDb data).
    private(set) var leagueError: String?
    private(set) var franchiseError: String?
    /// The holding read failed, so who holds the movie is unknown (never
    /// shown as "Available").
    private(set) var holdingUnknown = false

    let tmdbID: TMDbID
    /// The season (nil outside a league) and time of the last full read, so a
    /// screen reappearing (back from a franchise film) doesn't read it all again.
    private var loaded: (league: LeagueID?, at: Date)?
    private let freshness: TimeInterval = 60
    /// Bumped by each load; only the newest one writes what it read.
    private var generation = 0
    /// Seasons this screen already asked to project the movie on the spot:
    /// the server rate limits that per user, so once per season is enough.
    private var projectedOnView: Set<LeagueID> = []
    private let movies: any MovieRepository
    private let leagueMovies: any LeagueMovieRepository

    init(tmdbID: TMDbID, movies: any MovieRepository, leagueMovies: any LeagueMovieRepository) {
        self.tmdbID = tmdbID
        self.movies = movies
        self.leagueMovies = leagueMovies
    }

    /// Reads (or rereads) the movie in a season, or outside one when `league`
    /// is nil. Safe to call again after a bid, drop or trade elsewhere.
    func load(league: League?, force: Bool = true) async {
        if !force, let loaded, loaded.league == league?.id, state.value != nil,
           Date().timeIntervalSince(loaded.at) < freshness { return }
        generation += 1
        let current = generation
        if state.value == nil { state = .loading }
        if loaded != nil, loaded?.league != league?.id {
            // Another season: nothing from the last one applies.
            holding = nil
            movie = nil
            projection = nil
        }
        let tmdbID = tmdbID
        let movies = movies
        let leagueMovies = leagueMovies

        async let details = Self.attempt { () async throws(APIError) in try await movies.details(tmdbID) }
        async let movieRow = Self.attempt { () async throws(APIError) in try await leagueMovies.fetchMovie(tmdbID) }
        async let holdingRow = Self.attempt { () async throws(APIError) -> TeamHolding? in
            guard let league else { return nil }
            return try await leagueMovies.fetchHolding(of: tmdbID, in: league.id)
        }
        async let history = Self.attempt { () async throws(APIError) in try await movies.franchiseHistories([tmdbID]) }
        async let projections = Self.attempt { () async throws(APIError) -> MovieProjectionsResponse in
            // Projections are for movies still to be decided in a live season.
            guard let league, league.status != .completed else { return .disabled }
            return try await movies.projections(league: league.id, tmdbIDs: [tmdbID])
        }

        let (detailsResult, movieResult, holdingResult, historyResult, projectionResult) =
            await (details, movieRow, holdingRow, history, projections)
        // A load the screen abandoned (it went away) or a newer one replaced
        // saw only part of the picture: neither writes, nor counts as fresh.
        guard !Task.isCancelled, current == generation else { return }

        switch detailsResult {
        case .success(let details):
            state = .loaded(details)
            loaded = (league?.id, Date())
        case .failure(let error):
            if error.isCancellation { return }
            // Keep a screen that already loaded; a refresh failure only notes it.
            if state.value == nil {
                state = .failed(message: error.status == 404
                    ? "TMDb doesn't have this movie any more."
                    : "Couldn't load this movie. \(error.userMessage)")
                return
            }
        }

        var leagueFailure: APIError?
        switch movieResult {
        case .success(let row): movie = row
        case .failure(let error): leagueFailure = error
        }
        switch holdingResult {
        case .success(let row):
            holding = row
            holdingUnknown = false
        case .failure(let error):
            leagueFailure = leagueFailure ?? error
            // Don't hand actions a holding that may no longer be true.
            holding = nil
            holdingUnknown = true
        }
        leagueError = leagueFailure.flatMap { $0.isCancellation ? nil : "Couldn't load the score and who holds it. \($0.userMessage)" }

        switch historyResult {
        case .success(let histories):
            franchise = histories[tmdbID] ?? nil
            franchiseError = nil
        case .failure(let error):
            franchiseError = error.isCancellation ? nil : "Couldn't load franchise history. \(error.userMessage)"
        }

        // A projection is a Beta extra: when it can't be read, the card is
        // simply absent, as it is when the feature is off.
        switch projectionResult {
        case .success(let response):
            projection = response.projection(for: tmdbID)
            // The league has projections on but none is cached for this
            // movie: have one made now, as the web does when a movie opens.
            if case .enabled = response, projection == nil, let league { projectOnView(league: league.id) }
        case .failure: if league == nil { projection = nil }
        }
    }

    /// Projects the movie on the spot (TMDb only, up to 25 s) without holding
    /// the load, so pull to refresh doesn't wait on it. A failure, a rate
    /// limit or a movie that can't be projected leaves the card absent.
    private func projectOnView(league: LeagueID) {
        guard projectedOnView.insert(league).inserted else { return }
        let movies = movies
        let tmdbID = tmdbID
        Task { [weak self] in
            guard let response = try? await movies.projectViewed(league: league, tmdbID: tmdbID),
                  let projection = response.projection(for: tmdbID) else { return }
            self?.showViewedProjection(projection, league: league)
        }
    }

    private func showViewedProjection(_ projection: MovieProjection, league: LeagueID) {
        // Only while the screen still shows that season.
        guard loaded?.league == league, self.projection == nil else { return }
        self.projection = projection
    }

    private static func attempt<T: Sendable>(
        _ operation: @Sendable () async throws(APIError) -> T
    ) async -> Result<T, APIError> {
        do {
            return .success(try await operation())
        } catch {
            return .failure(error)
        }
    }
}
