import SwiftUI

// Skeleton loading: while a screen loads it shows gray shapes in the layout
// the content will have, with a soft highlight (the glimmer) passing over
// them, instead of a spinner. Apple: "Show something as soon as possible ...
// consider showing placeholder text, graphics, or animations as content
// loads" (HIG, Loading). Rows and cards keep their real sizes, so nothing
// jumps when the content arrives.
//
// Spinners stay where the system or the HIG puts them: inside a button while
// its action runs (`.fr(_:isLoading:)`), in pull to refresh, beside a switch
// that is saving, and over an image that is uploading. Those are actions in
// progress, not content on its way.

// MARK: - Glimmer

extension View {
    /// Draws a moving highlight over this view's opaque pixels (its skeleton
    /// shapes) and hides it from VoiceOver and touches. Apply it to content
    /// without a background (a row's content, a card's content), never to a
    /// card or row group itself, or the highlight covers the whole surface.
    ///
    /// Every glimmer on screen shares one clock and places its band in global
    /// coordinates, so separate rows read as one sweep. With Reduce Motion on
    /// the band gives way to a slow fade, which does not move.
    func frGlimmer() -> some View {
        modifier(FRGlimmerModifier())
    }
}

extension EnvironmentValues {
    /// How far the glimmer's band travels, in points: the width of the
    /// skeleton it sweeps. `LoadingPlaceholder` sets it from its own width.
    @Entry var frGlimmerSpan: CGFloat = 440
}

nonisolated enum FRGlimmer {
    /// One sweep plus the pause before the next, in seconds.
    static let period: TimeInterval = 1.6
    /// The part of the period the band spends crossing the skeleton.
    static let sweepShare: Double = 0.7
    /// The band's width, in points.
    static let bandWidth: CGFloat = 160
    /// How long a skeleton waits before fading in, in seconds: most warm
    /// loads finish first, so nothing flickers.
    static let showDelay: TimeInterval = 0.15

    /// Where the band's leading edge is, in global points, `time` seconds
    /// since the reference date: off the leading edge, across `span`, then
    /// waiting off the trailing edge until the next sweep.
    static func bandX(time: TimeInterval, span: CGFloat) -> CGFloat {
        let phase = time.truncatingRemainder(dividingBy: period) / period
        let progress = min(phase / sweepShare, 1)
        return -bandWidth + CGFloat(progress) * (span + bandWidth)
    }
}

private struct FRGlimmerModifier: ViewModifier {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.frGlimmerSpan) private var span
    @State private var minX: CGFloat = 0
    @State private var dimmed = false

    func body(content: Content) -> some View {
        Group {
            if reduceMotion {
                content
                    .opacity(dimmed ? 0.55 : 1)
                    .onAppear {
                        withAnimation(.easeInOut(duration: FRGlimmer.period / 2).repeatForever(autoreverses: true)) {
                            dimmed = true
                        }
                    }
            } else {
                content
                    .overlay(alignment: .leading) { band }
                    .compositingGroup()
                    .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).minX } action: { minX = $0 }
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    private var band: some View {
        TimelineView(.animation(minimumInterval: 1 / 60)) { context in
            let x = FRGlimmer.bandX(time: context.date.timeIntervalSinceReferenceDate, span: span)
            // Between sweeps the band waits past the trailing edge: draw nothing.
            if x < span {
                LinearGradient(
                    colors: [.clear, Color.frSkeletonHighlight, .clear],
                    startPoint: .leading,
                    endPoint: .trailing
                )
                .frame(width: FRGlimmer.bandWidth)
                .offset(x: x - minX)
            }
        }
        // Only where the skeleton drew: the band never tints the gaps.
        .blendMode(.sourceAtop)
    }
}

// MARK: - Shapes

/// A gray skeleton shape of a fixed size (a poster, a button, a chart).
struct SkeletonBlock: View {
    private let width: CGFloat?
    private let height: CGFloat
    private let cornerRadius: CGFloat

    /// `width: nil` fills the available width.
    init(width: CGFloat? = nil, height: CGFloat, cornerRadius: CGFloat = 8) {
        self.width = width
        self.height = height
        self.cornerRadius = cornerRadius
    }

    var body: some View {
        RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
            .fill(Color.frSkeleton)
            .frame(width: width, height: height)
            .frame(maxWidth: width == nil ? .infinity : nil, alignment: .leading)
    }
}

/// A skeleton line of text in a type role: as tall as a line of real text in
/// that role (Dynamic Type included), so rows keep their real height.
struct SkeletonText: View {
    private let role: FRTextRole
    private let width: CGFloat?

    /// `width` is the longest the line gets; it shrinks to fit a narrow
    /// column. `nil` fills the width.
    init(_ role: FRTextRole, width: CGFloat?) {
        self.role = role
        self.width = width
    }

    var body: some View {
        Text(verbatim: "Ag")
            .frFont(role)
            .lineLimit(1)
            .hidden()
            .frame(maxWidth: width ?? .infinity, alignment: .leading)
            .overlay {
                GeometryReader { proxy in
                    let height = (proxy.size.height * 0.62).rounded()
                    RoundedRectangle(cornerRadius: min(6, height * 0.35), style: .continuous)
                        .fill(Color.frSkeleton)
                        .frame(height: height)
                        .frame(maxHeight: .infinity)
                }
            }
    }
}

// MARK: - Rows

/// What sits at the start of a skeleton row.
enum SkeletonLeading: Hashable {
    case none
    /// A 36×54 poster (`MovieRow`).
    case poster
    /// An avatar (`ListRow` with an `Avatar`).
    case avatar(Avatar.Size = .medium, rounded: Bool = false)
    /// A rank and a medium avatar (standings).
    case rankAvatar
    /// A square icon tile.
    case icon(CGFloat = 32)

    /// The separator inset of a row group holding these rows.
    var separatorInset: CGFloat {
        switch self {
        case .none: FRMetrics.plainSeparatorInset
        case .poster: FRMetrics.separatorInset
        case .avatar(let size, _): FRMetrics.rowPadding + size.points + FRMetrics.rowGap
        case .rankAvatar: 108
        case .icon(let side): FRMetrics.rowPadding + side + FRMetrics.rowGap
        }
    }
}

/// What sits at the end of a skeleton row.
enum SkeletonTrailing: Hashable {
    case none
    /// Points or a total in the 64pt trailing column.
    case value
    /// A compact button ("Pick", "Draft"): 34pt capsule.
    case button
    /// A switch.
    case toggle
    /// An icon button (the wishlist bookmark).
    case symbol
}

/// A skeleton of `ListRow` / `MovieRow`: the same padding, gaps and minimum
/// height, with lines in the title and meta roles. `index` varies the line
/// lengths so a group of rows doesn't look stamped. Keep it in step with
/// `ListRow`'s layout.
struct SkeletonRow: View {
    private let leading: SkeletonLeading
    private let trailing: SkeletonTrailing
    private let hasMeta: Bool
    private let isHero: Bool
    private let index: Int

    private static let titleWidths: [CGFloat] = [172, 128, 196, 148, 112, 160]
    private static let metaWidths: [CGFloat] = [116, 92, 136, 84, 104, 124]

    init(
        leading: SkeletonLeading = .poster,
        trailing: SkeletonTrailing = .value,
        hasMeta: Bool = true,
        isHero: Bool = false,
        index: Int = 0
    ) {
        self.leading = leading
        self.trailing = trailing
        self.hasMeta = hasMeta
        self.isHero = isHero
        self.index = index
    }

    var body: some View {
        HStack(spacing: FRMetrics.rowGap) {
            leadingView
            VStack(alignment: .leading, spacing: 2) {
                SkeletonText(.rowTitle, width: Self.titleWidths[index % Self.titleWidths.count])
                if hasMeta {
                    SkeletonText(.meta, width: Self.metaWidths[index % Self.metaWidths.count])
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            trailingView
        }
        .padding(.horizontal, FRMetrics.rowPadding)
        .padding(.vertical, 8)
        .frame(minHeight: isHero ? FRMetrics.heroRowHeight : FRMetrics.rowHeight)
    }

    @ViewBuilder
    private var leadingView: some View {
        switch leading {
        case .none:
            EmptyView()
        case .poster:
            SkeletonBlock(
                width: FRMetrics.posterThumb.width,
                height: FRMetrics.posterThumb.height,
                cornerRadius: FRMetrics.posterThumbRadius
            )
        case .avatar(let size, let rounded):
            let side = size.points
            SkeletonBlock(width: side, height: side, cornerRadius: rounded ? (side * 0.27).rounded() : side / 2)
        case .rankAvatar:
            HStack(spacing: FRMetrics.rowGap) {
                SkeletonText(.number, width: 18)
                    .frame(width: 32, alignment: .leading)
                SkeletonBlock(width: 36, height: 36, cornerRadius: 10)
            }
        case .icon(let side):
            SkeletonBlock(width: side, height: side, cornerRadius: (side * 0.27).rounded())
        }
    }

    @ViewBuilder
    private var trailingView: some View {
        switch trailing {
        case .none:
            EmptyView()
        case .value:
            SkeletonText(.number, width: 36)
                .frame(width: FRMetrics.trailingColumn, alignment: .trailing)
        case .button:
            SkeletonBlock(width: 60, height: 34, cornerRadius: 17)
        case .toggle:
            Self.toggle
        case .symbol:
            SkeletonBlock(width: 20, height: 22, cornerRadius: 5)
                .frame(width: FRMetrics.minTapTarget, height: FRMetrics.minTapTarget)
        }
    }
}

extension SkeletonRow {
    /// A switch's shape, for a settings row whose value is still loading.
    static var toggle: some View {
        SkeletonBlock(width: 51, height: 31, cornerRadius: 15.5)
    }
}

/// An `FRRowGroup` of skeleton rows, each glimmering.
struct SkeletonRowGroup: View {
    private let count: Int
    private let leading: SkeletonLeading
    private let trailing: SkeletonTrailing
    private let hasMeta: Bool
    private let isHero: Bool
    private let separatorInset: CGFloat?

    init(
        count: Int = 4,
        leading: SkeletonLeading = .poster,
        trailing: SkeletonTrailing = .value,
        hasMeta: Bool = true,
        isHero: Bool = false,
        separatorInset: CGFloat? = nil
    ) {
        self.count = count
        self.leading = leading
        self.trailing = trailing
        self.hasMeta = hasMeta
        self.isHero = isHero
        self.separatorInset = separatorInset
    }

    var body: some View {
        FRRowGroup(separatorInset: separatorInset ?? leading.separatorInset) {
            ForEach(0..<count, id: \.self) { index in
                SkeletonRow(leading: leading, trailing: trailing, hasMeta: hasMeta, isHero: isHero, index: index)
                    .frGlimmer()
            }
        }
    }
}

// MARK: - Sections and cards

/// A skeleton `SectionHeader`: one line in the section title role.
struct SkeletonSectionHeader: View {
    private let width: CGFloat

    init(width: CGFloat = 132) {
        self.width = width
    }

    var body: some View {
        SkeletonText(.sectionTitle, width: width)
            .frame(maxWidth: .infinity, alignment: .leading)
            .frGlimmer()
            // `SectionHeader`'s own insets.
            .padding(.horizontal, 4)
            .padding(.top, 12)
            .padding(.bottom, -4)
    }
}

/// An `FRCard` whose content glimmers.
///
/// ```swift
/// SkeletonCard {
///     SkeletonText(.cardTitle, width: 160)
///     SkeletonText(.bodySmall, width: nil)
/// }
/// ```
struct SkeletonCard<Content: View>: View {
    private let spacing: CGFloat
    private let content: Content

    init(spacing: CGFloat = 8, @ViewBuilder content: () -> Content) {
        self.spacing = spacing
        self.content = content()
    }

    var body: some View {
        FRCard {
            VStack(alignment: .leading, spacing: spacing) {
                content
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .frGlimmer()
        }
    }
}

/// A skeleton of a card of `StatColumns`, as on League Home and Standings.
struct SkeletonStatColumns: View {
    private let count: Int

    init(count: Int = 3) {
        self.count = count
    }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            ForEach(0..<count, id: \.self) { index in
                VStack(alignment: .leading, spacing: 0) {
                    SkeletonText(.meta, width: 48)
                    SkeletonText(.numberLarge, width: 40)
                }
                .padding(.leading, index == 0 ? 0 : 12)
                .padding(.trailing, 12)
                .frame(maxWidth: .infinity, alignment: .topLeading)
            }
        }
    }
}

/// A team card (League Home, team detail): a 44pt rounded avatar, name and
/// owner, a hairline, then rank, points and budget.
struct SkeletonTeamCard: View {
    private let showsEditButton: Bool

    init(showsEditButton: Bool = false) {
        self.showsEditButton = showsEditButton
    }

    var body: some View {
        SkeletonCard(spacing: 12) {
            HStack(spacing: 12) {
                SkeletonBlock(width: 44, height: 44, cornerRadius: 12)
                VStack(alignment: .leading, spacing: 0) {
                    SkeletonText(.cardTitle, width: 150)
                    SkeletonText(.meta, width: 116)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                if showsEditButton {
                    SkeletonBlock(
                        width: FRMetrics.minTapTarget, height: FRMetrics.minTapTarget,
                        cornerRadius: FRMetrics.minTapTarget / 2
                    )
                }
            }
            // Where the card's hairline goes.
            Color.clear.frame(height: 1)
            SkeletonStatColumns()
        }
    }
}

// MARK: - Containers

/// Holds a skeleton: VoiceOver reads it as one element with `label`
/// ("Loading roster…"), touches pass through, and the glimmers inside sweep
/// its full width.
///
/// A page whose skeleton spans both columns (`FRPage(leading:trailing:)`)
/// labels the leading one and passes `label: nil` to the trailing one, which
/// VoiceOver then skips, so "Loading" is read once.
struct LoadingPlaceholder<Content: View>: View {
    private let label: String?
    private let spacing: CGFloat
    private let content: Content

    /// The placeholder's trailing edge in global coordinates: the glimmer's
    /// band is placed in global x, so this (not the placeholder's own width)
    /// is how far it has to travel.
    @State private var trailingEdge: CGFloat = 440
    /// Fades in after `FRGlimmer.showDelay`, so a load that finishes at once
    /// never flashes a skeleton for a frame or two.
    @State private var isShown = false

    init(label: String?, spacing: CGFloat = FRMetrics.sectionSpacing, @ViewBuilder content: () -> Content) {
        self.label = label
        self.spacing = spacing
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: spacing) {
            content
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .opacity(isShown ? 1 : 0)
        .onAppear {
            withAnimation(FRMotion.fade.delay(FRGlimmer.showDelay)) { isShown = true }
        }
        .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxX } action: { trailingEdge = $0 }
        .environment(\.frGlimmerSpan, trailingEdge)
        .allowsHitTesting(false)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label ?? "")
        .accessibilityAddTraits(.updatesFrequently)
        .accessibilityHidden(label == nil)
    }
}

/// A whole screen of skeleton, for loads that replace a screen's page: the
/// skeleton sits in an `FRPage` (same margins and width cap as the content)
/// that doesn't scroll.
struct SkeletonPage<Content: View>: View {
    private let label: String
    private let content: Content

    init(label: String, @ViewBuilder content: () -> Content) {
        self.label = label
        self.content = content()
    }

    var body: some View {
        FRPage {
            LoadingPlaceholder(label: label) { content }
        }
        .scrollDisabled(true)
    }
}

#if DEBUG
#Preview("Skeletons") {
    FRPreviewCanvas {
        LoadingPlaceholder(label: "Loading roster…") {
            SkeletonCard(spacing: 12) {
                HStack(spacing: 12) {
                    SkeletonBlock(width: 44, height: 44, cornerRadius: 12)
                    VStack(alignment: .leading, spacing: 0) {
                        SkeletonText(.cardTitle, width: 150)
                        SkeletonText(.meta, width: 110)
                    }
                }
                SkeletonStatColumns()
            }
            SkeletonSectionHeader()
            SkeletonRowGroup(count: 4)
            SkeletonRowGroup(count: 3, leading: .rankAvatar)
        }
    }
}
#endif
