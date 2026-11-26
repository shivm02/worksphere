export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const notFound = (what = 'Resource') => new AppError(404, 'not_found', `${what} not found`);
export const forbidden = (m = 'Forbidden') => new AppError(403, 'forbidden', m);
export const unauthorized = (m = 'Unauthorized') => new AppError(401, 'unauthorized', m);
export const conflict = (code: string, m: string, details?: unknown) => new AppError(409, code, m, details);
