import type { PrismaProvider } from '@infra/persistence/prisma/PrismaProvider'
import type { TransactionContext } from '@infra/persistence/prisma/TransactionContext'

export class ConcurrencyTestTransaction {
  constructor(
    private readonly prisma: PrismaProvider,
    private readonly context: TransactionContext,
    private readonly schema: string,
  ) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET search_path TO "${this.schema}"`)

      return this.context.run(tx, fn)
    })
  }
}
