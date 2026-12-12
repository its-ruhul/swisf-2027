/** Success envelope. */
export const ok = <T>(data: T, message = 'OK') => ({ success: true as const, message, data });

export type Page = { page: number; limit: number };

export const toSkipTake = ({ page, limit }: Page) => ({ skip: (page - 1) * limit, take: limit });

export const paginated = <T>(items: T[], total: number, { page, limit }: Page) => ({
  items,
  pagination: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
});
