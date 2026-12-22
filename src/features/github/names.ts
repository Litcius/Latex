/** GitHub accepts letters, digits, dot, dash and underscore in repository names. */
export const repositoryName = (name: string): string =>
  name.trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
