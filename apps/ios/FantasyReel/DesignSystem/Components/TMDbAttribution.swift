import SwiftUI

/// TMDB's attribution: logo plus notice. This footer goes only at the foot of
/// movie search pages (the Search tab, Place Bid's search, the draft's movie
/// picker), never on league, roster, draft-board or detail screens (Arik,
/// 2026-12-30). The About page's Acknowledgements credit TMDB too, with the
/// same logo and notice.
struct TMDbAttribution: View {
    static let siteURL = URL(string: "https://www.themoviedb.org")!
    static let notice = "This product uses the TMDb API but is not endorsed or certified by TMDb."
    /// The logo artwork's width over its height.
    static let logoAspectRatio: CGFloat = 273.42 / 35.52

    var body: some View {
        VStack(spacing: 8) {
            Link(destination: Self.siteURL) {
                Image("TMDbLogo")
                    .resizable()
                    .aspectRatio(Self.logoAspectRatio, contentMode: .fit)
                    .frame(height: 12)
                    .frame(minHeight: FRMetrics.minTapTarget)
                    .accessibilityLabel("The Movie Database")
            }
            Text(Self.notice)
                .frFont(.caption)
                .foregroundStyle(Color.frTextSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, 8)
    }
}

