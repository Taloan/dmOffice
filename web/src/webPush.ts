/** Web-Push-Abo dieses Browsers, falls es eines gibt */
export const browserPush = async (): Promise<PushSubscription | null> =>
  'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration('/').then(reg => reg?.pushManager?.getSubscription() ?? null) : null

/** Abo im Browser kündigen: Der nächste Benutzer entscheidet selbst über Benachrichtigungen. */
export async function dropWebPush() { await (await browserPush())?.unsubscribe() }
