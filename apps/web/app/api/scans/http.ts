// What only the scan endpoints need: a scan link's token, and the answer for one that opens nothing. The rest is shared
// with the other public endpoints (../http.ts).
import { json } from '../http.ts'

/**
 * A scan link's token, from `Authorization: Bearer <token>`: never from the path or the query, which request logs
 * keep beyond the 30 days.
 */
export const tokenOf = (request: Request) => /^Bearer ([A-Za-z0-9_-]+)$/.exec(request.headers.get('authorization') ?? '')?.[1]

export const notFound = () => json({ error: 'no scan at this link: it may have expired (results are kept 30 days)' }, 404)
