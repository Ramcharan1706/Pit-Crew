import axios from 'axios';
import { BACKEND_URL } from '../config/backendUrl';
import { getAuthToken, unauthorized } from './authToken';

interface AxiosLikeError {
  isAxiosError: true;
  code?: string;
  message?: string;
  config?: { headers?: { Authorization?: unknown } };
  response?: { status: number; data?: unknown };
}

function isAxiosLikeError(value: unknown): value is AxiosLikeError {
  return typeof value === 'object' && value !== null &&
    'isAxiosError' in value && value.isAxiosError === true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export const api = axios.create({ baseURL: BACKEND_URL, timeout: 15000 });

api.interceptors.request.use(config => {
  const token = getAuthToken();
  if (token && config.headers) config.headers.Authorization = 'Bearer ' + token;
  return config;
});

api.interceptors.response.use(response => response, error => {
  if (isAxiosLikeError(error) && error.response?.status === 401) {
    unauthorized(error.config?.headers?.Authorization);
  }
  return Promise.reject(error);
});

export function toFriendlyError(error: unknown): Error {
  if (!isAxiosLikeError(error)) {
    return error instanceof Error ? error : new Error('Unexpected network failure');
  }
  if (!error.response) {
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      return new Error('The PitCrew backend request timed out. Check the service status and try again.');
    }
    return new Error(`Cannot connect to the PitCrew backend at ${BACKEND_URL}. Check the deployed Render service and its CORS allowlist.`);
  }

  if (error.response.status === 401) {
    return new Error('Wallet authentication is required or has expired. Verify wallet ownership again.');
  }
  if (error.response.status === 403) {
    return new Error('Access denied. Check wallet ownership and the backend allowed-origin configuration.');
  }

  const response = error.response.data;
  const responseError = isRecord(response) && typeof response.error === 'string' ? response.error : undefined;
  const responseMessage = isRecord(response) && typeof response.message === 'string' ? response.message : undefined;
  return new Error(responseError || responseMessage || error.message || 'Request failed');
}
