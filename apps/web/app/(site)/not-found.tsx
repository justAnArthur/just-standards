// A page of the site that isn't there (notFound() in a route of the site's layout).
import { NotFoundPage } from './_ui/not-found.tsx'

export const metadata = { title: 'Page not found: just-standards' }

export default function NotFound() {
  return <NotFoundPage />
}
