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
    /// stays at the screen's edge. Apply to the scroll view itself. Narrower
    /// than the column plus its margins it adds only the part of
    /// `\.frPageMargin` beyond the rows' own `FRMetrics.pageMargin`.
    func frReadableScrollContent() -> some View {
        modifier(FRReadableScrollContent(isList: false))
    }

    /// `frReadableScrollContent()` for a `List`. A List takes the larger of
    /// a side's content margin and its safe area rather than their sum, so
    /// beside the open Duo's side bar it needs the bar's inset added back.
    func frReadableListContent() -> some View {
        modifier(FRReadableScrollContent(isList: true))
    }

    /// Reads the side margin iOS itself picks for this screen (the window's
    /// minimum layout margin: 16pt on an iPhone, 20pt on both of iPhone
    /// Duo's screens) into `\.frPageMargin` for everything below. Apply once,
    /// on the app's `WindowGroup` content. Apple's guidance for iPhone Duo
    /// is to follow the system margins rather than a fixed number, and size
    /// class alone can't tell the Duo's outer screen from an iPhone.
    func frSystemPageMargin() -> some View {
        modifier(FRSystemPageMargin())
    }
}

extension EnvironmentValues {
    /// The page's side margin, measured from the safe area: iOS's own minimum
    /// layout margin, never less than `FRMetrics.pageMargin`. Set by
    /// `frSystemPageMargin()`. `FRPage`, the scroll-content helpers and the
    /// bottom action bar use it; rows inside them keep `FRMetrics.pageMargin`.
    @Entry var frPageMargin: CGFloat = FRMetrics.pageMargin
}

private struct FRSystemPageMargin: ViewModifier {
    @State private var margin = FRMetrics.pageMargin
    @State private var size = CGSize.zero

    func body(content: Content) -> some View {
        content
            .environment(\.frPageMargin, margin)
            .onGeometryChange(for: CGSize.self) { $0.size } action: { size = $0 }
            .background {
                SystemMarginReader(size: size) { margin = $0 }
                    .frame(width: 0, height: 0)
                    .accessibilityHidden(true)
            }
    }
}

/// Reports the window root view controller's `systemMinimumLayoutMargins`
/// whenever the window changes size (opening or closing the Duo, rotating).
private struct SystemMarginReader: UIViewControllerRepresentable {
    /// Only here so a size change calls `updateUIViewController`.
    let size: CGSize
    let onChange: (CGFloat) -> Void

    func makeUIViewController(context: Context) -> Controller { Controller() }

    func updateUIViewController(_ controller: Controller, context: Context) {
        controller.onChange = onChange
        controller.readSoon()
    }

    final class Controller: UIViewController {
        var onChange: ((CGFloat) -> Void)?
        private var reported: CGFloat?

        override func viewDidAppear(_ animated: Bool) {
            super.viewDidAppear(animated)
            readSoon()
        }

        /// After the pass that changed the size, so the root has its new margins.
        func readSoon() {
            DispatchQueue.main.async { [weak self] in self?.read() }
        }

        private func read() {
            guard let root = view.window?.rootViewController else { return }
            let system = root.systemMinimumLayoutMargins
            let margin = max(FRMetrics.pageMargin, system.leading, system.trailing)
            guard margin != reported else { return }
            reported = margin
            onChange?(margin)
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
    @Environment(\.frPageMargin) private var pageMargin
    @State private var margins = Margins()

    struct Margins: Equatable {
        var column: CGFloat = 0
        var leading: CGFloat = 0
        var trailing: CGFloat = 0
    }

    func body(content: Content) -> some View {
        // Rows pad themselves with `FRMetrics.pageMargin`; this adds the rest
        // of the page margin (4pt on iPhone Duo), so List and FRPage pages
        // line up.
        let extra = max(0, pageMargin - FRMetrics.pageMargin)
        content
            .contentMargins(.leading, margins.leading, for: .scrollContent)
            .contentMargins(.trailing, margins.trailing, for: .scrollContent)
            .environment(\.frScrollContentMargin, margins.column)
            // The measured width is already inside the safe area, so on the
            // open Duo the column centers beside the side bar, as FRPage's does.
            .onGeometryChange(for: Margins.self) { geometry in
                let column = extra + max(0, (geometry.size.width - FRMetrics.readableWidth - 2 * (FRMetrics.pageMargin + extra)) / 2).rounded(.down)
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
    @Environment(\.frPageMargin) private var pageMargin

    func body(content: Content) -> some View {
        let bleed = layoutWidth == .compact ? pageMargin : 0
        content
            .contentMargins(.horizontal, bleed, for: .scrollContent)
            .padding(.horizontal, -bleed)
    }
}
