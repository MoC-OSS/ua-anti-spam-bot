const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Tells whether a request to the bot API may pass during the production smoke.
 * @param method - The HTTP method.
 * @returns True for read-only methods and CORS preflights.
 */
export const isAllowedProductionApiMethod = (method: string) => READ_METHODS.has(method.toUpperCase());
