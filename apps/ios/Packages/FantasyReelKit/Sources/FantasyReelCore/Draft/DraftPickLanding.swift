import CoreGraphics

/// How your own saved draft pick lands on the board (docs/IOS-DELIGHT-PLAN.md,
/// section 7, "the draft pick as three frames"). The app draws it; the rules
/// for which version plays live here so they can be tested.
public enum DraftPickLanding: Sendable, Hashable {
    /// The poster travels from the picker row to the slot (board and picker
    /// side by side, both on screen).
    case travel
    /// Reduce Motion: no movement, the slot's poster fades in.
    case crossFade
    /// The picker was a sheet, now closed: the slot settles in place.
    case settle
    /// The slot is off screen, or the row it left is: only the ring shows.
    case ring

    /// - Parameters:
    ///   - fromSheet: the pick was made in the picker sheet (compact layout).
    ///   - source: the picked row's poster, if it is laid out.
    ///   - destination: the board slot's poster, if it is laid out.
    ///   - visible: the room's bounds, in the same space as the two frames.
    public static func choose(
        fromSheet: Bool,
        source: CGRect?,
        destination: CGRect?,
        visible: CGRect,
        reduceMotion: Bool
    ) -> DraftPickLanding {
        if reduceMotion { return .crossFade }
        if fromSheet { return .settle }
        guard let source, let destination,
              visible.intersects(source), visible.contains(CGPoint(x: destination.midX, y: destination.midY))
        else { return .ring }
        return .travel
    }
}

extension DraftSnapshot {
    /// The board slot your pick fills: the open turn, when it's yours and a
    /// draft pick. Nil means no moment plays (someone else's turn, the
    /// counterpick round, a finished board).
    public func pickMomentTarget(userID: UserID) -> Int? {
        guard let turn = currentDraftTurn, turn.isMine(userID) else { return nil }
        return turn.overallPick
    }
}
