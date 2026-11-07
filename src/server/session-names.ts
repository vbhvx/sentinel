const prod = process.env.NODE_ENV === 'production'
/** In production the cookie carries the __Host- prefix (Secure, path /, no Domain). Plain http on localhost cannot set that prefix. */
export const SESSION_COOKIE = prod ? '__Host-sn_session' : 'sn_session'
export const WORKSPACE_COOKIE = prod ? '__Host-sn_ws' : 'sn_ws'
