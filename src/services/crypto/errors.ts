export class CryptoOperationError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = "CryptoOperationError";
    this.code = code;
  }
}
