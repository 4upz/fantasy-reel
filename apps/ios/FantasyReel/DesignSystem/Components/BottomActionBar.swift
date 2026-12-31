import SwiftUI

extension View {
    /// A tab's main action, pinned above the tab bar where the thumb already is
    /// and reachable however far the page scrolls ("Place Bid", "Propose
    /// Trade"). Use it only for the one or two actions the whole tab exists for;
    /// actions on a single row or card stay on that row or card, and the action
    /// is not repeated in the top bar or in the page. Pass the primary action
    /// first: at accessibility text sizes the buttons stack in that order.
    ///
    /// `safeAreaBar` gives the bar the iOS 26 scroll-edge effect, so content
    /// scrolling under it fades out instead of colliding with the buttons.
    func bottomActionBar<Actions: View>(
        isPresented: Bool = true,
        @ViewBuilder actions: () -> Actions
    ) -> some View {
        safeAreaBar(edge: .bottom) {
            if isPresented {
                BottomActionBarContent(actions: actions())
            }
        }
    }
}

/// Side by side in equal widths when every label fits on one line, otherwise
/// stacked in the order given (primary first). Stacking replaces mid-word
/// wrapping ("Counterpic / k") on narrow columns such as iPhone Duo's outer
/// display, where the vertical bar takes 84pt, and always applies at
/// accessibility text sizes.
private struct BottomActionBarContent<Actions: View>: View {
    let actions: Actions

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.horizontalSizeClass) private var sizeClass

    var body: some View {
        ActionBarLayout(spacing: 12, alwaysStacks: dynamicTypeSize.isAccessibilitySize) {
            actions
        }
        // Full-width buttons read as a banner on a wide page (iPhone Duo open).
        .frame(maxWidth: FRMetrics.actionBarWidth)
        .frame(maxWidth: .infinity)
        .padding(.horizontal, FRMetrics.pageMargin(for: FRLayoutWidth(sizeClass)))
        .padding(.vertical, 8)
    }
}

/// Equal-width columns when the widest button's one-line (ideal) width fits
/// in each column; otherwise one full-width button per row. Equal widths are
/// what the bar shows side by side, so the check is against the widest
/// label, not the total: "Place Bid" + "Counterpick" can fit in total yet
/// wrap "Counterpick" in its half.
private struct ActionBarLayout: Layout {
    var spacing: CGFloat
    var alwaysStacks: Bool

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let width = proposal.width ?? idealRowWidth(subviews)
        if let column = columnWidth(in: width, subviews: subviews) {
            let height = subviews.map { $0.sizeThatFits(.init(width: column, height: nil)).height }.max() ?? 0
            return CGSize(width: width, height: height)
        }
        let heights = subviews.map { $0.sizeThatFits(.init(width: width, height: nil)).height }
        return CGSize(width: width, height: heights.reduce(0, +) + spacing * CGFloat(max(subviews.count - 1, 0)))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        if let column = columnWidth(in: bounds.width, subviews: subviews) {
            var x = bounds.minX
            for subview in subviews {
                subview.place(
                    at: CGPoint(x: x, y: bounds.midY),
                    anchor: .leading,
                    proposal: .init(width: column, height: bounds.height)
                )
                x += column + spacing
            }
            return
        }
        var y = bounds.minY
        for subview in subviews {
            let height = subview.sizeThatFits(.init(width: bounds.width, height: nil)).height
            subview.place(at: CGPoint(x: bounds.minX, y: y), proposal: .init(width: bounds.width, height: height))
            y += height + spacing
        }
    }

    /// The width of each side-by-side column, or nil when the bar must stack.
    private func columnWidth(in width: CGFloat, subviews: Subviews) -> CGFloat? {
        guard !alwaysStacks, !subviews.isEmpty else { return alwaysStacks ? nil : width }
        let count = CGFloat(subviews.count)
        let column = (width - spacing * (count - 1)) / count
        let widestLabel = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        return widestLabel <= column ? column : nil
    }

    private func idealRowWidth(_ subviews: Subviews) -> CGFloat {
        let widest = subviews.map { $0.sizeThatFits(.unspecified).width }.max() ?? 0
        return widest * CGFloat(subviews.count) + spacing * CGFloat(max(subviews.count - 1, 0))
    }
}
