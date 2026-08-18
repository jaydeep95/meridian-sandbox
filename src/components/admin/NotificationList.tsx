/** M7-06 notification list with read/unread state and an explicit empty state. */
import { useEffect, useState } from 'react';
import { get } from '../../web/api';

interface Notification {
  id: string;
  category: string;
  body: string;
  link: string | null;
  read: number;
}

export default function NotificationList() {
  const [items, setItems] = useState<Notification[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    get<{ notifications: Notification[] }>('/api/notifications')
      .then((r) => setItems(r.notifications ?? []))
      .catch(() => setItems([]));
  }, []);

  const unread = items.filter((n) => n.read === 0).length;

  return (
    <div className="panel" style={{ padding: '10px 16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <strong style={{ fontSize: 13 }}>
          Notifications{' '}
          {unread > 0 && (
            <span className="badge warn" data-t="notification-unread">
              {unread} unread
            </span>
          )}
        </strong>
        <button className="secondary" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide' : 'Show'}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 10 }}>
          {items.length === 0 ? (
            <p className="empty" data-t="notification-empty-state">
              No notifications.
            </p>
          ) : (
            items.map((notification) => (
              <div
                key={notification.id}
                data-t="notification-item"
                className={`notif ${notification.read === 0 ? 'unread' : ''}`}
              >
                <span className="badge">{notification.category}</span> {notification.body}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
