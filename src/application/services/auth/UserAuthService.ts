import { UnauthorizedError } from '@shared/errors/UnauthorizedError'
import { inject, injectable } from 'inversify'
import { TokenPair, UserLoginContext } from './types'
import { UserSessionRepository } from '@aggregates/userSession/UserSessionRepository'
import { UserRefreshTokenFactory } from '@factories/UserRefreshTokenFactory'
import { UserSessionFactory } from '@factories/UserSessionFactory'
import { UserRefreshTokenService } from '@services/refresh-token/UserRefreshTokenService'
import { UserRefreshTokenRepository } from '@aggregates/userRefreshToken/UserRefreshTokenRepository'
import { UserAccessTokenService } from '@ports/UserAccessTokenService'
import { ProjectRepository } from '@aggregates/project/ProjectRepository'
import { UnitOfWork } from '@ports/UnitOfWork'
import { AUTH_ERROR_CODES, NOT_FOUND_ERROR_CODES } from '@shared/errors/ErrorCodes'
import { NotFoundError } from '@shared/errors/NotFoundError'

@injectable()
export class UserAuthService {
  constructor(
    @inject(UnitOfWork) private readonly unitOfWork: UnitOfWork,

    @inject(UserRefreshTokenService)
    private readonly userRefreshTokenService: UserRefreshTokenService,

    @inject(UserSessionRepository)
    private readonly sessions: UserSessionRepository,

    @inject(UserAccessTokenService)
    private readonly accessTokenService: UserAccessTokenService,

    @inject(UserSessionFactory)
    private readonly sessionFactory: UserSessionFactory,

    @inject(UserRefreshTokenFactory)
    private readonly userRefreshFactory: UserRefreshTokenFactory,

    @inject(UserRefreshTokenRepository)
    private readonly refreshTokens: UserRefreshTokenRepository,

    @inject(ProjectRepository)
    private readonly projects: ProjectRepository,
  ) {}

  async refresh(rawToken: string): Promise<TokenPair> {
    const token = await this.userRefreshTokenService.requireValid(rawToken)

    await this.userRefreshTokenService.detectReuse(token)

    const session = await this.sessions.findById(token.sessionId)

    if (!session?.isActive()) {
      throw new UnauthorizedError(
        'Session is invalid or has been revoked',
        AUTH_ERROR_CODES.SESSION_EXPIRED,
        { session, token },
      )
    }

    const project = await this.projects.findById(session.projectId)

    if (!project) {
      throw new UnauthorizedError('Invalid token', AUTH_ERROR_CODES.UNAUTHENTICATED, {
        session,
        token,
      })
    }

    const result = await this.unitOfWork.execute(async () => {
      const r = await this.userRefreshTokenService.rotate(token)

      if (r.status === 'rotated') {
        await this.sessions.save(session.touch())
      }

      return r
    })

    if (result.status === 'inactive') {
      throw new UnauthorizedError(
        'Refresh token is no longer active',
        AUTH_ERROR_CODES.TOKEN_EXPIRED,
      )
    }

    if (result.status === 'already_used') {
      return await this.userRefreshTokenService.revokeSessionForReuse(token.sessionId)
    }

    return {
      accessToken: this.accessTokenService.sign(
        session.userId,
        project.id,
        session.id,
        project.jwtSecret,
      ),
      refreshToken: result.refresh.rawRefreshToken,
    }
  }

  async login(context: UserLoginContext): Promise<TokenPair> {
    const refreshData = this.userRefreshTokenService.generate()

    const session = this.sessionFactory.create({
      userId: context.userId,
      projectId: context.projectId,
      userAgent: context.userAgent,
      ipAddress: context.ipAddress,
      deviceName: context.deviceName,
      expiresAt: refreshData.expiresAt,
    })

    const refreshToken = this.userRefreshFactory.create({
      sessionId: session.id,
      refresh: refreshData,
    })

    const project = await this.projects.findById(context.projectId)
    if (!project)
      throw new NotFoundError('Project not found', NOT_FOUND_ERROR_CODES.RESOURCE_NOT_FOUND, {
        session: session,
        refreshToken: refreshToken,
      })

    await this.unitOfWork.execute(async () => {
      await this.sessions.save(session)
      await this.refreshTokens.save(refreshToken)
    })

    const accessToken = this.accessTokenService.sign(
      context.userId,
      context.projectId,
      session.id,
      project.jwtSecret,
    )

    return { accessToken, refreshToken: refreshData.rawRefreshToken }
  }
}
