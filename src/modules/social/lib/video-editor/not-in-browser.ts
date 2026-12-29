/*
 * Stands in for the Node parts that the speech library names but uses only on a server (see
 * next.config.ts). In a browser they are empty, as in the library's own browser build.
 */
const nothing = {};
export default nothing;
export const Readable = undefined;
export const pipeline = undefined;
/** The library asks this for its server engine, and goes on with the browser one without it. */
export const createRequire = () => () => undefined;
