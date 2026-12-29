import SwiftUI

extension View {
    /// Reports whether an `FRPage` this is applied to lays its two columns out
    /// side by side. That takes a regular width *and* room for two
    /// `FRMetrics.minColumnWidth` columns; a regular-width page narrower than
    /// that stacks them, and then a screen still needs its compact controls
    /// (the Active / History switch, say). Mirrors `FRPageLayout`'s rule.
    func onPageSplitChange(_ action: @escaping (Bool) -> Void) -> some View {
        modifier(PageSplitReader(action: action))
    }
}

private struct PageSplitReader: ViewModifier {
    let action: (Bool) -> Void

    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        let column = (width - 2 * FRMetrics.pageMargin - FRMetrics.columnGap) / 2
        let splits = sizeClass == .regular && column >= FRMetrics.minColumnWidth
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .onChange(of: splits, initial: true) { _, splits in action(splits) }
    }
}
