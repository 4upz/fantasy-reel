import SwiftUI

extension View {
    /// Reports whether an `FRPage` this is applied to lays its two columns out
    /// side by side, by `FRMetrics.splitColumnWidth(for:)`, the rule `FRPage`
    /// splits by. For a screen whose header, outside the columns, needs to
    /// know (the Active / History switch goes away when split); inside the
    /// columns read `\.frColumnsSplit`.
    func onPageSplitChange(_ action: @escaping (Bool) -> Void) -> some View {
        modifier(PageSplitReader(action: action))
    }
}

private struct PageSplitReader: ViewModifier {
    let action: (Bool) -> Void

    @Environment(\.horizontalSizeClass) private var sizeClass
    @Environment(\.frPageMargin) private var pageMargin
    @State private var width: CGFloat = 0

    func body(content: Content) -> some View {
        // FRPage measures its columns inside the page margins.
        let splits = sizeClass == .regular
            && FRMetrics.splitColumnWidth(for: width - 2 * pageMargin) != nil
        content
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
            .onChange(of: splits, initial: true) { _, splits in action(splits) }
    }
}
