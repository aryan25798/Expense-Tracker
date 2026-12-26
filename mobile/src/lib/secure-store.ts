/**
 * Secure hardware-backed credential storage for Android using Expo SecureStore.
 *
 * Stores access/refresh tokens and device-specific keys outside plain SQLite
 * or SharedPreferences/AsyncStorage.
 */
import * as SecureStore from "expo-secure-store";

const ACCESS_TOKEN_KEY = "pfcc.auth.access_token";
const REFRESH_TOKEN_KEY = "pfcc.auth.refresh_token";
const ACTIVE_USER_ID_KEY = "pfcc.auth.user_id";

export async function saveSecureSession(params: {
  accessToken: string;
  refreshToken: string;
  userId: string;
}): Promise<void> {
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, params.accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, params.refreshToken),
    SecureStore.setItemAsync(ACTIVE_USER_ID_KEY, params.userId),
  ]);
}

export async function loadSecureSession(): Promise<{
  accessToken: string | null;
  refreshToken: string | null;
  userId: string | null;
}> {
  const [accessToken, refreshToken, userId] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.getItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.getItemAsync(ACTIVE_USER_ID_KEY),
  ]);
  return { accessToken, refreshToken, userId };
}

export async function clearSecureSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.deleteItemAsync(ACTIVE_USER_ID_KEY),
  ]);
}
