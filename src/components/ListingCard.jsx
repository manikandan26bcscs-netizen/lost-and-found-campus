import React from "react";
import Icon from "./Icon.jsx";

export default function ListingCard({ item, onView }) {
  return (
    <article className="listing-card">
      <div className={`item-art art-${item.color}`}>
        <span className={`status-pill status-${item.claimed ? "claimed" : item.type.toLowerCase()}`}>{item.claimed ? "Claimed" : item.type === "Found" ? "Found item" : "Lost item"}</span>
        {item.photoUrl ? <img className="item-photo" src={item.photoUrl} alt={item.name} loading="lazy" decoding="async" /> : <span className="item-emoji" aria-hidden="true">{item.emoji}</span>}
        <button className="save-button" aria-label={`Save ${item.name}`}><Icon name="heart" size={18} /></button>
      </div>
      <div className="card-content">
        <div className="card-category">{item.category}</div>
        <h3><button className="card-title-button" onClick={() => onView(item)}>{item.name}</button></h3>
        {item.description && <p className="listing-description">{item.description}</p>}
        <div className="item-detail"><Icon name="pin" size={15} /><span>{item.place}</span></div>
        <div className="item-detail item-date"><Icon name="clock" size={15} /><span>{item.date}</span></div>
        <div className="card-footer">
          <div className="person"><span className="avatar person-avatar">{item.initials}</span><span>{item.person}</span></div>
          <button className="text-button" onClick={() => onView(item)}>View details <Icon name="arrow" size={15} /></button>
        </div>
      </div>
    </article>
  );
}
