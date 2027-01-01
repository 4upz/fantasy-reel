import SwiftUI

/// "Bid placed on Toy Story 5": something the person just did, confirmed on
/// the tab it belongs to after its sheet closes (M7). Held by `BidsStore` and
/// `TradesStore`, shown by `ConfirmationBanner` while it is fresh, which
/// lets it go a few seconds after it appears.
struct ActionConfirmation: Equatable, Identifiable {
    let id = UUID()
    let title: String
    let createdAt = Date()

    /// Long enough to read after a sheet slides away; a confirmation found
    /// later (coming back to the tab) is old news and isn't shown.
    var isFresh: Bool { Date().timeIntervalSince(createdAt) < 60 }
}

/// A success card whose checkmark draws itself in once (M7). The words say
/// what happened, so the checkmark is never the only signal; with Reduce
/// Motion on it is simply there. VoiceOver heard the same news from
/// `Announcer` when it happened, so the card is not announced again.
struct ConfirmationBanner: View {
    let confirmation: ActionConfirmation
    /// Called once the banner has been up long enough to read.
    let onExpire: () -> Void

    var body: some View {
        FRArrival("confirmation:\(confirmation.id)", tier: .change) { settled in
            HStack(spacing: 12) {
                ZStack {
                    if settled {
                        Image(systemName: "checkmark.circle.fill")
                            .transition(.symbolEffect(.drawOn))
                    }
                }
                .font(.title3)
                .foregroundStyle(Color.frSuccess)
                .frame(width: 28, height: 28)
                .accessibilityHidden(true)
                Text(confirmation.title)
                    .frFont(.rowTitle)
                    .foregroundStyle(Color.frText)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, FRMetrics.cardPadding)
            .padding(.vertical, 12)
            .frCardBackground(.success)
        }
        .frTransition(.move(edge: .top).combined(with: .opacity))
        // Leaving the screen cancels the wait (and the screen clears it).
        .task(id: confirmation.id) {
            try? await Task.sleep(for: .seconds(5))
            guard !Task.isCancelled else { return }
            frWithAnimation(.change) { onExpire() }
        }
    }
}
