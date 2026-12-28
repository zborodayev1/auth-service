import { describe, expect } from 'vitest'
import { UserRefreshTokenService } from './UserRefreshTokenService'
import { UserAuthService } from '../auth/UserAuthService'
import { AUTH_ERROR_CODES } from '@shared/errors/ErrorCodes'
import { environment } from '@tests/setup'
import { integrationTest } from '@tests/helpers/integrationTest'
import { getDbClient } from '@tests/helpers/getDbClient'
import { Hasher } from '@ports/Hasher'
import { seedClient } from '@tests/fixtures/client'
import { seedProject } from '@tests/fixtures/project'
import { seedUser } from '@tests/fixtures/user'

const container = environment.container.container
const service = container.get(UserRefreshTokenService)
const authService = container.get(UserAuthService)
const hasher = container.get<Hasher>(Hasher)

const VALID_CLIENT = {
  name: 'Test Client',
  email: 'test@example.com',
  password: 'password123',
}

async function createUserRefreshToken(): Promise<string> {
  const { clientId } = await seedClient(container, VALID_CLIENT)
  const { projectId } = await seedProject(container, clientId)
  const { userId } = await seedUser(container, projectId)

  const result = await authService.login({
    userId,
    projectId,
    userAgent: null,
    ipAddress: null,
    deviceName: null,
  })

  return result.refreshToken
}

describe('UserRefreshTokenService', () => {
  describe('requireValid()', () => {
    integrationTest('returns token stored in database', async () => {
      const rawToken = await createUserRefreshToken()

      const token = await service.requireValid(rawToken)

      expect(token).toBeTruthy()
      expect(token.hash).toBe(hasher.hash(rawToken))
    })

    integrationTest('throws UNAUTHENTICATED for unknown token', async () => {
      await expect(service.requireValid('unknown-token')).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.UNAUTHENTICATED,
      })
    })

    integrationTest('throws TOKEN_EXPIRED for expired token', async () => {
      const rawToken = await createUserRefreshToken()
      const hash = hasher.hash(rawToken)

      await getDbClient(container).userRefreshToken.update({
        where: { hash },
        data: { expiresAt: new Date(0) },
      })

      await expect(service.requireValid(rawToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
      })
    })

    integrationTest('throws TOKEN_EXPIRED for revoked token', async () => {
      const rawToken = await createUserRefreshToken()
      const hash = hasher.hash(rawToken)

      await getDbClient(container).userRefreshToken.update({
        where: { hash },
        data: { revokedAt: new Date() },
      })

      await expect(service.requireValid(rawToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
      })
    })
  })

  describe('rotate()', () => {
    integrationTest('consumes old token and persists new token', async () => {
      const rawToken = await createUserRefreshToken()
      const token = await service.requireValid(rawToken)

      const result = await service.rotate(token)

      expect(result.status).toBe('rotated')

      if (result.status !== 'rotated') {
        throw new Error('Expected token rotation to succeed')
      }

      const db = getDbClient(container)

      const oldToken = await db.userRefreshToken.findUnique({
        where: { id: token.id },
      })

      const newToken = await db.userRefreshToken.findUnique({
        where: { hash: result.refresh.hash },
      })

      expect(oldToken?.usedAt).toBeTruthy()
      expect(newToken).toBeTruthy()
      expect(newToken?.sessionId).toBe(token.sessionId)
    })

    integrationTest('returns already_used for previously consumed token', async () => {
      const rawToken = await createUserRefreshToken()
      const token = await service.requireValid(rawToken)

      await service.rotate(token)

      const result = await service.rotate(token)

      expect(result).toEqual({ status: 'already_used' })
    })

    integrationTest('returns inactive for expired token', async () => {
      const rawToken = await createUserRefreshToken()
      const token = await service.requireValid(rawToken)

      await getDbClient(container).userRefreshToken.update({
        where: { id: token.id },
        data: { expiresAt: new Date(0) },
      })

      const result = await service.rotate(token)

      expect(result).toEqual({ status: 'inactive' })
    })
  })

  describe('detectReuse()', () => {
    integrationTest('does not throw for unused token', async () => {
      const rawToken = await createUserRefreshToken()
      const token = await service.requireValid(rawToken)

      await expect(service.detectReuse(token)).resolves.toBeUndefined()
    })

    integrationTest('revokes session tokens when used token is detected', async () => {
      const rawToken = await createUserRefreshToken()
      const token = await service.requireValid(rawToken)

      await service.rotate(token)

      const usedToken = await service.requireValid(rawToken)

      await expect(service.detectReuse(usedToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_REUSED,
      })

      const sessionTokens = await getDbClient(container).userRefreshToken.findMany({
        where: { sessionId: token.sessionId },
      })

      expect(sessionTokens.length).toBeGreaterThan(0)
      expect(sessionTokens.every((item) => item.revokedAt !== null)).toBe(true)
    })
  })
})
