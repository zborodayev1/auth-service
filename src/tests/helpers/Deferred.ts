export class Deferred {
  readonly promise: Promise<void>

  private resolvePromise!: () => void

  constructor() {
    this.promise = new Promise<void>((resolve) => {
      this.resolvePromise = resolve
    })
  }

  resolve(): void {
    this.resolvePromise()
  }
}
