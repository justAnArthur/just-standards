import { auth } from '../../../../src/auth/index.ts'

const handle = async (request: Request) => (await auth()).handler(request)

export const GET = handle
export const POST = handle
