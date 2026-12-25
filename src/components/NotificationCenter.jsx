import React, { useEffect, useState } from "react";
import Icon from "./Icon.jsx";

export default function NotificationCenter({ onNavigate }) {
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [isOpen, setIsOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function refresh() {
      try {
        const response = await fetch("/api/notifications", { credentials: "same-origin" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Notifications couldn't be loaded.");
        if (active) {
          setNotifications(result.notifications);
          setUnreadCount(result.unreadCount);
          setError("");
        }
      } catch (loadError) {
        if (active) setError(loadError.message);
      }
    }
    refresh();
    const timer = window.setInterval(refresh, 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  async function markRead(notification) {
    if (notification.readAt) return;
    const response = await fetch(`/api/notifications/${notification.id}/read`, {
      method: "PATCH",
      credentials: "same-origin",
    });
    const result = response.status === 204 ? {} : await response.json();
    if (!response.ok) throw new Error(result.error || "Notification couldn't be marked as read.");
    setNotifications((current) => current.map((entry) => entry.id === notification.id ? { ...entry, readAt: new Date().toISOString() } : entry));
    setUnreadCount((current) => Math.max(0, current - 1));
  }

  async function openNotification(notification) {
    try {
      await markRead(notification);
      setIsOpen(false);
      if (notification.reportId) onNavigate(`/items/report-${notification.reportId}`);
    } catch (readError) {
      setError(readError.message);
    }
  }

  async function markAllRead() {
    try {
      const response = await fetch("/api/notifications/read-all", { method: "POST", credentials: "same-origin" });
      if (!response.ok) throw new Error("Notifications couldn't be marked as read.");
      const readAt = new Date().toISOString();
      setNotifications((current) => current.map((notification) => ({ ...notification, readAt })));
      setUnreadCount(0);
      setError("");
    } catch (readError) {
      setError(readError.message);
    }
  }

  return (
    <div className="notification-center">
      <button className={`notification-button ${isOpen ? "notification-active" : ""}`} onClick={() => setIsOpen((open) => !open)} aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`} aria-expanded={isOpen}>
        <Icon name="bell" size={18} />
        {unreadCount > 0 && <span className="notification-counter">{unreadCount > 99 ? "99+" : unreadCount}</span>}
      </button>
      {isOpen && <section className="notification-popover" aria-label="Notifications">
        <div className="notification-popover-heading"><div><strong>Notifications</strong><small>{unreadCount ? `${unreadCount} unread` : "You’re all caught up"}</small></div>{unreadCount > 0 && <button className="text-button" onClick={markAllRead}>Mark all read</button>}</div>
        {error && <p className="notification-error" role="alert">{error}</p>}
        <div className="notification-list">
          {notifications.length === 0 && !error && <p className="notification-empty">No notifications yet. Possible lost-and-found matches and claim decisions will show up here.</p>}
          {notifications.map((notification) => <button key={notification.id} className={`notification-entry ${notification.readAt ? "" : "notification-unread"}`} onClick={() => openNotification(notification)}>
            <span className={`notification-entry-icon notification-${notification.type.toLowerCase()}`}>{notification.type === "PossibleMatch" ? "⌕" : notification.type === "ClaimApproved" ? "✓" : "!"}</span>
            <span className="notification-entry-copy"><strong>{notification.title}</strong><span>{notification.message}</span><small>{notification.createdAt}</small></span>
            {!notification.readAt && <i aria-hidden="true" />}
          </button>)}
        </div>
      </section>}
    </div>
  );
}
