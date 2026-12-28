import { describe, expect, it, vi, type Mock } from 'vitest'
import { ClientRefreshTokenService } from './ClientRefreshTokenService'
import { ClientRefreshToken } from '@aggregates/clientRefreshToken/RefreshToken'
import type { ClientRefreshTokenRepository } from '@aggregates/clientRefreshToken/ClientRefreshTokenRepository'
import type { ClientRefreshTokenFactory } from '@factories/ClientRefreshTokenFactory'
import type { Hasher } from '@ports/Hasher'
import type { KeyGenerator } from '@ports/KeyGenerator'
import type { ServerConfig } from '@config/server/server'
import { UnauthorizedError } from '@shared/errors/UnauthorizedError'
import { AUTH_ERROR_CODES } from '@shared/errors/ErrorCodes'

const FUTURE = new Date(Date.now() + 60_000)
const PAST = new Date(0)

const makeToken = (overrides?: {
  usedAt?: Date | null
  revokedAt?: Date | null
  expiresAt?: Date
}): ClientRefreshToken =>
  ClientRefreshToken.reconstruct(
    'token-1',
    'session-1',
    'h:raw',
    overrides?.usedAt ?? null,
    overrides?.revokedAt ?? null,
    overrides?.expiresAt ?? FUTURE,
    new Date(),
  )

interface MockRepo {
  findByHash: Mock
  revokeAllBySessionId: Mock
  save: Mock
  consumeIfActive: Mock
}

const makeRepo = (token: ClientRefreshToken | null = null): MockRepo => ({
  findByHash: vi.fn().mockResolvedValue(token),
  revokeAllBySessionId: vi.fn().mockResolvedValue(undefined),
  save: vi.fn().mockResolvedValue(undefined),
  consumeIfActive: vi.fn().mockResolvedValue({ status: 'consumed' }),
})

const makeHarness = (
  repo: MockRepo = makeRepo(),
): {
  service: ClientRefreshTokenService
  repo: MockRepo
  hasher: { hash: Mock }
  keyGenerator: { generate: Mock }
  config: ServerConfig
  factory: { create: Mock }
  replacementToken: ClientRefreshToken
} => {
  const hasher = {
    hash: vi.fn((s: string): string => `h:${s}`),
  }

  const keyGenerator = {
    generate: vi.fn((): string => 'raw'),
  }

  const config = {
    refreshTokenTtlMs: 60_000,
  } as ServerConfig

  const replacementToken = ClientRefreshToken.create({
    id: 'new-token',
    sessionId: 'session-1',
    hash: 'h:raw',
    expiresAt: FUTURE,
  })

  const factory = {
    create: vi.fn().mockReturnValue(replacementToken),
  }

  const service = new ClientRefreshTokenService(
    repo as unknown as ClientRefreshTokenRepository,
    factory as unknown as ClientRefreshTokenFactory,
    hasher as unknown as Hasher,
    config,
    keyGenerator as unknown as KeyGenerator,
  )

  return {
    service,
    repo,
    hasher,
    keyGenerator,
    config,
    factory,
    replacementToken,
  }
}

describe('ClientRefreshTokenService', () => {
  describe('requireValid()', () => {
    it('throws REFRESH_TOKEN_INVALID when token not found', async () => {
      const { service } = makeHarness(makeRepo(null))

      const err = await service.requireValid('raw').catch((e: unknown) => e)

      expect(err).toBeInstanceOf(UnauthorizedError)
      expect((err as UnauthorizedError).code).toBe(AUTH_ERROR_CODES.UNAUTHENTICATED)
    })

    it('throws REFRESH_TOKEN_EXPIRED when token is expired', async () => {
      const { service } = makeHarness(makeRepo(makeToken({ expiresAt: PAST })))

      const err = await service.requireValid('raw').catch((e: unknown) => e)

      expect(err).toBeInstanceOf(UnauthorizedError)
      expect((err as UnauthorizedError).code).toBe(AUTH_ERROR_CODES.TOKEN_EXPIRED)
    })

    it('throws REFRESH_TOKEN_REVOKED when token is revoked', async () => {
      const { service } = makeHarness(makeRepo(makeToken({ revokedAt: new Date() })))

      const err = await service.requireValid('raw').catch((e: unknown) => e)

      expect(err).toBeInstanceOf(UnauthorizedError)
      expect((err as UnauthorizedError).code).toBe(AUTH_ERROR_CODES.TOKEN_EXPIRED)
    })

    it('returns token when valid', async () => {
      const token = makeToken()
      const { service } = makeHarness(makeRepo(token))

      await expect(service.requireValid('raw')).resolves.toBe(token)
    })

    it('hashes the raw token before searching in repository', async () => {
      const token = makeToken()
      const { service, hasher, repo } = makeHarness(makeRepo(token))

      await service.requireValid('raw-token')

      expect(hasher.hash).toHaveBeenCalledTimes(1)
      expect(hasher.hash).toHaveBeenCalledWith('raw-token')

      expect(repo.findByHash).toHaveBeenCalledTimes(1)
      expect(repo.findByHash).toHaveBeenCalledWith('h:raw-token')
    })

    it('propagates repository errors', async () => {
      const repo = makeRepo()
      const error = new Error('Database failure')
      repo.findByHash.mockRejectedValue(error)

      const { service } = makeHarness(repo)

      await expect(service.requireValid('raw')).rejects.toBe(error)
    })

    it('propagates hashing errors without searching repository', async () => {
      const repo = makeRepo()
      const { service, hasher } = makeHarness(repo)
      const error = new Error('Hashing failure')

      hasher.hash.mockImplementation(() => {
        throw error
      })

      await expect(service.requireValid('raw')).rejects.toBe(error)

      expect(repo.findByHash).not.toHaveBeenCalled()
    })
  })

  describe('detectReuse()', () => {
    it('resolves without throw when token not used', async () => {
      const { service, repo } = makeHarness()

      await expect(service.detectReuse(makeToken())).resolves.toBeUndefined()

      expect(repo.revokeAllBySessionId).not.toHaveBeenCalled()
    })

    it('revokes all by sessionId and throws REFRESH_TOKEN_REUSE_DETECTED when used', async () => {
      const { service, repo } = makeHarness()
      const usedToken = makeToken({ usedAt: new Date() })

      const err = await service.detectReuse(usedToken).catch((e: unknown) => e)

      expect(repo.revokeAllBySessionId).toHaveBeenCalledTimes(1)
      expect(repo.revokeAllBySessionId).toHaveBeenCalledWith(usedToken.sessionId)

      expect(err).toBeInstanceOf(UnauthorizedError)
      expect((err as UnauthorizedError).code).toBe(AUTH_ERROR_CODES.TOKEN_REUSED)
    })

    it('propagates repository errors when revoking session', async () => {
      const repo = makeRepo()
      const error = new Error('Revocation failure')

      repo.revokeAllBySessionId.mockRejectedValue(error)

      const { service } = makeHarness(repo)
      const usedToken = makeToken({ usedAt: new Date() })

      await expect(service.detectReuse(usedToken)).rejects.toBe(error)
    })
  })

  describe('generate()', () => {
    it('returns rawRefreshToken, hash, and future expiresAt', () => {
      const { service } = makeHarness()

      const result = service.generate()

      expect(result.rawRefreshToken).toBe('raw')
      expect(result.hash).toBe('h:raw')
      expect(result.expiresAt.getTime()).toBeGreaterThan(Date.now())
    })

    it('generates the raw token exactly once', () => {
      const { service, keyGenerator } = makeHarness()

      service.generate()

      expect(keyGenerator.generate).toHaveBeenCalledTimes(1)
    })

    it('hashes the generated raw token', () => {
      const { service, hasher } = makeHarness()

      service.generate()

      expect(hasher.hash).toHaveBeenCalledTimes(1)
      expect(hasher.hash).toHaveBeenCalledWith('raw')
    })

    it('sets expiration according to configured TTL', () => {
      const { service, config } = makeHarness()

      const before = Date.now()
      const result = service.generate()
      const after = Date.now()

      expect(result.expiresAt.getTime()).toBeGreaterThanOrEqual(before + config.refreshTokenTtlMs)

      expect(result.expiresAt.getTime()).toBeLessThanOrEqual(after + config.refreshTokenTtlMs)
    })

    it('propagates key generator errors', () => {
      const { service, keyGenerator, hasher } = makeHarness()
      const error = new Error('Key generation failure')

      keyGenerator.generate.mockImplementation(() => {
        throw error
      })

      expect(() => service.generate()).toThrow(error)
      expect(hasher.hash).not.toHaveBeenCalled()
    })

    it('propagates hashing errors', () => {
      const { service, hasher, keyGenerator } = makeHarness()
      const error = new Error('Hashing failure')

      hasher.hash.mockImplementation(() => {
        throw error
      })

      expect(() => service.generate()).toThrow(error)
      expect(keyGenerator.generate).toHaveBeenCalledTimes(1)
    })
  })

  describe('rotate()', () => {
    it('rotates an active token', async () => {
      const { service, repo, factory, replacementToken } = makeHarness()

      const currentToken = makeToken()
      const result = await service.rotate(currentToken)

      expect(result.status).toBe('rotated')

      if (result.status !== 'rotated') {
        throw new Error('Expected token to be rotated')
      }

      expect(result.refresh.rawRefreshToken).toBe('raw')
      expect(result.refresh.hash).toBe('h:raw')

      expect(repo.consumeIfActive).toHaveBeenCalledTimes(1)
      expect(repo.consumeIfActive).toHaveBeenCalledWith(currentToken.id)

      expect(factory.create).toHaveBeenCalledTimes(1)
      expect(factory.create).toHaveBeenCalledWith({
        sessionId: currentToken.sessionId,
        refresh: result.refresh,
      })

      expect(repo.save).toHaveBeenCalledTimes(1)
      expect(repo.save).toHaveBeenCalledWith(replacementToken)
    })

    it('returns inactive when token is inactive', async () => {
      const repo = makeRepo()
      repo.consumeIfActive.mockResolvedValue({ status: 'inactive' })

      const { service, factory, keyGenerator, hasher } = makeHarness(repo)

      const result = await service.rotate(makeToken())

      expect(result).toEqual({ status: 'inactive' })

      expect(keyGenerator.generate).not.toHaveBeenCalled()
      expect(hasher.hash).not.toHaveBeenCalled()
      expect(factory.create).not.toHaveBeenCalled()
      expect(repo.save).not.toHaveBeenCalled()
    })

    it('returns already_used when token was already consumed', async () => {
      const repo = makeRepo()
      repo.consumeIfActive.mockResolvedValue({ status: 'already_used' })

      const { service, factory, keyGenerator, hasher } = makeHarness(repo)

      const result = await service.rotate(makeToken())

      expect(result).toEqual({ status: 'already_used' })

      expect(keyGenerator.generate).not.toHaveBeenCalled()
      expect(hasher.hash).not.toHaveBeenCalled()
      expect(factory.create).not.toHaveBeenCalled()
      expect(repo.save).not.toHaveBeenCalled()
    })

    it('propagates consumeIfActive errors without generating a new token', async () => {
      const repo = makeRepo()
      const error = new Error('Consume failure')

      repo.consumeIfActive.mockRejectedValue(error)

      const { service, keyGenerator, factory } = makeHarness(repo)

      await expect(service.rotate(makeToken())).rejects.toBe(error)

      expect(keyGenerator.generate).not.toHaveBeenCalled()
      expect(factory.create).not.toHaveBeenCalled()
      expect(repo.save).not.toHaveBeenCalled()
    })

    it('propagates token generation errors without creating or saving a token', async () => {
      const { service, keyGenerator, factory, repo } = makeHarness()

      const error = new Error('Key generation failure')

      keyGenerator.generate.mockImplementation(() => {
        throw error
      })

      await expect(service.rotate(makeToken())).rejects.toBe(error)

      expect(factory.create).not.toHaveBeenCalled()
      expect(repo.save).not.toHaveBeenCalled()
    })

    it('propagates factory errors without saving a token', async () => {
      const { service, factory, repo } = makeHarness()

      const error = new Error('Factory failure')

      factory.create.mockImplementation(() => {
        throw error
      })

      await expect(service.rotate(makeToken())).rejects.toBe(error)

      expect(repo.save).not.toHaveBeenCalled()
    })

    it('propagates an error when saving the new token fails', async () => {
      const repo = makeRepo()
      const error = new Error('DB failure')

      repo.save.mockRejectedValue(error)

      const { service } = makeHarness(repo)

      await expect(service.rotate(makeToken())).rejects.toBe(error)

      expect(repo.consumeIfActive).toHaveBeenCalledWith('token-1')
      expect(repo.save).toHaveBeenCalledTimes(1)
    })
  })
})
