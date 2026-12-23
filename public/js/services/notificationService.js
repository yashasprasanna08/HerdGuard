/** Notification adapter supporting in-app alerts, browser Notification API,
 * and honest external-provider documentation for Push, SMS, and Voice escalations.
 */

export const CHANNEL_INTEGRATION_INFO = [
  {
    key: "inApp",
    label: "In-App Alerts",
    provider: "Built-in HerdGuard Notification Center",
    externalRequired: false,
    description: "Instant alerts in the HerdGuard banner and notification panel.",
  },
  {
    key: "push",
    label: "Browser / Mobile Push",
    provider: "Web Push (VAPID) / Firebase Cloud Messaging",
    externalRequired: true,
    description: "Background device notifications require VAPID keys or FCM integration.",
  },
  {
    key: "sms",
    label: "SMS Text Messages",
    provider: "Twilio / Vonage SMS Gateway",
    externalRequired: true,
    description: "Text alerts for escape, vehicle-speed theft, and calving need an SMS API provider.",
  },
  {
    key: "phone",
    label: "Automated Phone Call Escalation",
    provider: "Twilio Programmable Voice",
    externalRequired: true,
    description: "Voice calls for unacknowledged critical alerts require an external voice provider.",
  },
];

export async function requestBrowserNotificationPermission() {
  if (typeof Notification === "undefined") {
    return { supported: false, permission: "unsupported" };
  }
  const permission = await Notification.requestPermission();
  return { supported: true, permission };
}

export function previewBrowserAlert(title, body) {
  if (typeof Notification !== "undefined" && Notification.permission === "granted") {
    try {
      new Notification(title, { body });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
