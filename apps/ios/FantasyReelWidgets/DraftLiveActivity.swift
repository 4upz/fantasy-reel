import ActivityKit
import FantasyReelCore
import SwiftUI
import WidgetKit

/// Direction A, "Marquee ticket": one headline, a row of bulbs counting down
/// to your ticket, and a sunburst that brightens when your turn is close.
struct DraftLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: DraftActivityAttributes.self) { context in
            DraftActivityView(attributes: context.attributes, state: context.state)
                .activityBackgroundTint(DraftActivityStyle.background)
                .activitySystemActionForegroundColor(Color.frGold)
                .widgetURL(DraftActivityStyle.draftURL(context.attributes))
        } dynamicIsland: { context in
            let state = context.state
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    DraftMark()
                        .padding(.top, 4)
                }
                DynamicIslandExpandedRegion(.center) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(verbatim: "\(context.attributes.leagueName) · \(state.progressLabel)")
                            .font(DraftActivityStyle.label)
                            .foregroundStyle(Color.frTextMuted)
                            .lineLimit(1)
                        // The timer sits beside the headline: iOS 27 draws its
                        // own menu in the trailing region.
                        HStack(alignment: .lastTextBaseline, spacing: 8) {
                            Text(state.headline)
                                .font(FRFonts.fixedFont(.bricolage, weight: 700, size: 22))
                                .foregroundStyle(state.status.isYourMoment ? Color.frGold : Color.frText)
                                .lineLimit(1)
                                .minimumScaleFactor(0.8)
                                .layoutPriority(1)
                            Spacer(minLength: 4)
                            DraftTimer(state: state, size: 22)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    DraftActivityFooter(attributes: context.attributes, state: state, inIsland: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12)
                        .padding(.top, 4)
                }
            } compactLeading: {
                DraftMark(size: 22)
            } compactTrailing: {
                DraftCompactTrailing(state: state)
            } minimal: {
                DraftMark(size: 22, ringed: state.status.isYourMoment)
            }
            .keylineTint(Color.frGold)
            .widgetURL(DraftActivityStyle.draftURL(context.attributes))
        }
        .supplementalActivityFamilies([.small])
    }
}

// MARK: Lock Screen

struct DraftActivityView: View {
    let attributes: DraftActivityAttributes
    let state: DraftActivityContent
    @Environment(\.activityFamily) private var family

    var body: some View {
        Group {
            if family == .small {
                smallBody
            } else {
                mediumBody
            }
        }
        .environment(\.colorScheme, .dark)
    }

    private var mediumBody: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                DraftMark(size: 18)
                Text(verbatim: "\(attributes.leagueName) · Draft")
                    .lineLimit(1)
                Spacer(minLength: 8)
                Text(state.progressLabel)
            }
            .font(FRFonts.fixedFont(.dmSans, weight: 600, size: 12))
            .foregroundStyle(Color.frTextSecondary)

            HStack(alignment: .lastTextBaseline, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(state.headline)
                        .font(FRFonts.fixedFont(.bricolage, weight: 700, size: 24))
                        .foregroundStyle(state.status.isYourMoment ? Color.frGold : Color.frText)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                    Text(state.detail)
                        .font(FRFonts.fixedFont(.dmSans, weight: 500, size: 14))
                        .foregroundStyle(Color.frTextSecondary)
                        .lineLimit(1)
                        .minimumScaleFactor(0.85)
                }
                Spacer(minLength: 8)
                DraftTimer(state: state, size: 24)
            }

            DraftActivityFooter(attributes: attributes, state: state)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(alignment: .bottomTrailing) {
            Sunburst()
                .fill(Color.frGold)
                .frame(width: 180, height: 180)
                .offset(x: 82, y: 124)
                .opacity(state.status.isYourMoment ? 0.3 : 0.13)
                .accessibilityHidden(true)
        }
        .overlay {
            if state.status == .onClock {
                ContainerRelativeShape()
                    .strokeBorder(Color.frGold.opacity(0.55), lineWidth: 1.5)
            }
        }
        .clipped()
    }

    /// Apple Watch and CarPlay: the headline and the timer only.
    private var smallBody: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                DraftMark(size: 18, ringed: state.status.isYourMoment)
                Text(state.progressLabel)
                    .font(DraftActivityStyle.label)
                    .foregroundStyle(Color.frTextMuted)
                    .lineLimit(1)
            }
            Text(state.status == .upNext ? "Up next" : state.headline)
                .font(FRFonts.fixedFont(.bricolage, weight: 700, size: 18))
                .foregroundStyle(state.status.isYourMoment ? Color.frGold : Color.frText)
                .lineLimit(2)
                .minimumScaleFactor(0.8)
            DraftTimer(state: state, size: 18)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The bottom line: bulbs to your ticket, the last pick, or a way into the room.
struct DraftActivityFooter: View {
    let attributes: DraftActivityAttributes
    let state: DraftActivityContent
    /// The island shows no detail line, so the footer carries what it says.
    var inIsland = false

    var body: some View {
        switch state.status {
        case .onClock:
            HStack {
                if inIsland, let lastPick = state.lastPick {
                    Text(lastPick)
                        .font(DraftActivityStyle.meta)
                        .foregroundStyle(Color.frTextSecondary)
                        .lineLimit(1)
                }
                Spacer(minLength: 8)
                DraftButton(title: "Make your pick", url: DraftActivityStyle.draftURL(attributes), prominent: true)
            }
        case .autoPicking:
            HStack {
                DraftButton(title: "Pick myself", url: DraftActivityStyle.draftURL(attributes), prominent: false)
                Spacer(minLength: 0)
            }
        case .waiting, .picking, .upNext:
            VStack(alignment: .leading, spacing: 8) {
                if state.picksUntilYou != nil {
                    BulbTrack(bulbs: state.bulbs(), live: state.status != .waiting)
                }
                if let lastPick = state.lastPick, state.status != .waiting {
                    Text(lastPick)
                        .font(DraftActivityStyle.meta)
                        .foregroundStyle(Color.frTextSecondary)
                        .lineLimit(1)
                }
            }
        case .done:
            if inIsland {
                Text(state.detail)
                    .font(DraftActivityStyle.meta)
                    .foregroundStyle(Color.frTextSecondary)
                    .lineLimit(1)
            }
        }
    }
}

// MARK: Pieces

/// One bulb per pick before yours (the first lit white when a pick is in
/// progress), then your gold ticket.
struct BulbTrack: View {
    let bulbs: Int
    let live: Bool

    var body: some View {
        HStack(spacing: 7) {
            ForEach(0..<bulbs, id: \.self) { index in
                let now = live && index == 0
                Circle()
                    .fill(now ? Color.frText : DraftActivityStyle.bulb)
                    .frame(width: 12, height: 12)
                    .background {
                        if now { Circle().fill(Color.frText.opacity(0.16)).padding(-3) }
                    }
            }
            Text("YOU")
                .font(FRFonts.fixedFont(.dmSans, weight: 800, size: 11))
                .tracking(0.66)
                .foregroundStyle(Color.frBackground)
                .padding(.horizontal, 8)
                .frame(height: 20)
                .background(Color.frGold, in: RoundedRectangle(cornerRadius: 5, style: .continuous))
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(bulbs == 0 ? "Your pick" : "\(bulbs) \(bulbs == 1 ? "pick" : "picks") before yours")
    }
}

/// Counts up from the turn's start (there is no pick clock), or down to the
/// planned start while waiting. Ticks on the phone; no push per second.
struct DraftTimer: View {
    let state: DraftActivityContent
    let size: CGFloat
    /// The compact island, narrow and sometimes vertical (iPhone Duo folded).
    var compact = false

    var body: some View {
        Group {
            switch state.status {
            case .done:
                EmptyView()
            case .waiting:
                if let startsAt = state.startsAt, startsAt > .now {
                    Text(timerInterval: Date.now...startsAt, countsDown: true)
                } else {
                    EmptyView()
                }
            default:
                Text(timerInterval: state.turnStartedAt...Date.distantFuture, countsDown: false)
            }
        }
        .font(FRFonts.fixedFont(.bricolage, weight: 700, size: size, numeric: true))
        .foregroundStyle(state.status == .onClock ? Color.frGold : Color.frText)
        .multilineTextAlignment(.trailing)
        .lineLimit(1)
        .minimumScaleFactor(compact ? 0.6 : 0.8)
        .frame(minWidth: compact ? nil : size * 2.4, maxWidth: size * 4, alignment: .trailing)
        .fixedSize(horizontal: false, vertical: true)
    }
}

struct DraftCompactTrailing: View {
    let state: DraftActivityContent

    var body: some View {
        switch state.status {
        case .onClock:
            DraftTimer(state: state, size: 15, compact: true)
        // Before the draft, the time to the start is the useful glance.
        case .waiting where state.startsAt.map { $0 > .now } ?? false:
            DraftTimer(state: state, size: 15, compact: true)
        case .upNext:
            Text("Next")
                .font(FRFonts.fixedFont(.bricolage, weight: 700, size: 15))
                .foregroundStyle(Color.frGold)
        default:
            Text(state.compactLabel)
                .font(FRFonts.fixedFont(.bricolage, weight: 700, size: 15, numeric: true))
                .foregroundStyle(Color.frText)
        }
    }
}

/// The ticket mark on a gold tile, with a gold ring when it's your turn.
struct DraftMark: View {
    var size: CGFloat = 22
    var ringed = false

    var body: some View {
        Image(systemName: "ticket.fill")
            .font(.system(size: size * 0.6, weight: .bold))
            .foregroundStyle(Color.frBackground)
            .frame(width: size, height: size)
            .background(Color.frGold, in: RoundedRectangle(cornerRadius: size * 0.27, style: .continuous))
            .padding(ringed ? 3 : 0)
            .overlay {
                if ringed { Circle().strokeBorder(Color.frGold, lineWidth: 2) }
            }
            .accessibilityLabel("Fantasy Reel draft")
    }
}

struct DraftButton: View {
    let title: LocalizedStringKey
    let url: URL?
    let prominent: Bool

    var body: some View {
        Link(destination: url ?? URL(string: "fantasyreel://")!) {
            Text(title)
                .font(FRFonts.fixedFont(.dmSans, weight: 700, size: 14))
                .foregroundStyle(prominent ? Color.frBackground : Color.frText)
                .padding(.horizontal, 16)
                .frame(height: 34)
                .background(prominent ? Color.frGold : Color.white.opacity(0.1), in: Capsule())
        }
    }
}

/// The Marquee sunburst: 18 rays around a gold disc.
struct Sunburst: Shape {
    func path(in rect: CGRect) -> Path {
        let center = CGPoint(x: rect.midX, y: rect.midY)
        let radius = min(rect.width, rect.height) / 2
        var path = Path()
        for ray in 0..<18 {
            let start = Angle.degrees(Double(ray) * 20).radians
            let end = Angle.degrees(Double(ray) * 20 + 9).radians
            path.move(to: center)
            path.addLine(to: CGPoint(x: center.x + radius * cos(start), y: center.y + radius * sin(start)))
            path.addLine(to: CGPoint(x: center.x + radius * cos(end), y: center.y + radius * sin(end)))
            path.closeSubpath()
        }
        path.addEllipse(in: CGRect(x: center.x - radius * 0.16, y: center.y - radius * 0.16, width: radius * 0.32, height: radius * 0.32))
        return path
    }
}

@MainActor
enum DraftActivityStyle {
    /// The mockup's `rgba(18,17,16,.92)` card on the Lock Screen.
    static let background = FRPalette.fixed(0x121110, alpha: 0.92)
    static let bulb = FRPalette.fixed(0x3A3530)
    static var label: Font { FRFonts.fixedFont(.dmSans, weight: 600, size: 12) }
    static var meta: Font { FRFonts.fixedFont(.dmSans, weight: 500, size: 13) }

    /// `fantasyreel://league/<id>/draft`, with this build's URL scheme.
    static func draftURL(_ attributes: DraftActivityAttributes) -> URL? {
        let scheme = Bundle.main.object(forInfoDictionaryKey: "FRURLScheme") as? String ?? "fantasyreel"
        return URL(string: "\(scheme)://league/\(attributes.leagueID)/draft")
    }
}
