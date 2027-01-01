import FantasyReelCore
import Foundation
import Testing
@testable import FantasyReelAPI

/// Opening a notification marks it read, from the inbox or from a push (F-17, O-01).
@MainActor
struct InboxStoreTests {
    /// Keeps rows like the server, and can refuse a save.
    private actor Repository: NotificationRepository {
        private var rows: [AppNotification]
        private let refusesMarks: Bool
        private(set) var marked: [[NotificationID]] = []

        init(_ rows: [AppNotification], refusesMarks: Bool = false) {
            self.rows = rows
            self.refusesMarks = refusesMarks
        }

        func fetchLatest(for userID: UserID) async throws(APIError) -> [AppNotification] { rows }

        func markRead(_ ids: [NotificationID], at date: Date) async throws(APIError) {
            marked.append(ids)
            if refusesMarks { throw APIError.timedOut(requestID: "test") }
            for index in rows.indices where ids.contains(rows[index].id) { rows[index].readAt = date }
        }
    }

    private func row(_ id: NotificationID) -> AppNotification {
        AppNotification(
            id: id, userID: "alice", type: .movieScored, title: "Scored", body: "Your movie scored.",
            createdAt: Date(timeIntervalSince1970: 1_800_000_000)
        )
    }

    private func store(_ repository: Repository) -> InboxStore {
        InboxStore(userID: "alice", repository: repository)
    }

    @Test func openingMarksReadAtOnceAndSavesIt() async {
        let repository = Repository([row("one"), row("two")])
        let inbox = store(repository)
        await inbox.refresh()

        let save = inbox.markRead("one")
        #expect(inbox.unreadCount == 1, "shown before the save finishes")
        await save?.value
        #expect(await repository.marked == [["one"]])

        #expect(inbox.markRead("one") == nil, "already read, so nothing to save")
        await inbox.refresh()
        #expect(inbox.unreadCount == 1)
    }

    @Test func aPushOpenedBeforeTheInboxLoadsIsMarkedRead() async {
        let repository = Repository([row("one")])
        let inbox = store(repository)

        let save = inbox.markRead("one")
        await inbox.refresh()
        #expect(inbox.unreadCount == 0)
        await save?.value
        #expect(await repository.marked == [["one"]])
    }

    @Test func aFailedSaveBringsTheUnreadStateBack() async {
        let inbox = store(Repository([row("one")], refusesMarks: true))
        await inbox.refresh()

        await inbox.markRead("one")?.value
        #expect(inbox.unreadCount == 1)
        #expect(inbox.markError != nil)
        #expect(inbox.markRead("one") != nil, "can be tried again")
    }

    @Test func markAllReadSavesEveryUnreadRow() async {
        let repository = Repository([row("one"), row("two")])
        let inbox = store(repository)
        await inbox.refresh()

        await inbox.markAllRead()
        #expect(inbox.unreadCount == 0)
        #expect(await repository.marked == [["one", "two"]])
    }
}
