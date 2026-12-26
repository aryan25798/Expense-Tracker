/**
 * Android FCM Push Notification device registration helper.
 *
 * Registers/deregisters the device token with the authenticated FastAPI backend
 * so multi-device push delivery and sign-out cleanup work consistently.
 */
export async function registerAndroidPushToken(params: {
  baseUrl: string;
  accessToken: string;
  fcmToken: string;
  deviceLabel?: string;
}): Promise<{ id: string } | null> {
  try {
    const res = await fetch(`${params.baseUrl.replace(/\/$/, "")}/api/v1/notifications/devices/register`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({
        platform: "android",
        device_label: params.deviceLabel ?? "Android Device",
        fcm_token: params.fcmToken,
      }),
    });
    if (!res.ok) return null;
    return (await res.json()) as { id: string };
  } catch {
    return null;
  }
}

export async function deregisterAndroidPushDevice(params: {
  baseUrl: string;
  accessToken: string;
  deviceId: string;
}): Promise<boolean> {
  try {
    const res = await fetch(
      `${params.baseUrl.replace(/\/$/, "")}/api/v1/notifications/devices/${params.deviceId}`,
      {
        method: "DELETE",
        headers: { Authorization: `Bearer ${params.accessToken}` },
      },
    );
    return res.ok;
  } catch {
    return false;
  }
}
