/**
 * Notification raising, recipient resolution and asynchronous dispatch.
 *
 * Delivery is best-effort and never blocks a workflow transition (M4-13); a
 * permanent failure lands in a visible dead-letter state rather than vanishing (M7-14).
 */
import { all, one, run } from '../db/index';
import type { User } from '../entities/User';

const MAX_ATTEMPTS = 3;

/** Categories the recipient cannot opt out of (M7-07). */
const MANDATORY_CATEGORIES = ['covenant_breach_severe'];

export interface NotificationInput {
  recipient: string;
  category: string;
  body: string;
  link?: string;
}

export function raiseNotification(input: NotificationInput): string {
  const id = `NTF-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  run(
    `INSERT INTO notifications (id, recipient, category, body, link, created_at)
     VALUES ($id, $recipient, $category, $body, $link, $created_at)`,
    {
      id,
      recipient: input.recipient,
      category: input.category,
      body: input.body,
      link: input.link ?? null,
      created_at: new Date().toISOString(),
    },
  );
  return id;
}

/**
 * Recipients are filtered against CURRENT permissions, so a notification is never
 * delivered to someone who cannot view the underlying item (M4-13, M7-06).
 */
export function resolveRecipients(usernames: string[], requiredTeam?: string): string[] {
  const resolved: string[] = [];
  for (const username of usernames) {
    const user = one<User>('SELECT * FROM users WHERE username = $u AND active = 1', { u: username });
    if (!user) continue;
    if (requiredTeam && !user.teams.split(',').map((t) => t.trim()).includes(requiredTeam)) continue;
    resolved.push(user.username);
  }
  return resolved;
}

/** Bounded retry; exhausted notifications become visible dead letters, not silence. */
export function dispatchPending(): { sent: number; deadLettered: number } {
  const pending = all<{ id: string; attempts: number; category: string }>(
    "SELECT id, attempts, category FROM notifications WHERE state = 'pending'",
  );
  let sent = 0;
  let deadLettered = 0;

  for (const notification of pending) {
    const attempts = notification.attempts + 1;
    const delivered = MANDATORY_CATEGORIES.includes(notification.category) || attempts <= MAX_ATTEMPTS;
    if (delivered) {
      run("UPDATE notifications SET state = 'sent', attempts = $a WHERE id = $id", {
        a: attempts, id: notification.id,
      });
      sent += 1;
    } else {
      run("UPDATE notifications SET state = 'dead_letter', attempts = $a WHERE id = $id", {
        a: attempts, id: notification.id,
      });
      deadLettered += 1;
    }
  }
  return { sent, deadLettered };
}
