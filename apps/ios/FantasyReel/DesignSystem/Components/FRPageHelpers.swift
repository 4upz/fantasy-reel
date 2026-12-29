import SwiftUI

// Small companions to `FRPage` for content that can't be a plain column of it.

extension View {
    /// Lets a horizontal carousel (cast, recent searches, posters) run past
    /// the page margin to the screen edges on a compact page. On a wide page
    /// the column ends mid-screen, so the carousel stays inside it. Apply to
    /// the carousel's `ScrollView(.horizontal)`.
    func frCarouselBleed() -> some View {
        modifier(FRCarouselBleed())
    }

    /// Caps a view that can't sit inside an `FRPage` (a `List`, a sheet's
    /// own scroll content) at `FRMetrics.readableWidth`, centered. Narrower
    /// than that it changes nothing, so it needs no size-class check.
    func frReadableColumn() -> some View {
        frame(maxWidth: FRMetrics.readableWidth)
            .frame(maxWidth: .infinity)
    }

    /// The same reading column for a scroll view whose rows pad themselves
    /// with the page margin (a `List`, a sheet's `ScrollView`): side margins
    /// on its scroll content, so the gutters still scroll and the indicator
    /// stays at the screen's edge. Apply to the scroll view itself; narrower
    /// than the column plus its margins it changes nothing.
    func frReadableScrollContent() -> some View {
        modifier(FRReadableScrollContent())
    }
}

extension EnvironmentValues {
    /// The side margin `frReadableScrollContent()` adds to its scroll view's
    /// content. A plain `List`'s section headers don't take content margins,
    /// so a header adds this to its own row insets to stay on the column.
    @Entry var frScrollContentMargin: CGFloat = 0
}

private struct FRReadableScrollContent: ViewModifier {
    @State private var margin: CGFloat = 0

    func body(content: Content) -> some View {
        content
            .contentMargins(.horizontal, margin, for: .scrollContent)
            .environment(\.frScrollContentMargin, margin)
            // Measured inside the safe area: on the open Duo the system bar
            // sits on the right edge, and the column centers beside it, as
            // FRPage's does. Content margins add to the safe area.
            .onGeometryChange(for: CGFloat.self) { geometry in
                let width = geometry.size.width - geometry.safeAreaInsets.leading - geometry.safeAreaInsets.trailing
                return max(0, (width - FRMetrics.readableWidth - 2 * FRMetrics.pageMargin) / 2).rounded(.down)
            } action: { margin = $0 }
    }
}

private struct FRCarouselBleed: ViewModifier {
    @Environment(\.frLayoutWidth) private var layoutWidth

    func body(content: Content) -> some View {
        let bleed = layoutWidth == .compact ? FRMetrics.pageMargin : 0
        content
            .contentMargins(.horizontal, bleed, for: .scrollContent)
            .padding(.horizontal, -bleed)
    }
}
