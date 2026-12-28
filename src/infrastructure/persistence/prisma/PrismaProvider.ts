import { inject, injectable } from 'inversify'
import { PrismaClient } from '@generated/prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'
import { ServerConfig } from '@config/server/server'

@injectable()
export class PrismaProvider extends PrismaClient {
  constructor(
    @inject(ServerConfig)
    private readonly serverConfig: ServerConfig,
  ) {
    const schema = process.env['TEST_SCHEMA']
    const configuredPoolSize = Number(process.env['TEST_DATABASE_POOL_SIZE'] ?? 1)

    if (schema && (!Number.isInteger(configuredPoolSize) || configuredPoolSize < 1)) {
      throw new Error('TEST_DATABASE_POOL_SIZE must be a positive integer')
    }

    const pool = new Pool({
      connectionString: serverConfig.dbUrl,
      max: schema ? configuredPoolSize : 10,
    })

    super({ adapter: new PrismaPg(pool, schema ? { schema } : undefined) })
  }
}
