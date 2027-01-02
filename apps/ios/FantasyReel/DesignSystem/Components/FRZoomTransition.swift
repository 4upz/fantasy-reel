import FantasyReelCore
import SwiftUI

// M10 (docs/IOS-DELIGHT-PLAN.md 5.3): a movie's poster grows into its page
// and shrinks back into the row on the way out. It is iOS's own zoom
// navigation transition, so the interactive swipe back, Reduce Motion (a
// cross-fade) and interruption all come from the system.
//
// A navigation stack that can push a movie calls `.frZoomNamespace()` on the
// `NavigationStack` itself. A poster that opens a movie marks itself `.frZoomSource(tmdbID)`, and
// the destination applies `.frZoomDestination(tmdbID)`. Pushes with no source
// on screen (a notification, a search result without a poster) are plain
// pushes: the destination only zooms when a source said so. Only in compact
// width: on the open iPhone Duo the page is a plain push.
//
// Each source poster has its own id, not just the movie's: pages a push
// covers stay in the hierarchy, so the same movie can be a source twice in one
// stack (Dune on the roster, and again in Dune: Part Two's franchise rows).
// The destination zooms from the one that was on screen when it was pushed,
// and shrinks back into that same row.

extension EnvironmentValues {
    /// The namespace zoom sources and destinations share. Set by
    /// `.frZoomNamespace()`; nil outside a stack that has one.
    @Entry var frZoomNamespace: Namespace.ID? = nil
    /// The stack's record of which movies have a zoom source on screen.
    @Entry var frZoomSources: FRZoomSources? = nil
    /// On a page that zoomed open: the title and poster of the row it grew
    /// from, so the page can draw its header while its details load.
    @Entry var frZoomPreview: FRZoomPreview? = nil
}

/// What the source poster already showed: enough to draw the page's header
/// before the page has loaded anything.
struct FRZoomPreview: Hashable {
    let title: String
    let posterURL: String?
}

/// One source poster: the movie, and which poster of it.
struct FRZoomKey: Hashable {
    let tmdbID: TMDbID
    let instance: UUID
}

/// The source posters on screen right now, so a push can tell whether it has
/// a poster to grow from, and which. A covered page's posters disappear, so
/// only the top page's count. Not observed: it is only read at the moment a
/// destination is built.
@MainActor
final class FRZoomSources {
    struct Source: Hashable {
        let key: FRZoomKey
        let preview: FRZoomPreview
    }

    private var live: [TMDbID: [Source]] = [:]

    func appeared(_ source: Source) {
        live[source.key.tmdbID, default: []].append(source)
    }

    func disappeared(_ key: FRZoomKey) {
        live[key.tmdbID]?.removeAll { $0.key == key }
        if live[key.tmdbID]?.isEmpty == true { live[key.tmdbID] = nil }
    }

    /// The most recently shown poster of the movie, if any is on screen.
    func source(for tmdbID: TMDbID) -> Source? {
        live[tmdbID]?.last
    }
}

extension View {
    /// Gives this navigation stack's movie zooms a shared namespace. Apply to
    /// the `NavigationStack` itself, once; its pushed screens inherit it.
    func frZoomNamespace() -> some View {
        modifier(FRZoomNamespaceModifier())
    }

    /// Makes this view (a movie's poster) the thing the movie's page grows
    /// out of and shrinks back into. No-op outside `.frZoomNamespace()`.
    /// `cornerRadius` is the view's own, so the page leaves from and lands
    /// on exactly that shape. `PosterImage(zoomSource:)` sets both for you.
    /// `preview` is what the poster shows, for the page to draw while it loads.
    func frZoomSource(_ tmdbID: TMDbID?, cornerRadius: CGFloat, preview: FRZoomPreview) -> some View {
        modifier(FRZoomSourceModifier(tmdbID: tmdbID, cornerRadius: cornerRadius, preview: preview))
    }

    /// The zoom, on a pushed movie page. Only when a poster for the movie
    /// was on screen as it was pushed; otherwise the normal push.
    func frZoomDestination(_ tmdbID: TMDbID) -> some View {
        modifier(FRZoomDestinationModifier(tmdbID: tmdbID))
    }
}

private struct FRZoomNamespaceModifier: ViewModifier {
    @Namespace private var namespace
    @State private var sources = FRZoomSources()

    func body(content: Content) -> some View {
        content
            .environment(\.frZoomNamespace, namespace)
            .environment(\.frZoomSources, sources)
    }
}

private struct FRZoomSourceModifier: ViewModifier {
    let tmdbID: TMDbID?
    let cornerRadius: CGFloat
    let preview: FRZoomPreview
    @Environment(\.frZoomNamespace) private var namespace
    @Environment(\.frZoomSources) private var sources
    @State private var instance = UUID()

    func body(content: Content) -> some View {
        if let tmdbID, let namespace {
            let key = FRZoomKey(tmdbID: tmdbID, instance: instance)
            content
                .matchedTransitionSource(id: key, in: namespace) { source in
                    source.clipShape(RoundedRectangle(cornerRadius: cornerRadius, style: .continuous))
                }
                .onAppear { sources?.appeared(FRZoomSources.Source(key: key, preview: preview)) }
                .onDisappear { sources?.disappeared(key) }
        } else {
            content
        }
    }
}

private struct FRZoomDestinationModifier: ViewModifier {
    let tmdbID: TMDbID
    @Environment(\.frZoomNamespace) private var namespace
    @Environment(\.frZoomSources) private var sources
    @Environment(\.horizontalSizeClass) private var sizeClass
    /// Decided once, when the page is built: a source that scrolls away
    /// later must not turn the zoom off halfway through a visit. `.some(nil)`
    /// means "decided: no poster to zoom from".
    @State private var decided: FRZoomSources.Source??

    func body(content: Content) -> some View {
        // Phone-width screens only. On a wide screen (the open iPhone Duo) a
        // movie is headed for the pane beside its list (docs/IOS-DELIGHT-PLAN.md),
        // and a poster growing to fill the whole screen would be the wrong
        // promise until then: a plain push.
        let source: FRZoomSources.Source? = decided ?? (sizeClass == .compact ? sources?.source(for: tmdbID) : nil)
        Group {
            if let source, let namespace {
                content
                    .navigationTransition(.zoom(sourceID: source.key, in: namespace))
                    .environment(\.frZoomPreview, source.preview)
            } else {
                content
            }
        }
        .onAppear { if decided == nil { decided = .some(source) } }
    }
}
