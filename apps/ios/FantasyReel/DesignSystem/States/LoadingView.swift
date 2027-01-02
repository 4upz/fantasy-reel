import SwiftUI

/// A generic skeleton of movie rows, read by VoiceOver as `label`
/// ("Loading roster…"). Prefer a skeleton in the shape of the screen's own
/// content (`Glimmer.swift`); this is the fallback for a short list.
struct LoadingView: View {
    private let label: String
    private let rows: Int
    private let leading: SkeletonLeading
    private let trailing: SkeletonTrailing

    init(
        label: String = "Loading…",
        rows: Int = 4,
        leading: SkeletonLeading = .poster,
        trailing: SkeletonTrailing = .value
    ) {
        self.label = label
        self.rows = rows
        self.leading = leading
        self.trailing = trailing
    }

    var body: some View {
        LoadingPlaceholder(label: label) {
            SkeletonRowGroup(count: rows, leading: leading, trailing: trailing)
        }
    }
}

#if DEBUG
#Preview("Loading") {
    FRPreviewCanvas {
        LoadingView(label: "Loading roster…")
    }
}
#endif
