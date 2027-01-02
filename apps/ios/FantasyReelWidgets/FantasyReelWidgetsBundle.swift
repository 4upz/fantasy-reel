import SwiftUI
import WidgetKit

/// The widget extension. Today it holds only the draft Live Activity
/// (docs/IOS-LIVE-ACTIVITY-PLAN.md); the server starts, updates and ends it.
@main
struct FantasyReelWidgetsBundle: WidgetBundle {
    var body: some Widget {
        DraftLiveActivity()
    }
}
