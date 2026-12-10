export type FieldError = { field: string; message: string };

/** An error that is safe to show to API clients. Anything else becomes a generic 500. */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly errors: FieldError[] = [],
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(message: string, errors: FieldError[] = [], code?: string) {
    return new AppError(400, message, errors, code);
  }
  static unauthorized(message = 'Authentication required', code?: string) {
    return new AppError(401, message, [], code);
  }
  static forbidden(message = 'You do not have permission to do this') {
    return new AppError(403, message);
  }
  static notFound(what = 'Resource') {
    return new AppError(404, `${what} not found`);
  }
  static conflict(message: string, code?: string) {
    return new AppError(409, message, [], code);
  }
  static unprocessable(message: string, code?: string) {
    return new AppError(422, message, [], code);
  }
  static tooMany(message = 'Too many requests, please try again later') {
    return new AppError(429, message);
  }
  static unavailable(message: string) {
    return new AppError(503, message);
  }
}
