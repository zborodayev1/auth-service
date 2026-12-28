import { describe, expect } from 'vitest'
import { ClientRefreshTokenService } from './ClientRefreshTokenService'
import { ClientAuthService } from '../auth/ClientAuthService'
import { AUTH_ERROR_CODES } from '@shared/errors/ErrorCodes'
import { environment } from '@tests/setup'
import { integrationTest } from '@tests/helpers/integrationTest'
import { getDbClient } from '@tests/helpers/getDbClient'
import { Hasher } from '@ports/Hasher'
import { seedClient } from '@tests/fixtures/client'

const container = environment.container.container

const service = container.get(ClientRefreshTokenService)
const authService = container.get(ClientAuthService)
const hasher = container.get<Hasher>(Hasher)

describe('ClientRefreshTokenService', () => {
  describe('requireValid()', () => {
    integrationTest('returns token stored in database', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const token = await service.requireValid(refreshToken)

      expect(token).toBeTruthy()
      expect(token.hash).toBe(hasher.hash(refreshToken))
    })

    integrationTest('throws UNAUTHENTICATED for unknown token', async () => {
      await expect(service.requireValid('unknown-token')).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.UNAUTHENTICATED,
      })
    })

    integrationTest('throws TOKEN_EXPIRED for expired token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      await getDbClient(container).refreshToken.update({
        where: { hash: hasher.hash(refreshToken) },
        data: { expiresAt: new Date(0) },
      })

      await expect(service.requireValid(refreshToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
      })
    })

    integrationTest('throws TOKEN_EXPIRED for revoked token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      await getDbClient(container).refreshToken.update({
        where: { hash: hasher.hash(refreshToken) },
        data: { revokedAt: new Date() },
      })

      await expect(service.requireValid(refreshToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_EXPIRED,
      })
    })
  })

  describe('rotate()', () => {
    integrationTest('consumes old token and persists new token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const currentToken = await service.requireValid(refreshToken)
      const result = await service.rotate(currentToken)

      expect(result.status).toBe('rotated')

      if (result.status !== 'rotated') {
        throw new Error('Expected token rotation')
      }

      const db = getDbClient(container)

      const oldToken = await db.refreshToken.findUnique({
        where: { id: currentToken.id },
      })

      const newToken = await db.refreshToken.findUnique({
        where: { hash: result.refresh.hash },
      })

      expect(oldToken?.usedAt).toBeInstanceOf(Date)
      expect(newToken).not.toBeNull()
      expect(newToken?.sessionId).toBe(currentToken.sessionId)
      expect(newToken?.hash).toBe(result.refresh.hash)
    })

    integrationTest('returns already_used for previously consumed token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const currentToken = await service.requireValid(refreshToken)

      await service.rotate(currentToken)

      const result = await service.rotate(currentToken)

      expect(result).toEqual({ status: 'already_used' })
    })

    integrationTest('returns inactive for expired token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const currentToken = await service.requireValid(refreshToken)

      await getDbClient(container).refreshToken.update({
        where: { id: currentToken.id },
        data: { expiresAt: new Date(0) },
      })

      const result = await service.rotate(currentToken)

      expect(result).toEqual({ status: 'inactive' })
    })
  })

  describe('detectReuse()', () => {
    integrationTest('does not throw for unused token', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const token = await service.requireValid(refreshToken)

      await expect(service.detectReuse(token)).resolves.toBeUndefined()
    })

    integrationTest('revokes session tokens when used token is detected', async () => {
      const { clientId } = await seedClient(container)

      const { refreshToken } = await authService.login({
        clientId,
        userAgent: null,
        ipAddress: null,
        deviceName: null,
      })

      const token = await service.requireValid(refreshToken)

      await service.rotate(token)

      const usedToken = await service.requireValid(refreshToken)

      await expect(service.detectReuse(usedToken)).rejects.toMatchObject({
        code: AUTH_ERROR_CODES.TOKEN_REUSED,
      })

      const sessionTokens = await getDbClient(container).refreshToken.findMany({
        where: { sessionId: token.sessionId },
      })

      expect(sessionTokens.length).toBeGreaterThan(0)
      expect(sessionTokens.every((item) => item.revokedAt !== null)).toBe(true)
    })
  })
})
