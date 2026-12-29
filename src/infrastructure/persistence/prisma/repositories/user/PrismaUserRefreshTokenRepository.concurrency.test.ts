import { describe, expect, it } from 'vitest'

import { environment } from '@tests/setup'
import { UserAuthService } from '@services/auth/UserAuthService'
import { UserRefreshTokenService } from '@services/refresh-token/UserRefreshTokenService'
import { UserRefreshTokenRepository } from '@aggregates/userRefreshToken/UserRefreshTokenRepository'

import { seedClient } from '@tests/fixtures/client'
import { seedProject } from '@tests/fixtures/project'
import { seedUser } from '@tests/fixtures/user'
import { Deferred } from '@tests/helpers/Deferred'
import { PrismaProvider } from '@infra/persistence/prisma/PrismaProvider'
import { TransactionContext } from '@infra/persistence/prisma/TransactionContext'

const container = environment.container.container

const repository = container.get<UserRefreshTokenRepository>(UserRefreshTokenRepository)
const authService = container.get(UserAuthService)
const refreshTokenService = container.get(UserRefreshTokenService)
const prisma = container.get(PrismaProvider)
const transactionContext = container.get(TransactionContext)

const VALID_CLIENT = {
  name: 'Concurrency Client',
  email: 'concurrency@example.com',
  password: 'password123',
}

async function createToken(): Promise<string> {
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

async function waitForLock(pid: number): Promise<void> {
  const timeout = Date.now() + 5_000

  while (Date.now() < timeout) {
    const rows = await prisma.$queryRaw<{ wait_event_type: string | null }[]>`
      SELECT wait_event_type
      FROM pg_stat_activity
      WHERE pid = ${pid}
    `

    if (rows[0]?.wait_event_type === 'Lock') {
      return
    }

    await new Promise((resolve) => setTimeout(resolve, 10))
  }

  throw new Error('Second transaction did not wait for a PostgreSQL lock')
}

describe('PrismaUserRefreshTokenRepository concurrency', () => {
  it('allows only one transaction to consume the same token', async () => {
    const rawToken = await createToken()
    const token = await refreshTokenService.requireValid(rawToken)

    const firstTransactionReady = new Deferred()
    const releaseFirstTransaction = new Deferred()
    const secondTransactionReady = new Deferred()

    let secondBackendPid = 0

    const firstPromise = environment.concurrencyTransaction.run(async () => {
      const result = await repository.consumeIfActive(token.id)

      firstTransactionReady.resolve()

      await releaseFirstTransaction.promise

      return result
    })

    try {
      await firstTransactionReady.promise

      const secondPromise = environment.concurrencyTransaction.run(async () => {
        const rows = await transactionContext.client.$queryRaw<
          { pid: number }[]
        >`SELECT pg_backend_pid() AS pid`

        const pid = rows[0]?.pid

        if (pid === undefined) {
          throw new Error('Could not retrieve backend PID')
        }

        secondBackendPid = pid
        secondTransactionReady.resolve()

        return repository.consumeIfActive(token.id)
      })

      await secondTransactionReady.promise

      await waitForLock(secondBackendPid)

      releaseFirstTransaction.resolve()

      const [firstResult, secondResult] = await Promise.all([firstPromise, secondPromise])

      expect(firstResult.status).toBe('consumed')
      expect(secondResult.status).toBe('already_used')

      const persistedToken = await repository.findById(token.id)

      expect(persistedToken?.usedAt).toBeInstanceOf(Date)
    } finally {
      releaseFirstTransaction.resolve()
    }
  })
})
