import type { Metadata } from 'next'
import LegalPage, { ExternalLink, SupportEmailLink, type LegalSection } from '@/app/components/legal/LegalPage'

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description: 'How Fantasy Reel collects, uses, shares, and protects personal information.',
  alternates: { canonical: '/privacy' },
}

const SECTIONS: LegalSection[] = [
  {
    id: 'information-we-collect',
    title: 'Information we collect',
    content: (
      <ul>
        <li>
          <strong>Account information:</strong> your email, account ID, display name, profile image, sign-in
          details, and preferences. Google, Discord or Apple sign-in shares basic profile information with us, but
          not your password. If you use Apple&apos;s Hide My Email, we receive a private address that forwards to
          you. Your initial display name may come from your provider or email address.
        </li>
        <li>
          <strong>Game information:</strong> leagues, teams, uploaded images, picks, bids, trades and messages,
          scores, season history, and wishlists.
        </li>
        <li>
          <strong>Communications and connections:</strong> invitations, support messages, notification delivery
          records, and Discord identifiers, commands, and connection settings. Someone inviting you may provide
          your email before you register.
        </li>
        <li>
          <strong>iPhone notifications:</strong> if you allow notifications in our iPhone app, the device token
          Apple gives us and which kinds of notifications you have turned on. Notifications are delivered through
          Apple&apos;s push notification service and include league, team, and movie names, scores and points, and bid amounts.
          If you follow a draft with a Live Activity, we also keep the tokens Apple gives us to start and update it;
          it shows league and movie names, player names, and how many picks until yours on your Lock Screen.
        </li>
        <li>
          <strong>Technical information:</strong> IP address, browser and device details, pages visited, feature
          activity, performance data, and errors. Activity records may include league IDs and game actions.
        </li>
      </ul>
    ),
  },
  {
    id: 'how-we-use-information',
    title: 'How we use information',
    content: (
      <p>
        We use this information to run and secure accounts and leagues, send invitations and notifications,
        provide connected features, remember preferences, answer requests, diagnose problems, improve Fantasy
        Reel, and meet legal obligations. Account details are needed to provide an account; profile images,
        wishlist sharing, and Discord connections are optional.
      </p>
    ),
  },
  {
    id: 'what-other-people-can-see',
    title: 'What other people can see',
    content: (
      <ul>
        <li>
          <strong>Profiles:</strong> display names and profile identifiers are publicly accessible. Profile and
          team images are accessible to anyone with their URL. Choose names and images you are comfortable
          sharing.
        </li>
        <li>
          <strong>Leagues:</strong> participants see relevant team information, game activity, messages, and
          results. Commissioners manage invitations and league records. Commissioners and trade participants can
          currently access recipient email addresses in related trade notification records.
        </li>
        <li>
          <strong>Wishlists:</strong> private by default; shared wishlists are visible to signed-in members of
          leagues you actively share.
        </li>
        <li>
          <strong>Discord:</strong> connected channels may receive league updates, including picks, bids,
          trades, messages, and scores. Anyone with access to those channels may see them, including people
          outside your league. Disconnecting does not remove earlier posts.
        </li>
      </ul>
    ),
  },
  {
    id: 'service-providers',
    title: 'Service providers',
    content: (
      <>
        <p>
          We share information with providers that help operate Fantasy Reel: Supabase for accounts, data, and
          images; Vercel for hosting, analytics, and performance measurement; Railway for hosting our Discord bot;
          Sentry for diagnostics and session replay; Resend for email delivery; and Apple for notifications sent to
          our iPhone app.
        </p>
        <p>
          Google, Discord and Apple process information when you use their sign-in or connected features, under
          their own policies. Cloudflare Turnstile runs a security check when you sign up, log in or reset your
          password, to block automated abuse. Cloudflare processes technical information from your browser or
          device to do this, under its own policy. The Movie Database and MDBList supply movie information.
          Movie searches go to The Movie Database, and external image hosts receive technical request
          information.
        </p>
        <p>
          We may also disclose information to comply with law, address abuse, protect people or the service, or
          transfer the service subject to applicable privacy protections.
        </p>
      </>
    ),
  },
  {
    id: 'cookies-analytics-and-session-replay',
    title: 'Cookies, analytics, and session replay',
    content: (
      <>
        <p>
          We use cookies to keep you signed in and browser storage to remember preferences. Clearing or blocking
          them may affect sign-in and saved settings. In our iPhone app, your sign-in session is kept in the
          iPhone&apos;s Keychain and your preferences in the app&apos;s storage on your device; deleting the app
          removes the preferences. Vercel Analytics and Speed Insights help us understand
          visits, feature use, and website performance.
        </p>
        <p>
          We use Sentry for error reporting, performance monitoring, and session replay to find and fix problems.
          Session replay records website interactions, such as clicks, scrolling, and navigation, in a sample of
          sessions, including sessions with errors. Text and form inputs are masked, and media is blocked. See{' '}
          <ExternalLink href="https://sentry.io/privacy/">Sentry’s privacy policy</ExternalLink>.
        </p>
        <p>Fantasy Reel does not currently respond to browser “Do Not Track” signals.</p>
      </>
    ),
  },
  {
    id: 'retention-and-deletion',
    title: 'Retention and deletion',
    content: (
      <>
        <p>
          We keep information for as long as needed for the purposes above, considering account activity, ongoing
          leagues and season history, troubleshooting, security, disputes, and legal requirements. Leaving a
          league or disconnecting a provider does not delete your account or historical results.
        </p>
        <p>
          A daily job deletes some records once they reach a set age: email delivery records after 90 days;
          invitations 30 days after they are declined, cancelled, or expire, and accepted invitations 30 days after
          that season ends; in-app notifications 90 days after you read them, or 180 days if unread; records of
          draft updates sent to Discord 7 days after delivery (30 days if delivery failed); and records used to
          avoid repeating other Discord posts 90 days after the season ends; records of iPhone notifications 7 days
          after they are sent; an iPhone&apos;s device token, and the token that lets us start a draft Live Activity, after
          180 days without opening the app; and a Live Activity&apos;s own token 12 hours after it starts. Signing out of
          the app stops notifications to that phone and deletes its tokens. Scheduled-job logs are kept for 90 days.
        </p>
        <p>
          You can delete your account in Settings, or request deletion at <SupportEmailLink />. Deleting your
          account removes your sign-in details, email address, profile name and photo, uploaded team photos,
          wishlist, notifications, notification settings and iPhone device and Live Activity tokens, invitations sent to your email or
          sent by you, and our records of emails sent to you. Leagues you run pass to another member, who is told, or are deleted if no other member can take
          them over. You are removed from
          leagues that have not drafted yet. In seasons that have started, your team stays, shown as &ldquo;Former
          member&rdquo;: its name, roster, scores, trades, and trade messages remain part of that league&apos;s
          history. A season still in progress no longer ranks your team; a finished season keeps its result. Your pending bids and trade offers are cancelled. An
          account in a draft that is underway can be deleted once the draft ends. Limited records may remain where
          legally necessary, and backups and service logs may persist until they expire. Copies held
          independently by other users or services are outside our control.
        </p>
      </>
    ),
  },
  {
    id: 'your-choices-and-rights',
    title: 'Your choices and rights',
    content: (
      <>
        <p>
          You can edit your profile and wishlist-sharing preferences, or delete your account, in the app. You can
          turn off season recap emails in Settings or with the unsubscribe link in any of them; emails about your
          invitations, bids, and trades are part of the service and still arrive. You can choose which kinds of
          iPhone notifications you get on the app&apos;s Account screen, or turn them off in your iPhone&apos;s Settings.
          Depending on your location, you
          may have rights to access, correct, delete, or receive a portable copy of your information; restrict or
          object to processing; withdraw consent; appeal a refusal; or complain to a data protection authority.
        </p>
        <p>
          Email <SupportEmailLink /> to make a request or appeal. We may verify your identity and will respond
          within applicable legal deadlines. Withdrawing consent does not affect earlier lawful processing.
        </p>
      </>
    ),
  },
  {
    id: 'international-users',
    title: 'International users',
    content: (
      <>
        <p>
          Fantasy Reel operates from the United States, where our database is hosted. Providers may process
          information in other countries with different privacy laws.
        </p>
        <p>
          Where European or UK law applies, our legal bases are providing the service under our agreement with
          you; legitimate interests in security, maintenance, and support, balanced against your rights; legal
          obligations; and consent where required. Contact us for information about applicable international
          transfer safeguards.
        </p>
      </>
    ),
  },
  {
    id: 'age-requirements',
    title: 'Age requirements',
    content: (
      <>
        <p>
          Fantasy Reel is for people aged 13 or older. If local law requires a higher age to use the service
          without parental authorization, you must meet that age. We do not offer registration through parental
          consent.
        </p>
        <p>
          If you believe someone below the applicable minimum age has provided personal information, contact{' '}
          <SupportEmailLink /> so we can investigate and remove information where required.
        </p>
      </>
    ),
  },
  {
    id: 'security-and-changes',
    title: 'Security and changes',
    content: (
      <>
        <p>
          We use safeguards intended to protect personal information, but no service can guarantee absolute
          security.
        </p>
        <p>
          We may update this policy by posting a revised effective date, with additional notice or consent where
          legally required.
        </p>
      </>
    ),
  },
]

export default function PrivacyPage(): React.ReactElement {
  return (
    <LegalPage
      title="Privacy policy"
      effectiveDate="2027-01-02"
      intro={
        <>
          <p>
            Fantasy Reel is operated by Arik Smith, an individual in Maryland, United States. This policy
            explains how we handle personal information on fantasyreel.com and through our connected Discord
            features. The operator is responsible for that information (the “data controller,” where
            applicable).
          </p>
          <p>
            For privacy questions or requests, email <SupportEmailLink />.
          </p>
        </>
      }
      sections={SECTIONS}
    />
  )
}
