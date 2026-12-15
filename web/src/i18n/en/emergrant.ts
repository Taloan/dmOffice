// Notfallzugang sofort gewähren, gewährte Zugänge, Notfallpaket deaktivieren (Kennung emergrant: settings/emergencyGrant.tsx,
// settings/EmergencySettings.tsx, shell/EmergencyBadge.tsx, chat/ChatView.tsx) und die Meldungen des Servers dazu
export const emergrant: Record<string, string> = {
  'Sofort gewähren': 'Grant now',
  'Notfallzugang „{name}“ sofort gewähren': 'Grant emergency access “{name}” now',
  '{who} erhält sofort Zugriff auf {content} und nicht erst am {when}. Den Zugriff kannst du jederzeit wieder beenden.':
    '{who} gets access to {content} right away instead of on {when}. You can end the access at any time.',
  'Zugriff gewährt': 'Access granted',
  'Notfallpaket „{name}“ deaktivieren?': 'Deactivate emergency package “{name}”?',
  'Deaktivieren': 'Deactivate',
  'Aktivieren': 'Activate',
  'Notfallpaket deaktiviert': 'Emergency package deactivated',
  'Notfallpaket aktiviert': 'Emergency package activated',
  'Notfallpaket deaktivieren': 'Deactivate emergency package',
  'Dieses Notfallpaket ist deaktiviert. Anfordern lässt es sich erst wieder, wenn du es aktivierst.':
    'This emergency package is deactivated. It can only be requested again once you activate it.',
  'Der Zugriff von {who} über „{name}“ endet sofort.': 'The access of {who} via “{name}” ends immediately.',
  'Zugriff beenden': 'End access',
  'Gewährte Notfallzugänge': 'Granted emergency access',
  'Diese Benutzer haben über deine Notfallpakete Zugriff erhalten. Den Zugriff kannst du hier sofort beenden.':
    'These users have been given access through your emergency packages. You can end the access here right away.',
  '„{name}“ · seit {when}': '“{name}” · since {when}',
  '„{name}“': '“{name}”',
  'Alle Notfallzugänge sind beendet.': 'All emergency access has ended.',
  'Über dein Notfallpaket hat ein Benutzer Zugriff erhalten. Hier kannst du den Zugriff sofort beenden.':
    'A user has been given access through your emergency package. You can end the access here right away.',
  'Notfallzugang aktiv': 'Emergency access active',
  '{n} Notfallzugänge aktiv': '{n} emergency accesses active',
  'Bestätigen mit dem Fingerabdruck': 'Confirm with fingerprint',
  'Auf diesen Geräten kannst du „Sofort gewähren“ in der App mit deinem Fingerabdruck bestätigen. Nach einer Änderung des Passworts oder der Zwei-Faktor-Anmeldung und nach „Überall abmelden“ muss die Bestätigung in der App neu eingerichtet werden.':
    'On these devices you can confirm “Grant now” in the app with your fingerprint. After a change of password or two-factor sign-in and after “Sign out everywhere”, the confirmation has to be set up again in the app.',
  'eingerichtet am {when}': 'set up on {when}',
  'Fingerabdruck-Bestätigung auf „{device}“ entfernen? Auf diesem Gerät lässt sich „Sofort gewähren“ danach mit deinem Passwort bestätigen.':
    'Remove fingerprint confirmation on “{device}”? On this device, “Grant now” can then be confirmed with your password.',
  // Server
  'Diese Anfrage ist nicht mehr offen.': 'This request is no longer open.',
  'Im Notfallzugang nicht erlaubt.': 'Not allowed during emergency access.',
  'Ein Notfallpaket mit Verwaltungsrechten kann nur im Browser mit deinem Passwort sofort gewährt werden.':
    'An emergency package with administration rights can only be granted right away in the browser with your password.',
  'Die Bestätigung mit dem Fingerabdruck ist fehlgeschlagen. Bitte versuche es erneut oder bestätige mit deinem Passwort.':
    'Fingerprint confirmation failed. Please try again or confirm with your password.',
  'Über diese Anfrage ist schon entschieden.': 'This request has already been decided.',
  'Dieses Notfallpaket ist zurzeit deaktiviert und kann nicht angefordert werden.': 'This emergency package is currently deactivated and cannot be requested.',
  'Gewährte Zugänge und offene Anfragen dieses Notfallpakets enden sofort. Anfordern lässt sich das Notfallpaket erst wieder, wenn du es erneut aktivierst.': 'Granted access and open requests for this emergency package end immediately. The emergency package can only be requested again once you activate it again.',
}
