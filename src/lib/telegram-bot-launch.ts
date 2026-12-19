export function configuredTelegramBot() {
  const username = process.env.TELEGRAM_BOT_USERNAME;
  if (!username || !/^[A-Za-z0-9_]+bot$/i.test(username)) return null;

  return { username, href: `https://t.me/${username}?start=lowin` };
}
