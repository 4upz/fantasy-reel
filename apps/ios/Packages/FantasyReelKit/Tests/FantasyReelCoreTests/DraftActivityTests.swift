import Foundation
import Testing
@testable import FantasyReelCore

/// The server builds the draft Live Activity's state and iOS decodes it with a
/// plain `JSONDecoder` (APNs gives us no say). These read the same fixture the
/// Edge Function tests use, so a key or date format drifting on either side fails.
struct DraftActivityTests {
    private struct Fixture: Decodable {
        struct Case: Decodable {
            let name: String
            let expected: [String: DraftActivityContent]
        }
        let cases: [Case]
    }

    private static func fixtureData() throws -> Data {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try Data(contentsOf: root.appending(path: "supabase/functions/_shared/fixtures/draft-live-activity.json"))
    }

    private func state(_ caseName: String, _ user: String) throws -> DraftActivityContent {
        let fixture = try JSONDecoder().decode(Fixture.self, from: Self.fixtureData())
        let match = try #require(fixture.cases.first { $0.name == caseName })
        return try #require(match.expected[user])
    }

    private let alice = "11111111-1111-4111-8111-111111111111"
    private let bob = "22222222-2222-4222-8222-222222222222"
    private let carol = "33333333-3333-4333-8333-333333333333"

    @Test func everyServerStateDecodesAndRoundTrips() throws {
        let fixture = try JSONDecoder().decode(Fixture.self, from: Self.fixtureData())
        #expect(fixture.cases.count >= 7)
        for state in fixture.cases.flatMap(\.expected.values) {
            let again = try JSONDecoder().decode(DraftActivityContent.self, from: JSONEncoder().encode(state))
            #expect(again == state)
        }
    }

    @Test func datesAreSwiftReferenceSeconds() throws {
        let picking = try state("someone else is picking", alice)
        // 19:10 UTC on 2 Jan 2027, the fixture's first pick.
        #expect(picking.turnStartedAt == ISO8601DateFormatter().date(from: "2027-01-02T19:10:00Z"))
    }

    @Test func someoneElsePicking() throws {
        let s = try state("someone else is picking", alice)
        #expect(s.status == .picking)
        #expect(s.headline == "Bob is picking")
        #expect(s.detail == "You're up in 4 picks")
        #expect(s.lastPick == "Alice took Paper Moons")
        #expect(s.progressLabel == "Pick 2 of 6")
        #expect(s.compactLabel == "in 4")
        #expect(s.bulbs() == 4)
    }

    @Test func yourMoments() throws {
        let next = try state("someone else is picking", carol)
        #expect(next.status == .upNext && next.status.isYourMoment)
        #expect(next.headline == "You're up next")
        #expect(next.detail == "Bob is picking · round 1")
        let clock = try state("the last pick of the draft", alice)
        #expect(clock.headline == "You're on the clock")
        #expect(clock.detail == "Round 2 · Bob took Harbor Lights")
        let auto = try state("someone else is picking", bob)
        #expect(auto.status == .autoPicking && !auto.status.isYourMoment)
        #expect(auto.headline == "Auto-draft is picking")
    }

    @Test func noTurnsLeft() throws {
        let s = try state("the last pick of the draft", bob)
        #expect(s.picksUntilYou == nil)
        #expect(s.detail == "Your picks are in")
        #expect(s.compactLabel == "Live")
    }

    @Test func counterpicksWaitingAndDone() throws {
        let counter = try state("counterpicks run in reverse", carol)
        #expect(counter.headline == "Counterpick round")
        #expect(counter.detail == "Bob is choosing · your picks are in")
        #expect(counter.progressLabel == "Counterpick 2 of 3")
        let waiting = try state("waiting for a start time in the next half hour", carol)
        #expect(waiting.headline == "Draft starts soon")
        #expect(waiting.detail == "You pick 3rd · 6 picks")
        #expect(waiting.startsAt != nil)
        let done = try state("the draft is done", alice)
        #expect(done.detail == "You drafted 2 movies")
        #expect(done.progressLabel == "Done")
    }

    @Test func unknownStatusFallsBackInsteadOfFailing() throws {
        let json = #"{"status":"somethingNew","phase":"draft","pickNumber":1,"totalPicks":4,"round":1,"turnStartedAt":0}"#
        let s = try JSONDecoder().decode(DraftActivityContent.self, from: Data(json.utf8))
        #expect(s.status == .picking)
    }

    @Test func ordinals() {
        #expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(DraftActivityContent.ordinal) == ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd"])
    }
}
