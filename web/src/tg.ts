// Доступ к Telegram Mini App SDK (telegram-web-app.js подключён в index.html).
// Вне Telegram всё это пусто/без эффекта — приложение работает как обычный сайт.

interface TgUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}
interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: TgUser; start_param?: string };
  ready: () => void;
  expand: () => void;
  openTelegramLink?: (url: string) => void;
  colorScheme?: string;
}
declare global {
  interface Window {
    Telegram?: { WebApp?: TgWebApp };
  }
}

export function tg(): TgWebApp | undefined {
  return typeof window !== 'undefined' ? window.Telegram?.WebApp : undefined;
}

/** Открыто ли приложение внутри Telegram (есть подписанные данные). */
export const inTelegram = (): boolean => !!tg()?.initData;
export const tgInitData = (): string => tg()?.initData ?? '';
export const tgUser = (): TgUser | undefined => tg()?.initDataUnsafe?.user;
/** Параметр из ссылки-приглашения t.me/bot?startapp=<tripId>. */
export const tgStartParam = (): string | undefined => tg()?.initDataUnsafe?.start_param || undefined;

// Имя бота для ссылок-приглашений (можно переопределить через VITE_BOT_USERNAME при сборке).
export const BOT_USERNAME =
  (import.meta.env.VITE_BOT_USERNAME as string | undefined) || 'spendings_split_bot';

export function tripInviteLink(tripId: string): string {
  return `https://t.me/${BOT_USERNAME}?startapp=${encodeURIComponent(tripId)}`;
}

/** Поделиться приглашением в поездку — открывает диалог «переслать в чат». */
export function shareTripInvite(tripId: string, tripName: string): void {
  const link = tripInviteLink(tripId);
  const text = `Делим расходы «${tripName}» в Пополам — заходи`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  const w = tg();
  if (w?.openTelegramLink) w.openTelegramLink(shareUrl);
  else window.open(shareUrl, '_blank');
}
