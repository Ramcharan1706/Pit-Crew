// Keep bearer tokens in memory only. Reloading requires signing in again.
let token: string | null = null;
export const getAuthToken = () => token;
export const setAuthToken = (value: string | null) => { token = value; };
export const unauthorized = (sent: unknown) => {
  if (token && sent === 'Bearer '+token) window.dispatchEvent(new Event('pitcrew-session-expired'));
};
