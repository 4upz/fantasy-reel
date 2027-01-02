import SiteFooterContent from '../SiteFooterContent'

/** The footer on the public pages. */
export default function SiteFooter(): React.ReactElement {
  return (
    <footer className="py-8 px-6 bg-background border-t border-border">
      <SiteFooterContent />
    </footer>
  )
}
