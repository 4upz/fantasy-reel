import SwiftUI

extension EnvironmentValues {
    /// Whether the system lays this screen's toolbar out vertically: iPhone
    /// Duo's side bar (iOS 27.1+). Always false before iOS 27.1. Set by
    /// `readsToolbarAxis()`.
    @Entry var toolbarIsVertical = false
}

extension View {
    /// Publishes `\.toolbarIsVertical` to this view's content, from the
    /// system's `\.toolbarVerticalEdge` where the OS has it.
    func readsToolbarAxis() -> some View {
        modifier(ToolbarAxisReader())
    }
}

private struct ToolbarAxisReader: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 27.1, *) {
            content.modifier(ToolbarVerticalEdgeReader())
        } else {
            content
        }
    }
}

@available(iOS 27.1, *)
private struct ToolbarVerticalEdgeReader: ViewModifier {
    @Environment(\.toolbarVerticalEdge) private var edge

    func body(content: Content) -> some View {
        content.environment(\.toolbarIsVertical, edge != nil)
    }
}

extension ToolbarContent {
    /// Keeps this item in the Duo's vertical bar when it is too short for
    /// everything; lower-priority items fold into the overflow menu first.
    @ToolbarContentBuilder
    func keptInVerticalBar() -> some ToolbarContent {
        if #available(iOS 27.0, *) {
            visibilityPriority(.high)
        } else {
            self
        }
    }

    /// Asks the system to move this item into the Duo's vertical bar even
    /// though it sits in the leading group, which otherwise keeps its own
    /// horizontal bar above the content.
    @ToolbarContentBuilder
    func prefersVerticalBar() -> some ToolbarContent {
        if #available(iOS 27.1, *) {
            axisBehavior(.verticalPreferred)
        } else {
            self
        }
    }
}
