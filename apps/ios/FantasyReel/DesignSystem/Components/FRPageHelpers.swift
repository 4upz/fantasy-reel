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
        modifier(FRReadableScrollContent(isList: false))
    }

    /// `frReadableScrollContent()` for a `List`. A List takes the larger of
    /// a side's content margin and its safe area rather than their sum, so
    /// beside the open Duo's side bar it needs the bar's inset added back.
    func frReadableListContent() -> some View {
        modifier(FRReadableScrollContent(isList: true))
    }

    /// Moves everything on a regular-width screen (iPhone Duo's open display)
    /// in from the side edges by `FRMetrics.wideScreenInset`, on top of the
    /// usual page margin: titles, toolbar buttons, the tab bar and page
    /// content all clear the display's large rounded corners. It adds to the
    /// safe area, so backgrounds and scroll views still reach the edges.
    /// Compact screens (every ordinary iPhone, the Duo closed) are unchanged.
    /// Applied once, on the app's `WindowGroup` content.
    func frWideScreenInset() -> some View {
        modifier(FRWideScreenInset())
    }
}

private struct FRWideScreenInset: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        content.safeAreaPadding(.horizontal, sizeClass == .regular ? FRMetrics.wideScreenInset : 0)
    }
}

extension EnvironmentValues {
    /// The side margin `frReadableScrollContent()` adds to its scroll view's
    /// content. A plain `List`'s section headers don't take content margins,
    /// so a header adds this to its own row insets to stay on the column.
    @Entry var frScrollContentMargin: CGFloat = 0
}

private struct FRReadableScrollContent: ViewModifier {
    let isList: Bool
    @State private var margins = Margins()

    struct Margins: Equatable {
        var column: CGFloat = 0
        var leading: CGFloat = 0
        var trailing: CGFloat = 0
    }

    func body(content: Content) -> some View {
        content
            .contentMargins(.leading, margins.leading, for: .scrollContent)
            .contentMargins(.trailing, margins.trailing, for: .scrollContent)
            .environment(\.frScrollContentMargin, margins.column)
            // The measured width is already inside the safe area, so on the
            // open Duo the column centers beside the side bar, as FRPage's does.
            .onGeometryChange(for: Margins.self) { geometry in
                let column = max(0, (geometry.size.width - FRMetrics.readableWidth - 2 * FRMetrics.pageMargin) / 2).rounded(.down)
                guard isList else { return Margins(column: column, leading: column, trailing: column) }
                return Margins(
                    column: column,
                    leading: column + geometry.safeAreaInsets.leading,
                    trailing: column + geometry.safeAreaInsets.trailing
                )
            } action: { margins = $0 }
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
