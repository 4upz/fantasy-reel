import SwiftUI

/// About Fantasy Reel, from Account: what the app is, its history once it is
/// written, the version, and Acknowledgements with TMDB's logo and notice
/// (TMDB's API terms ask for them in an About or Credits section).
struct AboutView: View {
    /// The story of Fantasy Reel. The section shows only once this has text,
    /// so leave it `nil` until the copy is ready (no placeholder for users).
    /// Paragraphs are separated by blank lines.
    static let history: String? = nil

    var body: some View {
        FRPage(spacing: 28) {
            header
            VStack(alignment: .leading, spacing: 12) {
                Paragraph("Fantasy Reel is a fantasy league for movies. Each season you and your friends draft upcoming releases, then earn points from their Rotten Tomatoes Tomatometer scores once they open.")
                Paragraph("Between releases, bid on movies nobody drafted, trade with other teams, and counterpick an opponent's movie you expect to flop. The team with the highest-scoring roster when the season ends wins.")
            }
            if let history = Self.history {
                section("History") {
                    ForEach(Array(history.paragraphs.enumerated()), id: \.offset) { _, paragraph in
                        Paragraph(paragraph)
                    }
                }
            }
            section("Acknowledgements") {
                FRCard {
                    TMDbCredit()
                }
            }
        }
        .navigationTitle("About")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Text(verbatim: "").accessibilityHidden(true)
            }
        }
    }

    private var header: some View {
        HStack(spacing: 16) {
            Image("BrandMark")
                .resizable()
                .scaledToFit()
                .frame(width: 56, height: 56)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                ScreenHeader("About")
                if let version = AppVersion.current {
                    Text("Fantasy Reel \(version)")
                        .frFont(.meta)
                        .foregroundStyle(Color.frTextSecondary)
                }
            }
        }
    }

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .frFont(.sectionTitle)
                .foregroundStyle(Color.frText)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }
}

/// TMDB's logo, linked to its site, with the notice its terms require, for
/// the About page's Acknowledgements. Leading-aligned, unlike the centered
/// footer on movie search pages, and the logo stays smaller than the app's
/// own mark as TMDB asks.
private struct TMDbCredit: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Link(destination: TMDbAttribution.siteURL) {
                Image("TMDbLogo")
                    .resizable()
                    .aspectRatio(TMDbAttribution.logoAspectRatio, contentMode: .fit)
                    .frame(height: 16)
                    .frame(minHeight: FRMetrics.minTapTarget)
                    .accessibilityLabel("The Movie Database")
            }
            .accessibilityHint("Opens themoviedb.org.")
            Text("Movie titles, release dates, posters and credits come from The Movie Database (TMDB).")
                .frFont(.body)
                .foregroundStyle(Color.frText)
                .fixedSize(horizontal: false, vertical: true)
            Text(TMDbAttribution.notice)
                .frFont(.meta)
                .foregroundStyle(Color.frTextSecondary)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

private struct Paragraph: View {
    let text: String

    init(_ text: String) {
        self.text = text
    }

    var body: some View {
        Text(text)
            .frFont(.body)
            .foregroundStyle(Color.frText)
            .fixedSize(horizontal: false, vertical: true)
    }
}

/// "0.1.0 (12)", from the bundle's marketing version and build number.
enum AppVersion {
    static var current: String? {
        let info = Bundle.main.infoDictionary
        guard let version = info?["CFBundleShortVersionString"] as? String else { return nil }
        guard let build = info?["CFBundleVersion"] as? String, build != version else { return version }
        return "\(version) (\(build))"
    }
}

private extension String {
    /// Blank-line-separated paragraphs, trimmed, empty ones dropped.
    var paragraphs: [String] {
        components(separatedBy: "\n\n")
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }
    }
}

#if DEBUG
#Preview("About") {
    NavigationStack { AboutView() }
}
#endif
