import { ProfileSettings, UpdateProfileSettingsDto } from '../types/profile';
import { api, toFriendlyError } from './apiClient';

export const profileApi = {
  getSettings: async (walletAddress: string): Promise<ProfileSettings> => {
    try {
      const response = await api.get(`/profile/settings/${walletAddress}`);
      return response.data as ProfileSettings;
    } catch (error) {
      throw toFriendlyError(error);
    }
  },
  updateSettings: async (walletAddress: string, payload: UpdateProfileSettingsDto): Promise<ProfileSettings> => {
    try {
      const response = await api.put(`/profile/settings/${walletAddress}`, payload);
      return response.data as ProfileSettings;
    } catch (error) {
      throw toFriendlyError(error);
    }
  },
};
