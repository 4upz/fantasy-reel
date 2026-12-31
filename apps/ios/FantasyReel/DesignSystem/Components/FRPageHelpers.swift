import SwiftUI
import UIKit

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
    /// stays at the screen's edge. Apply to the scroll view itself. On a
    /// compact screen narrower than the column plus its margins it changes
    /// nothing; on a wide one it also adds `FRMetrics.wideScreenInset`.
    func frReadableScrollContent() -> some View {
        modifier(FRReadableScrollContent(isList: false))
    }

    /// `frReadableScrollContent()` for a `List`. A List takes the larger of
    /// a side's content margin and its safe area rather than their sum, so
    /// beside the open Duo's side bar it needs the bar's inset added back.
    func frReadableListContent() -> some View {
        modifier(FRReadableScrollContent(isList: true))
    }

    /// Moves a large navigation title in by `FRMetrics.wideScreenInset` on a
    /// wide page, so it lines up with content that `frReadableListContent()`
    /// or `FRPage` has moved in. Toolbar buttons stay where they are. Apply
    /// next to `.navigationBarTitleDisplayMode(.large)`.
    func frWideLargeTitleMargin() -> some View {
        modifier(FRWideLargeTitleMargin())
    }
}

private struct FRWideLargeTitleMargin: ViewModifier {
    @Environment(\.horizontalSizeClass) private var sizeClass

    func body(content: Content) -> some View {
        content.background {
            LargeTitleIndent(indent: sizeClass == .regular ? FRMetrics.wideScreenInset : 0)
                .frame(width: 0, height: 0)
                .accessibilityHidden(true)
        }
    }
}

/// Indents the large title of the navigation item it ends up under through
/// that item's own appearances, so other screens in the stack keep theirs.
private struct LargeTitleIndent: UIViewControllerRepresentable {
    let indent: CGFloat

    func makeUIViewController(context: Context) -> Controller { Controller() }

    func updateUIViewController(_ controller: Controller, context: Context) {
        controller.indent = indent
    }

    final class Controller: UIViewController {
        var indent: CGFloat = 0 {
            didSet { if indent != oldValue { apply() } }
        }

        override func didMove(toParent parent: UIViewController?) {
            super.didMove(toParent: parent)
            apply()
        }

        override func viewWillAppear(_ animated: Bool) {
            super.viewWillAppear(animated)
            apply()
        }

        /// The controller the navigation stack shows: the nearest ancestor
        /// whose parent is the navigation controller.
        private var stackItem: UIViewController? {
            var current: UIViewController? = self
            while let controller = current, !(controller.parent is UINavigationController) {
                current = controller.parent
            }
            return current
        }

        /// Whether this controller set the item's appearances, so folding
        /// closed hands them back to the bar.
        private var overridesItem = false

        /// Compact screens never touch the item, so phones draw exactly what
        /// the system draws. On a wide screen only the large title's
        /// paragraph style differs from the bar's own appearances.
        private func apply() {
            guard let item = stackItem?.navigationItem,
                  let bar = stackItem?.navigationController?.navigationBar else { return }
            guard indent > 0 else {
                if overridesItem {
                    item.standardAppearance = nil
                    item.scrollEdgeAppearance = nil
                    overridesItem = false
                }
                return
            }
            let paragraph = NSMutableParagraphStyle()
            paragraph.firstLineHeadIndent = indent
            paragraph.headIndent = indent
            let standard = bar.standardAppearance.copy()
            standard.largeTitleTextAttributes[.paragraphStyle] = paragraph
            // A nil scroll-edge appearance means "standard, transparent", so
            // build that rather than copying the scrolled background.
            let scrollEdge: UINavigationBarAppearance
            if let barEdge = bar.scrollEdgeAppearance {
                scrollEdge = barEdge.copy()
            } else {
                scrollEdge = UINavigationBarAppearance()
                scrollEdge.configureWithTransparentBackground()
                scrollEdge.titleTextAttributes = bar.standardAppearance.titleTextAttributes
                scrollEdge.largeTitleTextAttributes = bar.standardAppearance.largeTitleTextAttributes
            }
            scrollEdge.largeTitleTextAttributes[.paragraphStyle] = paragraph
            item.standardAppearance = standard
            item.scrollEdgeAppearance = scrollEdge
            overridesItem = true
        }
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
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var margins = Margins()

    struct Margins: Equatable {
        var column: CGFloat = 0
        var leading: CGFloat = 0
        var trailing: CGFloat = 0
    }

    func body(content: Content) -> some View {
        // Rows pad themselves with `pageMargin`; a wide page adds the
        // `wideScreenInset` FRPage adds, so both kinds of page line up.
        let extra = FRMetrics.pageMargin(for: FRLayoutWidth(sizeClass)) - FRMetrics.pageMargin
        content
            .contentMargins(.leading, margins.leading, for: .scrollContent)
            .contentMargins(.trailing, margins.trailing, for: .scrollContent)
            .environment(\.frScrollContentMargin, margins.column)
            // The measured width is already inside the safe area, so on the
            // open Duo the column centers beside the side bar, as FRPage's does.
            .onGeometryChange(for: Margins.self) { geometry in
                let margin = FRMetrics.pageMargin + extra
                let column = extra + max(0, (geometry.size.width - FRMetrics.readableWidth - 2 * margin) / 2).rounded(.down)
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
