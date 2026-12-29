import { Container, injectable } from 'inversify'
import { ServiceContext } from '../ServiceContext'
import { UnitOfWork } from '@ports/UnitOfWork'
import { IJob } from '@ports/IJob'
import { ISchemaCache } from '@ports/ISchemaCache'

import { ClientRepository } from '@aggregates/client/ClientRepository'
import { ClientSessionRepository } from '@aggregates/clientSession/ClientSessionRepository'
import { ClientRefreshTokenRepository } from '@aggregates/clientRefreshToken/ClientRefreshTokenRepository'
import { UserRepository } from '@aggregates/user/UserRepository'
import { UserSessionRepository } from '@aggregates/userSession/UserSessionRepository'
import { UserRefreshTokenRepository } from '@aggregates/userRefreshToken/UserRefreshTokenRepository'
import { UserFieldValueRepository } from '@aggregates/userFieldValue/UserFieldValueRepository'
import { ProjectRepository } from '@aggregates/project/ProjectRepository'
import { ProjectFieldRepository } from '@aggregates/projectField/ProjectFieldRepository'
import { PendingActionRepository } from '@aggregates/pendingAction/PendingActionRepository'

import { JobManager } from '@infra/jobs/JobManager'
import { SoftDeletePurgeJob } from '@infra/jobs/SoftDeletePurgeJob'
import { CleanupJob } from '@infra/jobs/CleanupJob'
import { RedisProvider } from '@infra/redis/RedisProvider'
import { RedisSchemaCache } from '@infra/redis/RedisSchemaCache'
import { SchemaInvalidationListener } from '@infra/redis/SchemaInvalidationListener'

import { PrismaClientRepository } from '@infra/persistence/prisma/repositories/client/PrismaClientRepository'
import { PrismaClientSessionRepository } from '@infra/persistence/prisma/repositories/client/PrismaClientSessionRepository'
import { PrismaPendingActionRepository } from '@infra/persistence/prisma/repositories/client/PrismaPendingActionRepository'
import { PrismaProjectFieldRepository } from '@infra/persistence/prisma/repositories/client/PrismaProjectFieldRepository'
import { PrismaProjectRepository } from '@infra/persistence/prisma/repositories/client/PrismaProjectRepository'
import { PrismaRefreshTokenRepository } from '@infra/persistence/prisma/repositories/client/PrismaRefreshTokenRepository'
import { PrismaUserFieldValueRepository } from '@infra/persistence/prisma/repositories/user/PrismaUserFieldValueRepository'
import { PrismaUserRefreshTokenRepository } from '@infra/persistence/prisma/repositories/user/PrismaUserRefreshTokenRepository'
import { PrismaUserRepository } from '@infra/persistence/prisma/repositories/user/PrismaUserRepository'
import { PrismaUserSessionRepository } from '@infra/persistence/prisma/repositories/user/PrismaUserSessionRepository'
import { PrismaProvider } from '@infra/persistence/prisma/PrismaProvider'
import { TransactionContext } from '@infra/persistence/prisma/TransactionContext'
import { PrismaUnitOfWork } from '@infra/persistence/prisma/PrismaUnitOfWork'
@injectable()
export class PersistenceContext implements ServiceContext {
  register(container: Container): void {
    container.bind(PrismaProvider).toSelf().inSingletonScope()
    container.bind(TransactionContext).toSelf().inSingletonScope()
    container.bind(UnitOfWork).to(PrismaUnitOfWork).inSingletonScope()

    container.bind(ClientRepository).to(PrismaClientRepository).inSingletonScope()
    container.bind(ClientSessionRepository).to(PrismaClientSessionRepository).inSingletonScope()
    container.bind(ClientRefreshTokenRepository).to(PrismaRefreshTokenRepository).inSingletonScope()

    container.bind(UserRepository).to(PrismaUserRepository).inSingletonScope()
    container.bind(UserSessionRepository).to(PrismaUserSessionRepository).inSingletonScope()
    container
      .bind(UserRefreshTokenRepository)
      .to(PrismaUserRefreshTokenRepository)
      .inSingletonScope()
    container.bind(UserFieldValueRepository).to(PrismaUserFieldValueRepository).inSingletonScope()

    container.bind(ProjectRepository).to(PrismaProjectRepository).inSingletonScope()
    container.bind(ProjectFieldRepository).to(PrismaProjectFieldRepository).inSingletonScope()

    container.bind(RedisProvider).toSelf().inSingletonScope()
    container.bind(ISchemaCache).to(RedisSchemaCache).inSingletonScope()

    container.bind(IJob).to(SoftDeletePurgeJob).inSingletonScope()
    container.bind(IJob).to(CleanupJob).inSingletonScope()
    container.bind(IJob).to(SchemaInvalidationListener).inSingletonScope()
    container.bind(JobManager).toSelf().inSingletonScope()
    container.bind(PendingActionRepository).to(PrismaPendingActionRepository).inSingletonScope()
  }
}
