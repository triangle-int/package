/**
 * The ideas board (players suggest things and vote) and the support chat
 * (a player writes to the Package team). Limits shared by the server and the app.
 */
export const IDEA_STATUSES = ['open', 'planned', 'started', 'done', 'declined'] as const;
export type IdeaStatus = (typeof IDEA_STATUSES)[number];
export const isIdeaStatus = (s: unknown): s is IdeaStatus => typeof s === 'string' && (IDEA_STATUSES as readonly string[]).includes(s);

/** How each status reads on a chip, with its emoji. */
export const IDEA_STATUS_LABEL: Record<IdeaStatus, { emoji: string; en: string; ru: string }> = {
  open: { emoji: '🗳️', en: 'Open', ru: 'Открыта' },
  planned: { emoji: '📌', en: 'Planned', ru: 'В планах' },
  started: { emoji: '🛠️', en: 'In progress', ru: 'Делаем' },
  done: { emoji: '✅', en: 'Done', ru: 'Готово' },
  declined: { emoji: '🚫', en: 'Not planned', ru: 'Не будем' },
};

export const IDEA_TITLE_MIN = 6;
export const IDEA_TITLE_MAX = 80;
export const IDEA_BODY_MAX = 5000;
export const IDEA_COMMENT_MAX = 500;
/** New ideas per player per day, so the board stays readable. */
export const IDEAS_PER_DAY = 3;
/** Posting ideas and comments unlocks with free text in chat; voting and support are open to everyone. */
export { CHAT_FREE_TEXT_LEVEL as IDEA_LEVEL } from './chat';

export const SUPPORT_MAX_LENGTH = 2000;
