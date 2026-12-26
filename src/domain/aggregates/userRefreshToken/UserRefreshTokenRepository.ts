import type { UserRefreshToken } from './UserRefreshToken'

export type ConsumeResult =
  | { status: 'consumed' }
  | { status: 'already_used' }
  | { status: 'inactive' }

export interface UserRefreshTokenRepository {
  save(token: UserRefreshToken): Promise<void>
  findById(id: string): Promise<UserRefreshToken | null>
  findByHash(hash: string): Promise<UserRefreshToken | null>
  findBySessionId(sessionId: string): Promise<UserRefreshToken[]>
  revokeAllBySessionId(sessionId: string): Promise<void>
  deleteExpired(): Promise<void>
  deleteByUserId(userId: string): Promise<void>
  deleteByProjectId(projectId: string): Promise<void>
  consumeIfActive(id: string): Promise<ConsumeResult>
}

export const UserRefreshTokenRepository: unique symbol = Symbol('UserRefreshTokenRepository')
