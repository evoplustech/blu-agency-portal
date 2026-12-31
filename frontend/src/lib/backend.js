// Where the API lives. Left empty (the single-service deployment) it stays on the
// visited origin, so a custom domain never hits a cross-origin block.
export const BACKEND_URL = (process.env.REACT_APP_BACKEND_URL || "").replace(/\/+$/, "");
export const API_BASE = `${BACKEND_URL}/api`;
