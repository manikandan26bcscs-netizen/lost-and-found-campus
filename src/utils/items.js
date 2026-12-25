const campusNow = Date.now();

export const initialItems = [
  { id: 1, name: "Midnight blue water bottle", category: "Accessories", type: "Found", claimed: true, description: "Insulated stainless steel bottle with a small moon sticker.", place: "North Library · 2nd floor", date: "Today, 10:42 AM", sortTimestamp: campusNow - 60 * 60 * 1000, emoji: "🧴", color: "blue", initials: "AK", person: "Ava K." },
  { id: 2, name: "Wireless earbuds case", category: "Electronics", type: "Lost", description: "White charging case with a tiny blue star sticker.", place: "Student Union · Café", date: "Today, 9:15 AM", sortTimestamp: campusNow - 2 * 60 * 60 * 1000, emoji: "🎧", color: "peach", initials: "JM", person: "Jordan M." },
  { id: 3, name: "Campus ID card · Taylor R.", category: "ID cards", type: "Lost", description: "Student ID in a clear sleeve with a green lanyard.", place: "Student Center · Information desk", date: "Today, 8:32 AM", sortTimestamp: campusNow - 3 * 60 * 60 * 1000, emoji: "🪪", color: "lilac", initials: "TR", person: "Taylor R." },
  { id: 4, name: "Green canvas tote bag", category: "Bags", type: "Found", description: "Reusable canvas tote with a yellow notebook inside.", place: "Arts Building · Room 104", date: "Yesterday, 4:30 PM", sortTimestamp: campusNow - 24 * 60 * 60 * 1000, emoji: "👜", color: "green", initials: "SL", person: "Sam L." },
  { id: 5, name: "Calculus II notebook", category: "Books", type: "Lost", description: "Blue spiral notebook with lecture notes and worked examples.", place: "Science Hall · Lecture 3", date: "Yesterday, 2:05 PM", sortTimestamp: campusNow - 25 * 60 * 60 * 1000, emoji: "📓", color: "lilac", initials: "RT", person: "Riley T." },
  { id: 6, name: "Silver keychain with 3 keys", category: "Keys", type: "Found", claimed: true, description: "Three silver keys on a small wooden campus-shaped keychain.", place: "West Quad · By the fountain", date: "Mon, 1:18 PM", sortTimestamp: campusNow - 4 * 24 * 60 * 60 * 1000, emoji: "🔑", color: "yellow", initials: "NP", person: "Noah P." },
  { id: 7, name: "Black over-ear headphones", category: "Electronics", type: "Lost", description: "Wireless headphones in a soft black carrying pouch.", place: "Campus Gym · Locker room", date: "Mon, 11:52 AM", sortTimestamp: campusNow - 5 * 24 * 60 * 60 * 1000, emoji: "🎧", color: "rose", initials: "EC", person: "Eli C." },
].map((item) => ({ ...item, demo: true }));

export const categories = ["All items", "Electronics", "Books", "ID cards", "Bags", "Keys", "Accessories"];

const categoryVisuals = {
  Electronics: { emoji: "🎧", color: "blue" },
  Accessories: { emoji: "🧴", color: "peach" },
  Bags: { emoji: "👜", color: "green" },
  Books: { emoji: "📓", color: "lilac" },
  "ID cards": { emoji: "🪪", color: "lilac" },
  Keys: { emoji: "🔑", color: "yellow" },
};

export function reportAsListing(report, studentName, isOwn = false) {
  const visual = categoryVisuals[report.category] || { emoji: "🔎", color: "lilac" };
  const initials = studentName.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase();
  return {
    id: `report-${report.id}`,
    reportId: report.id,
    name: report.itemName,
    category: report.category,
    type: report.type,
    description: report.description,
    claimed: report.status === "Claimed",
    status: report.status || "Open",
    isOwn,
    place: report.location,
    date: report.itemTime ? `${report.itemDate} · ${report.itemTime}` : report.itemDate,
    emoji: visual.emoji,
    color: visual.color,
    initials,
    person: studentName,
    photoUrl: report.photoUrl,
    sortTimestamp: report.createdAt
      ? Date.parse(`${report.createdAt.replace(" ", "T")}Z`)
      : Date.parse(`${report.itemDate}T${report.itemTime || "00:00"}Z`),
  };
}

export function localDateValue() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function localTimeValue() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}
