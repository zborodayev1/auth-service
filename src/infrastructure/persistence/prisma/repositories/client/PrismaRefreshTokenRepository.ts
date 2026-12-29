import {
  ClientRefreshTokenRepository,
  ConsumeResult,
} from '@aggregates/clientRefreshToken/ClientRefreshTokenRepository'
import { injectable, inject } from 'inversify'

import { refreshToDomain } from '../../mappers/RefreshTokenMapper'
import { ClientRefreshToken } from '@aggregates/clientRefreshToken/RefreshToken'
import { TransactionContext } from '../../TransactionContext'
import { PrismaRepository } from '../../PrismaRepository'

interface RefreshTokenRow {
  id: string
  usedAt: Date | null
  revokedAt: Date | null
  expiresAt: Date
}

@injectable()
export class PrismaRefreshTokenRepository
  extends PrismaRepository
  implements ClientRefreshTokenRepository
{
  constructor(@inject(TransactionContext) ctx: TransactionContext) {
    super(ctx)
  }

  async save(token: ClientRefreshToken): Promise<void> {
    await this.prismaClient.refreshToken.upsert({
      where: { id: token.id },
      update: {
        usedAt: token.usedAt,
        revokedAt: token.revokedAt,
        expiresAt: token.expiresAt,
      },
      create: {
        id: token.id,
        sessionId: token.sessionId,
        hash: token.hash,
        usedAt: token.usedAt,
        revokedAt: token.revokedAt,
        expiresAt: token.expiresAt,
        createdAt: token.createdAt,
      },
    })
  }

  async consumeIfActive(id: string): Promise<ConsumeResult> {
    return this.withAtomicOps(async (tx) => {
      const rows = await tx.$queryRaw<RefreshTokenRow[]>`
      SELECT id, "usedAt", "revokedAt", "expiresAt"
      FROM "RefreshToken"
      WHERE id = ${id}
      FOR UPDATE
    `

      const token = rows[0]

      if (!token) {
        return { status: 'inactive' }
      }

      if (token.usedAt !== null) {
        return { status: 'already_used' }
      }

      const now = new Date()

      if (token.revokedAt !== null || token.expiresAt <= now) {
        return { status: 'inactive' }
      }

      await tx.refreshToken.update({
        where: { id },
        data: {
          usedAt: now,
        },
      })

      return { status: 'consumed' }
    })
  }

  async findById(id: string): Promise<ClientRefreshToken | null> {
    const raw = await this.prismaClient.refreshToken.findUnique({
      where: { id },
    })
    if (!raw) return null

    return refreshToDomain(raw)
  }

  async findByHash(hash: string): Promise<ClientRefreshToken | null> {
    const raw = await this.prismaClient.refreshToken.findUnique({
      where: { hash },
    })
    if (!raw) return null

    return refreshToDomain(raw)
  }

  async findBySessionId(sessionId: string): Promise<ClientRefreshToken[]> {
    const raws = await this.prismaClient.refreshToken.findMany({
      where: { sessionId },
    })

    return raws.map((raw) => refreshToDomain(raw))
  }

  async revokeAllBySessionId(sessionId: string): Promise<void> {
    await this.prismaClient.refreshToken.updateMany({
      where: {
        sessionId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    })
  }

  async deleteExpired(): Promise<void> {
    await this.prismaClient.refreshToken.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: new Date() } }, { revokedAt: { not: null } }],
      },
    })
  }
}
