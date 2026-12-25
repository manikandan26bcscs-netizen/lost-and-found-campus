import React, { useCallback, useEffect, useMemo, useState } from "react";
import AuthPage from "./pages/AuthPage.jsx";
import Icon from "./components/Icon.jsx";
import ListingCard from "./components/ListingCard.jsx";
import NotificationCenter from "./components/NotificationCenter.jsx";
import { requestJson } from "./services/api.js";
import { categories, initialItems, localDateValue, localTimeValue, reportAsListing } from "./utils/items.js";

function Header({ onReport, user, onLogout, onNavigate }) {
  const initials = user.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const closeMenu = () => setIsMenuOpen(false);
  const navigateTo = (event, target) => {
    event.preventDefault();
    closeMenu();
    onNavigate(target);
  };
  return (
    <header className="topbar">
      <a className="brand" href="/dashboard" aria-label="Campus Find home" onClick={(event) => navigateTo(event, "/dashboard")}>
        <span className="brand-mark">c<span>.</span></span>
        <span>campus<span className="brand-light">find</span></span>
      </a>
      <nav id="campus-main-nav" className={`main-nav ${isMenuOpen ? "mobile-nav-open" : ""}`} aria-label="Main navigation">
        <a className="nav-link active" href="/dashboard#student-dashboard" onClick={(event) => navigateTo(event, "/dashboard#student-dashboard")}>Dashboard</a>
        <a className="nav-link" href="/dashboard#discover" onClick={(event) => navigateTo(event, "/dashboard#discover")}>Browse items</a>
        <a className="nav-link" href="/dashboard#claims" onClick={(event) => navigateTo(event, "/dashboard#claims")}>Claim requests</a>
        <a className="nav-link" href="/dashboard#contacts" onClick={(event) => navigateTo(event, "/dashboard#contacts")}>Contact requests</a>
        <a className="nav-link" href="/dashboard#community" onClick={(event) => navigateTo(event, "/dashboard#community")}>Community</a>
        {user.isAdmin && <a className="nav-link nav-admin-link" href="/admin" onClick={(event) => navigateTo(event, "/admin")}>Admin</a>}
        <div className="mobile-nav-actions">
          <button className="button button-outline" onClick={() => { closeMenu(); onReport("Lost"); }}>Report a lost item</button>
          <button className="button button-dark" onClick={() => { closeMenu(); onReport("Found"); }}>Report a found item</button>
        </div>
      </nav>
      <div className="header-actions">
        <span className="header-student-name">{user.name}</span>
        <NotificationCenter onNavigate={onNavigate} />
        <button className="avatar header-avatar" aria-label={`Signed in as ${user.name}`}>{initials}</button>
        <button className="button button-outline logout-button" onClick={onLogout}>Log out</button>
        <button className="button button-dark header-report" onClick={() => onReport("Lost")}><Icon name="plus" size={18} /> Report an item</button>
        <button type="button" className="mobile-menu-button" onClick={() => setIsMenuOpen((open) => !open)} aria-label={isMenuOpen ? "Close navigation menu" : "Open navigation menu"} aria-controls="campus-main-nav" aria-expanded={isMenuOpen}>
          <Icon name={isMenuOpen ? "close" : "menu"} size={19} />
        </button>
      </div>
    </header>
  );
}

function ItemDetailPage({ item, user, claimRequests, claimsLoading, contactRequests, contactsStatus, onBack, onRequestClaim, onManageClaims, onContact, onManageContacts, onReportFound }) {
  const myClaimRequest = claimRequests.find((claim) => claim.reportId === item.reportId && claim.isMyRequest);
  const reviewableRequests = claimRequests.filter((claim) => claim.reportId === item.reportId && claim.canDecide && claim.status === "Pending");
  const myContactRequest = contactRequests.find((contact) => contact.reportId === item.reportId && contact.isOutgoing);
  const pendingContacts = contactRequests.filter((contact) => contact.reportId === item.reportId && contact.canDecide);
  const statusLabel = item.claimed ? "Claimed" : item.type === "Found" ? "Open for claims" : "Lost item";
  const initials = item.person.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();

  return (
    <main className="item-detail-page">
      <button className="back-button" onClick={onBack}><span aria-hidden="true">←</span> Back to listings</button>
      <section className="item-detail-layout">
        <div className={`detail-image-panel art-${item.color}`}>
          <span className={`status-pill status-${item.claimed ? "claimed" : item.type.toLowerCase()}`}>{item.claimed ? "Claimed" : `${item.type} item`}</span>
          {item.photoUrl ? <img className="detail-photo" src={item.photoUrl} alt={item.name} /> : <span className="detail-emoji" aria-hidden="true">{item.emoji}</span>}
        </div>
        <article className="detail-information">
          <p className="eyebrow">{item.type === "Found" ? "FOUND ON CAMPUS" : "LOST ON CAMPUS"}</p>
          <h1>{item.name}</h1>
          <span className={`detail-status ${item.claimed ? "detail-status-claimed" : item.type === "Found" ? "detail-status-found" : "detail-status-lost"}`}><i />{statusLabel}</span>
          <div className="detail-category">{item.category}</div>
          <p className="detail-description">{item.description || "No additional description was provided."}</p>
          <div className="detail-facts">
            <div className="detail-fact"><span className="fact-icon">◷</span><div><small>{item.type === "Found" ? "Date found" : "Date last seen"}</small><strong>{item.date}</strong></div></div>
            <div className="detail-fact"><span className="fact-icon"><Icon name="pin" size={17} /></span><div><small>{item.type === "Found" ? "Found location" : "Last seen at"}</small><strong>{item.place}</strong></div></div>
          </div>
          <div className="detail-reporter"><span className="avatar person-avatar">{initials}</span><div><small>Reported by</small><strong>{item.isOwn ? user.name : item.person}</strong></div></div>
          <div className="claim-panel">
            {item.claimed ? <>
              <strong>This item has been claimed</strong>
              <p>The item reporter approved a claim request and marked it as reunited.</p>
            </> : item.type === "Found" && claimsLoading && item.reportId ? <>
              <strong>Checking claim requests…</strong>
              <p>Loading the latest item status.</p>
            </> : item.type === "Found" ? item.isOwn ? <>
              <strong>Your found-item report is open</strong>
              <p>{reviewableRequests.length ? `${reviewableRequests.length} claim request${reviewableRequests.length === 1 ? "" : "s"} waiting for review.` : "Thanks for helping this item find its owner."}</p>
              {reviewableRequests.length > 0 && <button className="button button-dark claim-button" onClick={onManageClaims}>Review claim requests</button>}
            </> : myClaimRequest?.status === "Pending" ? <>
              <strong>Your claim request is pending</strong>
              <p>The item reporter or an administrator will review your request.</p>
              <button className="button button-outline claim-button" onClick={onManageClaims}>View request status</button>
            </> : myClaimRequest?.status === "Rejected" ? <>
              <strong>Your previous request was declined</strong>
              <p>You can submit another request if you have additional information.</p>
              {!item.demo && <button className="button button-dark claim-button" onClick={() => onRequestClaim(item)}>Request to claim again</button>}
            </> : item.demo ? <>
              <strong>Preview listing</strong>
              <p>Claim requests are available on live student reports. Post a found item to try the full request and approval flow.</p>
            </> : <>
              <strong>Is this yours?</strong>
              <p>Send the reporter a claim request with details that help confirm the item is yours.</p>
              <button className="button button-dark claim-button" onClick={() => onRequestClaim(item)}>Request to claim</button>
            </> : <>
              <strong>Looking for this item?</strong>
              <p>If you’ve found it, let the student know by posting a found-item report.</p>
              <button className="button button-dark claim-button" onClick={onReportFound}>Report this as found</button>
            </>}
          </div>
          <div className="detail-contact-panel">
            {item.demo ? <><strong>Keep contact details private</strong><p>Live listings support private contact requests without showing personal email addresses or phone numbers.</p></>
              : item.isOwn ? <><strong>Private contact requests</strong><p>{pendingContacts.length ? `${pendingContacts.length} request${pendingContacts.length === 1 ? "" : "s"} waiting for you.` : "Students can request contact about your report without seeing your personal email or phone."}</p>{pendingContacts.length > 0 && <button className="button button-outline claim-button" onClick={onManageContacts}>Review contact requests</button>}</>
                : contactsStatus === "loading" && item.reportId ? <><strong>Loading contact status…</strong><p>Checking for a request about this item.</p></>
                  : myContactRequest?.status === "Accepted" ? <><strong>Contact request accepted</strong><p>Your private in-app conversation is ready.</p><button className="button button-outline claim-button" onClick={onManageContacts}>Open conversation</button></>
                    : myContactRequest?.status === "Pending" ? <><strong>Contact request pending</strong><p>The reporter must accept before messaging can begin.</p><button className="button button-outline claim-button" onClick={onManageContacts}>View request</button></>
                      : item.status === "Open" && <><strong>Need to contact the reporter?</strong><p>Send a private request; personal email addresses and phone numbers are never shown.</p><button className="button button-dark claim-button" onClick={() => onContact(item)}>{myContactRequest?.status === "Declined" ? "Send another request" : "Contact reporter privately"}</button></>}
          </div>
        </article>
      </section>
    </main>
  );
}

function ClaimRequestModal({ item, onClose, onSubmit }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await onSubmit(message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal claim-request-modal" role="dialog" aria-modal="true" aria-labelledby="claim-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">CLAIM REQUEST</p><h2 id="claim-modal-title">Is this yours?</h2></div>
          <button className="icon-button close-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <p className="modal-description">Tell the reporter how you can identify <strong>{item.name}</strong>. They or an administrator will review your request.</p>
        <form onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="claim-message">Details to verify your claim</label>
          <textarea id="claim-message" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Mention a unique detail, where it was lost, or another way to confirm it belongs to you." minLength="10" maxLength="500" rows="4" required />
          <p className="claim-character-count">{message.length}/500 characters</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="button button-outline" onClick={onClose} disabled={isSubmitting}>Cancel</button>
            <button type="submit" className="button button-dark modal-submit" disabled={isSubmitting}>{isSubmitting ? "Sending…" : "Send claim request"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ClaimRequestCard({ claimRequest, onViewItem, onDecision, error, isBusy }) {
  const statusClass = `claim-request-status claim-request-${claimRequest.status.toLowerCase()}`;
  return (
    <article className="claim-request-card">
      <div className="claim-request-card-header">
        <div>
          <p className="eyebrow">{claimRequest.isMyRequest ? "YOUR REQUEST" : "REQUEST FOR YOUR ITEM"}</p>
          <h3>{claimRequest.itemName}</h3>
        </div>
        <span className={statusClass}>{claimRequest.status}</span>
      </div>
      <div className="claim-request-parties">
        <span><small>{claimRequest.isMyRequest ? "Reporter" : "Requested by"}</small><strong>{claimRequest.isMyRequest ? claimRequest.reporterName : claimRequest.requesterName}</strong></span>
        <span><small>Submitted</small><strong>{claimRequest.createdAt}</strong></span>
      </div>
      <p className="claim-request-message">“{claimRequest.message}”</p>
      {error && claimRequest.canDecide && claimRequest.status === "Pending" && <p className="form-error" role="alert">{error}</p>}
      <div className="claim-request-actions">
        <button className="text-button" onClick={() => onViewItem(claimRequest)}>View item <Icon name="arrow" size={15} /></button>
        {claimRequest.canDecide && claimRequest.status === "Pending" && <div>
          <button className="button button-outline reject-claim-button" onClick={() => onDecision(claimRequest, "Rejected")} disabled={isBusy}>Reject</button>
          <button className="button button-dark approve-claim-button" onClick={() => onDecision(claimRequest, "Approved")} disabled={isBusy}>{isBusy ? "Saving…" : "Approve claim"}</button>
        </div>}
      </div>
    </article>
  );
}

function ContactRequestModal({ item, onClose, onSubmit }) {
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      await onSubmit(message);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal contact-request-modal" role="dialog" aria-modal="true" aria-labelledby="contact-modal-title">
        <div className="modal-heading">
          <div><p className="eyebrow">PRIVATE CONTACT REQUEST</p><h2 id="contact-modal-title">Contact the reporter</h2></div>
          <button className="icon-button close-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <p className="modal-description">Start a private request about <strong>{item.name}</strong>. The reporter must accept before either of you can continue in the in-app conversation. Personal email addresses and phone numbers are not shared.</p>
        <form onSubmit={handleSubmit}>
          <label className="field-label" htmlFor="contact-message">Your message</label>
          <textarea id="contact-message" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Share a helpful question or detail about this item." minLength="10" maxLength="500" rows="4" required />
          <p className="claim-character-count">{message.length}/500 characters</p>
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" className="button button-outline" onClick={onClose} disabled={isSubmitting}>Cancel</button>
            <button type="submit" className="button button-dark modal-submit" disabled={isSubmitting}>{isSubmitting ? "Sending…" : "Send private request"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ContactThread({ contact }) {
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [isSending, setIsSending] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadMessages() {
      try {
        const response = await fetch(`/api/contacts/${contact.id}/messages`, { credentials: "same-origin" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Conversation couldn't be loaded.");
        if (active) {
          setMessages(result.messages);
          setError("");
        }
      } catch (loadError) {
        if (active) setError(loadError.message);
      }
    }
    loadMessages();
    const timer = window.setInterval(loadMessages, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [contact.id]);

  async function sendMessage(event) {
    event.preventDefault();
    setError("");
    setIsSending(true);
    try {
      const response = await fetch(`/api/contacts/${contact.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ message }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Message couldn't be sent.");
      setMessages((current) => [...current, result.message]);
      setMessage("");
    } catch (sendError) {
      setError(sendError.message);
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="contact-thread">
      <div className="contact-thread-heading"><strong>Private conversation</strong><span>Only you and {contact.isOutgoing ? contact.recipientName : contact.requesterName} can see this</span></div>
      <div className="contact-message-list" aria-live="polite">
        {messages.length === 0 && !error && <p className="contact-empty">Loading conversation…</p>}
        {messages.map((entry) => <div className={`contact-message ${entry.isMine ? "contact-message-mine" : ""}`} key={entry.id}><small>{entry.isMine ? "You" : entry.senderName}</small><p>{entry.message}</p><time>{entry.createdAt}</time></div>)}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <form className="contact-message-form" onSubmit={sendMessage}>
        <label className="sr-only" htmlFor={`contact-reply-${contact.id}`}>Write a private message</label>
        <textarea id={`contact-reply-${contact.id}`} value={message} onChange={(event) => setMessage(event.target.value)} maxLength="1000" rows="2" placeholder="Write a private message…" required />
        <button className="button button-dark" type="submit" disabled={isSending || !message.trim()}>{isSending ? "Sending…" : "Send"}</button>
      </form>
    </div>
  );
}

function ContactRequestCard({ contact, onViewItem, onDecision, error, isBusy }) {
  const statusClass = `claim-request-status claim-request-${contact.status === "Accepted" ? "approved" : contact.status === "Declined" ? "rejected" : "pending"}`;
  return (
    <article className="claim-request-card contact-request-card">
      <div className="claim-request-card-header">
        <div><p className="eyebrow">{contact.isOutgoing ? "YOUR REQUEST" : "REQUEST ABOUT YOUR ITEM"}</p><h3>{contact.itemName}</h3></div>
        <span className={statusClass}>{contact.status}</span>
      </div>
      <div className="claim-request-parties">
        <span><small>{contact.isOutgoing ? "Reporter" : "Requested by"}</small><strong>{contact.isOutgoing ? contact.recipientName : contact.requesterName}</strong></span>
        <span><small>Last activity</small><strong>{contact.updatedAt}</strong></span>
      </div>
      {contact.status === "Pending" && <p className="claim-request-message">“{contact.message}”</p>}
      {error && contact.canDecide && <p className="form-error" role="alert">{error}</p>}
      <div className="claim-request-actions">
        <button className="text-button" onClick={() => onViewItem(contact)}>View item <Icon name="arrow" size={15} /></button>
        {contact.canDecide && <div>
          <button className="button button-outline reject-claim-button" onClick={() => onDecision(contact, "Declined")} disabled={isBusy}>Decline</button>
          <button className="button button-dark approve-claim-button" onClick={() => onDecision(contact, "Accepted")} disabled={isBusy}>{isBusy ? "Saving…" : "Accept request"}</button>
        </div>}
      </div>
      {contact.status === "Accepted" && <ContactThread contact={contact} />}
    </article>
  );
}

function ReportModal({ onClose, onSubmit, initialType }) {
  const type = initialType;
  const [photoPreview, setPhotoPreview] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    return () => {
      if (photoPreview) URL.revokeObjectURL(photoPreview);
    };
  }, [photoPreview]);

  async function handleSubmit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const photo = form.elements.photo.files[0];
    if (photo && photo.size > 5 * 1024 * 1024) {
      setSubmitError("Choose a photo smaller than 5 MB.");
      return;
    }

    const data = new FormData(form);
    data.set("type", type);
    setSubmitError("");
    setIsSubmitting(true);
    try {
      await onSubmit(data);
    } catch (error) {
      setSubmitError(error.message);
    } finally {
      setIsSubmitting(false);
    }
  }

  function handlePhotoChange(event) {
    const file = event.target.files[0];
    setSubmitError("");
    if (file && file.size > 5 * 1024 * 1024) {
      event.target.value = "";
      setPhotoPreview("");
      setSubmitError("Choose a photo 5 MB or smaller.");
      return;
    }
    if (file && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      event.target.value = "";
      setPhotoPreview("");
      setSubmitError("Choose a JPG, PNG, or WebP image.");
      return;
    }
    setPhotoPreview(file ? URL.createObjectURL(file) : "");
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
        <div><p className="eyebrow">{type === "Lost" ? "LET YOUR CAMPUS HELP" : "HELP IT FIND ITS PERSON"}</p><h2 id="modal-title">Report a {type.toLowerCase()} item</h2></div>
          <button className="icon-button close-button" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <p className="modal-description">{type === "Lost" ? "Tell us when and where you last saw it." : "Share where and when you spotted it so the owner can find it."}</p>
        <form onSubmit={handleSubmit} encType="multipart/form-data">
          <label className="field-label" htmlFor="item-name">Item name</label>
          <input id="item-name" name="itemName" placeholder="e.g. Blue water bottle" required minLength="2" maxLength="70" />
          <label className="field-label" htmlFor="item-category">Category</label>
          <select id="item-category" name="category" defaultValue="Accessories">{categories.slice(1).map((category) => <option key={category}>{category}</option>)}</select>
          <label className="field-label" htmlFor="item-description">Description</label>
          <textarea id="item-description" name="description" placeholder="Color, brand, or any details that might help identify it" required minLength="5" maxLength="1000" rows="3" />
        <div className={`form-field-row ${type === "Found" ? "single-field-row" : ""}`}>
          <div><label className="field-label" htmlFor="item-date">{type === "Lost" ? "Date last seen" : "Date found"}</label><input id="item-date" name="itemDate" type="date" defaultValue={localDateValue()} required /></div>
          {type === "Lost" && <div><label className="field-label" htmlFor="item-time">Time last seen</label><input id="item-time" name="itemTime" type="time" defaultValue={localTimeValue()} required /></div>}
        </div>
        <label className="field-label" htmlFor="item-place">{type === "Lost" ? "Campus location last seen" : "Found location"}</label>
        <input id="item-place" name="location" placeholder={type === "Lost" ? "Building, room, or area" : "Where did you find it?"} required minLength="2" maxLength="120" />
          <label className="field-label" htmlFor="item-photo">Photo <span className="optional-label">Optional · JPG, PNG, or WebP up to 5 MB</span></label>
          <input id="item-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={handlePhotoChange} />
          {photoPreview && <img className="photo-preview" src={photoPreview} alt="Preview of the selected item" />}
          {submitError && <p className="form-error" role="alert">{submitError}</p>}
          <div className="form-actions">
            <button type="button" className="button button-outline" onClick={onClose} disabled={isSubmitting}>Cancel</button>
            <button type="submit" className="button button-dark modal-submit" disabled={isSubmitting}><Icon name="plus" size={18} /> {isSubmitting ? "Submitting…" : type === "Lost" ? "Submit lost item" : "Submit found item"}</button>
          </div>
        </form>
      </section>
    </div>
  );
}

function StudentProfileCard({ user, onSave }) {
  const [isEditing, setIsEditing] = useState(false);
  const [name, setName] = useState(user.name);
  const [studentId, setStudentId] = useState(user.studentId);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");
    setIsSaving(true);
    try {
      await onSave({ name, studentId });
      setIsEditing(false);
    } catch (saveError) {
      setError(saveError.message);
    } finally {
      setIsSaving(false);
    }
  }

  function cancelEdit() {
    setName(user.name);
    setStudentId(user.studentId);
    setError("");
    setIsEditing(false);
  }

  return (
    <section className="student-profile-card" aria-labelledby="student-profile-title">
      <div className="student-profile-heading"><div><p className="eyebrow">YOUR ACCOUNT</p><h2 id="student-profile-title">Student profile</h2></div>
        {!isEditing && <button className="button button-outline profile-edit-button" onClick={() => setIsEditing(true)}>Edit profile</button>}
      </div>
      {isEditing ? <form className="student-profile-form" onSubmit={handleSubmit}>
        <label><span>Student name</span><input value={name} onChange={(event) => setName(event.target.value)} minLength="2" maxLength="80" autoComplete="name" required /></label>
        <label><span>College email</span><input value={user.email} type="email" readOnly aria-describedby="profile-email-help" /><small id="profile-email-help">Email changes aren’t available here because ownership verification isn’t set up.</small></label>
        <label><span>Student ID</span><input value={studentId} onChange={(event) => setStudentId(event.target.value)} minLength="2" maxLength="40" autoComplete="off" required /></label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="profile-form-actions"><button type="button" className="button button-outline" onClick={cancelEdit} disabled={isSaving}>Cancel</button><button type="submit" className="button button-dark" disabled={isSaving}>{isSaving ? "Saving…" : "Save changes"}</button></div>
      </form> : <div className="student-profile-details">
        <div><small>Student name</small><strong>{user.name}</strong></div>
        <div><small>College email</small><strong>{user.email}</strong></div>
        <div><small>Student ID</small><strong>{user.studentId}</strong></div>
      </div>}
    </section>
  );
}

function AdminDashboard({ onBack, onViewItem, onViewClaimItem, claims, claimsLoading, claimError, onClaimDecision, busyClaimId }) {
  const [overview, setOverview] = useState(null);
  const [status, setStatus] = useState("loading");
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [busyAction, setBusyAction] = useState("");
  const [activePanel, setActivePanel] = useState("reports");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    fetch("/api/admin/overview", { credentials: "same-origin" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "The administrator dashboard couldn't be loaded.");
        return result;
      })
      .then((result) => {
        if (!active) return;
        setOverview(result);
        setStatus("ready");
        setError("");
      })
      .catch((loadError) => {
        if (!active) return;
        setError(loadError.message);
        setStatus("error");
      });
    return () => { active = false; };
  }, [refreshKey]);

  async function performAction(key, url, method, body, successMessage) {
    setBusyAction(key);
    setActionError("");
    setActionNotice("");
    try {
      const needsJson = body !== null || method === "DELETE";
      const response = await fetch(url, {
        method,
        headers: needsJson ? { "Content-Type": "application/json" } : undefined,
        credentials: "same-origin",
        body: body !== null ? JSON.stringify(body) : method === "DELETE" ? "{}" : undefined,
      });
      if (response.status !== 204) {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "That administrator action couldn't be completed.");
      } else if (!response.ok) {
        throw new Error("That administrator action couldn't be completed.");
      }
      setActionNotice(successMessage);
      setRefreshKey((current) => current + 1);
    } catch (actionRequestError) {
      setActionError(actionRequestError.message);
    } finally {
      setBusyAction("");
    }
  }

  async function changeModeration(report, nextStatus) {
    if (nextStatus === "Rejected" && !window.confirm(`Reject and hide "${report.itemName}"? Pending claims will be closed.`)) return;
    await performAction(
      `report-${report.id}`,
      `/api/admin/reports/${report.id}/moderation`,
      "PATCH",
      { status: nextStatus },
      nextStatus === "Approved" ? "Listing approved and visible to students." : "Listing rejected and hidden from students.",
    );
  }

  async function deleteReport(report) {
    if (!window.confirm(`Permanently delete "${report.itemName}"? Its claim and contact request history will also be removed.`)) return;
    await performAction(`report-${report.id}`, `/api/admin/reports/${report.id}`, "DELETE", null, "Listing deleted.");
  }

  async function changeAccount(student) {
    const nextStatus = student.accountStatus === "Active" ? "Disabled" : "Active";
    if (nextStatus === "Disabled" && !window.confirm(`Disable ${student.name}'s account and sign them out?`)) return;
    await performAction(
      `student-${student.id}`,
      `/api/admin/students/${student.id}/status`,
      "PATCH",
      { status: nextStatus },
      nextStatus === "Active" ? "Student account activated." : "Student account disabled and signed-out.",
    );
  }

  const stats = overview?.statistics;
  return (
    <main className="admin-dashboard">
      <div className="admin-dashboard-heading">
        <div><p className="eyebrow">CAMPUS FIND ADMINISTRATION</p><h1>Administration <span>dashboard</span></h1><p>Review listings, support students, and keep the campus board trustworthy.</p></div>
        <button className="button button-outline" onClick={onBack}>Student dashboard</button>
      </div>
      {status === "loading" && <p className="reports-message">Loading administration data…</p>}
      {status === "error" && <p className="reports-message reports-error" role="alert">{error}</p>}
      {status === "ready" && stats && <>
        <div className="admin-stat-grid">
          <article><span>Total reports</span><strong>{stats.reports}</strong><small>{stats.lostReports} lost · {stats.foundReports} found</small></article>
          <article><span>Claimed items</span><strong>{stats.claimedReports}</strong><small>{stats.pendingClaims} claims awaiting review</small></article>
          <article><span>Student accounts</span><strong>{stats.students}</strong><small>{stats.activeStudents} active · {stats.disabledStudents} disabled</small></article>
          <article><span>Removed listings</span><strong>{stats.rejectedReports}</strong><small>{stats.rejectedClaims} rejected claims</small></article>
        </div>
        <div className="admin-tabs" role="tablist" aria-label="Administration sections">
          {[["reports", `Reports (${stats.reports})`], ["students", `Students (${stats.students})`], ["claims", `Claim requests (${stats.claimRequests})`]].map(([panel, label]) => <button key={panel} role="tab" aria-selected={activePanel === panel} className={activePanel === panel ? "admin-tab-active" : ""} onClick={() => { setActivePanel(panel); setActionError(""); }}>{label}</button>)}
        </div>
        {actionError && <p className="reports-message reports-error" role="alert">{actionError}</p>}
        {actionNotice && <p className="admin-action-notice" role="status">{actionNotice}</p>}
        {activePanel === "reports" && <section className="admin-panel" aria-label="All reports">
          <div className="admin-panel-heading"><div><h2>All item reports</h2><p>Approve appropriate listings, reject inappropriate reports, or delete duplicates and fake listings.</p></div></div>
          {overview.reports.length === 0 && <p className="my-reports-empty">There are no reports yet.</p>}
          <div className="admin-report-list">{overview.reports.map((report) => <article className="admin-report-row" key={report.id}>
            {report.photoUrl && <img src={report.photoUrl} alt="" className="admin-report-photo" loading="lazy" decoding="async" />}
            <div className="admin-report-main">
              <div className="admin-report-topline"><span className={`admin-report-type admin-type-${report.type.toLowerCase()}`}>{report.type}</span><span className={`admin-moderation-status moderation-${report.moderationStatus.toLowerCase()}`}>{report.moderationStatus}</span><span className="admin-item-status">{report.status}</span></div>
              <h3>{report.itemName}</h3>
              <p>{report.category} · {report.location} · {report.itemDate}</p>
              <p className="admin-report-description">{report.description}</p>
              <small>Reported by {report.studentName} · {report.createdAt}</small>
            </div>
            <div className="admin-row-actions">
              <button className="text-button" onClick={() => onViewItem({ id: `report-${report.id}` })}>View item <Icon name="arrow" size={14} /></button>
              {report.moderationStatus === "Approved"
                ? <button className="button button-outline admin-action-button" disabled={busyAction === `report-${report.id}`} onClick={() => changeModeration(report, "Rejected")}>{busyAction === `report-${report.id}` ? "Saving…" : "Reject listing"}</button>
                : <button className="button button-outline admin-action-button" disabled={busyAction === `report-${report.id}`} onClick={() => changeModeration(report, "Approved")}>{busyAction === `report-${report.id}` ? "Saving…" : "Approve listing"}</button>}
              <button className="button admin-delete-button" disabled={busyAction === `report-${report.id}`} onClick={() => deleteReport(report)}>Delete duplicate / fake</button>
            </div>
          </article>)}</div>
        </section>}
        {activePanel === "students" && <section className="admin-panel" aria-label="Student accounts">
          <div className="admin-panel-heading"><div><h2>Student accounts</h2><p>Disable accounts when needed; disabled students are signed out and cannot use the app.</p></div></div>
          <div className="admin-student-list">{overview.students.map((student) => <article className="admin-student-row" key={student.id}>
            <div className="admin-student-avatar">{student.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</div>
            <div className="admin-student-identity"><strong>{student.name}{student.isAdmin && <span className="admin-role-badge">Admin</span>}</strong><span>{student.email}</span><small>Student ID · {student.studentId} · Joined {student.createdAt}</small></div>
            <span className={`admin-account-status account-${student.accountStatus.toLowerCase()}`}>{student.accountStatus}</span>
            {!student.isAdmin && <button className={`button admin-action-button ${student.accountStatus === "Active" ? "button-outline" : "button-dark"}`} disabled={busyAction === `student-${student.id}`} onClick={() => changeAccount(student)}>{busyAction === `student-${student.id}` ? "Saving…" : student.accountStatus === "Active" ? "Disable account" : "Activate account"}</button>}
          </article>)}</div>
        </section>}
        {activePanel === "claims" && <section className="admin-panel" aria-label="Claim requests">
          <div className="admin-panel-heading"><div><h2>Claim request management</h2><p>Review pending claims across all student listings.</p></div></div>
          {claimsLoading && <p className="reports-message">Loading claims…</p>}
          {!claimsLoading && claims.length === 0 && <p className="my-reports-empty">There are no claim requests.</p>}
          <div className="claim-request-list">{claims.map((claim) => <ClaimRequestCard key={claim.id} claimRequest={claim} onViewItem={onViewClaimItem} onDecision={onClaimDecision} error={claimError} isBusy={busyClaimId === claim.id} />)}</div>
        </section>}
      </>}
    </main>
  );
}

function StudentDashboard({ user, onUserUpdate, onLogout, logoutError, path, onNavigate, storageMode }) {
  const [items, setItems] = useState(initialItems);
  const [activeCategory, setActiveCategory] = useState("All items");
  const [activeType, setActiveType] = useState("All");
  const [sortOrder, setSortOrder] = useState("newest");
  const [query, setQuery] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [reportType, setReportType] = useState("Lost");
  const [notice, setNotice] = useState("");
  const [reports, setReports] = useState([]);
  const [claimRequests, setClaimRequests] = useState([]);
  const [reportsStatus, setReportsStatus] = useState("loading");
  const [contactsStatus, setContactsStatus] = useState("loading");
  const [claimRequestItem, setClaimRequestItem] = useState(null);
  const [claimDecisionError, setClaimDecisionError] = useState("");
  const [claimDecisionBusyId, setClaimDecisionBusyId] = useState(null);
  const [contactRequests, setContactRequests] = useState([]);
  const [contactRequestItem, setContactRequestItem] = useState(null);
  const [contactDecisionError, setContactDecisionError] = useState("");
  const [contactDecisionBusyId, setContactDecisionBusyId] = useState(null);
  const lostCount = items.filter((item) => item.type === "Lost").length;
  const foundCount = items.filter((item) => item.type === "Found").length;
  const claimedCount = items.filter((item) => item.claimed).length;
  const recentActivities = items.slice(0, 4);
  const sortedItems = useMemo(() => [...items].sort((a, b) => (
    sortOrder === "newest" ? b.sortTimestamp - a.sortTimestamp : a.sortTimestamp - b.sortTimestamp
  )), [items, sortOrder]);
  const communityFoundItems = sortedItems.filter((item) => item.type === "Found");
  const lostReports = reports.filter((report) => report.type === "Lost");
  const foundReports = reports.filter((report) => report.type === "Found");
  const filteredItems = useMemo(() => sortedItems.filter((item) => {
    const matchesCategory = activeCategory === "All items" || item.category === activeCategory;
    const matchesType = activeType === "All" || item.type === activeType;
    const text = `${item.name} ${item.category} ${item.place}`.toLowerCase();
    return matchesCategory && matchesType && text.includes(query.toLowerCase().trim());
  }), [sortedItems, activeCategory, activeType, query]);

  useEffect(() => {
    const sectionId = path.split("#")[1];
    if (sectionId) window.requestAnimationFrame(() => document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth" }));
  }, [path]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/api/reports", { credentials: "same-origin" }),
      fetch("/api/community/reports", { credentials: "same-origin" }),
      fetch("/api/claims", { credentials: "same-origin" }),
    ])
      .then(async ([myResponse, communityResponse, claimsResponse]) => {
        if (!myResponse.ok || !communityResponse.ok || !claimsResponse.ok) throw new Error("Your reports couldn't be loaded.");
        const [myResult, communityResult, claimsResult] = await Promise.all([
          myResponse.json(),
          communityResponse.json(),
          claimsResponse.json(),
        ]);
        return { myReports: myResult.reports, communityReports: communityResult.reports, claimRequests: claimsResult.claims };
      })
      .then(({ myReports, communityReports, claimRequests: savedClaims }) => {
        if (!active) return;
        setReports(myReports);
        setClaimRequests(savedClaims);
        const ownReportIds = new Set(myReports.map((report) => report.id));
        const campusReports = communityReports.map((report) => reportAsListing(
          report,
          report.studentName || user.name,
          ownReportIds.has(report.id),
        ));
        setItems((current) => {
          const currentIds = new Set(current.map((item) => String(item.id)));
          return [...campusReports.filter((item) => !currentIds.has(String(item.id))), ...current];
        });
        setReportsStatus("ready");
      })
      .catch(() => {
        if (active) setReportsStatus("error");
      });
    return () => { active = false; };
  }, [user.name]);

  useEffect(() => {
    let active = true;
    fetch("/api/contacts", { credentials: "same-origin" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Contact requests couldn't be loaded.");
        return result.contacts;
      })
      .then((contacts) => {
        if (!active) return;
        setContactRequests(contacts);
        setContactsStatus("ready");
      })
      .catch(() => {
        if (active) setContactsStatus("error");
      });
    return () => { active = false; };
  }, []);

  async function submitReport(formData) {
    const response = await fetch("/api/reports", {
      method: "POST",
      credentials: "same-origin",
      body: formData,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your report couldn't be submitted.");
    const listing = reportAsListing(result.report, user.name, true);
    setReports((current) => [result.report, ...current]);
    setItems((current) => [listing, ...current]);
    setShowModal(false);
    setActiveCategory("All items");
    setActiveType("All");
    setQuery("");
    setNotice("Your report is saved and visible in My reports.");
    window.setTimeout(() => setNotice(""), 3800);
  }

  async function submitClaimRequest(message) {
    if (!claimRequestItem?.reportId) {
      throw new Error("Claim requests are only available for live student reports.");
    }
    const response = await fetch(`/api/reports/${claimRequestItem.reportId}/claims`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ message }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your claim request couldn't be sent.");
    setClaimRequests((current) => [result.claimRequest, ...current]);
    setClaimRequestItem(null);
    setNotice("Your claim request was sent to the item reporter for review.");
    window.setTimeout(() => setNotice(""), 4200);
  }

  async function saveProfile(profile) {
    const response = await fetch("/api/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(profile),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your profile couldn't be updated.");
    onUserUpdate(result.student);
    setItems((current) => current.map((item) => item.isOwn ? { ...item, person: result.student.name, initials: result.student.name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() } : item));
  }

  async function submitContactRequest(message) {
    if (!contactRequestItem?.reportId) {
      throw new Error("Private contact requests are only available for live student reports.");
    }
    const response = await fetch(`/api/reports/${contactRequestItem.reportId}/contact-requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ message }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Your contact request couldn't be sent.");
    setContactRequests((current) => [result.contactRequest, ...current]);
    setContactsStatus("ready");
    setContactRequestItem(null);
    setNotice("Private contact request sent. The reporter must accept before messaging.");
    window.setTimeout(() => setNotice(""), 4200);
  }

  async function decideContactRequest(contact, decision) {
    setContactDecisionError("");
    setContactDecisionBusyId(contact.id);
    try {
      const response = await fetch(`/api/contacts/${contact.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ decision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The contact request couldn't be updated.");
      setContactRequests((current) => current.map((entry) => entry.id === contact.id ? result.contactRequest : entry));
    } catch (error) {
      setContactDecisionError(error.message);
    } finally {
      setContactDecisionBusyId(null);
    }
  }

  async function decideClaimRequest(claimRequest, decision) {
    setClaimDecisionError("");
    setClaimDecisionBusyId(claimRequest.id);
    try {
      const response = await fetch(`/api/claims/${claimRequest.id}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ decision }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "The claim request couldn't be updated.");
      setClaimRequests((current) => current.map((claim) => claim.id === claimRequest.id ? result.claimRequest : claim));
      if (decision === "Approved") {
        setReports((current) => current.map((report) => report.id === claimRequest.reportId ? { ...report, status: "Claimed" } : report));
      }
      setItems((current) => current.map((currentItem) => (
        currentItem.reportId === claimRequest.reportId
          ? { ...currentItem, claimed: decision === "Approved", status: decision === "Approved" ? "Claimed" : "Open" }
          : currentItem
      )));
      const claimsResponse = await fetch("/api/claims", { credentials: "same-origin" });
      if (!claimsResponse.ok) throw new Error("The decision was saved, but the claim list couldn't be refreshed.");
      const claimsResult = await claimsResponse.json();
      setClaimRequests(claimsResult.claims);
      setNotice(decision === "Approved" ? "Claim approved. The item is now marked as claimed." : "Claim request rejected.");
      window.setTimeout(() => setNotice(""), 4200);
    } catch (error) {
      setClaimDecisionError(error.message);
    } finally {
      setClaimDecisionBusyId(null);
    }
  }

  function openClaimRequest(item) {
    setClaimRequestItem(item);
  }

  function viewClaimItem(claimRequest) {
    const item = items.find((currentItem) => currentItem.reportId === claimRequest.reportId);
    if (item) viewItem(item);
  }

  function viewContactItem(contact) {
    const item = items.find((currentItem) => currentItem.reportId === contact.reportId);
    if (item) viewItem(item);
  }

  function openReport(type = "Lost") {
    setReportType(type);
    setShowModal(true);
  }

  const detailMatch = path.match(/^\/items\/([^/]+)$/);
  let detailId = null;
  if (detailMatch) {
    try {
      detailId = decodeURIComponent(detailMatch[1]);
    } catch {
      detailId = "";
    }
  }
  const detailItem = detailId === null ? null : items.find((item) => String(item.id) === detailId);
  const isDetailRoute = detailId !== null;
  const viewItem = (item) => onNavigate(`/items/${encodeURIComponent(String(item.id))}`);

  return (
    <>
      <Header onReport={openReport} user={user} onLogout={onLogout} onNavigate={onNavigate} />
      {storageMode === "demo" && <div className="storage-mode-banner" role="status">Local demo storage is active. Configure Supabase with the setup guide in README for shared cloud data.</div>}
      {path === "/admin" && user.isAdmin
        ? <AdminDashboard
            onBack={() => onNavigate("/dashboard")}
            onViewItem={viewItem}
            onViewClaimItem={viewClaimItem}
            claims={claimRequests}
            claimsLoading={reportsStatus === "loading"}
            claimError={claimDecisionError}
            onClaimDecision={decideClaimRequest}
            busyClaimId={claimDecisionBusyId}
          />
        : isDetailRoute ? detailItem
        ? <ItemDetailPage
            item={detailItem}
            user={user}
            claimRequests={claimRequests}
            claimsLoading={reportsStatus === "loading"}
            contactRequests={contactRequests}
            contactsStatus={contactsStatus}
            onBack={() => onNavigate("/dashboard")}
            onRequestClaim={openClaimRequest}
            onManageClaims={() => onNavigate("/dashboard#claims")}
            onContact={setContactRequestItem}
            onManageContacts={() => onNavigate("/dashboard#contacts")}
            onReportFound={() => openReport("Found")}
          />
        : <main className="item-not-found"><h1>{reportsStatus === "loading" ? "Loading item…" : "Item not found"}</h1><p>{reportsStatus === "loading" ? "Fetching your campus listings." : "This listing may have been removed."}</p><button className="button button-dark" onClick={() => onNavigate("/dashboard")}>Back to dashboard</button></main>
        : <main>
        <section className="student-dashboard" id="student-dashboard">
          <div className="student-welcome">
            <div>
              <p className="eyebrow">YOUR STUDENT DASHBOARD</p>
              <h1>Welcome back, <span>{user.name.trim().split(/\s+/)[0]}.</span></h1>
              <p>Here’s what’s happening with your campus community today.</p>
            </div>
            <StudentProfileCard user={user} onSave={saveProfile} />
          </div>
          <div className="dashboard-grid">
            <div className="dashboard-summary">
              <div className="dashboard-section-title"><div><p className="eyebrow">CAMPUS SNAPSHOT</p><h2>Your item activity</h2></div><span className="summary-period">All time</span></div>
              <div className="summary-cards">
                <article className="summary-card summary-lost"><span className="summary-icon">⌕</span><span className="summary-label">Lost items</span><strong>{lostCount}</strong><small>reported on campus</small></article>
                <article className="summary-card summary-found"><span className="summary-icon">✳</span><span className="summary-label">Found items</span><strong>{foundCount}</strong><small>waiting to go home</small></article>
                <article className="summary-card summary-claimed"><span className="summary-icon">✓</span><span className="summary-label">Claimed items</span><strong>{claimedCount}</strong><small>reunited with students</small></article>
              </div>
            </div>
            <aside className="dashboard-side">
              <div className="activity-panel">
                <div className="dashboard-section-title"><div><p className="eyebrow">FRESH FROM CAMPUS</p><h2>Recent activity</h2></div><span className="activity-live"><i /> Live</span></div>
                <div className="activity-list">{recentActivities.map((item) => (
                  <div className="activity-row" key={`activity-${item.id}`}>
                    <span className={`activity-icon activity-${item.claimed ? "claimed" : item.type.toLowerCase()}`}>{item.claimed ? "✓" : item.type === "Found" ? "✳" : "⌕"}</span>
                    <div><strong>{item.claimed ? "Claimed" : item.type === "Found" ? "Found" : "Reported lost"} · {item.name}</strong><small><Icon name="pin" size={12} /> {item.place} <span>· {item.date}</span></small></div>
                  </div>
                ))}</div>
              </div>
              <div className="quick-actions">
                <p className="eyebrow">QUICK ACTIONS</p>
                <button className="quick-action-button" onClick={() => openReport("Lost")}><span className="quick-icon quick-lost">⌕</span><span><strong>Report a lost item</strong><small>Let the campus help you look</small></span><Icon name="arrow" size={16} /></button>
                <button className="quick-action-button" onClick={() => openReport("Found")}><span className="quick-icon quick-found">✳</span><span><strong>Report a found item</strong><small>Help it find its person</small></span><Icon name="arrow" size={16} /></button>
                <button className="quick-action-button" onClick={() => document.getElementById("discover").scrollIntoView({ behavior: "smooth" })}><span className="quick-icon quick-browse"><Icon name="search" size={17} /></span><span><strong>Browse all items</strong><small>See what’s been spotted</small></span><Icon name="arrow" size={16} /></button>
                {user.isAdmin && <button className="quick-action-button" onClick={() => onNavigate("/admin")}><span className="quick-icon quick-browse">⚙</span><span><strong>Administration dashboard</strong><small>Review reports and student accounts</small></span><Icon name="arrow" size={16} /></button>}
              </div>
            </aside>
          </div>
        </section>

        <section className="my-reports-section" id="my-reports">
          <div className="section-heading">
            <div><p className="eyebrow">YOUR CONTRIBUTION</p><h2>My reports <span>and updates</span></h2></div>
            <button className="button button-dark desktop-report" onClick={() => openReport("Lost")}><Icon name="plus" size={18} /> New report</button>
          </div>
          {reportsStatus === "loading" && <p className="reports-message">Loading your saved reports…</p>}
          {reportsStatus === "error" && <p className="reports-message reports-error" role="status">Saved reports are temporarily unavailable. Please refresh to try again.</p>}
          {reportsStatus === "ready" && <div className="my-report-type">
            <div className="report-type-heading"><h3>Lost item reports</h3><span>{lostReports.length}</span></div>
            {lostReports.length > 0 ? <div className="listing-grid my-report-grid">{lostReports.map((report) => <ListingCard key={report.id} item={reportAsListing(report, user.name, true)} onView={viewItem} />)}</div> : <div className="my-reports-empty compact-empty"><span className="empty-report-icon">⌕</span><div><strong>No lost item reports</strong><p>Your lost-item reports will be listed here.</p></div><button className="text-button" onClick={() => openReport("Lost")}>Report a lost item <Icon name="arrow" size={15} /></button></div>}
          </div>}
          {reportsStatus === "ready" && <div className="my-report-type">
            <div className="report-type-heading"><h3>Found item reports</h3><span>{foundReports.length}</span></div>
            {foundReports.length > 0 ? <div className="listing-grid my-report-grid">{foundReports.map((report) => <ListingCard key={report.id} item={reportAsListing(report, user.name, true)} onView={viewItem} />)}</div> : <div className="my-reports-empty compact-empty"><span className="empty-report-icon">✳</span><div><strong>No found item reports</strong><p>Found items you report will be listed here.</p></div><button className="text-button" onClick={() => openReport("Found")}>Report a found item <Icon name="arrow" size={15} /></button></div>}
          </div>}
        </section>

        <section className="claim-requests-section" id="claims">
          <div className="section-heading">
            <div><p className="eyebrow">{user.isAdmin ? "ADMIN REVIEW" : "ITEM OWNERS & CLAIMANTS"}</p><h2>Claim requests <span>and decisions</span></h2></div>
          </div>
          {reportsStatus === "loading" && <p className="reports-message">Loading claim requests…</p>}
          {reportsStatus === "error" && <p className="reports-message reports-error" role="status">Claim requests are temporarily unavailable. Please refresh to try again.</p>}
          {reportsStatus === "ready" && claimRequests.length > 0 && <div className="claim-request-list">{claimRequests.map((claimRequest) => <ClaimRequestCard key={claimRequest.id} claimRequest={claimRequest} onViewItem={viewClaimItem} onDecision={decideClaimRequest} error={claimDecisionError} isBusy={claimDecisionBusyId === claimRequest.id} />)}</div>}
          {reportsStatus === "ready" && claimRequests.length === 0 && <div className="my-reports-empty"><span className="empty-report-icon">✓</span><div><strong>No claim requests yet</strong><p>Requests you send or receive will appear here for review.</p></div></div>}
        </section>

        <section className="claim-requests-section contact-requests-section" id="contacts">
          <div className="section-heading">
            <div><p className="eyebrow">PRIVATE CAMPUS MESSAGING</p><h2>Contact requests <span>and conversations</span></h2></div>
          </div>
          {contactsStatus === "loading" && <p className="reports-message">Loading contact requests…</p>}
          {contactsStatus === "error" && <p className="reports-message reports-error" role="status">Contact requests are temporarily unavailable. Please refresh to try again.</p>}
          {contactsStatus === "ready" && contactRequests.length > 0 && <div className="claim-request-list">{contactRequests.map((contact) => <ContactRequestCard key={contact.id} contact={contact} onViewItem={viewContactItem} onDecision={decideContactRequest} error={contactDecisionError} isBusy={contactDecisionBusyId === contact.id} />)}</div>}
          {contactsStatus === "ready" && contactRequests.length === 0 && <div className="my-reports-empty"><span className="empty-report-icon">✉</span><div><strong>No contact requests yet</strong><p>Private requests you send or receive will appear here. Contact details stay hidden.</p></div></div>}
        </section>

        <section className="community-section" id="community">
          <div className="section-heading">
            <div><p className="eyebrow">THE CAMPUS COMMUNITY</p><h2>Found items <span>looking for their people</span></h2></div>
            <button className="button button-dark desktop-report" onClick={() => openReport("Found")}><Icon name="plus" size={18} /> Report a found item</button>
          </div>
          {communityFoundItems.length > 0
            ? <div className="listing-grid community-found-grid">{communityFoundItems.map((item) => <ListingCard key={`community-${item.id}`} item={item} onView={viewItem} />)}</div>
            : <div className="my-reports-empty"><span className="empty-report-icon">✳</span><div><strong>No found items yet</strong><p>Be the first to share something you found on campus.</p></div><button className="text-button" onClick={() => openReport("Found")}>Report a found item <Icon name="arrow" size={15} /></button></div>}
        </section>

        <section className="discover-section" id="discover">
          <div className="section-heading">
            <div><p className="eyebrow">THE COMMUNITY BOARD</p><h2>Recently spotted <span>around campus</span></h2></div>
            <button className="button button-dark desktop-report" onClick={() => openReport("Lost")}><Icon name="plus" size={18} /> Post an item</button>
          </div>
          <div className="board-tools">
            <div className="search-box"><Icon name="search" size={19} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search items, places..." aria-label="Search listings" />{query && <button className="clear-search" onClick={() => setQuery("")} aria-label="Clear search"><Icon name="close" size={16} /></button>}</div>
            <div className="board-controls-right">
              <div className="type-filter" role="group" aria-label="Filter by listing type">{["All", "Lost", "Found"].map((type) => <button key={type} className={activeType === type ? "type-active" : ""} onClick={() => setActiveType(type)}>{type}</button>)}</div>
              <label className="sort-control"><span>Sort by</span><select aria-label="Sort listings" value={sortOrder} onChange={(event) => setSortOrder(event.target.value)}><option value="newest">Newest</option><option value="oldest">Oldest</option></select></label>
            </div>
          </div>
          <div className="category-row" role="group" aria-label="Filter by category">{categories.map((category) => <button key={category} className={`category-chip ${activeCategory === category ? "chip-active" : ""}`} onClick={() => setActiveCategory(category)}>{category}</button>)}</div>
          {filteredItems.length ? <div className="listing-grid">{filteredItems.map((item) => <ListingCard key={item.id} item={item} onView={viewItem} />)}</div> : <div className="empty-state"><span>🔎</span><h3>No matches just yet</h3><p>Try a different search or category — the right item might be around the corner.</p><button className="text-button" onClick={() => { setQuery(""); setActiveCategory("All items"); setActiveType("All"); }}>Clear filters <Icon name="arrow" size={15} /></button></div>}
          <div className="board-footer"><span>Showing <strong>{filteredItems.length}</strong> of <strong>{items.length}</strong> listings</span><button className="text-button" onClick={() => { setActiveCategory("All items"); setActiveType("All"); }}>View all listings <Icon name="chevron" size={16} /></button></div>
        </section>

        <section className="kindness-banner" id="how-it-works">
          <div className="kindness-icon">💛</div><div><p className="eyebrow">A SMALL ACT, A BIG DIFFERENCE</p><h2>Found something that isn’t yours?</h2><p>That five-minute post could make someone’s whole week. You’ve got this.</p></div><button className="button button-dark" onClick={() => openReport("Found")}>Help it find its person <Icon name="arrow" size={17} /></button>
        </section>
        <footer><a className="brand footer-brand" href="/dashboard"><span className="brand-mark">c<span>.</span></span><span>campus<span className="brand-light">find</span></span></a><span>Made for campus. Powered by kindness. <span className="footer-heart">♥</span></span><span>© 2025 Campus Find</span></footer>
      </main>}
      {showModal && <ReportModal initialType={reportType} onClose={() => setShowModal(false)} onSubmit={submitReport} />}
      {claimRequestItem && <ClaimRequestModal item={claimRequestItem} onClose={() => setClaimRequestItem(null)} onSubmit={submitClaimRequest} />}
      {contactRequestItem && <ContactRequestModal item={contactRequestItem} onClose={() => setContactRequestItem(null)} onSubmit={submitContactRequest} />}
      {notice && <div className="toast" role="status"><span>✓</span>{notice}</div>}
      {logoutError && <div className="toast logout-error-toast" role="alert">{logoutError}</div>}
    </>
  );
}

function App() {
  const [student, setStudent] = useState(null);
  const [storageMode, setStorageMode] = useState("loading");
  const [authStatus, setAuthStatus] = useState("loading");
  const [authError, setAuthError] = useState("");
  const [logoutError, setLogoutError] = useState("");
  const [path, setPath] = useState(`${window.location.pathname}${window.location.hash}`);

  const navigate = useCallback((nextPath, replace = false) => {
    const target = new URL(nextPath, window.location.origin);
    const targetPath = `${target.pathname}${target.hash}`;
    const currentPath = `${window.location.pathname}${window.location.hash}`;
    if (currentPath !== targetPath) {
      if (replace) window.history.replaceState({}, "", targetPath);
      else window.history.pushState({}, "", targetPath);
    }
    setPath(targetPath);
  }, []);

  useEffect(() => {
    const handlePopState = () => setPath(`${window.location.pathname}${window.location.hash}`);
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    let active = true;
    requestJson("/api/config")
      .then(({ response, result }) => {
        if (!response.ok) throw new Error("Storage mode couldn't be checked.");
        return result;
      })
      .then((result) => {
        if (active) setStorageMode(result.storageMode);
      })
      .catch(() => {
        if (active) setStorageMode("unknown");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    requestJson("/api/session")
      .then(({ response, result }) => {
        if (!response.ok) throw new Error("The student session could not be loaded.");
        return result.student;
      })
      .then((currentStudent) => {
        if (!active) return;
        setStudent(currentStudent);
        setAuthStatus("ready");
      })
      .catch((error) => {
        if (!active) return;
        setAuthError(error.message);
        setAuthStatus("error");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const isDashboardPath = path === "/dashboard" || path.startsWith("/dashboard#");
    const isItemDetailPath = path.startsWith("/items/");
    const isAdminPath = path === "/admin" && student?.isAdmin;
    if (authStatus === "ready" && student && !isDashboardPath && !isItemDetailPath && !isAdminPath) {
      navigate("/dashboard", true);
    }
  }, [authStatus, student, path, navigate]);

  async function handleLogout() {
    setLogoutError("");
    try {
      const { response } = await requestJson("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!response.ok) throw new Error("We couldn't log you out. Please try again.");
      setStudent(null);
      setAuthStatus("ready");
      navigate("/login", true);
    } catch (error) {
      setLogoutError(error.message);
    }
  }

  if (authStatus === "loading") {
    return <main className="auth-loading">Checking your student session…</main>;
  }
  if (authStatus === "error") {
    return <main className="auth-loading"><div className="auth-error" role="alert">{authError} Make sure the Campus Find server is running.</div><button className="button button-dark" onClick={() => window.location.reload()}>Try again</button></main>;
  }
  if (!student) {
    const mode = path === "/register" ? "register" : "login";
    return <AuthPage mode={mode} storageMode={storageMode} onModeChange={(nextMode) => navigate(nextMode === "register" ? "/register" : "/login")} onSuccess={(newStudent) => { setStudent(newStudent); setLogoutError(""); navigate("/dashboard", true); }} />;
  }
  return <StudentDashboard user={student} onUserUpdate={setStudent} onLogout={handleLogout} logoutError={logoutError} path={path} onNavigate={navigate} storageMode={storageMode} />;
}

export default App;
