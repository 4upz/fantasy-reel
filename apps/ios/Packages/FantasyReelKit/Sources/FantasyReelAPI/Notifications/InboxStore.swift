import FantasyReelCore
import Foundation
import Observation

/// The latest notifications and the unread badge (F-17).
///
/// Like the web bell, it loads the latest 50 and counts unread among those, and
/// refetches when opened; the inbox is not live. The shell owns it because the
/// bell badge shows on every league screen; the Notifications screen reads and
/// marks through the same store so the badge and list never disagree.
@Observable
@MainActor
public final class InboxStore {
    public private(set) var notifications: [AppNotification] = []
    public private(set) var loadError: String?
    /// A mark-read that failed; separate so it doesn't read as a failed load.
    public private(set) var markError: String?
    public private(set) var hasLoaded = false

    private let userID: UserID
    private let repository: any NotificationRepository
    /// Marked here, kept so a refresh that started before the mark can't
    /// bring the unread dot back.
    private var markedRead: [NotificationID: Date] = [:]

    public init(userID: UserID, repository: any NotificationRepository) {
        self.userID = userID
        self.repository = repository
    }

    public var unreadCount: Int {
        notifications.lazy.filter { $0.readAt == nil }.count
    }

    /// The badge text: capped at "9+" like the web bell.
    public var badgeText: String? {
        switch unreadCount {
        case 0: nil
        case 1...9: String(unreadCount)
        default: "9+"
        }
    }

    public func refresh() async {
        do {
            var latest = try await repository.fetchLatest(for: userID)
            for index in latest.indices where latest[index].readAt == nil {
                latest[index].readAt = markedRead[latest[index].id]
            }
            notifications = latest
            loadError = nil
            markError = nil
        } catch {
            // Leaving the screen cancels the read; that isn't a failure.
            if error.isCancellation { return }
            loadError = error.userMessage
        }
        hasLoaded = true
    }

    /// Marks one notification read as it's opened: at once here, then saved by
    /// a task this store owns, so leaving the screen can't drop it. Works for a
    /// notification the inbox hasn't loaded yet (one opened from a push).
    /// Returns the save, or nil when it was already read.
    @discardableResult
    public func markRead(_ id: NotificationID) -> Task<Void, Never>? {
        guard markedRead[id] == nil,
              notifications.first(where: { $0.id == id })?.readAt == nil
        else { return nil }
        let now = Date()
        markLocally([id], at: now)
        return Task { await save([id], at: now) }
    }

    /// Marks every loaded unread notification read.
    public func markAllRead() async {
        let unread = notifications.filter { $0.readAt == nil }.map(\.id)
        guard !unread.isEmpty else { return }
        let now = Date()
        markLocally(unread, at: now)
        await save(unread, at: now)
    }

    /// Saves marks already shown; a failure puts the unread state back.
    private func save(_ ids: [NotificationID], at date: Date) async {
        do {
            try await repository.markRead(ids, at: date)
        } catch {
            let failed = Set(ids)
            for id in failed { markedRead[id] = nil }
            for index in notifications.indices
            where failed.contains(notifications[index].id) && notifications[index].readAt == date {
                notifications[index].readAt = nil
            }
            markError = error.userMessage
        }
    }

    private func markLocally(_ ids: [NotificationID], at date: Date) {
        markError = nil
        let marked = Set(ids)
        for id in marked { markedRead[id] = date }
        for index in notifications.indices where marked.contains(notifications[index].id) {
            notifications[index].readAt = date
        }
    }
}
